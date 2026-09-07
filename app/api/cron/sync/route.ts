import { adminClient } from '@/lib/supabase/server';
import { sportsProvider } from '@/lib/providers/sports-data';
import { DEFAULT_RULES } from '@/lib/domain/scoring';
import { calculateContest } from '@/lib/server/contest-service';
import {
  prepareGameChanges,
  preparePlayerChanges,
} from '@/lib/server/live-state';
import { json } from '@/lib/server/http';
import type { Position } from '@/lib/domain/types';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  if (
    !process.env.CRON_SECRET ||
    request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`
  )
    return json({ error: 'Unauthorized' }, 401);
  try {
    const db = adminClient();
    const { data: slates, error } = await db
      .from('slates')
      .select('id,status,scoring_rules_id')
      .lte('lock_at', new Date().toISOString())
      .gte('lock_at', new Date(Date.now() - 14 * 60 * 60 * 1000).toISOString())
      .neq('status', 'final');
    if (error) throw error;
    let updated = 0;
    for (const slate of slates ?? []) {
      const { data: claimed, error: ce } = await db.rpc('claim_sync', {
        slate: slate.id,
      });
      if (ce) throw ce;
      if (!claimed) continue;
      if (slate.status === 'upcoming') {
        const { error: le } = await db.rpc('lock_slate', { slate: slate.id });
        if (le) throw le;
      }
      const { data: games, error: ge } = await db
        .from('games')
        .select('id,status,clock,home_score,away_score')
        .eq('slate_id', slate.id);
      if (ge) throw ge;
      if (!games?.length) continue;
      const incoming = await sportsProvider().statistics(
        games.map((g) => g.id),
      );
      const allowed = new Set(games.map((g) => g.id));
      if (
        incoming.games.some((g) => !allowed.has(g.id)) ||
        incoming.players.some((p) => !allowed.has(p.gameId))
      )
        throw new Error('Provider returned an unexpected game');
      const gameChanges = prepareGameChanges(incoming.games, games);
      let playerChanges: ReturnType<typeof preparePlayerChanges> = [];
      if (incoming.players.length) {
        const playerIds = [...new Set(incoming.players.map((p) => p.playerId))];
        const [rule, players, currentStats] = await Promise.all([
          db
            .from('fantasy_scoring_rules')
            .select('rules')
            .eq('id', slate.scoring_rules_id)
            .single(),
          db.from('nfl_players').select('id,position').in('id', playerIds),
          db
            .from('player_game_stats')
            .select('game_id,player_id,stats,fantasy_points')
            .in('player_id', playerIds)
            .in(
              'game_id',
              games.map((game) => game.id),
            ),
        ]);
        for (const response of [rule, players, currentStats])
          if (response.error) throw response.error;
        playerChanges = preparePlayerChanges(
          incoming.players,
          currentStats.data ?? [],
          new Map(
            (players.data ?? []).map((player) => [
              player.id,
              player.position as Position,
            ]),
          ),
          (rule.data?.rules ?? {}) as Partial<typeof DEFAULT_RULES>,
        );
      }
      const hasChanges = playerChanges.length > 0 || gameChanges.length > 0;
      if (hasChanges) {
        const { error: ie } = await db.rpc('ingest_stats', {
          slate: slate.id,
          updates: playerChanges,
          game_updates: gameChanges,
        });
        if (ie) throw ie;
      }
      const { data: confirmed, error: fe } = await db
        .from('games')
        .select('status')
        .eq('slate_id', slate.id);
      if (fe) throw fe;
      const allFinal =
        !!confirmed?.length && confirmed.every((g) => g.status === 'final');
      if (playerChanges.length || allFinal) {
        const { data: distributions, error: de } = await db
          .from('weekly_point_distributions')
          .select('league_id')
          .eq('slate_id', slate.id);
        if (de) throw de;
        let leagueIds = new Set(
          (distributions ?? []).map((row) => row.league_id),
        );
        if (!allFinal) {
          const { data: affected, error: ae } = await db
            .from('lineup_players')
            .select('lineups!inner(league_id,slate_id)')
            .in(
              'player_id',
              playerChanges.map((player) => player.playerId),
            )
            .eq('lineups.slate_id', slate.id);
          if (ae) throw ae;
          leagueIds = new Set(
            (affected ?? []).flatMap((row) => {
              const lineup = row.lineups as unknown as
                | { league_id: string }
                | { league_id: string }[];
              return Array.isArray(lineup)
                ? lineup.map((item) => item.league_id)
                : [lineup.league_id];
            }),
          );
        }
        for (const leagueId of leagueIds)
          await calculateContest(leagueId, slate.id, allFinal);
      }
      if (allFinal) {
        const { error: endError } = await db
          .from('slates')
          .update({ status: 'final' })
          .eq('id', slate.id);
        if (endError) throw endError;
      }
      if (hasChanges || allFinal) updated++;
    }
    return json({ updated });
  } catch (e) {
    console.error('sports_sync_failed', e instanceof Error ? e.message : e);
    return json(
      {
        error: 'Sports sync failed; prior scores retained. Check server logs.',
      },
      503,
    );
  }
}

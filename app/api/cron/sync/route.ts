import { adminClient } from '@/lib/supabase/server';
import { sportsProvider } from '@/lib/providers/sports-data';
import { fantasyScore, DEFAULT_RULES } from '@/lib/domain/scoring';
import { calculateContest } from '@/lib/server/contest-service';
import { json } from '@/lib/server/http';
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
        .select('id')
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
      const { data: rule, error: re } = await db
        .from('fantasy_scoring_rules')
        .select('rules')
        .eq('id', slate.scoring_rules_id)
        .single();
      if (re) throw re;
      const { data: players, error: pe } = await db
        .from('nfl_players')
        .select('id,position')
        .in(
          'id',
          incoming.players.map((p) => p.playerId),
        );
      if (pe) throw pe;
      const normalized = incoming.players.map((p) => {
        const identity = players?.find((i) => i.id === p.playerId);
        if (!identity) throw new Error('Unknown player in feed');
        return {
          ...p,
          fantasyPoints: fantasyScore(p.stats, identity.position === 'DST', {
            ...DEFAULT_RULES,
            ...rule.rules,
          } as typeof DEFAULT_RULES),
        };
      });
      const { error: ie } = await db.rpc('ingest_stats', {
        slate: slate.id,
        updates: normalized,
        game_updates: incoming.games,
      });
      if (ie) throw ie;
      const { data: confirmed, error: fe } = await db
        .from('games')
        .select('status')
        .eq('slate_id', slate.id);
      if (fe) throw fe;
      const allFinal =
        !!confirmed?.length && confirmed.every((g) => g.status === 'final');
      const { data: distributions, error: de } = await db
        .from('weekly_point_distributions')
        .select('league_id')
        .eq('slate_id', slate.id);
      if (de) throw de;
      for (const d of distributions ?? [])
        await calculateContest(d.league_id, slate.id, allFinal);
      if (allFinal) {
        const { error: endError } = await db
          .from('slates')
          .update({ status: 'final' })
          .eq('id', slate.id);
        if (endError) throw endError;
      }
      updated++;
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

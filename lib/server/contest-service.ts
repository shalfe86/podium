import 'server-only';
import { adminClient } from '../supabase/server';
import { leaguePointEngine } from '../domain/scoring';
export async function calculateContest(
  league: string,
  slate: string,
  final = false,
  actor: string | null = null,
) {
  const db = adminClient();
  const { data: s, error: se } = await db
    .from('slates')
    .select('stats_version')
    .eq('id', slate)
    .single();
  if (se) throw se;
  const { data: distribution, error: de } = await db
    .from('weekly_point_distributions')
    .select('*')
    .eq('league_id', league)
    .eq('slate_id', slate)
    .single();
  if (de) throw de;
  const { data: participants, error: pe } = await db
    .from('weekly_participants')
    .select('user_id,lineups(submitted_at,lineup_players(player_id))')
    .eq('league_id', league)
    .eq('slate_id', slate);
  if (pe) throw pe;
  const { data: stats, error: ste } = await db
    .from('player_game_stats')
    .select('player_id,fantasy_points,games!inner(slate_id)')
    .eq('games.slate_id', slate);
  if (ste) throw ste;
  const { data: adjustments, error: ae } = await db
    .from('score_adjustments')
    .select('user_id,delta')
    .eq('league_id', league)
    .eq('slate_id', slate);
  if (ae) throw ae;
  type Participant = {
    user_id: string;
    lineups: { submitted_at: string; lineup_players: { player_id: string }[] };
  };
  const points = new Map(
    (stats ?? []).map((p) => [p.player_id, Number(p.fantasy_points)]),
  );
  const ordered = (participants as unknown as Participant[])
    .map((p) => ({
      id: p.user_id,
      submitted: p.lineups.submitted_at,
      score:
        Math.round(
          (p.lineups.lineup_players.reduce(
            (n, p) => n + (points.get(p.player_id) ?? 0),
            0,
          ) +
            Number(
              adjustments?.find((a) => a.user_id === p.user_id)?.delta ?? 0,
            )) *
            100,
        ) / 100,
    }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        (distribution.tie_policy === 'earliest_submission'
          ? a.submitted.localeCompare(b.submitted)
          : 0) ||
        a.id.localeCompare(b.id),
    );
  const results = leaguePointEngine(
    distribution.participant_count,
    Number(distribution.scoring_percentage),
    distribution.maximum_scoring_positions,
    ordered,
  );
  const { error } = await db.rpc('persist_results', {
    league,
    slate,
    expected_version: s.stats_version,
    ordered_results: results,
    make_final: final,
    actor,
  });
  if (error) throw error;
  console.info(
    JSON.stringify({
      operation: final ? 'week_finalized' : 'live_scores_updated',
      league,
      slate,
      participants: results.length,
      statsVersion: s.stats_version,
    }),
  );
  return results;
}

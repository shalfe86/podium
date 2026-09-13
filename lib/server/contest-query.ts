import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient } from '@/lib/supabase/server';
import { redactLineups } from '@/lib/server/lineup-privacy';

/** Existing response names are stable; privileged model/provider payloads stay server-side. */
export const CONTEST_SELECT = {
  pool: 'player_id,salary,expected_fantasy_points,game_id,pricing_detail,nfl_players(name,position,team_id,injury_status,jersey_number,active),games(id,home_team,away_team,kickoff,status,clock,home_score,away_score)',
  lineups: 'id,user_id,submitted_at,locked_at,lineup_players(slot,player_id)',
  results:
    'user_id,slate_id,fantasy_score,finish,league_points,provisional,tied',
  distribution:
    'participant_count,scoring_positions,scoring_percentage,maximum_scoring_positions',
  stats: 'player_id,fantasy_points,stats,games!inner(slate_id)',
  events: 'id,player_id,delta,stats_before,stats_after,created_at',
  availability:
    'player_id,game_id,availability_status,available_for_game,catalog_snapshot_at,locked_at',
} as const;

export function publicPricingDetail(value: unknown) {
  const detail =
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};
  const confidence = detail.projection_confidence;
  const summary = detail.projection_summary;
  return {
    projection_confidence:
      typeof confidence === 'number' &&
      Number.isFinite(confidence) &&
      confidence >= 0 &&
      confidence <= 1
        ? confidence
        : null,
    projection_summary:
      typeof summary === 'string' ? summary.slice(0, 180) : null,
  };
}

export async function loadContest(
  db: SupabaseClient,
  league: string,
  slate: string,
  userId: string,
  adminDb: SupabaseClient = adminClient()
) {
  const membership = await db
    .from('league_members')
    .select('role')
    .eq('league_id', league)
    .eq('user_id', userId)
    .single();
  if (membership.error || !membership.data)
    throw new Error('Membership permission required');
  const responses = await Promise.all([
    db
      .from('weekly_player_salaries')
      .select(CONTEST_SELECT.pool)
      .eq('slate_id', slate),
    adminDb
      .from('lineups')
      .select(CONTEST_SELECT.lineups)
      .eq('league_id', league)
      .eq('slate_id', slate),
    adminDb
      .from('weekly_results')
      .select(CONTEST_SELECT.results)
      .eq('league_id', league)
      .eq('slate_id', slate)
      .order('finish'),
    db
      .from('weekly_point_distributions')
      .select(CONTEST_SELECT.distribution)
      .eq('league_id', league)
      .eq('slate_id', slate),
    db
      .from('player_game_stats')
      .select(CONTEST_SELECT.stats)
      .eq('games.slate_id', slate),
    db
      .from('live_events')
      .select(CONTEST_SELECT.events)
      .eq('slate_id', slate)
      .order('created_at', { ascending: false })
      .limit(20),
    db
      .from('slate_players')
      .select(CONTEST_SELECT.availability)
      .eq('slate_id', slate),
  ]);
  for (const response of responses)
    if (response.error) throw new Error(response.error.message);
  // PostgREST derives types only for literal select strings, not shared constants.
  const pool = (responses[0].data ?? []) as unknown as (Record<
    string,
    unknown
  > & { pricing_detail: unknown })[];

  const rawLineups = responses[1].data as { user_id: string; lineup_players: { player_id: string; slot: number }[] }[] | null;
  const lineups = redactLineups(rawLineups, pool, userId);

  return {
    pool: pool.map((row) => {
      const { pricing_detail, ...fields } = row;
      return { ...fields, ...publicPricingDetail(pricing_detail) };
    }),
    lineups,
    results: responses[2].data,
    distribution: responses[3].data?.[0] ?? null,
    stats: responses[4].data,
    events: responses[5].data,
    availability: responses[6].data,
    userId,
  };
}

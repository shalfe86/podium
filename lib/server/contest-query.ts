import type { SupabaseClient } from '@supabase/supabase-js';
import { adminClient } from '@/lib/supabase/server';
import { redactLineups } from '@/lib/server/lineup-privacy';
import {
  calculateOpponentRanks,
  type OpponentHistoryRow,
  type OpponentTeamHistoryRow,
} from '@/lib/domain/opponent-rank';
import { canonicalTeamId } from '@/lib/domain/salary';
import type { AvailabilityStatus } from '@/lib/domain/types';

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
    opponent_rank:
      typeof detail.opponent_rank === 'number' &&
      Number.isInteger(detail.opponent_rank) &&
      detail.opponent_rank >= 1 &&
      detail.opponent_rank <= 32
        ? detail.opponent_rank
        : null,
  };
}

async function loadOpponentRanks(db: SupabaseClient, slate: string) {
  const { data: meta, error: metaError } = await db
    .from('slates')
    .select('season,week')
    .eq('id', slate)
    .maybeSingle();
  if (metaError || !meta) return new Map<string, number>();
  const history = await loadPlayerHistory(db, meta.season);
  const teamHistory = await loadTeamHistory(db, meta.season);
  if (!history.length && !teamHistory.length) return new Map<string, number>();
  const playerIds = [...new Set(history.map((row) => row.player_id))];
  const positions = new Map<string, 'QB' | 'RB' | 'WR' | 'TE' | 'DST'>();
  for (let index = 0; index < playerIds.length; index += 200) {
    const { data: players, error: playersError } = await db
      .from('nfl_players')
      .select('id,position')
      .in('id', playerIds.slice(index, index + 200));
    if (playersError) return new Map<string, number>();
    for (const player of players ?? [])
      positions.set(player.id, player.position);
  }
  return calculateOpponentRanks(
    history,
    positions,
    meta.season,
    meta.week,
    teamHistory,
  );
}

async function loadPlayerHistory(db: SupabaseClient, season: number) {
  const rows: OpponentHistoryRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('historical_player_game_stats')
      .select(
        'schedule_game_id,player_id,opponent_team_id,season,week,fantasy_points',
      )
      .gte('season', season - 1)
      .lte('season', season)
      .order('season')
      .order('week')
      .range(from, from + 999);
    if (error) return [];
    rows.push(...((data ?? []) as OpponentHistoryRow[]));
    if (!data || data.length < 1000) return rows;
  }
}

async function loadTeamHistory(db: SupabaseClient, season: number) {
  const rows: OpponentTeamHistoryRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('historical_team_game_stats')
      .select(
        'schedule_game_id,team_id,opponent_team_id,season,week,fantasy_points',
      )
      .gte('season', season - 1)
      .lte('season', season)
      .order('season')
      .order('week')
      .range(from, from + 999);
    if (error) return [];
    rows.push(...((data ?? []) as OpponentTeamHistoryRow[]));
    if (!data || data.length < 1000) return rows;
  }
}

async function loadCurrentSeasonFppg(
  db: SupabaseClient,
  slate: string,
  pool: readonly (Record<string, unknown> & { pricing_detail: unknown })[],
) {
  const { data: meta, error: metaError } = await db
    .from('slates')
    .select('season,week')
    .eq('id', slate)
    .maybeSingle();
  if (metaError || !meta)
    return { season: null, week: null, averages: new Map<string, number>() };

  const playerIds = pool
    .map((row) => row.player_id)
    .filter((id): id is string => typeof id === 'string');
  const dstTeams = new Map<string, string>();
  for (const row of pool) {
    const player = row.nfl_players as
      | { position?: unknown; team_id?: unknown }
      | undefined;
    if (
      typeof row.player_id === 'string' &&
      player?.position === 'DST' &&
      typeof player.team_id === 'string'
    )
      dstTeams.set(row.player_id, player.team_id);
  }

  const playerTotals = new Map<string, { points: number; games: number }>();
  for (let index = 0; index < playerIds.length; index += 200) {
    const batch = playerIds.slice(index, index + 200);
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db
        .from('historical_player_game_stats')
        .select('player_id,fantasy_points')
        .eq('season', meta.season)
        .lt('week', meta.week)
        .in('player_id', batch)
        .order('player_id')
        .range(from, from + 999);
      if (error) throw new Error(error.message);
      for (const row of data ?? []) {
        const points = Number(row.fantasy_points);
        if (!Number.isFinite(points)) continue;
        const total = playerTotals.get(row.player_id) ?? {
          points: 0,
          games: 0,
        };
        total.points += points;
        total.games += 1;
        playerTotals.set(row.player_id, total);
      }
      if (!data || data.length < 1000) break;
    }
  }

  const teamTotals = new Map<string, { points: number; games: number }>();
  const teamIds = [...new Set(dstTeams.values())];
  if (teamIds.length) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db
        .from('historical_team_game_stats')
        .select('team_id,fantasy_points')
        .eq('season', meta.season)
        .lt('week', meta.week)
        .in('team_id', teamIds)
        .order('team_id')
        .range(from, from + 999);
      if (error) throw new Error(error.message);
      for (const row of data ?? []) {
        const points = Number(row.fantasy_points);
        if (!Number.isFinite(points)) continue;
        const total = teamTotals.get(row.team_id) ?? { points: 0, games: 0 };
        total.points += points;
        total.games += 1;
        teamTotals.set(row.team_id, total);
      }
      if (!data || data.length < 1000) break;
    }
  }

  const averages = new Map<string, number>();
  for (const [playerId, total] of playerTotals)
    if (total.games) averages.set(playerId, total.points / total.games);
  for (const [playerId, teamId] of dstTeams) {
    const total = teamTotals.get(teamId);
    if (total?.games) averages.set(playerId, total.points / total.games);
  }
  return { season: meta.season, week: meta.week, averages };
}

async function loadLatestAvailability(
  db: SupabaseClient,
  season: number | null,
  week: number | null,
) {
  const latest = new Map<string, {
    status: AvailabilityStatus;
    injury_status: string | null;
    captured_at: string;
  }>();
  if (season === null || week === null) return latest;
  const { data: newest, error: newestError } = await db
    .from('player_availability_snapshots')
    .select('captured_at')
    .eq('season', season)
    .eq('week', week)
    .order('captured_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (newestError) throw newestError;
  if (!newest) return latest;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('player_availability_snapshots')
      .select('player_id,status,injury_status,captured_at')
      .eq('season', season)
      .eq('week', week)
      .eq('captured_at', newest.captured_at)
      .range(from, from + 999);
    if (error) throw error;
    for (const row of data ?? []) latest.set(row.player_id, {
      status: row.status as AvailabilityStatus,
      injury_status: row.injury_status,
      captured_at: row.captured_at,
    });
    if (!data || data.length < 1000) return latest;
  }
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
  const [opponentRanks, currentSeasonHistory] = await Promise.all([
    loadOpponentRanks(db, slate),
    loadCurrentSeasonFppg(db, slate, pool),
  ]);
  const latestAvailability = await loadLatestAvailability(
    db, currentSeasonHistory.season, currentSeasonHistory.week,
  );

  return {
    season: currentSeasonHistory.season,
    pool: pool.map((row) => {
      const { pricing_detail, ...fields } = row;
      const player = row.nfl_players as {
        position: string;
        team_id: string;
      };
      const game = row.games as { home_team: string; away_team: string };
      const opponent =
        canonicalTeamId(
          game.home_team === player.team_id ? game.away_team : game.home_team,
        );
      const publicDetail = publicPricingDetail(pricing_detail);
      return {
        ...fields,
        ...publicDetail,
        current_season_fppg:
          currentSeasonHistory.averages.get(String(row.player_id)) ?? null,
        current_availability: latestAvailability.get(String(row.player_id)) ?? null,
        opponent_rank:
          opponentRanks.get(`${opponent}|${player.position}`) ??
          publicDetail.opponent_rank,
      };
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

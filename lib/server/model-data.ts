import type { SupabaseClient } from '@supabase/supabase-js';
import { eligibleGame } from '../domain/scoring';
import { canonicalTeamId } from '../domain/salary';
import type { AvailabilityStatus, Position } from '../domain/types';
import type {
  ProjectionPoolInput,
  ProjectionHistoryRow,
  ExternalProjectionRow,
} from '../domain/projection-types';

export type CatalogPlayer = {
  id: string;
  name: string;
  position: Position;
  team_id: string;
  provider: string;
  provider_id: string | null;
  active: boolean;
  injury_status: string | null;
  jersey_number: number | null;
};
export type ScheduleRow = {
  id: string;
  season: number;
  week: number;
  season_type: string;
  kickoff: string;
  home_team: string;
  away_team: string;
  status: string;
  provider: string;
  provider_id: string | null;
};
type HistoryRow = {
  schedule_game_id: string;
  player_id: string;
  season: number;
  week: number;
  team_id: string;
  opponent_team_id: string;
  stats: Record<string, unknown>;
  fantasy_points: number | string | null;
  source_row: Record<string, unknown>;
  created_at: string;
  provider_updated_at: string | null;
};
type TeamHistoryRow = Omit<HistoryRow, 'player_id'>;
type ProviderRow = {
  player_id: string;
  provider_id: string;
  season: number;
  week: number;
  projection_type: 'season' | 'weekly';
  projected_fantasy_points: number | string | null;
  projected_ppg: number | string | null;
  projected_stats: Record<string, unknown>;
  metadata: Record<string, unknown>;
  retrieved_at: string;
  provider_updated_at: string | null;
};
type AvailabilityRow = {
  player_id: string;
  status: AvailabilityStatus;
  available_for_game: boolean;
  captured_at: string;
  provider_updated_at: string | null;
};

export async function pagedRows<T>(
  load: (
    from: number,
    to: number,
  ) => PromiseLike<{
    data: unknown[] | null;
    error: { message: string } | null;
  }>,
) {
  const rows: T[] = [];
  for (let start = 0; ; start += 1000) {
    const result = await load(start, start + 999);
    if (result.error) throw new Error(result.error.message);
    rows.push(...((result.data ?? []) as T[]));
    if (!result.data || result.data.length < 1000) return rows;
    if (rows.length > 100_000)
      throw new Error('Model input exceeds reviewed data bound');
  }
}
export const numberOrNull = (value: unknown): number | null =>
  value === null ||
  value === undefined ||
  value === '' ||
  typeof value === 'boolean' ||
  !Number.isFinite(Number(value))
    ? null
    : Number(value);
function positionOrNull(value: unknown): Position | null {
  return typeof value === 'string' &&
    ['QB', 'RB', 'WR', 'TE', 'DST'].includes(value)
    ? (value as Position)
    : null;
}
function bool(value: unknown) {
  return value === true || value === 'true' || value === 'TRUE';
}

export function mapHistoricalInputs(
  players: CatalogPlayer[],
  schedule: ScheduleRow[],
  offensive: HistoryRow[],
  defensive: TeamHistoryRow[],
) {
  const games = new Map(schedule.map((g) => [g.id, g]));
  // A shared instant across different weeks is an imported placeholder, not a game date.
  // Legitimate simultaneous kickoffs within one week remain valid.
  const kickoffWeeks = new Map<string, Set<number>>();
  for (const g of schedule) {
    const key = `${g.season}:${Date.parse(g.kickoff)}`;
    const weeks = kickoffWeeks.get(key) ?? new Set<number>();
    weeks.add(g.week);
    kickoffWeeks.set(key, weeks);
  }
  const hasVerifiedKickoff = (g: ScheduleRow) =>
    Number.isFinite(Date.parse(g.kickoff)) &&
    (kickoffWeeks.get(`${g.season}:${Date.parse(g.kickoff)}`)?.size ?? 0) === 1;
  const dstByTeam = new Map(
    players
      .filter((p) => p.position === 'DST' && p.provider === 'espn')
      .map((p) => [p.team_id, p.id]),
  );
  const issues: string[] = [];
  const history: ProjectionHistoryRow[] = [];
  for (const row of offensive) {
    const game = games.get(row.schedule_game_id);
    if (
      !game ||
      game.season !== row.season ||
      game.week !== row.week ||
      game.season_type !== 'regular' ||
      ![game.home_team, game.away_team].includes(row.team_id) ||
      ![game.home_team, game.away_team].includes(row.opponent_team_id) ||
      row.team_id === row.opponent_team_id
    ) {
      issues.push(
        `historical_game_mismatch:${row.schedule_game_id}:${row.player_id}`,
      );
      continue;
    }
    // Position is a historical snapshot. Today's roster position must not rewrite it.
    const position = positionOrNull(
      row.stats.position ?? row.source_row.Position,
    );
    history.push({
      playerId: row.player_id,
      teamId: row.team_id,
      opponentTeamId: row.opponent_team_id,
      gameId: row.schedule_game_id,
      position,
      season: row.season,
      week: row.week,
      kickoff: game.kickoff,
      kickoffVerified: hasVerifiedKickoff(game),
      availableAt: row.created_at,
      sourceUpdatedAt: row.provider_updated_at,
      gamePlayed: bool(row.stats.game_played ?? row.source_row['Game Played']),
      fantasyPoints: numberOrNull(row.fantasy_points),
      rushingAttempts: numberOrNull(row.stats.rushing_attempts),
      targets: numberOrNull(row.stats.targets),
      snapCount: numberOrNull(row.stats.snap_count),
      scoreQuality:
        row.stats.fumbles_lost == null ? 'missing_fumbles_lost' : 'complete',
    });
  }
  for (const row of defensive) {
    const game = games.get(row.schedule_game_id);
    const playerId = dstByTeam.get(row.team_id);
    if (
      !game ||
      !playerId ||
      game.season !== row.season ||
      game.week !== row.week ||
      game.season_type !== 'regular' ||
      ![game.home_team, game.away_team].includes(row.team_id) ||
      ![game.home_team, game.away_team].includes(row.opponent_team_id) ||
      row.team_id === row.opponent_team_id
    ) {
      issues.push(
        `dst_history_mapping_missing:${row.schedule_game_id}:${row.team_id}`,
      );
      continue;
    }
    const dataNote = row.source_row['Data Note'] ?? row.stats['Data Note'];
    const partial =
      (typeof dataNote === 'string' && /partial/i.test(dataNote)) ||
      (row.stats.points_allowed ?? row.stats['Points Allowed']) == null;
    history.push({
      playerId,
      teamId: row.team_id,
      opponentTeamId: row.opponent_team_id,
      gameId: row.schedule_game_id,
      position: 'DST',
      season: row.season,
      week: row.week,
      kickoff: game.kickoff,
      kickoffVerified: hasVerifiedKickoff(game),
      availableAt: row.created_at,
      sourceUpdatedAt: row.provider_updated_at,
      gamePlayed: game.status === 'final',
      fantasyPoints: numberOrNull(row.fantasy_points),
      scoreQuality: partial ? 'partial_dst' : 'complete',
    });
  }
  return { history, issues };
}

/** Operator/server only. Every query is bounded, paginated and ordered; no model run is written. */
export async function loadProjectionInputs(
  db: SupabaseClient,
  season: number,
  week: number,
  sourceCutoff: string,
) {
  if (
    !Number.isInteger(season) ||
    season < 2001 ||
    season > 2100 ||
    !Number.isInteger(week) ||
    week < 1 ||
    week > 22 ||
    !Number.isFinite(Date.parse(sourceCutoff))
  )
    throw new Error('Valid season, week and source cutoff required');
  const [
    rawPlayers,
    rawSchedule,
    rawOffensive,
    rawDefensive,
    providerRows,
    availability,
  ] = await Promise.all([
    pagedRows<CatalogPlayer>((from, to) =>
      db
        .from('nfl_players')
        .select(
          'id,name,position,team_id,provider,provider_id,active,injury_status,jersey_number',
        )
        .order('id')
        .range(from, to),
    ),
    pagedRows<ScheduleRow>((from, to) =>
      db
        .from('nfl_schedule_games')
        .select(
          'id,season,week,season_type,kickoff,home_team,away_team,status,provider,provider_id',
        )
        .gte('season', season - 1)
        .lte('season', season)
        .eq('season_type', 'regular')
        .order('id')
        .range(from, to),
    ),
    pagedRows<HistoryRow>((from, to) =>
      db
        .from('historical_player_game_stats')
        .select(
          'schedule_game_id,player_id,season,week,team_id,opponent_team_id,stats,fantasy_points,source_row,created_at,provider_updated_at',
        )
        .gte('season', season - 1)
        .lte('season', season)
        .order('schedule_game_id')
        .order('player_id')
        .range(from, to),
    ),
    pagedRows<TeamHistoryRow>((from, to) =>
      db
        .from('historical_team_game_stats')
        .select(
          'schedule_game_id,season,week,team_id,opponent_team_id,stats,fantasy_points,source_row,created_at,provider_updated_at',
        )
        .gte('season', season - 1)
        .lte('season', season)
        .order('schedule_game_id')
        .order('team_id')
        .range(from, to),
    ),
    pagedRows<ProviderRow>((from, to) =>
      db
        .from('player_projections')
        .select(
          'player_id,provider_id,season,week,projection_type,projected_fantasy_points,projected_ppg,projected_stats,metadata,retrieved_at,provider_updated_at',
        )
        .gte('season', season - 1)
        .lte('season', season)
        .neq('provider_id', 'podium-model')
        .order('id')
        .range(from, to),
    ),
    pagedRows<AvailabilityRow>((from, to) =>
      db
        .from('player_availability_snapshots')
        .select(
          'player_id,status,available_for_game,captured_at,provider_updated_at',
        )
        .eq('season', season)
        .eq('week', week)
        .lte('captured_at', sourceCutoff)
        .order('captured_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to),
    ),
  ]);
  const players = rawPlayers.map((p) => ({
    ...p,
    team_id: canonicalTeamId(p.team_id),
  }));
  const schedule = rawSchedule.map((g) => ({
    ...g,
    home_team: canonicalTeamId(g.home_team),
    away_team: canonicalTeamId(g.away_team),
  }));
  const offensive = rawOffensive.map((r) => ({
    ...r,
    team_id: canonicalTeamId(r.team_id),
    opponent_team_id: canonicalTeamId(r.opponent_team_id),
  }));
  const defensive = rawDefensive.map((r) => ({
    ...r,
    team_id: canonicalTeamId(r.team_id),
    opponent_team_id: canonicalTeamId(r.opponent_team_id),
  }));
  const mapped = mapHistoricalInputs(players, schedule, offensive, defensive);
  const matchup = new Map<string, ScheduleRow>();
  for (const g of schedule.filter(
    (g) =>
      g.season === season &&
      g.week === week &&
      eligibleGame(g.kickoff) &&
      !['canceled', 'postponed'].includes(g.status),
  )) {
    const key = `${g.kickoff}|${g.home_team}|${g.away_team}`;
    const current = matchup.get(key);
    if (!current || (g.provider === 'espn' && current.provider !== 'espn'))
      matchup.set(key, g);
  }
  const games = [...matchup.values()].sort(
    (a, b) => a.kickoff.localeCompare(b.kickoff) || a.id.localeCompare(b.id),
  );
  const gameByTeam = new Map(
    games.flatMap(
      (g) =>
        [
          [g.home_team, g],
          [g.away_team, g],
        ] as const,
    ),
  );
  if (gameByTeam.size !== games.length * 2)
    throw new Error('A team appears in multiple slate games');
  const statusByPlayer = new Map<string, AvailabilityRow>();
  for (const a of availability)
    if (
      !statusByPlayer.has(a.player_id) &&
      (!a.provider_updated_at ||
        Date.parse(a.provider_updated_at) <= Date.parse(sourceCutoff))
    )
      statusByPlayer.set(a.player_id, a);
  const externalProjections: ExternalProjectionRow[] = providerRows.map((p) => {
    const expectedGames = numberOrNull(
      p.projected_stats.expected_games ?? p.metadata.expected_games,
    );
    const total = numberOrNull(p.projected_fantasy_points);
    const ppg = numberOrNull(p.projected_ppg);
    return {
      playerId: p.player_id,
      providerId: p.provider_id,
      season: p.season,
      week: p.projection_type === 'season' ? null : p.week,
      projectionType: p.projection_type,
      projectedFantasyPoints:
        total ??
        (ppg === null
          ? null
          : ppg * (p.projection_type === 'weekly' ? 1 : (expectedGames ?? 17))),
      expectedGames,
      availableAt: p.retrieved_at,
      sourceUpdatedAt: p.provider_updated_at,
    };
  });
  const input: ProjectionPoolInput = {
    season,
    week,
    sourceCutoff,
    history: mapped.history,
    externalProjections,
    players: players
      .filter(
        (p) =>
          p.provider === 'espn' &&
          Boolean(p.provider_id) &&
          gameByTeam.has(p.team_id),
      )
      .map((p) => {
        const g = gameByTeam.get(p.team_id)!;
        const a = statusByPlayer.get(p.id);
        return {
          playerId: p.id,
          teamId: p.team_id,
          opponentTeamId: g.home_team === p.team_id ? g.away_team : g.home_team,
          gameId: g.id,
          position: p.position,
          season,
          week,
          kickoff: g.kickoff,
          availabilityStatus: a?.status ?? 'unknown',
          availabilityAvailableAt: a?.captured_at ?? null,
          availableForGame: a?.available_for_game ?? null,
          isHome: g.home_team === p.team_id,
        };
      }),
  };
  return {
    input,
    players,
    games,
    issues: mapped.issues,
    counts: {
      players: players.length,
      history: offensive.length,
      dstHistory: defensive.length,
      externalProjections: providerRows.length,
    },
  };
}

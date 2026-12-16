/**
 * Build and optionally publish a Podium Sunday-afternoon slate from the
 * normalized schedule, ESPN player mappings, imported projections, and
 * historical game stats.
 *
 * Usage:
 *   pnpm publish:slate 2026 1             # dry run
 *   pnpm publish:slate 2026 1 --publish   # create the immutable slate

 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { eligibleGame } from '../lib/domain/scoring';
import { calculateOpponentRanks } from '../lib/domain/opponent-rank';
import type { AvailabilityStatus, Position } from '../lib/domain/types';
import {
  SALARY_MODEL_VERSION,
  canonicalTeamId,
  expectedPointsV1,
  median,
  projectionPerGame,
  salaryV2Opponent,
  salaryV2Price,
  salaryV2Production,
  salaryV2Replacement,
  playerIdentity,
} from '../lib/domain/salary';
import { loadSalaryHistory } from '../lib/server/salary-history';
import { loadSalaryQbRoles, type SalaryQbRole } from '../lib/server/salary-role';

type DbError = { message: string };
async function paged<T>(
  load: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: DbError | null }>,
) {
  const rows: T[] = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await load(from, from + size - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < size) return rows;
  }
}

type ScheduleRow = {
  id: string;
  provider: string;
  provider_id: string | null;
  kickoff: string;
  home_team: string;
  away_team: string;
};
type TeamRow = { id: string; name: string; abbreviation: string | null };
type PlayerRow = {
  id: string;
  provider: string;
  provider_id: string | null;
  name: string;
  position: Position;
  team_id: string;
  injury_status: string | null;
  jersey_number: number | null;
  active: boolean;
};
type ProjectionRow = {
  player_id: string;
  provider_id: string;
  projection_type: string;
  projected_fantasy_points: number | null;
  projected_ppg: number | null;
};
type HistoricalRow = {
  schedule_game_id: string;
  player_id: string;
  season: number;
  week: number;
  team_id: string;
  opponent_team_id: string;
  stats: Record<string, unknown>;
  fantasy_points: number | null;
};
type HistoricalTeamRow = {
  schedule_game_id: string;
  team_id: string;
  opponent_team_id: string;
  season: number;
  week: number;
  stats: Record<string, unknown>;
  fantasy_points: number | null;
};
type AvailabilityRow = {
  player_id: string;
  status: AvailabilityStatus;
  injury_status: string | null;
  metadata: Record<string, unknown> | null;
  available_for_game: boolean;
  captured_at: string;
};
type ProviderTeamRow = { external_id: string; team_id: string };

export async function publishCurrentSalarySlate(
  db: SupabaseClient,
  season: number,
  week: number,
  publish = true,
  _refreshExisting = false,
) {
  if (!Number.isInteger(season) || season < 2000 || season > 2100)
    throw new Error('Pass a valid season, for example: 2026');
  if (!Number.isInteger(week) || week < 1 || week > 22)
    throw new Error('Pass a valid NFL week from 1 through 22');
const sourceCutoff = new Date().toISOString();

const [
  scheduleResult,
  teamsResult,
  playersResult,
  projectionsResult,
  availabilityResult,
  providerTeamsResult,
  existingSlateResult,
] = await Promise.all([
  db
    .from('nfl_schedule_games')
    .select('id,provider,provider_id,kickoff,home_team,away_team')
    .eq('season', season)
    .eq('week', week)
    .eq('season_type', 'regular'),
  db.from('nfl_teams').select('id,name,abbreviation'),
  db
    .from('nfl_players')
    .select(
      'id,provider,provider_id,name,position,team_id,injury_status,jersey_number,active',
    ),
  db
    .from('player_projections')
    .select(
      'player_id,provider_id,projection_type,projected_fantasy_points,projected_ppg',
    )
    .eq('season', season)
    .or(`week.eq.0,week.eq.${week}`),
  db
    .from('player_availability_snapshots')
    .select('player_id,status,injury_status,metadata,available_for_game,captured_at')
    .eq('season', season)
    .eq('week', week)
    .order('captured_at', { ascending: false }),
  db
    .from('provider_teams')
    .select('external_id,team_id')
    .eq('provider_id', 'espn'),
  db
    .from('slates')
    .select('id,status,lock_at')
    .eq('season', season)
    .eq('week', week)
    .maybeSingle(),
]);
for (const result of [
  scheduleResult,
  teamsResult,
  playersResult,
  projectionsResult,
  availabilityResult,
  providerTeamsResult,
  existingSlateResult,
])
  if (result.error) throw result.error;

const historical = await paged<HistoricalRow>((from, to) =>
  db
    .from('historical_player_game_stats')
    .select(
      'schedule_game_id,player_id,season,week,team_id,opponent_team_id,stats,fantasy_points',
    )
    .gte('season', season - 1)
    .lte('season', season)
    .order('season')
    .order('week')
    .range(from, to),
);
const historicalTeams = await paged<HistoricalTeamRow>((from, to) =>
  db
    .from('historical_team_game_stats')
    .select(
      'schedule_game_id,team_id,opponent_team_id,season,week,stats,fantasy_points',
    )
    .gte('season', season - 1)
    .lte('season', season)
    .order('season')
    .order('week')
    .range(from, to),
);

const schedule = (scheduleResult.data ?? []) as ScheduleRow[];
const gamesByMatchup = new Map<string, ScheduleRow>();
for (const game of schedule.filter((item) => eligibleGame(item.kickoff))) {
  const normalized = {
    ...game,
    home_team: canonicalTeamId(game.home_team),
    away_team: canonicalTeamId(game.away_team),
  };
  const matchup = `${normalized.kickoff}|${normalized.away_team}|${normalized.home_team}`;
  const current = gamesByMatchup.get(matchup);
  if (!current || (current.provider !== 'espn' && game.provider === 'espn'))
    gamesByMatchup.set(matchup, normalized);
}
const games = [...gamesByMatchup.values()].sort((a, b) =>
  a.kickoff.localeCompare(b.kickoff),
);
if (!games.length) throw new Error('No eligible Sunday afternoon games found');
if (games.some((game) => !game.provider_id))
  throw new Error('Every published game needs a provider event ID');

const eligibleTeams = new Set(
  games.flatMap((game) => [game.home_team, game.away_team]),
);
const gameByTeam = new Map<string, ScheduleRow>();
for (const game of games) {
  gameByTeam.set(game.home_team, game);
  gameByTeam.set(game.away_team, game);
}

const projectionsByPlayer = new Map<string, ProjectionRow[]>();
for (const row of (projectionsResult.data ?? []) as ProjectionRow[]) {
  const values = projectionsByPlayer.get(row.player_id) ?? [];
  values.push(row);
  projectionsByPlayer.set(row.player_id, values);
}
const allPlayers = (playersResult.data ?? []) as PlayerRow[];
const positionByPlayer = new Map(allPlayers.map((player) => [player.id, player.position]));
const historyByPlayer = new Map<string, HistoricalRow[]>();
for (const row of historical) {
  const values = historyByPlayer.get(row.player_id) ?? [];
  values.push(row);
  historyByPlayer.set(row.player_id, values);
}
const historyByTeam = new Map<string, HistoricalTeamRow[]>();
for (const row of historicalTeams) {
  const team = canonicalTeamId(row.team_id);
  const values = historyByTeam.get(team) ?? [];
  values.push({ ...row, team_id: team });
  historyByTeam.set(team, values);
}
const latestAvailability = new Map<string, AvailabilityRow>();
for (const row of (availabilityResult.data ?? []) as AvailabilityRow[])
  if (!latestAvailability.has(row.player_id))
    latestAvailability.set(row.player_id, row);

function average(values: number[]) {
  return values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : null;
}

function addGameFantasyPoints(
  values: Map<string, Map<string, number>>,
  key: string,
  gameId: string,
  points: number,
) {
  const games = values.get(key) ?? new Map<string, number>();
  games.set(gameId, (games.get(gameId) ?? 0) + points);
  values.set(key, games);
}

function opponentBlendWeights(targetWeek: number) {
  if (targetWeek <= 2) return { historical: 0.4, current: 0.6 };
  if (targetWeek === 3) return { historical: 0.3, current: 0.7 };
  if (targetWeek === 4) return { historical: 0.2, current: 0.8 };
  return { historical: 0.1, current: 0.9 };
}

function positionFantasyPointsAllowed() {
  const priorGames = new Map<string, Map<string, number>>();
  const currentGames = new Map<string, Map<string, number>>();
  for (const row of historical) {
    if (
      row.season !== season - 1 &&
      !(row.season === season && row.week < week)
    )
      continue;
    const position = positionByPlayer.get(row.player_id);
    const points = Number(row.fantasy_points);
    if (!position || position === 'DST' || !Number.isFinite(points)) continue;
    addGameFantasyPoints(
      row.season === season - 1 ? priorGames : currentGames,
      `${canonicalTeamId(row.opponent_team_id)}|${position}`,
      row.schedule_game_id,
      points,
    );
  }
  for (const row of historicalTeams) {
    if (
      row.season !== season - 1 &&
      !(row.season === season && row.week < week)
    )
      continue;
    const points = Number(row.fantasy_points);
    if (!Number.isFinite(points)) continue;
    addGameFantasyPoints(
      row.season === season - 1 ? priorGames : currentGames,
      `${canonicalTeamId(row.opponent_team_id)}|DST`,
      row.schedule_game_id,
      points,
    );
  }
  const weights = opponentBlendWeights(week);
  const result = new Map<string, number>();
  for (const position of ['QB', 'RB', 'WR', 'TE', 'DST'] as Position[]) {
    const keys = new Set(
      [...priorGames.keys(), ...currentGames.keys()].filter((key) =>
        key.endsWith(`|${position}`),
      ),
    );
    const priorLeagueAverage = average(
      [...priorGames.entries()]
        .filter(([key]) => key.endsWith(`|${position}`))
        .flatMap(([, games]) => [...games.values()]),
    );
    for (const key of keys) {
      const prior =
        average([...(priorGames.get(key)?.values() ?? [])]) ??
        priorLeagueAverage;
      const current = average([
        ...(currentGames.get(key)?.values() ?? []),
      ]);
      const value =
        prior === null
          ? current
          : current === null
            ? prior
            : prior * weights.historical + current * weights.current;
      if (value !== null) result.set(key, value);
    }
  }
  return result;
}

const opponentRankByPosition = calculateOpponentRanks(
  historical,
  positionByPlayer,
  season,
  week,
  historicalTeams,
);
const opponentFpAllowedByPosition = positionFantasyPointsAllowed();

function upcomingOpponentTeam(team: string) {
  const game = gameByTeam.get(team);
  if (!game) return null;
  return game.home_team === team ? game.away_team : game.home_team;
}

function opponentRank(team: string, position: Position) {
  const opponentTeam = upcomingOpponentTeam(team);
  if (!opponentTeam) return null;
  return (
    opponentRankByPosition.get(
      `${canonicalTeamId(opponentTeam)}|${position}`,
    ) ?? null
  );
}

function opponentPositionFpAllowed(team: string, position: Position) {
  const opponentTeam = upcomingOpponentTeam(team);
  if (!opponentTeam) return null;
  return (
    opponentFpAllowedByPosition.get(
      `${canonicalTeamId(opponentTeam)}|${position}`,
    ) ?? null
  );
}

function matchupMultiplier(rank: number | null) {
  return rank === null ? 1 : 1 + ((rank - 16.5) / 15.5) * 0.12;
}

function consistencyScore(values: number[]) {
  if (values.length < 2) return 0.5;
  const mean = average(values);
  if (mean === null || mean <= 0) return 0.5;
  const variance =
    values.reduce((total, value) => total + (value - mean) ** 2, 0) /
    values.length;
  return Math.min(1, Math.max(0, 1 - Math.sqrt(variance) / mean));
}

function opportunity(position: Position, stats: Record<string, unknown>) {
  const passing = Number(stats.passing_attempts);
  const rushing = Number(stats.rushing_attempts);
  const targets = Number(stats.targets);
  if (position === 'QB') return Number.isFinite(passing) ? passing + (Number.isFinite(rushing) ? rushing * 2 : 0) : null;
  if (position === 'RB')
    return Number.isFinite(rushing) || Number.isFinite(targets)
      ? (Number.isFinite(rushing) ? rushing : 0) +
          (Number.isFinite(targets) ? targets * 1.5 : 0)
      : null;
  if (position === 'WR' || position === 'TE')
    return Number.isFinite(targets) ? targets : null;
  return null;
}

const identityGroups = new Map<string, PlayerRow[]>();
for (const player of (playersResult.data ?? []) as PlayerRow[]) {
  const team = canonicalTeamId(player.team_id);
  if (!eligibleTeams.has(team)) continue;
  const id = playerIdentity(player.team_id, player.position, player.name);
  const rows = identityGroups.get(id) ?? [];
  rows.push(player);
  identityGroups.set(id, rows);
}

type PricedPlayer = {
  player: PlayerRow;
  game: ScheduleRow;
  salary: number;
  expected: number;
  salaryAudit: Record<string, unknown>;
  projectionPpg: number | null;
  historicalPpg: number | null;
  previousSeasonAverage: number | null;
  previousSeasonTotalPoints: number;
  previousSeasonGamesPlayed: number;
  previousSeasonConfidence: number;
  currentSeasonAverage: number | null;
  earlierCurrentSeasonAverage: number | null;
  earlierCurrentSeasonGames: number;
  mostRecentGame: number | null;
  recentLast2Average: number | null;
  recentLast3Average: number | null;
  recentLast4Average: number | null;
  consistencyScore: number;
  gamesPlayed: number;
  matchupMultiplier: number;
  opponentRank: number | null;
  opponentPositionFpAllowed: number | null;
  roleMultiplier: number;
  projectionSources: string[];
  availability: AvailabilityStatus;
  available: boolean;
};
type Candidate = {
  player: PlayerRow;
  game: ScheduleRow;
  projectionPpg: number | null;
  previousSeasonAverage: number | null;
  previousSeasonTotalPoints: number;
  previousSeasonGamesPlayed: number;
  previousSeasonConfidence: number;
  currentSeasonAverage: number | null;
  earlierCurrentSeasonAverage: number | null;
  earlierCurrentSeasonGames: number;
  recentFantasyPoints: number[];
  mostRecentGame: number | null;
  recentLast2Average: number | null;
  recentLast3Average: number | null;
  recentLast4Average: number | null;
  consistencyScore: number;
  gamesPlayed: number;
  projectionSources: string[];
  availability: AvailabilityStatus;
  available: boolean;
  matchupMultiplier: number;
  opponentRank: number | null;
  opponentPositionFpAllowed: number | null;
  roleMultiplier: number;
};
const workload = new Map<string, { usage: number | null; exits: Set<number> }>();
const candidates: Candidate[] = [];
let skippedUnmapped = 0;
for (const group of identityGroups.values()) {
  const player = group.find(
    (item) => item.provider === 'espn' && Boolean(item.provider_id),
  );
  if (!player) {
    skippedUnmapped += 1;
    continue;
  }
  const team = canonicalTeamId(player.team_id);
  const game = gameByTeam.get(team);
  if (!game) continue;
  const projectionRows = group.flatMap(
    (item) => projectionsByPlayer.get(item.id) ?? [],
  );
  const projectionPpg = median(
    projectionRows
      .map((row) =>
        projectionPerGame({
          projectionType: row.projection_type,
          projectedFantasyPoints: row.projected_fantasy_points,
          projectedPpg: row.projected_ppg,
        }),
      )
      .filter((value): value is number => value !== null),
  );
  const playerHistory = group.flatMap(
    (item) => historyByPlayer.get(item.id) ?? [],
  );
  const pointRows =
    player.position === 'DST'
      ? (historyByTeam.get(team) ?? [])
      : playerHistory;
  const points = pointRows.map((row) => Number(row.fantasy_points));
  const validPoints = points.filter(Number.isFinite);
  const currentRows = pointRows.filter(
    (row) => row.season === season && row.week < week,
  ).sort((a, b) => a.week - b.week);
  const currentPoints = currentRows
    .map((row) => Number(row.fantasy_points))
    .filter(Number.isFinite);
  const previousSeasonPoints = pointRows
    .filter((row) => row.season === season - 1)
    .map((row) => Number(row.fantasy_points))
    .filter(Number.isFinite);
  const previousSeasonTotalPoints = previousSeasonPoints.reduce(
    (total, points) => total + points,
    0,
  );
  const previousSeasonGamesPlayed = previousSeasonPoints.length;
  const previousSeasonAverage = average(previousSeasonPoints);
  const previousSeasonConfidence = Math.min(1, previousSeasonGamesPlayed / 8);
  const currentSeasonAverage = average(currentPoints);
  const recentFantasyPoints = currentPoints.slice(-4);
  const earlierCurrentSeasonPoints = currentPoints.slice(0, -4).slice(-10);
  const earlierCurrentSeasonAverage = average(earlierCurrentSeasonPoints);
  const mostRecentGame = currentPoints[currentPoints.length - 1] ?? null;
  const recentLast2Average = average(currentPoints.slice(-2));
  const recentLast3Average = average(currentPoints.slice(-3));
  const recentLast4Average = average(currentPoints.slice(-4));
  const consistency = consistencyScore(
    currentPoints.length >= 2 ? currentPoints : previousSeasonPoints,
  );
  const availability = latestAvailability.get(player.id);
  const exits = new Set(currentRows.filter(row => {
    const stats: Record<string, unknown> = row.stats ?? {};
    return stats.left_game_injured === true || stats.injury_exit === true;
  }).map(row => row.week));
  const usage = average(currentRows.filter(row => !exits.has(row.week)).slice(-4)
    .map(row => opportunity(player.position, row.stats ?? {}))
    .filter((n): n is number => n !== null));
  workload.set(player.id, { usage, exits });
  const currentUsage = average(
    currentRows
      .map((row) => opportunity(player.position, row.stats ?? {}))
      .filter((value): value is number => value !== null),
  );
  const previousUsage = average(
    pointRows
      .filter((row) => row.season === season - 1)
      .map((row) => opportunity(player.position, row.stats ?? {}))
      .filter((value): value is number => value !== null),
  );
  const usageRole =
    player.position === 'DST' || player.position === 'QB'
      ? 1
      : currentUsage !== null && previousUsage !== null && previousUsage > 0
        ? Math.min(1.15, Math.max(0.8, currentUsage / previousUsage))
        : currentRows.length > 0 && currentUsage === null
          ? 0.85
          : !currentRows.length && validPoints.length
            ? 0.95
            : 1;
  const availabilityRole =
    availability?.status === 'doubtful'
      ? 0.75
      : availability?.status === 'questionable'
        ? 0.95
        : availability?.available_for_game === false
          ? 0
          : 1;
  const roleMultiplier = usageRole * availabilityRole;
  const rank = opponentRank(team, player.position);
  candidates.push({
    player: { ...player, team_id: team },
    game,
    projectionPpg:
      projectionPpg === null ? null : Math.round(projectionPpg * 100) / 100,
    previousSeasonAverage,
    previousSeasonTotalPoints,
    previousSeasonGamesPlayed,
    previousSeasonConfidence,
    currentSeasonAverage,
    earlierCurrentSeasonAverage,
    earlierCurrentSeasonGames: earlierCurrentSeasonPoints.length,
    recentFantasyPoints,
    mostRecentGame,
    recentLast2Average,
    recentLast3Average,
    recentLast4Average,
    consistencyScore: consistency,
    gamesPlayed: currentPoints.length,
    projectionSources: [
      ...new Set(projectionRows.map((row) => row.provider_id)),
    ],
    availability: availability?.status ?? (player.active ? 'active' : 'out'),
    available: availability?.available_for_game ?? player.active,
    matchupMultiplier: matchupMultiplier(rank),
    opponentRank: rank,
    opponentPositionFpAllowed: opponentPositionFpAllowed(
      team,
      player.position,
    ),
    roleMultiplier,
  });
}

const availableCandidates = candidates.filter((item) => item.available);
const salaryHistory = await loadSalaryHistory(db, season, week, sourceCutoff, allPlayers);
const salaryAvailability = await paged<AvailabilityRow>((from, to) => db
  .from('player_availability_snapshots')
  .select('player_id,status,injury_status,metadata,available_for_game,captured_at')
  .eq('season', season).eq('week', week).lte('captured_at', sourceCutoff)
  .order('captured_at', { ascending: false }).order('player_id')
  .range(from, to));
const qbRoles = await loadSalaryQbRoles({
  season,
  sourceCutoff,
  players: candidates.map((item) => item.player),
  providerTeams: (providerTeamsResult.data ?? []) as ProviderTeamRow[],
  availability: salaryAvailability,
});
const starterByTeam = new Map<string, string>();
for (const candidate of availableCandidates) {
  if (candidate.player.position !== 'QB') continue;
  const score =
    candidate.projectionPpg ??
    candidate.currentSeasonAverage ??
    candidate.previousSeasonAverage ??
    -1;
  const current = starterByTeam.get(candidate.player.team_id);
  const currentCandidate = availableCandidates.find(
    (item) => item.player.id === current,
  );
  const currentScore = currentCandidate
    ? currentCandidate.projectionPpg ??
      currentCandidate.currentSeasonAverage ??
      currentCandidate.previousSeasonAverage ??
      -1
    : -1;
  if (!current || score > currentScore) starterByTeam.set(candidate.player.team_id, candidate.player.id);
}
const priced: PricedPlayer[] = [];
const expectedByPlayer = new Map<string, number>();
for (const candidate of candidates) {
  const roleMultiplier =
    candidate.player.position === 'QB' &&
    starterByTeam.get(candidate.player.team_id) !== candidate.player.id
      ? 0.25
      : candidate.roleMultiplier;
  const expected = expectedPointsV1({
    baseProjection: candidate.projectionPpg,
    previousSeasonAverage: candidate.previousSeasonAverage,
    previousSeasonConfidence: candidate.previousSeasonConfidence,
    currentSeasonAverage: candidate.currentSeasonAverage,
    mostRecentGame: candidate.mostRecentGame,
    recentLast2Average: candidate.recentLast2Average,
    recentLast3Average: candidate.recentLast3Average,
    recentLast4Average: candidate.recentLast4Average,
    consistencyScore: candidate.consistencyScore,
    gamesPlayed: candidate.gamesPlayed,
    matchupMultiplier: candidate.matchupMultiplier,
    roleMultiplier,
    targetWeek: week,
    position: candidate.player.position,
  });
  if (expected !== null && expected >= 0)
    expectedByPlayer.set(candidate.player.id, expected);
}
type PreviousPrice = { player_id: string; salary: number; pricing_detail: unknown };
const previousPrices = new Map<string, PreviousPrice>();
if (week > 1) {
  const prior = await db.from('slates').select('id').eq('season', season)
    .eq('week', week - 1).maybeSingle();
  if (prior.error) throw prior.error;
  if (prior.data) {
    const id = prior.data.id;
    const rows = await paged<PreviousPrice>((from, to) => db.from('weekly_player_salaries')
      .select('player_id,salary,pricing_detail').eq('slate_id', id)
      .order('player_id').range(from, to));
    for (const row of rows) previousPrices.set(row.player_id, row);
  }
}
const salaryInputs = new Map<string, {
  production: ReturnType<typeof salaryV2Production>;
  opponent: ReturnType<typeof salaryV2Opponent>;
  role: SalaryQbRole | null;
  opportunityValue: number;
  workloadValue: number;
  promoted: boolean;
  rawValue: number;
  roleValue: number;
  value: number;
  fallbackReasons: string[];
  diagnostics: typeof salaryHistory.diagnostics;
}>();
for (const candidate of candidates) {
  const position = candidate.player.position;
  const team = candidate.player.team_id;
  const games = position === 'DST'
    ? salaryHistory.teamGames.get(team) ?? []
    : salaryHistory.playerGames.get(playerIdentity(team, position, candidate.player.name)) ?? [];
  const work = workload.get(candidate.player.id);
  const production = salaryV2Production({
    position, targetSeason: season, targetWeek: week,
    previousGames: games.filter((game) => game.season === season - 1),
    currentGames: games.filter((game) => game.season === season && game.week < week && !work?.exits.has(game.week)),
  });
  const opponentTeam = candidate.game.home_team === team
    ? candidate.game.away_team : candidate.game.home_team;
  const samples = salaryHistory.opponentSamples(position, opponentTeam);
  const opponent = salaryV2Opponent({ position, ...samples });
  const role = qbRoles.get(candidate.player.id) ?? null;
  const base = Math.max(0, production.production);
  const promoted = role?.status === 'effective_starter' &&
    role.depthIds.indexOf(role.effectiveStarterId ?? '') > 0;
  // Translate touches and targets to point equivalents, with neutral missing data.
  const rate = { QB: 0.48, RB: 0.8, WR: 1.7, TE: 1.5, DST: 0 }[position];
  const opportunityValue = work?.usage == null || position === 'DST'
    ? base : Math.min(35, work.usage * rate);
  const starter = { QB: 16, RB: 12, WR: 10, TE: 8, DST: 0 }[position];
  const workloadValue = role?.status === 'effective_starter'
    ? Math.max(starter, opportunityValue, base)
    : role?.status === 'verified_backup'
      ? opportunityValue * role.adjustment : opportunityValue;
  const rawValue = position === 'DST' ? base :
    (production.effectiveWeek < 6 ? 0.65 * base :
      0.05 * production.priorAnchorFppg +
      0.35 * (production.recentAdjustedFppg ?? base) +
      0.25 * (production.earlierCurrentFppg ?? base)) +
      0.20 * opportunityValue + 0.15 * workloadValue;
  const roleValue = Math.max(0, promoted ? Math.max(rawValue, starter) : rawValue) *
    (position === 'QB' ? role?.adjustment ?? 1 : 1);
  const value = roleValue * (1 + opponent.opponentAdjustment);
  const fallbackReasons = [
    ...(production.previousSeasonGames === 0 ? ['no_prior_history'] : []),
    ...(production.previousSeasonGames > 0 &&
      production.previousSeasonGames < (position === 'DST' ? 8 : 4)
      ? ['small_prior_sample'] : []),
    ...(position === 'DST' && production.previousSeasonGames === 0
      ? ['no_complete_prior_dst_history'] : []),
    ...(production.currentSeasonGames === 0 ? ['no_current_history'] : []),
    ...(opponent.priorMissing ? ['opponent_prior_missing'] : []),
    ...(opponent.currentMissing ? ['opponent_current_missing'] : []),
    ...(position === 'QB' && (!role || role.status === 'unknown')
      ? ['role_unknown'] : []),
  ];
  const diagnostics = { ...salaryHistory.diagnostics };
  diagnostics.missing_matchup_sample +=
    Number(samples.priorOpponent.length === 0) +
    Number(samples.currentOpponent.length === 0);
  salaryInputs.set(candidate.player.id, {
    opportunityValue, workloadValue, promoted,
    production, opponent, role, rawValue, roleValue, value,
    fallbackReasons, diagnostics,
  });
}
const replacementByPosition = new Map<Position, ReturnType<typeof salaryV2Replacement>>();
for (const position of ['QB', 'RB', 'WR', 'TE', 'DST'] as Position[]) {
  const peerValues = availableCandidates
    .filter((candidate) => candidate.player.position === position)
    .filter((candidate) => salaryInputs.get(candidate.player.id)?.role?.status !== 'verified_backup')
    .map((candidate) => salaryInputs.get(candidate.player.id)?.roleValue)
    .filter((value): value is number => value !== undefined);
  replacementByPosition.set(position, salaryV2Replacement(position, peerValues));
}
for (const candidate of candidates) {
  const roleMultiplier =
    candidate.player.position === 'QB' &&
    starterByTeam.get(candidate.player.team_id) !== candidate.player.id
      ? 0.25
      : candidate.roleMultiplier;
  const expected = expectedByPlayer.get(candidate.player.id);
  if (expected === undefined || expected < 0) continue;
  const input = salaryInputs.get(candidate.player.id)!;
  const replacement = replacementByPosition.get(candidate.player.position)!;
  const salaryDetail = salaryV2Price({
    position: candidate.player.position,
    salaryFantasyValue: input.value,
    replacementLevel: replacement.level,
  });
  const fallbackReasons = [...input.fallbackReasons,
    ...(replacement.source === 'fallback' ? ['replacement_small_pool'] : [])]
    .filter((reason, index, reasons) => reasons.indexOf(reason) === index).sort();
  const p = input.production;
  const o = input.opponent;
  const previous = previousPrices.get(candidate.player.id);
  const detail = typeof previous?.pricing_detail === 'string'
    ? JSON.parse(previous.pricing_detail) : previous?.pricing_detail;
  const oldRole = detail?.salary?.role_status;
  const newRole = input.role?.status;
  const roleChanged = (oldRole === 'effective_starter' && newRole === 'verified_backup') ||
    (newRole === 'effective_starter' && ['verified_backup', 'unavailable'].includes(oldRole)) ||
    (input.promoted && oldRole !== 'effective_starter');
  const finalSalary = previous && previous.salary > 0 && !roleChanged
    ? Math.max(Math.ceil(previous.salary * 85 / 10000) * 100,
        Math.min(Math.floor(previous.salary * 115 / 10000) * 100, salaryDetail.finalSalary))
    : salaryDetail.finalSalary;
  const salaryAudit = {
    previous_salary: previous?.salary ?? null,
    role_change_exemption: roleChanged,
    before_movement_limit: salaryDetail.finalSalary,
    opportunity_value: input.opportunityValue,
    workload_value: input.workloadValue,
    excluded_injury_weeks: [...(workload.get(candidate.player.id)?.exits ?? [])],
    season, week, effective_week: p.effectiveWeek, source_cutoff: sourceCutoff,
    player_id: candidate.player.id, game_id: candidate.game.id,
    opponent_team_id: candidate.game.home_team === candidate.player.team_id
      ? candidate.game.away_team : candidate.game.home_team,
    history_input_hash: salaryHistory.historyInputHash,
    history_diagnostics: input.diagnostics,
    previous_season_fppg: p.previousSeasonFppg,
    previous_season_games: p.previousSeasonGames,
    previous_season_confidence: p.previousSeasonConfidence,
    positional_baseline_fppg: p.positionalBaselineFppg,
    prior_anchor_fppg: p.priorAnchorFppg,
    current_season_games: p.currentSeasonGames,
    current_season_fppg: p.currentSeasonFppg,
    recent_games: p.recentGames,
    recent_raw_fppg: p.recentRawFppg,
    recent_adjusted_fppg: p.recentAdjustedFppg,
    recent_median: p.recentMedian,
    recent_cap_center: p.recentCapCenter,
    recent_upper_cap: p.recentUpperCap,
    earlier_current_games: p.earlierCurrentGames,
    earlier_current_fppg: p.earlierCurrentFppg,
    weights: candidate.player.position === 'DST' ? p.weights :
      p.effectiveWeek >= 6 ? { prior: .05, recent: .35, earlier: .25, opportunity: .2, workload: .15 } :
      { prior: .65 * p.weights.prior, recent: .65 * p.weights.recent,
        earlier: .65 * p.weights.earlier, opportunity: .2, workload: .15 },
    opponent_prior_games: o.opponentPriorGames,
    opponent_current_games: o.opponentCurrentGames,
    opponent_prior_fp_allowed: o.opponentPriorFpAllowed,
    opponent_current_fp_allowed: o.opponentCurrentFpAllowed,
    league_prior_fp_allowed: o.leaguePriorFpAllowed,
    league_current_fp_allowed: o.leagueCurrentFpAllowed,
    opponent_ratio: o.opponentRatio,
    opponent_adjustment: o.opponentAdjustment,
    role_status: input.role?.status ?? (candidate.player.position !== 'DST' ? 'unknown' : 'not_applicable'),
    role_adjustment: input.role?.adjustment ?? 1,
    role_source: input.role?.source ?? null,
    role_captured_at: input.role?.capturedAt ?? null,
    role_depth_ids: input.role?.depthIds ?? [],
    role_effective_starter_id: input.role?.effectiveStarterId ?? null,
    role_nonparticipating_ids: input.role?.nonparticipatingIds ?? [],
    raw_salary_fantasy_value: input.rawValue,
    role_adjusted_fantasy_value: input.roleValue,
    salary_fantasy_value: input.value,
    replacement_peer_count: replacement.peerCount,
    replacement_source: replacement.source,
    replacement_level_fppg: replacement.level,
    value_over_replacement: salaryDetail.valueOverReplacement,
    curve_id: salaryDetail.curveId,
    mapped_salary: salaryDetail.mappedSalary,
    slate_adjustment: salaryDetail.slateAdjustment,
    unrounded_salary: salaryDetail.unroundedSalary,
    final_salary: finalSalary,
    fallback_used: fallbackReasons.length > 0,
    fallback_reasons: fallbackReasons,
  };
  priced.push({
    ...candidate,
    salary: finalSalary,
    expected: Math.round(expected * 100) / 100,
    salaryAudit,
    historicalPpg:
      candidate.currentSeasonAverage ?? candidate.previousSeasonAverage,
    roleMultiplier,
  });
}

const available = priced.filter((item) => item.available);
for (const position of ['QB', 'RB', 'WR', 'TE', 'DST'] as Position[]) {
  const count = available.filter(
    (item) => item.player.position === position,
  ).length;
  if (!count) throw new Error(`No available ${position} players were priced`);
}
const selected = new Set<string>();
function take(position: Position, count: number) {
  const choices = available
    .filter(
      (item) =>
        item.player.position === position && !selected.has(item.player.id),
    )
    .sort((a, b) => a.salary - b.salary)
    .slice(0, count);
  if (choices.length !== count)
    throw new Error(`Not enough ${position} players for a valid lineup`);
  for (const item of choices) selected.add(item.player.id);
  return choices;
}
const cheapest = [
  ...take('QB', 1),
  ...take('RB', 2),
  ...take('WR', 3),
  ...take('TE', 1),
  ...take('DST', 1),
];
const flex = available
  .filter(
    (item) =>
      ['RB', 'WR', 'TE'].includes(item.player.position) &&
      !selected.has(item.player.id),
  )
  .sort((a, b) => a.salary - b.salary)[0];
if (!flex) throw new Error('No FLEX player remains for a valid lineup');
cheapest.push(flex);
const cheapestLineup = cheapest.reduce((sum, item) => sum + item.salary, 0);
if (cheapestLineup > 50000)
  throw new Error(`Cheapest valid lineup costs $${cheapestLineup}`);
const strongestSelected = new Set<string>();
function takeStrongest(position: Position, count: number) {
  const choices = available
    .filter((item) => item.player.position === position &&
      !strongestSelected.has(item.player.id))
    .sort((left, right) =>
      salaryInputs.get(right.player.id)!.value - salaryInputs.get(left.player.id)!.value)
    .slice(0, count);
  for (const item of choices) strongestSelected.add(item.player.id);
  return choices;
}
const strongest = [
  ...takeStrongest('QB', 1), ...takeStrongest('RB', 2),
  ...takeStrongest('WR', 3), ...takeStrongest('TE', 1),
  ...takeStrongest('DST', 1),
];
const strongestFlex = available
  .filter((item) => ['RB', 'WR', 'TE'].includes(item.player.position) &&
    !strongestSelected.has(item.player.id))
  .sort((left, right) =>
    salaryInputs.get(right.player.id)!.value - salaryInputs.get(left.player.id)!.value)[0];
if (strongestFlex) strongest.push(strongestFlex);
const strongestLineup = strongest.reduce((sum, item) => sum + item.salary, 0);

const positionSummary = Object.fromEntries(
  (['QB', 'RB', 'WR', 'TE', 'DST'] as Position[]).map((position) => {
    const rows = priced.filter((item) => item.player.position === position);
    return [
      position,
      {
        players: rows.length,
        available: rows.filter((item) => item.available).length,
        minimum: Math.min(...rows.map((item) => item.salary)),
        maximum: Math.max(...rows.map((item) => item.salary)),
      },
    ];
  }),
);
function pricingDetail(item: PricedPlayer) {
  return {
    model: SALARY_MODEL_VERSION,
    position: item.player.position,
    team_id: item.player.team_id,
    opponent_rank: item.opponentRank,
    projection_ppg: item.projectionPpg,
    expected_fantasy_points: item.expected,
    projection_sources: item.projectionSources,
    projection_confidence: null,
    projection_summary: null,
    historical_ppg: item.historicalPpg,
    base_projection_ppg: item.projectionPpg,
    previous_season_avg: item.previousSeasonAverage,
    previous_season_total_points: item.previousSeasonTotalPoints,
    previous_season_games_played: item.previousSeasonGamesPlayed,
    previous_season_games: item.previousSeasonGamesPlayed,
    previous_season_ppg: item.previousSeasonAverage,
    previous_season_fantasy_ppg: item.previousSeasonAverage,
    previous_season_confidence: item.previousSeasonConfidence,
    earlier_current_season_ppg: item.earlierCurrentSeasonAverage,
    earlier_current_season_games: item.earlierCurrentSeasonGames,
    opponent_position_fp_allowed: item.opponentPositionFpAllowed,
    current_season_avg: item.currentSeasonAverage,
    current_season_average: item.currentSeasonAverage,
    current_season_ppg: item.currentSeasonAverage,
    most_recent_game: item.mostRecentGame,
    recent_last2: item.recentLast2Average,
    recent_last3: item.recentLast3Average,
    recent_last4_avg: item.recentLast4Average,
    recent_last4_average: item.recentLast4Average,
    recent_last4: item.recentLast4Average,
    consistency_score: item.consistencyScore,
    games_played: item.gamesPlayed,
    current_season_games_played: item.gamesPlayed,
    matchup_multiplier: item.matchupMultiplier,
    role_multiplier: item.roleMultiplier,
    final_expected_points: item.expected,
    salary: item.salaryAudit,
  };
}
console.log(
  JSON.stringify(
    {
      mode: publish ? 'publish' : 'dry-run',
      season,
      week,
      games: games.length,
      pricedPlayers: priced.length,
      skippedUnmapped,
      cheapestLineup,
      strongestLineup,
      positions: positionSummary,
    },
    null,
    2,
  ),
);
if (!publish)
  return { published: false, slateId: null, players: priced.length };
if (existingSlateResult.data)
  throw new Error(
    `Week ${week} already has slate ${existingSlateResult.data.id}; salaries are immutable after publication`,
  );

const teams = (teamsResult.data ?? []) as TeamRow[];
const providerTeamRows = (providerTeamsResult.data ?? []) as ProviderTeamRow[];
const providerTeamByCanonical = new Map(
  providerTeamRows.map((row) => [
    canonicalTeamId(row.team_id),
    row.external_id,
  ]),
);
const catalog = {
  season,
  week,
  teams: teams
    .filter((team) => eligibleTeams.has(canonicalTeamId(team.id)))
    .filter((team) => team.id !== 'WSH')
    .map((team) => ({
      id: canonicalTeamId(team.id),
      name: team.name,
      abbreviation: canonicalTeamId(team.abbreviation ?? team.id),
      provider: 'espn',
      provider_id: providerTeamByCanonical.get(canonicalTeamId(team.id)),
    })),
  players: priced.map((item) => ({
    id: item.player.id,
    provider: 'espn',
    provider_id: item.player.provider_id ?? undefined,
    name: item.player.name,
    position: item.player.position,
    team_id: item.player.team_id,
    injury_status: item.player.injury_status ?? undefined,
    jersey_number: item.player.jersey_number ?? undefined,
    active: item.player.active,
    availability_status: item.availability,
    available_for_game: item.available,
  })),
  games: games.map((game) => ({
    id: game.id,
    provider: 'espn',
    provider_id: game.provider_id ?? undefined,
    schedule_game_id: game.id,
    home_team: game.home_team,
    away_team: game.away_team,
    kickoff: game.kickoff,
  })),
  salaries: priced.map((item) => ({
    player_id: item.player.id,
    game_id: item.game.id,
    salary: item.salary,
    source: SALARY_MODEL_VERSION,
  })),
};
const { data: slateId, error: publishError } = await db.rpc('import_slate', {
  catalog,
});
if (publishError) throw publishError;

for (let index = 0; index < priced.length; index += 200) {
  const rows = priced.slice(index, index + 200).map((item) => ({
    slate_id: slateId,
    player_id: item.player.id,
    game_id: item.game.id,
    salary: item.salary,
    source: SALARY_MODEL_VERSION,
    expected_fantasy_points: item.expected,
    pricing_detail: pricingDetail(item),
  }));
  const { error } = await db
    .from('weekly_player_salaries')
    .upsert(rows, { onConflict: 'slate_id,player_id' });
  if (error) throw error;
}
console.log(`Published slate ${slateId} with ${priced.length} salaries`);
return { published: true, slateId: String(slateId), players: priced.length };
}


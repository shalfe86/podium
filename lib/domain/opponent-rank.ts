import type { Position } from './types';
import { canonicalTeamId } from './salary';

export type OpponentHistoryRow = {
  schedule_game_id: string;
  player_id: string;
  opponent_team_id: string;
  season: number;
  week: number;
  fantasy_points: number | string | null;
};

export type OpponentTeamHistoryRow = {
  schedule_game_id: string;
  team_id: string;
  opponent_team_id: string;
  season: number;
  week: number;
  fantasy_points: number | string | null;
};

/** Rank matchups by points allowed relative to the opponent's normal output. */
export function calculateOpponentRanks(
  rows: readonly OpponentHistoryRow[],
  positions: ReadonlyMap<string, Position>,
  season: number,
  week: number,
  teamRows: readonly OpponentTeamHistoryRow[] = [],
) {
  const gameValues = new Map<string, Map<string, number>>();
  const entityValues = new Map<string, number[]>();
  const leagueValues = new Map<Position, number[]>();
  const currentRows = rows.filter(
    (row) => row.season === season && row.week < week,
  );
  const previousRows = rows.filter((row) => row.season === season - 1);
  const playerBaseline = baselineByEntity(
    previousRows,
    currentRows,
    (row) => row.player_id,
  );
  for (const row of currentRows) {
    const position = positions.get(row.player_id);
    const points = Number(row.fantasy_points);
    if (!position || position === 'DST' || !Number.isFinite(points)) continue;
    const league = leagueValues.get(position) ?? [];
    league.push(points);
    leagueValues.set(position, league);
  }
  for (const row of currentRows) {
    const position = positions.get(row.player_id);
    const points = Number(row.fantasy_points);
    if (!position || position === 'DST' || !Number.isFinite(points)) continue;
    const expected =
      playerBaseline.get(row.player_id) ??
      average(leagueValues.get(position) ?? []) ??
      points;
    addResidual(
      gameValues,
      entityValues,
      `${canonicalTeamId(row.opponent_team_id)}|${position}`,
      row.schedule_game_id,
      points - expected,
    );
  }

  const currentTeamRows = teamRows.filter(
    (row) => row.season === season && row.week < week,
  );
  const previousTeamRows = teamRows.filter((row) => row.season === season - 1);
  const teamBaseline = baselineByEntity(
    previousTeamRows,
    currentTeamRows,
    (row) => canonicalTeamId(row.team_id),
  );
  const dstAverage = average(
    currentTeamRows
      .map((row) => Number(row.fantasy_points))
      .filter(Number.isFinite),
  );
  for (const row of currentTeamRows) {
    const points = Number(row.fantasy_points);
    if (!Number.isFinite(points)) continue;
    const expected =
      teamBaseline.get(canonicalTeamId(row.team_id)) ?? dstAverage ?? points;
    addResidual(
      gameValues,
      entityValues,
      `${canonicalTeamId(row.opponent_team_id)}|DST`,
      row.schedule_game_id,
      points - expected,
    );
  }

  const ranks = new Map<string, number>();
  for (const position of ['QB', 'RB', 'WR', 'TE', 'DST'] as Position[]) {
    const entries = [...entityValues.entries()]
      .filter(([key]) => key.endsWith(`|${position}`))
      .map(([key, values]) => ({
        key,
        score: shrink(
          average(values)!,
          gameValues.get(key)?.size ?? 0,
          week,
        ),
      }))
      .sort((a, b) => a.score - b.score || a.key.localeCompare(b.key));
    entries.forEach((entry, index) => ranks.set(entry.key, index + 1));
  }
  return ranks;
}

function baselineByEntity<T extends { fantasy_points: number | string | null }>(
  previous: readonly T[],
  current: readonly T[],
  keyOf: (row: T) => string,
) {
  const prior = new Map<string, number[]>();
  const recent = new Map<string, number[]>();
  for (const row of previous) addValue(prior, keyOf(row), row.fantasy_points);
  for (const row of current) addValue(recent, keyOf(row), row.fantasy_points);
  const result = new Map<string, number>();
  for (const key of new Set([...prior.keys(), ...recent.keys()])) {
    const priorAverage = average(prior.get(key) ?? []);
    const recentAverage = average(recent.get(key) ?? []);
    if (priorAverage !== null) result.set(key, priorAverage);
    else if (recentAverage !== null) result.set(key, recentAverage);
  }
  return result;
}

function addValue(
  map: Map<string, number[]>,
  key: string,
  value: number | string | null,
) {
  const points = Number(value);
  if (!Number.isFinite(points)) return;
  const values = map.get(key) ?? [];
  values.push(points);
  map.set(key, values);
}

function addResidual(
  games: Map<string, Map<string, number>>,
  entities: Map<string, number[]>,
  key: string,
  game: string,
  value: number,
) {
  const gameMap = games.get(key) ?? new Map<string, number>();
  gameMap.set(game, (gameMap.get(game) ?? 0) + value);
  games.set(key, gameMap);
  const values = entities.get(key) ?? [];
  values.push(value);
  entities.set(key, values);
}

function shrink(value: number, games: number, week: number) {
  const priorStrength = week <= 2 ? 2 : week === 3 ? 1.22 : week === 4 ? 0.67 : 0.35;
  return (games * value) / (games + priorStrength);
}

function average(values: readonly number[]) {
  return values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : null;
}

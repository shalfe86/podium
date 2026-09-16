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

/** Rank matchups using prior-year strength plus opponent-adjusted current play. */
export function calculateOpponentRanks(
  rows: readonly OpponentHistoryRow[],
  positions: ReadonlyMap<string, Position>,
  season: number,
  week: number,
  teamRows: readonly OpponentTeamHistoryRow[] = [],
) {
  const previousRows = rows.filter((row) => row.season === season - 1);
  const currentRows = rows.filter(
    (row) => row.season === season && row.week < week,
  );
  const previousTeamRows = teamRows.filter(
    (row) => row.season === season - 1,
  );
  const currentTeamRows = teamRows.filter(
    (row) => row.season === season && row.week < week,
  );
  const playerBaseline = baselineByEntity(
    previousRows,
    currentRows,
    (row) => row.player_id,
  );
  const dstBaseline = baselineByEntity(
    previousTeamRows,
    currentTeamRows,
    (row) => canonicalTeamId(row.team_id),
  );
  const priorGames = new Map<string, Map<string, number>>();
  const currentGames = new Map<string, Map<string, number>>();
  const expectedGames = new Map<string, Map<string, number>>();
  const playerLeagueValues = new Map<Position, number[]>();

  for (const row of [...previousRows, ...currentRows]) {
    const position = positions.get(row.player_id);
    const points = number(row.fantasy_points);
    if (!position || position === 'DST' || points === null) continue;
    const values = playerLeagueValues.get(position) ?? [];
    values.push(points);
    playerLeagueValues.set(position, values);
  }
  for (const row of previousRows) {
    const position = positions.get(row.player_id);
    const points = number(row.fantasy_points);
    if (!position || position === 'DST' || points === null) continue;
    addGameValue(
      priorGames,
      `${canonicalTeamId(row.opponent_team_id)}|${position}`,
      row.schedule_game_id,
      points,
    );
  }
  for (const row of currentRows) {
    const position = positions.get(row.player_id);
    const points = number(row.fantasy_points);
    if (!position || position === 'DST' || points === null) continue;
    const key = `${canonicalTeamId(row.opponent_team_id)}|${position}`;
    const expected =
      playerBaseline.get(row.player_id) ??
      average(playerLeagueValues.get(position) ?? []) ??
      points;
    addGameValue(currentGames, key, row.schedule_game_id, points);
    addGameValue(expectedGames, key, row.schedule_game_id, expected);
  }

  for (const row of previousTeamRows) {
    const points = number(row.fantasy_points);
    if (points === null) continue;
    addGameValue(
      priorGames,
      `${canonicalTeamId(row.opponent_team_id)}|DST`,
      row.schedule_game_id,
      points,
    );
  }
  const dstLeagueAverage = average(
    [...previousTeamRows, ...currentTeamRows]
      .map((row) => number(row.fantasy_points))
      .filter((value): value is number => value !== null),
  );
  for (const row of currentTeamRows) {
    const points = number(row.fantasy_points);
    if (points === null) continue;
    const key = `${canonicalTeamId(row.opponent_team_id)}|DST`;
    const expected =
      dstBaseline.get(canonicalTeamId(row.team_id)) ??
      dstLeagueAverage ??
      points;
    addGameValue(currentGames, key, row.schedule_game_id, points);
    addGameValue(expectedGames, key, row.schedule_game_id, expected);
  }

  const ranks = new Map<string, number>();
  const weights = seasonWeights(week);
  for (const position of ['QB', 'RB', 'WR', 'TE', 'DST'] as Position[]) {
    const keys = new Set(
      [...priorGames.keys(), ...currentGames.keys()].filter((key) =>
        key.endsWith(`|${position}`),
      ),
    );
    const currentLeagueAverage = average(
      [...currentGames.entries()]
        .filter(([key]) => key.endsWith(`|${position}`))
        .flatMap(([, games]) => [...games.values()]),
    );
    const previousLeagueAverage = average(
      [...priorGames.entries()]
        .filter(([key]) => key.endsWith(`|${position}`))
        .flatMap(([, games]) => [...games.values()]),
    );
    const entries = [...keys]
      .map((key) => {
        const prior = average([...(priorGames.get(key)?.values() ?? [])]);
        const actual = currentGames.get(key);
        const expected = expectedGames.get(key);
        const adjustedValues = actual
          ? [...actual.entries()].map(([game, points]) =>
              (currentLeagueAverage ?? points) -
              ((expected?.get(game) ?? points) - points),
            )
          : [];
        const adjustedCurrent = average(adjustedValues);
        const stableCurrent =
          adjustedCurrent === null
            ? null
            : shrinkToLeague(
                adjustedCurrent,
                actual?.size ?? 0,
                currentLeagueAverage ?? adjustedCurrent,
              );
        return {
          key,
          score: blend(
            prior ?? previousLeagueAverage,
            stableCurrent,
            weights.historical,
            weights.current,
          ),
        };
      })
      .filter(
        (entry): entry is { key: string; score: number } =>
          entry.score !== null,
      )
      .sort((a, b) => a.score - b.score || a.key.localeCompare(b.key));
    entries.forEach((entry, index) => ranks.set(entry.key, index + 1));
  }
  return ranks;
}

function seasonWeights(week: number) {
  if (week <= 2) return { historical: 0.7, current: 0.3 };
  if (week === 3) return { historical: 0.55, current: 0.45 };
  if (week === 4) return { historical: 0.4, current: 0.6 };
  if (week <= 6) return { historical: 0.25, current: 0.75 };
  return { historical: 0.1, current: 0.9 };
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
  const points = number(value);
  if (points === null) return;
  const values = map.get(key) ?? [];
  values.push(points);
  map.set(key, values);
}

function addGameValue(
  map: Map<string, Map<string, number>>,
  key: string,
  game: string,
  value: number,
) {
  const games = map.get(key) ?? new Map<string, number>();
  games.set(game, (games.get(game) ?? 0) + value);
  map.set(key, games);
}

function shrinkToLeague(value: number, games: number, league: number) {
  const leagueGames = 3;
  return (games * value + leagueGames * league) / (games + leagueGames);
}

function blend(
  historical: number | null,
  current: number | null,
  historicalWeight: number,
  currentWeight: number,
) {
  if (historical === null) return current;
  if (current === null) return historical;
  return historical * historicalWeight + current * currentWeight;
}

function number(value: number | string | null) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function average(values: readonly number[]) {
  return values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : null;
}

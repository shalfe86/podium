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

/** Rank matchups by fantasy points allowed per game. */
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
  const priorGames = new Map<string, Map<string, number>>();
  const currentGames = new Map<string, Map<string, number>>();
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
    addGameValue(currentGames, key, row.schedule_game_id, points);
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
  for (const row of currentTeamRows) {
    const points = number(row.fantasy_points);
    if (points === null) continue;
    const key = `${canonicalTeamId(row.opponent_team_id)}|DST`;
    addGameValue(currentGames, key, row.schedule_game_id, points);
  }

  const ranks = new Map<string, number>();
  const weights = seasonWeights(week);
  for (const position of ['QB', 'RB', 'WR', 'TE', 'DST'] as Position[]) {
    const keys = new Set(
      [...priorGames.keys(), ...currentGames.keys()].filter((key) =>
        key.endsWith(`|${position}`),
      ),
    );
    const previousLeagueAverage = average(
      [...priorGames.entries()]
        .filter(([key]) => key.endsWith(`|${position}`))
        .flatMap(([, games]) => [...games.values()]),
    );
    const entries = [...keys]
      .map((key) => {
        const prior = average([...(priorGames.get(key)?.values() ?? [])]);
        const current = average([
          ...(currentGames.get(key)?.values() ?? []),
        ]);
        return {
          key,
          score: blend(
            prior ?? previousLeagueAverage,
            current,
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
  if (week <= 2) return { historical: 0.4, current: 0.6 };
  if (week === 3) return { historical: 0.3, current: 0.7 };
  if (week === 4) return { historical: 0.2, current: 0.8 };
  return { historical: 0.1, current: 0.9 };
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

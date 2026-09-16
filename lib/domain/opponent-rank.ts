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

export function calculateOpponentRanks(
  rows: readonly OpponentHistoryRow[],
  positions: ReadonlyMap<string, Position>,
  season: number,
  week: number,
  teamRows: readonly OpponentTeamHistoryRow[] = [],
) {
  const byPosition = new Map<string, Map<string, number>>();
  const leagueByPosition = new Map<Position, Map<string, number>>();
  for (const row of rows) {
    if (row.season !== season || row.week >= week) continue;
    const position = positions.get(row.player_id);
    const points = Number(row.fantasy_points);
    if (!position || position === 'DST' || !Number.isFinite(points)) continue;
    const defense = canonicalTeamId(row.opponent_team_id);
    const key = `${defense}|${position}`;
    const defenseGames = byPosition.get(key) ?? new Map<string, number>();
    defenseGames.set(
      row.schedule_game_id,
      (defenseGames.get(row.schedule_game_id) ?? 0) + points,
    );
    byPosition.set(key, defenseGames);
    const leagueGames = leagueByPosition.get(position) ?? new Map<string, number>();
    leagueGames.set(
      row.schedule_game_id,
      (leagueGames.get(row.schedule_game_id) ?? 0) + points,
    );
    leagueByPosition.set(position, leagueGames);
  }
  for (const row of teamRows) {
    if (row.season !== season || row.week >= week) continue;
    const points = Number(row.fantasy_points);
    if (!Number.isFinite(points)) continue;
    const offense = canonicalTeamId(row.opponent_team_id);
    const key = `${offense}|DST`;
    const defenseGames = byPosition.get(key) ?? new Map<string, number>();
    defenseGames.set(
      row.schedule_game_id,
      (defenseGames.get(row.schedule_game_id) ?? 0) + points,
    );
    byPosition.set(key, defenseGames);
    const leagueGames = leagueByPosition.get('DST') ?? new Map<string, number>();
    leagueGames.set(
      row.schedule_game_id,
      (leagueGames.get(row.schedule_game_id) ?? 0) + points,
    );
    leagueByPosition.set('DST', leagueGames);
  }
  const ranks = new Map<string, number>();
  for (const position of ['QB', 'RB', 'WR', 'TE', 'DST'] as Position[]) {
    const leagueGames = leagueByPosition.get(position);
    if (!leagueGames?.size) continue;
    const leagueAverage = average([...leagueGames.values()]);
    if (leagueAverage === null) continue;
    const scores = [...byPosition.entries()]
      .filter(([key]) => key.endsWith(`|${position}`))
      .map(([key, games]) => {
        const sampleAverage = average([...games.values()]);
        if (sampleAverage === null) return null;
        return {
          defense: key.slice(0, key.indexOf('|')),
          score:
            (games.size * sampleAverage + 4 * leagueAverage) /
            (games.size + 4),
        };
      })
      .filter(
        (entry): entry is { defense: string; score: number } =>
          entry !== null,
      )
      .sort((a, b) => a.score - b.score || a.defense.localeCompare(b.defense));
    scores.forEach((entry, index) =>
      ranks.set(`${entry.defense}|${position}`, index + 1),
    );
  }
  return ranks;
}

function average(values: readonly number[]) {
  return values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : null;
}

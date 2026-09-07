import { DEFAULT_RULES, fantasyScore } from '../domain/scoring';
import type { Game, Position, Stats } from '../domain/types';
import type { PlayerStatsUpdate } from '../providers/sports-data';

export interface CurrentPlayerState {
  game_id: string;
  player_id: string;
  stats: Stats;
  fantasy_points: number | string;
}

export interface ScoredPlayerUpdate extends PlayerStatsUpdate {
  fantasyPoints: number;
}

export interface CurrentGameState {
  id: string;
  status: Game['status'];
  clock: string | null;
  home_score: number;
  away_score: number;
}

function statsEqual(left: Stats, right: Stats) {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    const stat = key as keyof Stats;
    if (left[stat] !== right[stat]) return false;
  }
  return true;
}

export function mergeStats(previous: Stats | undefined, incoming: Stats) {
  const merged: Stats = { ...previous };
  for (const [key, value] of Object.entries(incoming))
    if (value !== undefined) merged[key as keyof Stats] = value;
  return merged;
}

export function preparePlayerChanges(
  incoming: PlayerStatsUpdate[],
  current: CurrentPlayerState[],
  positions: Map<string, Position>,
  storedRules: Partial<typeof DEFAULT_RULES> = {},
): ScoredPlayerUpdate[] {
  const currentByPlayerGame = new Map(
    current.map((row) => [`${row.game_id}:${row.player_id}`, row]),
  );
  const rules = { ...DEFAULT_RULES, ...storedRules };
  return incoming.flatMap((update): ScoredPlayerUpdate[] => {
    const position = positions.get(update.playerId);
    if (!position) throw new Error(`Unknown Podium player ${update.playerId}`);
    const previous = currentByPlayerGame.get(
      `${update.gameId}:${update.playerId}`,
    );
    const stats = mergeStats(previous?.stats, update.stats);
    if (previous && statsEqual(previous.stats, stats)) return [];
    return [
      {
        ...update,
        stats,
        fantasyPoints: fantasyScore(stats, position === 'DST', rules),
      },
    ];
  });
}

export function prepareGameChanges(
  incoming: Game[],
  current: CurrentGameState[],
) {
  const currentById = new Map(current.map((game) => [game.id, game]));
  return incoming.filter((game) => {
    const previous = currentById.get(game.id);
    return (
      !previous ||
      previous.status !== game.status ||
      (previous.clock ?? '') !== game.clock ||
      previous.home_score !== game.homeScore ||
      previous.away_score !== game.awayScore
    );
  });
}

import type { ContestResponse } from '../../contracts/contest';
import type {
  ContestAvailabilityState, ContestLiveState, ContestReadScope, ContestStableData,
} from '../../contracts/contest-read-models';

/** A response belongs to a request only when its league/slate and known viewer agree. */
export function matchesContestScope(
  context: ContestReadScope,
  requested: Pick<ContestReadScope, 'leagueId' | 'slateId'> & Partial<Pick<ContestReadScope, 'userId'>>,
): boolean {
  return context.leagueId === requested.leagueId && context.slateId === requested.slateId &&
    (requested.userId === undefined || context.userId === requested.userId);
}

/** A partially refreshed read set can compose only once all required game state exists. */
export function canComposeContestResponse(
  stable: ContestStableData,
  live: ContestLiveState,
  availability: ContestAvailabilityState,
): boolean {
  if (!matchesContestScope(live.context, stable.context) ||
      !matchesContestScope(availability.context, stable.context)) return false;
  const liveGameIds = new Set(live.games.map(game => game.gameId));
  return stable.games.every(game => liveGameIds.has(game.gameId));
}

/** Temporary canonical composition for existing UI consumers. No rule or metric is recomputed. */
export function composeContestResponse(
  stable: ContestStableData,
  live: ContestLiveState,
  availability: ContestAvailabilityState,
): ContestResponse {
  if (!matchesContestScope(live.context, stable.context) ||
      !matchesContestScope(availability.context, stable.context)) {
    throw new Error('Contest read scopes do not match');
  }
  const observations = new Map(availability.players.map(row => [row.playerId, row.currentAvailability]));
  const gameState = new Map(live.games.map(game => [game.gameId, game]));
  return {
    context: { ...stable.context },
    players: stable.players.map(player => ({
      ...player,
      currentAvailability: observations.get(player.playerId) ?? null,
    })),
    games: stable.games.map(game => {
      const current = gameState.get(game.gameId);
      if (!current) throw new Error('Contest live game state is incomplete');
      return { ...game, ...current };
    }),
    lineups: live.lineups,
    results: live.results,
    distribution: live.distribution,
    scores: live.scores,
    events: live.events,
    availability: stable.eligibility,
    ...(live.championshipSprint ? { championshipSprint: live.championshipSprint } : {}),
  };
}

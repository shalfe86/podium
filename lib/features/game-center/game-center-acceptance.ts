import type { GameCenterResponse } from '../../contracts/game-center';

/** Request generations reject late requests; observation time also rejects older archive fallback. */
export function acceptsGameCenterSnapshot(
  previous: GameCenterResponse | null,
  incoming: GameCenterResponse,
  scheduleGameId: string,
): boolean {
  if (incoming.game?.scheduleGameId !== scheduleGameId) return false;
  if (!previous || previous.game.scheduleGameId !== scheduleGameId) return true;
  if (
    previous.freshness !== 'unavailable' &&
    incoming.freshness === 'unavailable'
  )
    return false;
  const before = previous.game.observedAt
    ? Date.parse(previous.game.observedAt)
    : NaN;
  const after = incoming.game.observedAt
    ? Date.parse(incoming.game.observedAt)
    : NaN;
  if (Number.isFinite(before) && (!Number.isFinite(after) || after < before))
    return false;
  if (previous.game.status === 'final' && incoming.game.status !== 'final')
    return false;
  return true;
}

import type { GameDayViewModel } from './game-day-view-model';

/** Same slate lock_at boundary as lineup context; observed live state wins. */
export function showPregameSubmissionStatus(
  model: GameDayViewModel,
  nowMs: number,
) {
  const kickoff = Date.parse(model.context.firstKickoff ?? '');
  return (
    !model.historical &&
    model.phase === 'upcoming' &&
    model.context.status === 'upcoming' &&
    Number.isFinite(kickoff) &&
    nowMs < kickoff &&
    model.games.every((game) => game.status === 'upcoming')
  );
}

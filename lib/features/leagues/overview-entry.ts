import type { ContestResult } from '../../contracts/contest';
import { gameHasStarted, ROSTER } from '../../domain/scoring';
import type { LineupViewModel } from '../lineup/lineup-view-model';

/** Presentation summary of the viewer's saved entry, never an editable draft. */
export interface OverviewEntrySummary {
  submitted: boolean;
  filledSlots: number;
  rosterSize: number;
  salary: number;
  lockedPlayers: number;
  editability: 'editable' | 'partial' | 'locked' | null;
  result: {
    rank: number;
    score: number;
    points: number;
    provisional: boolean;
    tied: boolean;
  } | null;
}

/** Reuse the Builder's gameHasStarted policy; no new locking or salary rule.
 * Salary is the existing ConnectedLeague display total, not a recalculation.
 * Unknown game data leaves the editability display unspecified.
 */
export function summarizeOverviewEntry(
  model: LineupViewModel | null,
  salary: number,
  result: ContestResult | undefined,
  nowMs: number,
): OverviewEntrySummary | null {
  if (!model) return null;
  const startedGames = new Set(
    model.games
      .filter((game) => gameHasStarted(game, nowMs))
      .map((game) => game.id),
  );
  const lockedPlayerIds = new Set(
    model.players
      .filter((player) => {
        const game = model.games.find((item) => item.id === player.gameId);
        return !game || startedGames.has(game.id);
      })
      .map((player) => player.id),
  );
  const lockedPlayers = model.roster.playerIds.filter(
    (id) => id && lockedPlayerIds.has(id),
  ).length;
  const fullyLocked =
    model.context.phase === 'final' ||
    model.games.every((game) => startedGames.has(game.id));
  return {
    submitted: model.roster.submitted,
    filledSlots: model.roster.playerIds.filter((id) => id && id !== 'hidden')
      .length,
    rosterSize: ROSTER.length,
    salary,
    lockedPlayers,
    editability: !model.games.length
      ? null
      : fullyLocked
        ? 'locked'
        : lockedPlayers
          ? 'partial'
          : 'editable',
    result: result
      ? {
          rank: result.finish,
          score: Number(result.fantasyScore),
          points: result.leaguePoints,
          provisional: result.provisional,
          tied: result.tied,
        }
      : null,
  };
}

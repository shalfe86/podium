import type { NumericValue } from '../../contracts/contest';
import type { Game, Player } from '../../domain/types';

/** Facts used by Lineup, not a new period/phase resolver. */
export interface LineupContext {
  leagueName: string;
  week: number;
  season: number;
  phase: 'upcoming' | 'live' | 'final';
}

/** Display availability fields remain separate from `available`, the existing
 * catalog-active/frozen-contest-eligibility input to editing rules.
 * Preserve nullable projection transport values without putting NaN in the DTO.
 */
export interface LineupPlayerSummary extends Omit<Player, 'average'> {
  expectedFantasyPoints: NumericValue | null;
}

/** Feature-owned, serializable facts. Drafts, clock ticks, filters, selected
 * players, feedback and mutation callbacks belong to the client, not this model.
 */
export interface LineupViewModel {
  context: LineupContext;
  roster: {
    playerIds: string[];
    submitted: boolean;
  };
  players: LineupPlayerSummary[];
  games: Game[];
}

/** Narrow compatibility with existing pure rules and Player Select/Profile
 * widgets. The old missing-projection NaN stays local, outside the DTO.
 */
export function lineupPlayersForEditing(players: LineupPlayerSummary[]): Player[] {
  return players.map(({ expectedFantasyPoints, ...player }) => ({
    ...player,
    average: expectedFantasyPoints == null ? Number.NaN : Number(expectedFantasyPoints),
  }));
}

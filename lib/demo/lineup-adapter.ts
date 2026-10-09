import type { DemoState } from '../domain/types';
import type { LineupViewModel } from '../features/lineup/lineup-view-model';

/** Demo's persisted practice roster is the Builder's baseline. Its local editing
 * draft still belongs to Builder. Production never imports DemoState here.
 */
export function toDemoLineupViewModel(state: DemoState, season: number): LineupViewModel {
  return {
    context: { leagueName: state.leagueName, week: state.week, phase: state.phase, season },
    roster: { playerIds: [...state.draft], submitted: state.saved },
    players: state.players.map(({ average, ...player }) => ({
      ...player,
      expectedFantasyPoints: Number.isNaN(average) ? null : average,
    })),
    games: state.games.map(game => ({ ...game })),
  };
}

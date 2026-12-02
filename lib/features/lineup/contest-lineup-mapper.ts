import type { ContestResponse } from '../../contracts/contest';
import { gameHasStarted, ROSTER } from '../../domain/scoring';
import type { LineupContext, LineupViewModel } from './lineup-view-model';

/** Projects already-safe contest values; no fetching or reveal decisions.
 * Context is the existing league selection, including its current fallbacks.
 */
export function toLineupViewModel(
  contest: ContestResponse,
  context: LineupContext,
): LineupViewModel {
  const games = new Map(contest.games.map(game => [game.gameId, game]));
  const ownLineup = contest.lineups?.find(lineup => lineup.userId === contest.context.userId);
  const savedIds = new Set(ownLineup?.slots.flatMap(slot =>
    slot.visibility === 'visible' ? [slot.playerId] : []) ?? []);
  return {
    context: { ...context },
    roster: {
      // Keep the existing sort-and-map behavior, including sparse slot input.
      playerIds: ownLineup
        ? [...ownLineup.slots].sort((a, b) => a.slot - b.slot)
          .map(slot => slot.visibility === 'visible' ? slot.playerId : 'hidden')
        : ROSTER.map(() => ''),
      submitted: !!ownLineup,
    },
    players: contest.players.map(player => {
      const game = games.get(player.gameId);
      if (!game) throw new Error('Contest player game missing');
      const eligibility = contest.availability?.find(item => item.playerId === player.playerId);
      return {
        id: player.playerId,
        name: player.name,
        position: player.position,
        team: player.team,
        opponent: game.homeTeam === player.team ? game.awayTeam : game.homeTeam,
        opponentRank: player.opponentRank,
        gameId: player.gameId,
        salary: player.salary,
        expectedFantasyPoints: player.expectedFantasyPoints,
        currentSeasonFppg: player.currentSeasonFppg == null ? null : Number(player.currentSeasonFppg),
        projectionConfidence: player.projectionConfidence,
        projectionSummary: player.projectionSummary,
        status: player.currentAvailability?.status ?? eligibility?.status ?? 'active',
        availabilityStatus: player.currentAvailability?.status ?? null,
        availabilityRawStatus: player.currentAvailability?.injuryStatus ?? null,
        availabilityPracticeSquad: player.currentAvailability?.practiceSquad ?? false,
        number: player.jerseyNumber ?? 0,
        ...(player.currentAvailability?.availableForGame === false ? { hideFromPicker: true } : {}),
        available: player.currentAvailability?.availableForGame === undefined
          ? player.active && (eligibility?.availableForGame ?? true)
          : player.currentAvailability.availableForGame ||
            (savedIds.has(player.playerId) && gameHasStarted(game)),
        stats: contest.scores?.find(score => score.playerId === player.playerId)?.stats ?? {},
      };
    }),
    games: contest.games.map(game => ({
      id: game.gameId,
      home: game.homeTeam,
      away: game.awayTeam,
      kickoff: game.kickoff,
      status: game.status,
      clock: game.clock,
      homeScore: game.homeScore,
      awayScore: game.awayScore,
    })),
  };
}

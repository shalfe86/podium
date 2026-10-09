import type { ContestResponse } from '../contracts/contest';

/** Temporary bridge for ConnectedLeague's existing DemoState assembly. Renames only;
 * no scoring, metrics, availability, ranking or reveal decisions belong here.
 * Remove when the production feature consumers use ContestResponse directly.
 */
export function toLegacyContest(contest: ContestResponse) {
  const games = new Map(contest.games.map(game => [game.gameId, game]));
  return {
    userId: contest.context.userId,
    season: contest.context.season,
    pool: contest.players.map(player => {
      const game = games.get(player.gameId);
      // Salary.game_id references the selected game; this is not a reveal fallback.
      if (!game) throw new Error('Contest player game missing');
      return {
        player_id: player.playerId, game_id: player.gameId, salary: player.salary,
        expected_fantasy_points: player.expectedFantasyPoints,
        current_season_fppg: player.currentSeasonFppg,
        opponent_rank: player.opponentRank,
        projection_confidence: player.projectionConfidence,
        projection_summary: player.projectionSummary,
        current_availability: player.currentAvailability === null ? null : {
          status: player.currentAvailability.status,
          injury_status: player.currentAvailability.injuryStatus,
          captured_at: player.currentAvailability.capturedAt,
          practice_squad: player.currentAvailability.practiceSquad,
        },
        nfl_players: {
          name: player.name, position: player.position, team_id: player.team,
          injury_status: player.injuryStatus, jersey_number: player.jerseyNumber, active: player.active,
        },
        games: {
          id: game.gameId, home_team: game.homeTeam, away_team: game.awayTeam,
          kickoff: game.kickoff, status: game.status, clock: game.clock,
          home_score: game.homeScore, away_score: game.awayScore,
        },
      };
    }),
    lineups: contest.lineups === null ? null : contest.lineups.map(lineup => ({
      id: lineup.lineupId, user_id: lineup.userId,
      submitted_at: lineup.submittedAt, locked_at: lineup.lockedAt,
      lineup_players: lineup.slots.map(slot => ({
        slot: slot.slot, player_id: slot.visibility === 'hidden' ? 'hidden' : slot.playerId,
      })),
    })),
    results: contest.results === null ? null : contest.results.map(result => ({
      user_id: result.userId, slate_id: result.slateId, fantasy_score: result.fantasyScore,
      finish: result.finish, league_points: result.leaguePoints,
      provisional: result.provisional, tied: result.tied,
    })),
    distribution: contest.distribution === null ? null : {
      participant_count: contest.distribution.participantCount,
      scoring_positions: contest.distribution.scoringPositions,
      scoring_percentage: contest.distribution.scoringPercentage,
      maximum_scoring_positions: contest.distribution.maximumScoringPositions,
    },
    stats: contest.scores === null ? null : contest.scores.map(score => ({
      player_id: score.playerId, fantasy_points: score.fantasyPoints,
      stats: score.stats, games: { slate_id: score.slateId },
    })),
    events: contest.events === null ? null : contest.events.map(event => ({
      id: event.id, player_id: event.playerId, delta: event.delta,
      stats_before: event.statsBefore, stats_after: event.statsAfter, created_at: event.createdAt,
    })),
    availability: contest.availability === null ? null : contest.availability.map(item => ({
      player_id: item.playerId, game_id: item.gameId, availability_status: item.status,
      available_for_game: item.availableForGame, catalog_snapshot_at: item.catalogSnapshotAt,
      locked_at: item.lockedAt,
    })),
  };
}

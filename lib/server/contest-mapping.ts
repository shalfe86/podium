import type {
  ContestContext, ContestResponse, CurrentPlayerAvailability,
  NumericValue, VisibleLineupSlot,
} from '../contracts/contest';
import type {
  ContestAvailabilityState, ContestLiveState, ContestStableData,
  LiveContestGame, StableContestGame,
} from '../contracts/contest-read-models';
import type { AvailabilityStatus, GameStatus, Position, Stats } from '../domain/types';
import { composeContestResponse } from '../features/contest/compose-contest';

// Internal shapes for the explicit CONTEST_SELECT whitelist. Never import these in UI.
export interface ContestPoolRecord {
  player_id: string;
  game_id: string;
  salary: number;
  expected_fantasy_points: NumericValue | null;
  pricing_detail: unknown;
  nfl_players: {
    name: string; position: Position; team_id: string;
    injury_status: string | null; jersey_number: number | null; active: boolean;
  };
  games: {
    id: string; home_team: string; away_team: string; kickoff: string;
    schedule_game_id?: string | null;
    status: GameStatus; clock: string | null; home_score: number; away_score: number;
  };
}

export interface ContestLineupRecord {
  id: string;
  user_id: string;
  submitted_at: string;
  locked_at: string | null;
  lineup_players: { slot: number; player_id: string }[];
}

export interface ContestResultRecord {
  user_id: string; slate_id: string; fantasy_score: NumericValue;
  finish: number; league_points: number; provisional: boolean; tied: boolean;
}
export interface ContestDistributionRecord {
  participant_count: number; scoring_positions: number;
  scoring_percentage: NumericValue; maximum_scoring_positions: number;
}
export interface ContestScoreRecord {
  player_id: string; fantasy_points: NumericValue; stats: Stats;
  games: { slate_id: string };
}
export interface ContestEventRecord {
  id: number; player_id: string; delta: NumericValue;
  stats_before: Stats; stats_after: Stats; created_at: string;
}
export interface ContestEligibilityRecord {
  player_id: string; game_id: string; availability_status: string;
  available_for_game: boolean; catalog_snapshot_at: string; locked_at: string | null;
}
export interface CurrentAvailabilityRecord {
  status: AvailabilityStatus; injury_status: string | null;
  captured_at: string; practice_squad: boolean; available_for_game?: boolean;
}
export interface EnrichedContestPlayer extends Omit<ContestPoolRecord, 'pricing_detail'> {
  current_season_fppg: number | null;
  opponent_rank: number | null;
  projection_confidence: number | null;
  projection_summary: string | null;
  current_availability: CurrentAvailabilityRecord | null;
}

function mapAvailability(value: CurrentAvailabilityRecord): CurrentPlayerAvailability {
  return {
    status: value.status,
    injuryStatus: value.injury_status,
    capturedAt: value.captured_at,
    practiceSquad: value.practice_squad,
    ...(value.available_for_game === undefined ? {} : { availableForGame: value.available_for_game }),
  };
}

/** Stable pool facts are explicitly whitelisted; game status and display observations stay out. */
export function mapContestStable(input: {
  context: ContestContext;
  players: Omit<EnrichedContestPlayer, 'current_availability'>[];
  availability: ContestEligibilityRecord[] | null;
}): ContestStableData {
  const games = new Map<string, StableContestGame>();
  const players = input.players.map(row => {
    const game = row.games;
    games.set(game.id, {
      gameId: game.id, homeTeam: game.home_team, awayTeam: game.away_team,
      kickoff: game.kickoff,
      ...(game.schedule_game_id !== undefined ? { scheduleGameId: game.schedule_game_id } : {}),
    });
    return {
      playerId: row.player_id, gameId: row.game_id, salary: row.salary,
      name: row.nfl_players.name, position: row.nfl_players.position,
      team: row.nfl_players.team_id, injuryStatus: row.nfl_players.injury_status,
      jerseyNumber: row.nfl_players.jersey_number, active: row.nfl_players.active,
      expectedFantasyPoints: row.expected_fantasy_points,
      currentSeasonFppg: row.current_season_fppg, opponentRank: row.opponent_rank,
      projectionConfidence: row.projection_confidence,
      projectionSummary: row.projection_summary,
    };
  });
  return {
    context: {
      leagueId: input.context.leagueId, slateId: input.context.slateId,
      userId: input.context.userId, season: input.context.season, week: input.context.week,
    },
    players,
    games: [...games.values()],
    eligibility: input.availability === null ? null : input.availability.map(row => ({
      playerId: row.player_id, gameId: row.game_id, status: row.availability_status,
      availableForGame: row.available_for_game, catalogSnapshotAt: row.catalog_snapshot_at,
      lockedAt: row.locked_at,
    })),
  };
}

export interface ContestLiveGameRecord {
  player_id: string;
  game_id: string;
  games: {
    id: string; kickoff: string; status: GameStatus; clock: string | null;
    home_score: number; away_score: number;
  };
}

/** Accept only already-redacted lineups. Never recover identity from game or pool facts. */
export function mapContestLive(input: {
  context: ContestLiveState['context'];
  games: readonly ContestLiveGameRecord[];
  visibleLineups: ContestLineupRecord[] | null;
  results: ContestResultRecord[] | null;
  distribution: ContestDistributionRecord | null;
  scores: ContestScoreRecord[] | null;
  events: ContestEventRecord[] | null;
}): ContestLiveState {
  const games = new Map<string, LiveContestGame>();
  for (const row of input.games) {
    const game = row.games;
    games.set(game.id, {
      gameId: game.id, status: game.status, clock: game.clock,
      homeScore: game.home_score, awayScore: game.away_score,
    });
  }
  return {
    context: {
      leagueId: input.context.leagueId, slateId: input.context.slateId,
      userId: input.context.userId,
    },
    games: [...games.values()],
    lineups: input.visibleLineups === null ? null : input.visibleLineups.map(row => ({
      lineupId: row.id, userId: row.user_id, submittedAt: row.submitted_at,
      lockedAt: row.locked_at,
      slots: row.lineup_players.map((pick): VisibleLineupSlot => pick.player_id === 'hidden'
        ? { slot: pick.slot, visibility: 'hidden' }
        : { slot: pick.slot, visibility: 'visible', playerId: pick.player_id }),
    })),
    results: input.results === null ? null : input.results.map(row => ({
      userId: row.user_id, slateId: row.slate_id, fantasyScore: row.fantasy_score,
      finish: row.finish, leaguePoints: row.league_points, provisional: row.provisional, tied: row.tied,
    })),
    distribution: input.distribution === null ? null : {
      participantCount: input.distribution.participant_count,
      scoringPositions: input.distribution.scoring_positions,
      scoringPercentage: input.distribution.scoring_percentage,
      maximumScoringPositions: input.distribution.maximum_scoring_positions,
    },
    scores: input.scores === null ? null : input.scores.map(row => ({
      playerId: row.player_id, slateId: row.games.slate_id,
      fantasyPoints: row.fantasy_points, stats: row.stats,
    })),
    events: input.events === null ? null : input.events.map(row => ({
      id: row.id, playerId: row.player_id, delta: row.delta,
      statsBefore: row.stats_before, statsAfter: row.stats_after, createdAt: row.created_at,
    })),
  };
}

export function mapContestAvailability(
  context: ContestContext,
  latest: ReadonlyMap<string, CurrentAvailabilityRecord>,
): ContestAvailabilityState {
  return {
    context: {
      leagueId: context.leagueId, slateId: context.slateId,
      userId: context.userId, season: context.season, week: context.week,
    },
    players: [...latest].map(([playerId, value]) => ({
      playerId, currentAvailability: mapAvailability(value),
    })),
  };
}

/** Broad compatibility boundary; all production reads use the same explicit mappers. */
export function mapContestResponse(input: {
  context: ContestContext;
  players: EnrichedContestPlayer[];
  visibleLineups: ContestLineupRecord[] | null;
  results: ContestResultRecord[] | null;
  distribution: ContestDistributionRecord | null;
  scores: ContestScoreRecord[] | null;
  events: ContestEventRecord[] | null;
  availability: ContestEligibilityRecord[] | null;
}): ContestResponse {
  const latest = new Map<string, CurrentAvailabilityRecord>();
  for (const row of input.players) {
    if (row.current_availability !== null) latest.set(row.player_id, row.current_availability);
  }
  return composeContestResponse(
    mapContestStable(input),
    mapContestLive({ ...input, games: input.players }),
    mapContestAvailability(input.context, latest),
  );
}

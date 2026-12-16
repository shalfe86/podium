import type { ChampionshipSprint } from './championship-sprint';
import type {
  ContestContext, ContestLiveEvent, ContestPlayerEligibility,
  ContestPointDistribution, ContestResult, CurrentPlayerAvailability,
  GameSummary, PlayerFantasyScore, PlayerId, PlayerSummary, SavedLineup,
} from './contest';

/** Identity accepted by each read. Viewer identity also scopes private lineup data. */
export type ContestReadScope = Pick<ContestContext, 'leagueId' | 'slateId' | 'userId'>;

export type StableContestPlayer = Omit<PlayerSummary, 'currentAvailability'>;
export type StableContestGame = Pick<GameSummary, 'gameId' | 'scheduleGameId' | 'homeTeam' | 'awayTeam' | 'kickoff'>;
export type LiveContestGame = Pick<GameSummary, 'gameId' | 'status' | 'clock' | 'homeScore' | 'awayScore'>;

/** Stable relative to sports updates; explicit reloads can still correct these facts. */
export interface ContestStableData {
  context: ContestContext;
  players: StableContestPlayer[];
  games: StableContestGame[];
  eligibility: ContestPlayerEligibility[] | null;
}

/** Mutable contest facts. Lineup identities are already server-redacted. */
export interface ContestLiveState {
  championshipSprint?: ChampionshipSprint;
  context: ContestReadScope;
  games: LiveContestGame[];
  lineups: SavedLineup[] | null;
  results: ContestResult[] | null;
  distribution: ContestPointDistribution | null;
  scores: PlayerFantasyScore[] | null;
  events: ContestLiveEvent[] | null;
}

/** Latest display observations, independently refreshable from frozen eligibility. */
export interface ContestAvailabilityState {
  context: ContestContext;
  players: { playerId: PlayerId; currentAvailability: CurrentPlayerAvailability }[];
}

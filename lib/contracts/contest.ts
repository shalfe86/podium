import type { ChampionshipSprint } from './championship-sprint';
import type { AvailabilityStatus, GameStatus, Position, Stats } from '../domain/types';
import type { SelectedContestContext, SlateId } from './league-context';

export type { LeagueId, SlateId } from './league-context';
export type PlayerId = string;
export type GameId = string;
export type UserId = string;
export type LineupId = string;

/** Preserve transport numeric values; UI conversion and domain rounding are separate. */
export type NumericValue = number | string;

/** Selected contest only. Names, phase and member profiles still come from /api/league. */
export interface ContestContext extends SelectedContestContext {
  userId: UserId;
}

export interface GameSummary {
  gameId: GameId;
  /** Canonical NFL schedule identity; legacy unmapped contest games have no link. */
  scheduleGameId?: string | null;
  homeTeam: string;
  awayTeam: string;
  kickoff: string;
  status: GameStatus;
  clock: string | null;
  homeScore: number;
  awayScore: number;
}

/** Latest display snapshot, not frozen submission eligibility. */
export interface CurrentPlayerAvailability {
  status: AvailabilityStatus;
  injuryStatus: string | null;
  capturedAt: string;
  practiceSquad: boolean;
}

export interface PlayerSummary {
  playerId: PlayerId;
  name: string;
  position: Position;
  team: string;
  injuryStatus: string | null;
  jerseyNumber: number | null;
  active: boolean;
  gameId: GameId;
  salary: number;
  expectedFantasyPoints: NumericValue | null;
  currentSeasonFppg: number | null;
  opponentRank: number | null;
  projectionConfidence: number | null;
  projectionSummary: string | null;
  currentAvailability: CurrentPlayerAvailability | null;
}

/** A hidden slot intentionally has no playerId, gameId, salary or identity metadata. */
export type VisibleLineupSlot =
  | { slot: number; visibility: 'hidden' }
  | { slot: number; visibility: 'visible'; playerId: PlayerId };

/** Server-redacted saved data; this is never the local editable draft. */
export interface SavedLineup {
  lineupId: LineupId;
  userId: UserId;
  submittedAt: string;
  lockedAt: string | null;
  slots: VisibleLineupSlot[];
}

export interface ContestResult {
  userId: UserId;
  slateId: SlateId;
  fantasyScore: NumericValue;
  finish: number;
  leaguePoints: number;
  provisional: boolean;
  tied: boolean;
}

export interface ContestPointDistribution {
  participantCount: number;
  scoringPositions: number;
  scoringPercentage: NumericValue;
  maximumScoringPositions: number;
}

export interface PlayerFantasyScore {
  playerId: PlayerId;
  slateId: SlateId;
  fantasyPoints: NumericValue;
  stats: Stats;
}

/** Existing persisted stat-change event, not transient animation state. */
export interface ContestLiveEvent {
  id: number;
  playerId: PlayerId;
  delta: NumericValue;
  statsBefore: Stats;
  statsAfter: Stats;
  createdAt: string;
}

/** Frozen slate-pool eligibility. Keep distinct from current display availability. */
export interface ContestPlayerEligibility {
  playerId: PlayerId;
  gameId: GameId;
  status: string;
  availableForGame: boolean;
  catalogSnapshotAt: string;
  lockedAt: string | null;
}

export interface ContestResponse {
  championshipSprint?: ChampionshipSprint;
  context: ContestContext;
  players: PlayerSummary[];
  games: GameSummary[];
  lineups: SavedLineup[] | null;
  results: ContestResult[] | null;
  distribution: ContestPointDistribution | null;
  scores: PlayerFantasyScore[] | null;
  events: ContestLiveEvent[] | null;
  availability: ContestPlayerEligibility[] | null;
}

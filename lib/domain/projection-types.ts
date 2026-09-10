import type { AvailabilityStatus, Position } from './types';

export type { AvailabilityStatus, Position } from './types';
export type ProjectionTimingMode = 'strict' | 'event_time_assumption';

/** ISO-8601 instants with an explicit timezone. Null means unknown, never zero. */
export interface ProjectionSourceTiming {
  availableAt: string | null;
  sourceUpdatedAt?: string | null;
}

/** One player/game snapshot. teamId and position describe THAT game, not today's roster. */
export interface ProjectionHistoryRow extends ProjectionSourceTiming {
  playerId: string;
  teamId: string;
  opponentTeamId: string;
  gameId: string;
  position: Position | null;
  season: number;
  week: number;
  kickoff: string;
  /** False for imported placeholder dates; never use them for timing or recent-form order. */
  kickoffVerified?: boolean;
  completedAt?: string | null;
  gamePlayed: boolean;
  fantasyPoints: number | null;
  rushingAttempts?: number | null;
  targets?: number | null;
  snapCount?: number | null;
  scoreQuality?:
    | 'complete'
    | 'missing_fumbles_lost'
    | 'partial_dst'
    | 'unknown';
}

export interface ExternalProjectionRow extends ProjectionSourceTiming {
  playerId: string;
  providerId: string;
  season: number;
  week: number | null;
  projectionType: 'season' | 'weekly';
  projectedFantasyPoints: number | null;
  expectedGames?: number | null;
  gameId?: string | null;
}

/** The caller resolves membership against the canonical schedule before constructing this. */
export interface ProjectionPlayer {
  playerId: string;
  teamId: string;
  opponentTeamId: string;
  gameId: string;
  position: Position;
  season: number;
  week: number;
  kickoff: string;
  availabilityStatus: AvailabilityStatus;
  availabilityAvailableAt: string | null;
  availableForGame?: boolean | null;
  isHome?: boolean | null;
}

export interface ProjectionFactors {
  recent?: boolean;
  opportunity?: boolean;
  matchup?: boolean;
}

export interface ProjectionPoolInput {
  season: number;
  week: number;
  sourceCutoff: string;
  players: readonly ProjectionPlayer[];
  history: readonly ProjectionHistoryRow[];
  externalProjections: readonly ExternalProjectionRow[];
  timingMode?: ProjectionTimingMode;
  factors?: ProjectionFactors;
}

export interface ProjectionDiagnostic {
  code: string;
  count: number;
  playerId?: string;
  detail?: string;
}

export interface PositionPopulation {
  count: number;
  p02: number | null;
  median: number | null;
  p98: number | null;
  p99: number | null;
}

export interface ProjectionComponents {
  externalConsensus: number | null;
  providerCount: number;
  currentGames: number;
  priorGames: number;
  currentMean: number | null;
  priorMean: number | null;
  currentShrunk: number | null;
  priorShrunk: number | null;
  baseWeights: { external: number; current: number; prior: number };
  baseProjection: number | null;
  recentEwma: number | null;
  longTermMean: number | null;
  recentRatioRaw: number | null;
  recentRatio: number | null;
  recentMultiplier: number;
  opportunityGames: number;
  recentOpportunity: number | null;
  baselineOpportunity: number | null;
  /** Salary exceptions MUST use this raw ratio; the bounded ratio cannot reach .70/1.30. */
  opportunityRatioRaw: number | null;
  opportunityRatio: number | null;
  opportunityMultiplier: number;
  matchupGames: number;
  matchupPriorGames: number;
  matchupCurrentGames: number;
  matchupRatioRaw: number | null;
  matchupRatio: number | null;
  matchupMultiplier: number;
  injuryMultiplier: number;
  teamChanged: boolean;
  positionChanged: boolean;
  availabilityStatus: AvailabilityStatus;
  snapGames: number;
  population: PositionPopulation;
  outputCap: number;
  uncappedProjection: number | null;
  replacementPrior: number | null;
}

export type ProjectionFallback =
  | 'external_only'
  | 'rookie_external'
  | 'history_only'
  | 'no_source_replacement'
  | 'no_source_no_replacement'
  | null;

export interface PlayerProjection {
  playerId: string;
  teamId: string;
  opponentTeamId: string;
  gameId: string;
  position: Position;
  season: number;
  week: number;
  kickoff: string;
  isHome: boolean | null;
  projectedFp: number | null;
  eligible: boolean;
  requiresReview: boolean;
  confidence: number;
  fallback: ProjectionFallback;
  components: ProjectionComponents;
  diagnostics: ProjectionDiagnostic[];
}

export interface ProjectionPoolResult {
  modelVersion: string;
  sourceCutoff: string;
  timingMode: ProjectionTimingMode;
  parameters: Record<string, unknown>;
  projections: PlayerProjection[];
  diagnostics: {
    inputPlayers: number;
    eligiblePlayers: number;
    sourcedPlayers: number;
    fallbackPlayers: number;
    reviewPlayers: number;
    historyRowsUsed: number;
    publishable: boolean;
    issues: ProjectionDiagnostic[];
  };
}

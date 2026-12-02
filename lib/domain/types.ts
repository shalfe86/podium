export type Position = 'QB' | 'RB' | 'WR' | 'TE' | 'DST';
export type Slot = Position | 'FLEX';
export type GameStatus = 'upcoming' | 'live' | 'halftime' | 'final';
export type ScheduleGameStatus =
  | GameStatus
  | 'postponed'
  | 'delayed'
  | 'canceled';
export type SeasonType = 'preseason' | 'regular' | 'postseason';
export type AvailabilityStatus =
  | 'active'
  | 'questionable'
  | 'doubtful'
  | 'out'
  | 'inactive'
  | 'injured_reserve'
  | 'suspended'
  | 'unknown';
export interface Game {
  id: string;
  home: string;
  away: string;
  kickoff: string;
  status: GameStatus;
  homeScore: number;
  awayScore: number;
  clock: string | null;
}
export interface ScheduleGame {
  id: string;
  season: number;
  week: number;
  seasonType: SeasonType;
  provider: string;
  providerId: string | null;
  kickoff: string;
  status: ScheduleGameStatus;
  homeTeam: string;
  awayTeam: string;
  venue: string | null;
  broadcastInfo: Record<string, unknown>;
  podiumEligible: boolean;
}
export interface PlayerAvailability {
  playerId: string;
  teamId: string;
  season: number;
  week: number;
  status: AvailabilityStatus;
  injuryStatus: string | null;
  practiceStatus: string | null;
  availableForGame: boolean;
  provider: string;
  providerUpdatedAt: string | null;
  capturedAt: string;
}
export interface Stats {
  rushingAttempts?: number;
  targets?: number;
  passingYards?: number;
  passingTD?: number;
  interceptions?: number;
  rushingYards?: number;
  rushingTD?: number;
  receivingYards?: number;
  receptions?: number;
  receivingTD?: number;
  fumblesLost?: number;
  twoPointConversions?: number;
  returnTD?: number;
  sacks?: number;
  defensiveInterceptions?: number;
  fumbleRecoveries?: number;
  defensiveTD?: number;
  safeties?: number;
  blockedKicks?: number;
  pointsAllowed?: number;
}
export interface Player {
  id: string;
  name: string;
  position: Position;
  team: string;
  opponent: string;
  opponentRank?: number | null;
  gameId: string;
  salary: number;
  average: number;
  currentSeasonFppg?: number | null;
  projectionConfidence?: number | null;
  projectionSummary?: string | null;
  status: string;
  availabilityStatus?: AvailabilityStatus | null;
  availabilityRawStatus?: string | null;
  availabilityPracticeSquad?: boolean;
  hideFromPicker?: boolean;
  number: number;
  available?: boolean;
  stats: Stats;
}
export interface Entry {
  id: string;
  name: string;
  teamName: string;
  color: string;
  playerIds: string[];
  submittedAt: string | null;
  locked: boolean;
}
export interface RankedResult {
  id: string;
  score: number;
  rank: number;
  points: number;
  tied: boolean;
}
export interface LeagueSettings {
  percentage: number;
  maximum: number;
  tiePolicy: 'earliest_submission' | 'member_id';
}
export interface Snapshot {
  week: number;
  participants: number;
  scoringPositions: number;
  percentage: number;
  maximum: number;
  results: RankedResult[];
  revision: number;
  finalizedAt: string;
  lineups?: Entry[];
  playerSnapshots?: Player[];
}
export interface DemoState {
  phase: 'upcoming' | 'live' | 'final';
  tick: number;
  week: number;
  leagueName: string;
  settings: LeagueSettings;
  players: Player[];
  games: Game[];
  entries: Entry[];
  events: { id: string; text: string; delta: number; time: string }[];
  history: Snapshot[];
  draft: string[];
  saved: boolean;
}

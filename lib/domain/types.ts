export type Position = 'QB' | 'RB' | 'WR' | 'TE' | 'DST';
export type Slot = Position | 'FLEX';
export type GameStatus = 'upcoming' | 'live' | 'halftime' | 'final';
export interface Game {
  id: string;
  home: string;
  away: string;
  kickoff: string;
  status: GameStatus;
  homeScore: number;
  awayScore: number;
  clock: string;
}
export interface Stats {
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
  gameId: string;
  salary: number;
  average: number;
  status: string;
  number: number;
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

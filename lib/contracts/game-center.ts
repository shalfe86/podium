import type { Position, ScheduleGame, Stats } from '../domain/types';

export interface GameCenterTeam {
  teamId: string;
  name: string;
  abbreviation: string;
}

/** Fixed home-origin coordinate: home goal line = 0, away goal line = 100.
 * This is a schematic orientation, not the direction teams face each quarter. */
export interface GameFieldPosition {
  yardsFromHomeGoalLine: number;
}

export interface GameSituation {
  possessionTeamId: string | null;
  down: number | null;
  distance: number | null;
  position: GameFieldPosition | null;
  goalToGo: boolean | null;
  redZone: boolean | null;
}

export interface LiveGameState {
  scheduleGameId: string;
  season: number;
  week: number;
  kickoff: string;
  status: ScheduleGame['status'];
  home: GameCenterTeam;
  away: GameCenterTeam;
  homeScore: number | null;
  awayScore: number | null;
  period: number | null;
  clock: string | null;
  observedAt: string | null;
}

export interface GamePlay {
  playId: string;
  scheduleGameId: string;
  sequence: number | null;
  period: number | null;
  clock: string | null;
  teamId: string | null;
  text: string;
  down: number | null;
  distance: number | null;
  goalToGo: boolean | null;
  startPosition: GameFieldPosition | null;
  endPosition: GameFieldPosition | null;
  scoringPlay: boolean;
  homeScore: number | null;
  awayScore: number | null;
  observedAt: string;
}

export interface GameDrive {
  driveId: string;
  scheduleGameId: string;
  teamId: string | null;
  description: string | null;
  result: string | null;
  startPeriod: number | null;
  startClock: string | null;
  startPosition: GameFieldPosition | null;
  endPeriod: number | null;
  endClock: string | null;
  endPosition: GameFieldPosition | null;
  yards: number | null;
  plays: number | null;
  elapsedTime: string | null;
}

export interface GameBoxScore {
  teams: {
    teamId: string;
    totalYards: number | null;
    firstDowns: number | null;
    turnovers: number | null;
  }[];
  players: {
    playerId: string | null;
    name: string;
    teamId: string;
    position: Position | null;
    stats: Stats;
  }[];
}

/** League-neutral, authenticated NFL read model. No lineup or fantasy audit data. */
export interface GameCenterResponse {
  game: LiveGameState;
  situation: GameSituation | null;
  currentDrive: GameDrive | null;
  drives: GameDrive[];
  recentPlays: GamePlay[];
  boxScore: GameBoxScore;
  freshness: 'current' | 'stored' | 'unavailable';
}

/** Server/provider mapping input; provider identifiers never become route identity. */
export interface GameCenterIdentity {
  scheduleGameId: string;
  season: number;
  week: number;
  kickoff: string;
  status: ScheduleGame['status'];
  home: GameCenterTeam;
  away: GameCenterTeam;
  externalId: string;
  externalHomeTeamId: string;
  externalAwayTeamId: string;
}

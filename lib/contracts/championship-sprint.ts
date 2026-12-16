import type { Position } from '../domain/types';

export interface SprintBreakdown {
  placement: number;
  multipliedPlacement: number;
  positional: Position[];
  loneWolf: Position[];
  perfect: number;
  total: number;
}

export interface ChampionshipSprint {
  week: number;
  multiplier: number;
  weeksAfter: number;
  maxBonus: number;
  positions: Position[];
  status: 'waiting' | 'projected' | 'final';
  breakdown: SprintBreakdown | null;
  leaderboard: {
    position: Position;
    players: {
      playerId: string;
      name: string;
      team: string;
      espnId: string | null;
      fantasyPoints: number;
      selected: boolean;
    }[];
  }[];
}

import 'server-only';
import type { GameCenterIdentity, GameCenterResponse } from '@/lib/contracts/game-center';
import type { Position } from '@/lib/domain/types';
import { normalizeEspnGameCenter } from '@/lib/providers/espn-game-center';
import { readEspnGameCenterSource } from '@/lib/providers/game-center-source';
import { podiumRequest } from './podium-cloudflare';

type Context = {
  identity: GameCenterIdentity;
  storedGame: Pick<GameCenterResponse['game'], 'homeScore' | 'awayScore' | 'clock' | 'observedAt'> | null;
  roster: { externalId: string | null; id: string; position: Position }[];
};

export async function requestGameCenterContext(scheduleGameId: string, cookie: string | null) {
  const query = new URLSearchParams({ game: scheduleGameId });
  return podiumRequest('/original-ui/game-center?' + query, {
    headers: cookie ? { cookie } : undefined,
  });
}

export async function loadCloudflareGameCenter(scheduleGameId: string, cookie: string | null) {
  const upstream = await requestGameCenterContext(scheduleGameId, cookie);
  if (!upstream.ok) return new Response(upstream.body, {
    status: upstream.status,
    headers: { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' },
  });

  const { identity, storedGame, roster } = await upstream.json() as Context;
  const { scheduleGameId: id, season, week, kickoff, status, home, away } = identity;
  if (identity.externalId && identity.externalHomeTeamId && identity.externalAwayTeamId) {
    try {
      const playerIds = new Map<string, string>();
      const playerPositions = new Map<string, Position>();
      for (const player of roster) {
        if (player.externalId) playerIds.set(player.externalId, player.id);
        playerPositions.set(player.id, player.position);
      }
      const payload = await readEspnGameCenterSource(identity);
      const game = normalizeEspnGameCenter({ identity, ...payload, playerIds, playerPositions });
      if (status !== 'final' || game.game.status === 'final') return game;
    } catch {
      // A missing or mismatched provider snapshot falls back to saved game data.
    }
  }

  const fallback: GameCenterResponse = {
    game: {
      scheduleGameId: id, season, week, kickoff, status, home, away,
      homeScore: null, awayScore: null, clock: null, observedAt: null,
      ...storedGame,
      period: null,
    },
    situation: null,
    currentDrive: null,
    drives: [],
    recentPlays: [],
    boxScore: { teams: [], players: [] },
    freshness: storedGame ? 'stored' : 'unavailable',
  };
  return fallback;
}

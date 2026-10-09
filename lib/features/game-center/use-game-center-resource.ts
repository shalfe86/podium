'use client';

import { useCallback, useEffect, useRef } from 'react';
import type { GameCenterResponse } from '../../contracts/game-center';
import { useRefreshResource } from '../../client/use-refresh-resource';
import { acceptsGameCenterSnapshot } from './game-center-acceptance';

export const GAME_CENTER_POLL_MS = 60_000;

/** One game scope, retaining its accepted snapshot during reconciliation. */
export function useGameCenterResource(scheduleGameId: string) {
  const accepted = useRef<GameCenterResponse | null>(null);
  const accept = useCallback(
    (value: GameCenterResponse) =>
      acceptsGameCenterSnapshot(accepted.current, value, scheduleGameId),
    [scheduleGameId],
  );
  const resource = useRefreshResource<GameCenterResponse>(
    `/api/games/${encodeURIComponent(scheduleGameId)}`,
    accept,
  );
  const { refresh } = resource;
  useEffect(() => {
    accepted.current = resource.data;
  }, [resource.data]);
  const final = resource.data?.game.status === 'final';
  useEffect(() => {
    const reconcile = () => {
      if (document.visibilityState === 'visible' && navigator.onLine)
        void refresh();
    };
    const timer = final
      ? undefined
      : window.setInterval(reconcile, GAME_CENTER_POLL_MS);
    window.addEventListener('online', reconcile);
    document.addEventListener('visibilitychange', reconcile);
    return () => {
      if (timer !== undefined) window.clearInterval(timer);
      window.removeEventListener('online', reconcile);
      document.removeEventListener('visibilitychange', reconcile);
    };
  }, [refresh, final]);
  return {
    ...resource,
    error:
      resource.error ===
      'Contest response does not match the requested league and slate.'
        ? 'Waiting for a newer game update. Your last known game state is still shown.'
        : resource.error,
  };
}

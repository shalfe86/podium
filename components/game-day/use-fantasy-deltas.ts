'use client';

import { useEffect, useRef, useState } from 'react';
import type {
  ContestLiveState,
  ContestReadScope,
} from '@/lib/contracts/contest-read-models';
import {
  acceptFantasyDeltaSnapshot,
  expireFantasyDeltas,
  fantasyDeltaValues,
  matchesFantasyDeltaScope,
  type FantasyDeltaState,
  type FantasyDeltaValues,
} from '@/lib/features/game-day/fantasy-deltas';

/** Same-scope accepted scores drive local, temporary indicators; no transport is owned here. */
export function useFantasyDeltas(
  scope: ContestReadScope,
  live: ContestLiveState | null,
): FantasyDeltaValues {
  const { leagueId, slateId, userId } = scope;
  const baseline = useRef<FantasyDeltaState | null>(null);
  const [transient, setTransient] = useState<FantasyDeltaState | null>(null);

  useEffect(() => {
    const next = acceptFantasyDeltaSnapshot(
      baseline.current,
      { leagueId, slateId, userId },
      live,
      Date.now(),
    );
    baseline.current = next;
    let alive = true;
    queueMicrotask(() => {
      if (alive) setTransient(next);
    });
    return () => {
      alive = false;
    };
  }, [leagueId, slateId, userId, live]);

  useEffect(() => {
    if (
      !transient ||
      !matchesFantasyDeltaScope(transient.scope, { leagueId, slateId, userId })
    )
      return;
    const expirations = Object.values(transient.players).map(
      (delta) => delta.expiresAt,
    );
    if (transient.viewer) expirations.push(transient.viewer.expiresAt);
    if (!expirations.length) return;
    const timer = setTimeout(
      () => {
        if (!baseline.current) return;
        const next = expireFantasyDeltas(baseline.current, Date.now());
        baseline.current = next;
        setTransient(next);
      },
      Math.max(0, Math.min(...expirations) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [transient, leagueId, slateId, userId]);

  // A selection change hides old indicators immediately, before effects establish
  // the new baseline. Invalid loaded identity cannot show another viewer's deltas.
  return transient &&
    matchesFantasyDeltaScope(transient.scope, scope) &&
    live &&
    matchesFantasyDeltaScope(live.context, scope)
    ? fantasyDeltaValues(transient)
    : { players: {}, viewer: null };
}

'use client';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useRefreshResource } from '@/lib/client/use-refresh-resource';
import type { SlateScoreboard } from '../live-score-ticker/ticker-model';
import type { ContestResponse } from '@/lib/contracts/contest';
import type { ContestIdentity } from '@/lib/contracts/league-context';
import type { ContestStableData, ContestLiveState, ContestAvailabilityState, ContestReadScope } from '@/lib/contracts/contest-read-models';
import { canComposeContestResponse, composeContestResponse, matchesContestScope } from './compose-contest';

export type ContestResourceScope = ContestIdentity & Partial<Pick<ContestReadScope, 'userId'>> & { activeSlateId?: string | null; stableIsFinal?: boolean };

function acceptsContestScope(
  value: { context: { leagueId: string; slateId: string; userId: string } },
  url: string,
  userId?: string,
) {
  const params = new URLSearchParams(url.split('?')[1] ?? '');
  return matchesContestScope(value.context, {
    leagueId: params.get('league') ?? '',
    slateId: params.get('slate') ?? '',
    userId,
  });
}

/** Selected-contest client lifecycle. League reconciliation remains a narrow caller callback. */
export function useContestResource(scope: ContestResourceScope, load: () => Promise<unknown>) {
  const { leagueId, slateId: slate, userId } = scope;
  // Viewer identity is part of private response acceptance, as well as composition.
  const accept = useCallback(
    (value: { context: ContestReadScope }, url: string) => acceptsContestScope(value, url, userId),
    [userId],
  );
  const contestUrl = slate
    ? `/api/contest?league=${encodeURIComponent(leagueId)}&slate=${encodeURIComponent(slate)}`
    : null;
  const {
    data: stableContest,
    refresh: loadStableContest,
    error: stableContestError,
    refreshing: stableContestRefreshing,
  } = useRefreshResource<ContestStableData>(
    contestUrl ? `${contestUrl}&part=stable` : null,
    accept,
    // Current kickoff/eligibility corrections must always reconcile on re-entry.
    userId ? { scopeKey: `${leagueId}:${userId}`, maxAgeMs: 120_000, maxEntries: 3, enabled: scope.stableIsFinal === true } : undefined,
  );
  const {
    data: liveContest,
    refresh: loadLiveContest,
    error: liveContestError,
    refreshing: liveContestRefreshing,
  } = useRefreshResource<ContestLiveState>(
    contestUrl ? `${contestUrl}&part=live` : null,
    accept,
  );
  const {
    data: contestAvailability,
    refresh: loadContestAvailability,
    error: contestAvailabilityError,
    refreshing: contestAvailabilityRefreshing,
  } = useRefreshResource<ContestAvailabilityState>(
    contestUrl ? `${contestUrl}&part=availability` : null,
    accept,
  );
  // Current destinations reuse their selected stable/live data. History alone needs a compact scoreboard.
  const scoreboardSlate = scope.activeSlateId && scope.activeSlateId !== slate ? scope.activeSlateId : '';
  const scoreboardUrl = scoreboardSlate
    ? `/api/contest?league=${encodeURIComponent(leagueId)}&slate=${encodeURIComponent(scoreboardSlate)}&part=games`
    : null;
  const { data: scoreboard, refresh: loadScoreboard, error: scoreboardError } = useRefreshResource<SlateScoreboard>(scoreboardUrl, accept);
  const requestedContest = useMemo(() => ({ leagueId, slateId: slate, userId }), [leagueId, slate, userId]);
  const contestResponse: ContestResponse | null = useMemo(() => {
    return stableContest && liveContest && contestAvailability &&
    [stableContest, liveContest, contestAvailability].every(part => matchesContestScope(part.context, requestedContest)) &&
    canComposeContestResponse(stableContest, liveContest, contestAvailability)
      ? composeContestResponse(stableContest, liveContest, contestAvailability)
      : null;
  }, [stableContest, liveContest, contestAvailability, requestedContest]);
  const contestError = stableContestError || liveContestError || contestAvailabilityError;
  const contestRefreshing = stableContestRefreshing || liveContestRefreshing || contestAvailabilityRefreshing;
  // Explicit reconciliation still refreshes every part after mutations or retry.
  const loadContest = useCallback(async (force = false) => {
    // Prioritize the saved picks. Defer the ancillary reads until this pair settles.
    const [stable, live] = await Promise.all([loadStableContest(force), loadLiveContest(force)]);
    const [availability, games] = await Promise.all([loadContestAvailability(force), loadScoreboard(force)]);
    return [stable, live, availability, games] as const;
  }, [loadStableContest, loadLiveContest, loadContestAvailability, loadScoreboard]);
  const shouldRefreshAvailability = Boolean(contestUrl) && scope.stableIsFinal !== true;
  const [connection, setConnection] = useState('Checking every minute');
  useEffect(() => {
    const refreshVisible = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      void load();
      void loadLiveContest();
      if (shouldRefreshAvailability) void loadContestAvailability();
      if (scoreboardSlate) void loadScoreboard();
    };
    const offline = () => setConnection('Offline · showing last update');
    const online = () => {
      setConnection('Checking every minute');
      refreshVisible();
    };
    const timer = setInterval(refreshVisible, 60_000);
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, [load, loadLiveContest, loadContestAvailability, shouldRefreshAvailability, loadScoreboard, scoreboardSlate]);
  // Keep accepted part state available without exposing wrong-scope/viewer data.
  const resourceState = <T extends { context: ContestReadScope }>(
    data: T | null, error: string, refreshing: boolean,
  ) => {
    const accepted = data && matchesContestScope(data.context, requestedContest) ? data : null;
    return { data: accepted, acceptedScope: accepted?.context ?? null, error, refreshing };
  };
  return {
    scoreboard: scoreboard && matchesContestScope(scoreboard.context, { leagueId, slateId: scoreboardSlate, userId }) ? scoreboard : null,
    scoreboardError,
    contest: contestResponse,
    error: contestError,
    refreshing: contestRefreshing,
    connection,
    stable: resourceState(stableContest, stableContestError, stableContestRefreshing),
    live: resourceState(liveContest, liveContestError, liveContestRefreshing),
    availability: resourceState(contestAvailability, contestAvailabilityError, contestAvailabilityRefreshing),
    refreshLive: loadLiveContest,
    refreshStable: loadStableContest,
    refreshAvailability: loadContestAvailability,
    refreshAll: loadContest,
  };
}

'use client';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { browserClient } from '@/lib/supabase/browser';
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
  const loadContest = useCallback((force = false) => Promise.all([
    loadStableContest(force), loadLiveContest(force), loadContestAvailability(force), loadScoreboard(force),
  ]), [loadStableContest, loadLiveContest, loadContestAvailability, loadScoreboard]);
  const [connection, setConnection] = useState('Connecting');
  const stableContestRef = useRef(stableContest);
  useEffect(() => {
    stableContestRef.current = stableContest;
  }, [stableContest]);
  useEffect(() => {
    let alive = true;
    let cleanupChannel = () => {};
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    let refreshLeague = false;
    let refreshWeek = false;
    let refreshStable = false;
    let refreshScores = false;
    const scheduleRefresh = (league: boolean, week: boolean, stable = false, scores = false) => {
      refreshLeague ||= league;
      refreshWeek ||= week;
      refreshStable ||= stable;
      refreshScores ||= scores;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        if (!alive) return;
        if (refreshLeague) void load();
        if (refreshWeek) void loadLiveContest();
        if (refreshStable) void loadStableContest();
        if (refreshScores) void loadScoreboard();
        refreshLeague = false;
        refreshWeek = false;
        refreshStable = false;
        refreshScores = false;
      }, 250);
    };
    const refreshVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine)
        scheduleRefresh(true, true, false, !!scoreboardSlate);
    };
    const offline = () => setConnection('Offline · showing last update');
    const online = () => {
      setConnection('Reconnecting…');
      refreshVisible();
    };
    // Polling remains available even if realtime cannot initialize.
    const timer = setInterval(refreshVisible, 60000);
    document.addEventListener('visibilitychange', refreshVisible);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    try {
      const db = browserClient();
      let channel = db.channel(`league:${leagueId}:${slate}`).on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'weekly_results',
          filter: `league_id=eq.${leagueId}`,
        },
        (payload) => {
          const row = payload.new as { slate_id?: string };
          scheduleRefresh(true, row.slate_id === slate || !row.slate_id);
        },
      );
      if (slate) {
        channel = channel.on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'games',
            filter: `slate_id=eq.${slate}`,
          },
          (payload) => {
            const row = payload.new as {
              id?: string;
              kickoff?: string | null;
              home_team?: string | null;
              away_team?: string | null;
            };
            const stable = stableContestRef.current;
            const game = stable && matchesContestScope(stable.context, { leagueId, slateId: slate })
              ? stable.games.find(item => item.gameId === row.id)
              : undefined;
            // Known kickoff/matchup corrections invalidate stable facts; score ticks do not.
            const corrected = !!game && (
              (row.kickoff !== undefined && row.kickoff !== game.kickoff) ||
              (row.home_team !== undefined && row.home_team !== game.homeTeam) ||
              (row.away_team !== undefined && row.away_team !== game.awayTeam)
            );
            scheduleRefresh(false, true, corrected);
          },
        );
      }
      // A distinct active slate shares this channel, debounce and fallback timer with selected history.
      if (scoreboardSlate) channel = channel.on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'games', filter: `slate_id=eq.${scoreboardSlate}` },
        () => scheduleRefresh(false, false, false, true),
      );
      channel.subscribe((status) => {
        if (!alive) return;
        setConnection(
          !navigator.onLine
            ? 'Offline · showing last update'
            : status === 'SUBSCRIBED'
              ? 'Connected'
              : 'Reconnecting…',
        );
        if (status === 'SUBSCRIBED') scheduleRefresh(true, true, false, !!scoreboardSlate);
      });
      cleanupChannel = () => {
        void db.removeChannel(channel);
      };
    } catch {
      queueMicrotask(() => {
        if (alive)
          setConnection('Live updates unavailable · checking every minute');
      });
    }
    return () => {
      alive = false;
      clearInterval(timer);
      clearTimeout(refreshTimer);
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
      cleanupChannel();
    };
  }, [leagueId, slate, scoreboardSlate, load, loadLiveContest, loadStableContest, loadScoreboard]);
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

'use client';
import { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  LayoutDashboard,
  Trophy,
  History,
  Users,
  UserRound,
  CalendarDays,
  ArrowLeftRight,
  LogOut,
  Settings,
  ChevronLeft,
  ChevronRight,
  Crown,
} from 'lucide-react';
import { browserClient } from '@/lib/supabase/browser';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Builder } from '@/components/lineup/lineup-builder';
import { LeagueShell } from '@/components/league/league-shell';
import type { NavigationItem } from '@/components/mobile/mobile-nav';
import type { DemoState, Game, Player, RankedResult } from '@/lib/domain/types';
import type { ContestResponse } from '@/lib/contracts/contest';
import type { ContestStableData, ContestLiveState, ContestAvailabilityState } from '@/lib/contracts/contest-read-models';
import { canComposeContestResponse, composeContestResponse, matchesContestScope } from '@/lib/features/contest/compose-contest';
import { toLegacyContest } from '@/lib/adapters/legacy-contest';
import { toLineupViewModel } from '@/lib/features/lineup/contest-lineup-mapper';
import { resolveLeagueViewContexts, resolveSelectedSlatePhase, resolveFinalizedHistorySlates } from '@/lib/features/leagues/period-selection';
import { ROSTER } from '@/lib/domain/scoring';
import { optimizeLineup } from '@/lib/domain/lineup-optimizer';
export type LeagueTab = 'live' | 'lineup' | 'standings' | 'history' | 'members';
type Result = {
  user_id: string;
  slate_id: string;
  fantasy_score: number;
  finish: number;
  league_points: number;
  provisional: boolean;
  tied: boolean;
};
type LeagueData = {
  userId: string;
  league: {
    id: string;
    name: string;
    commissioner_id: string;
    current_season: number;
    scoring_percentage: number;
    maximum_scoring_positions: number;
  };
  members: {
    user_id: string;
    role: string;
    profiles: { display_name: string; avatar_url: string | null };
  }[];
  results: Result[];
  slates: {
    id: string;
    week: number;
    status: 'upcoming' | 'live' | 'final';
    lock_at: string;
  }[];
  activeSlateId: string | null;
  lineupStatuses: { user_id: string; submitted_at: string }[];
};

const playerStatFields: Record<Player['position'], (keyof Player['stats'])[]> = {
  QB: [
    'passingYards',
    'passingTD',
    'interceptions',
    'rushingYards',
    'rushingTD',
    'fumblesLost',
  ],
  RB: [
    'rushingAttempts',
    'rushingYards',
    'rushingTD',
    'targets',
    'receptions',
    'receivingYards',
    'receivingTD',
    'fumblesLost',
  ],
  WR: [
    'targets',
    'receptions',
    'receivingYards',
    'receivingTD',
    'rushingAttempts',
    'rushingYards',
    'rushingTD',
    'fumblesLost',
  ],
  TE: [
    'targets',
    'receptions',
    'receivingYards',
    'receivingTD',
    'rushingAttempts',
    'rushingYards',
    'rushingTD',
    'fumblesLost',
  ],
  DST: [
    'sacks',
    'defensiveInterceptions',
    'fumbleRecoveries',
    'defensiveTD',
    'safeties',
    'blockedKicks',
    'pointsAllowed',
  ],
};

const playerStatLabels: Partial<Record<keyof Player['stats'], string>> = {
  passingYards: 'Passing yards',
  passingTD: 'Passing TD',
  interceptions: 'Interceptions',
  rushingAttempts: 'Rushing attempts',
  rushingYards: 'Rushing yards',
  rushingTD: 'Rushing TD',
  targets: 'Targets',
  receptions: 'Receptions',
  receivingYards: 'Receiving yards',
  receivingTD: 'Receiving TD',
  fumblesLost: 'Fumbles lost',
  sacks: 'Sacks',
  defensiveInterceptions: 'Interceptions',
  fumbleRecoveries: 'Fumble recoveries',
  defensiveTD: 'Defensive TD',
  safeties: 'Safeties',
  blockedKicks: 'Blocked kicks',
  pointsAllowed: 'Points allowed',
};
function acceptsContestScope(
  value: { context: { leagueId: string; slateId: string; userId: string } },
  url: string,
) {
  const params = new URLSearchParams(url.split('?')[1] ?? '');
  return matchesContestScope(value.context, {
    leagueId: params.get('league') ?? '',
    slateId: params.get('slate') ?? '',
  });
}

// Each resource shares its in-flight request. Its key and generation prevent a
// late response from showing the previous week or overwriting a post-save refresh.
function useRefreshResource<T>(
  url: string | null,
  accept?: (value: T, url: string) => boolean,
) {
  const [snapshot, setSnapshot] = useState<{ url: string; data: T } | null>(
    null,
  );
  const [failure, setFailure] = useState<{
    url: string;
    message: string;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef<{
    url: string;
    controller: AbortController;
    promise: Promise<T | undefined>;
  } | null>(null);
  const generation = useRef(0);
  const scope = useRef(url);
  const refresh = useCallback(
    (force = false): Promise<T | undefined> => {
      if (!url || scope.current !== url) return Promise.resolve(undefined);
      if (!force && request.current?.url === url)
        return request.current.promise;
      request.current?.controller.abort();
      const version = ++generation.current;
      const controller = new AbortController();
      setRefreshing(true);
      const promise = (async () => {
        try {
          const response = await fetch(url, {
            signal: controller.signal,
            cache: 'no-store',
          });
          const result = await response.json();
          if (!response.ok)
            throw new Error(result.error || 'Unable to refresh your league.');
          if (accept && !accept(result as T, url))
            throw new Error('Contest response does not match the requested league and slate.');
          if (!controller.signal.aborted && version === generation.current && scope.current === url) {
            setSnapshot({ url, data: result as T });
            setFailure(null);
            return result as T;
          }
        } catch (error) {
          if (!controller.signal.aborted && version === generation.current)
            setFailure({
              url,
              message:
                error instanceof Error ? error.message : 'Unable to refresh.',
            });
        } finally {
          if (version === generation.current) {
            request.current = null;
            setRefreshing(false);
          }
        }
        return undefined;
      })();
      request.current = { url, controller, promise };
      return promise;
    },
    [url, accept],
  );
  useEffect(() => {
    scope.current = url;
    const cancel = () => {
      scope.current = null;
      ++generation.current;
      request.current?.controller.abort();
      request.current = null;
    };
    let alive = true;
    void Promise.resolve().then(() => {
      if (alive) return refresh();
    });
    return () => {
      alive = false;
      cancel();
    };
  }, [refresh, url]);
  return {
    data: snapshot?.url === url ? snapshot.data : null,
    error: failure?.url === url ? failure.message : '',
    refreshing,
    refresh,
  };
}

export function ConnectedLeague(props: {
  leagueId: string;
  initialTab?: LeagueTab;
}) {
  return <ConnectedLeagueView key={props.leagueId} {...props} />;
}

function ConnectedLeagueView({
  leagueId,
  initialTab = 'live',
}: {
  leagueId: string;
  initialTab?: LeagueTab;
}) {
  const router = useRouter();
  const tab = initialTab;
  const setTab = (next: LeagueTab) =>
    router.push(`/leagues/${encodeURIComponent(leagueId)}?view=${next}`, {
      scroll: false,
    });
  const {
    data,
    refresh: load,
    error: leagueError,
    refreshing: leagueRefreshing,
  } = useRefreshResource<LeagueData>(
    `/api/league?id=${encodeURIComponent(leagueId)}`,
  );
  const [chosenSlate, setSlate] = useState('');
  const viewContexts = resolveLeagueViewContexts(
    data ? { leagueId, season: data.league.current_season } : null,
    data?.slates.map(item => ({
      slateId: item.id, week: item.week, status: item.status, firstKickoff: item.lock_at,
    })) ?? [],
    chosenSlate,
    data?.activeSlateId ?? null,
  );
  const slate = viewContexts.selected?.slateId ?? '';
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
    acceptsContestScope,
  );
  const {
    data: liveContest,
    refresh: loadLiveContest,
    error: liveContestError,
    refreshing: liveContestRefreshing,
  } = useRefreshResource<ContestLiveState>(
    contestUrl ? `${contestUrl}&part=live` : null,
    acceptsContestScope,
  );
  const {
    data: contestAvailability,
    refresh: loadContestAvailability,
    error: contestAvailabilityError,
    refreshing: contestAvailabilityRefreshing,
  } = useRefreshResource<ContestAvailabilityState>(
    contestUrl ? `${contestUrl}&part=availability` : null,
    acceptsContestScope,
  );
  const requestedContest = { leagueId, slateId: slate, userId: data?.userId };
  const contestResponse: ContestResponse | null =
    stableContest && liveContest && contestAvailability &&
    [stableContest, liveContest, contestAvailability].every(part => matchesContestScope(part.context, requestedContest)) &&
    canComposeContestResponse(stableContest, liveContest, contestAvailability)
      ? composeContestResponse(stableContest, liveContest, contestAvailability)
      : null;
  const contestError = stableContestError || liveContestError || contestAvailabilityError;
  const contestRefreshing = stableContestRefreshing || liveContestRefreshing || contestAvailabilityRefreshing;
  // Explicit reconciliation still refreshes every part after mutations or retry.
  const loadContest = useCallback((force = false) => Promise.all([
    loadStableContest(force), loadLiveContest(force), loadContestAvailability(force),
  ]), [loadStableContest, loadLiveContest, loadContestAvailability]);
  // Temporary bridge retains the legacy UI assumption of arrays on successful reads.
  const contest = contestResponse ? toLegacyContest(contestResponse) : null;
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const mutationPending = useRef(false);
  const [messageError, setMessageError] = useState(false);
  const [invite, setInvite] = useState('');
  const [inviteCopied, setInviteCopied] = useState(false);
  const [adjustMember, setAdjustMember] = useState('');
  const [adjustDelta, setAdjustDelta] = useState('0');
  const [adjustReason, setAdjustReason] = useState('');
  const [member, setMember] = useState<string | null>(null);
  const [statPlayerId, setStatPlayerId] = useState<string | null>(null);
  const [bestOpen, setBestOpen] = useState(false);
  const [connection, setConnection] = useState('Connecting');
  const [settingsName, setSettingsName] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [cap, setCap] = useState<number | null>(null);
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
    const scheduleRefresh = (league: boolean, week: boolean, stable = false) => {
      refreshLeague ||= league;
      refreshWeek ||= week;
      refreshStable ||= stable;
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        if (!alive) return;
        if (refreshLeague) void load();
        if (refreshWeek) void loadLiveContest();
        if (refreshStable) void loadStableContest();
        refreshLeague = false;
        refreshWeek = false;
        refreshStable = false;
      }, 250);
    };
    const refreshVisible = () => {
      if (document.visibilityState === 'visible' && navigator.onLine)
        scheduleRefresh(true, true);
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
      channel.subscribe((status) => {
        if (!alive) return;
        setConnection(
          !navigator.onLine
            ? 'Offline · showing last update'
            : status === 'SUBSCRIBED'
              ? 'Connected'
              : 'Reconnecting…',
        );
        if (status === 'SUBSCRIBED') scheduleRefresh(true, true);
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
  }, [leagueId, slate, load, loadLiveContest, loadStableContest]);
  async function mutation(
    url: string,
    body: unknown,
    method: 'POST' | 'PATCH' | 'DELETE' = 'POST',
  ) {
    if (mutationPending.current) return;
    mutationPending.current = true;
    setBusy(true);
    setMessage('');
    setMessageError(false);
    try {
      const r = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setMessage('Saved.');
      await Promise.all([load(true), loadContest(true)]);
      if (method === 'PATCH') {
        setSettingsName(null);
        setPct(null);
        setCap(null);
      }
      return d;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Unable to save');
      setMessageError(true);
    } finally {
      mutationPending.current = false;
      setBusy(false);
    }
  }
  const active = data?.slates.find((s) => s.id === slate);
  const phase = resolveSelectedSlatePhase(
    active ? { status: active.status, firstKickoff: active.lock_at } : undefined,
    new Date(),
  );
  const lineupModel = contestResponse && data ? toLineupViewModel(contestResponse, {
    leagueName: data.league.name,
    week: viewContexts.selected?.week ?? 1,
    season: contestResponse.context.season ?? data.league.current_season,
    phase,
  }) : null;
  const players: Player[] =
    contest?.pool.map((p) => {
      const availability = contest.availability?.find(
        (item) => item.player_id === p.player_id,
      );
      return {
        id: p.player_id,
        name: p.nfl_players.name,
        position: p.nfl_players.position,
        team: p.nfl_players.team_id,
        opponent:
          p.games.home_team === p.nfl_players.team_id
            ? p.games.away_team
            : p.games.home_team,
        opponentRank: p.opponent_rank,
        gameId: p.game_id,
        salary: p.salary,
        average:
          p.expected_fantasy_points == null
            ? Number.NaN
            : Number(p.expected_fantasy_points),
        currentSeasonFppg:
          p.current_season_fppg == null
            ? null
            : Number(p.current_season_fppg),
        projectionConfidence: p.projection_confidence,
        projectionSummary: p.projection_summary,
        status:
          p.current_availability?.status ?? availability?.availability_status ?? 'active',
        availabilityStatus: p.current_availability?.status ?? null,
        availabilityRawStatus: p.current_availability?.injury_status ?? null,
        availabilityPracticeSquad: p.current_availability?.practice_squad ?? false,
        number: p.nfl_players.jersey_number ?? 0,
        available:
          p.nfl_players.active && (availability?.available_for_game ?? true),
        stats:
          contest.stats!.find((s) => s.player_id === p.player_id)?.stats ?? {},
      };
    }) ?? [];
  const games: Game[] = Array.from(
    new Map(
      contest?.pool.map((p) => [
        p.games.id,
        {
          id: p.games.id,
          home: p.games.home_team,
          away: p.games.away_team,
          kickoff: p.games.kickoff,
          status: p.games.status,
          clock: p.games.clock,
          homeScore: p.games.home_score,
          awayScore: p.games.away_score,
        },
      ]) ?? [],
    ).values(),
  );
  const entries =
    contest?.lineups!.map((l) => ({
      id: l.user_id,
      name:
        data?.members.find((m) => m.user_id === l.user_id)?.profiles
          .display_name ?? 'Former member',
      teamName: '',
      color: '#559ef8',
      playerIds: [...l.lineup_players]
        .sort((a, b) => a.slot - b.slot)
        .map((p) => p.player_id),
      submittedAt: l.submitted_at,
      locked: !!l.locked_at,
    })) ?? [];
  const state: DemoState = {
    phase,
    tick: 0,
    week: active?.week ?? 1,
    leagueName: data?.league.name ?? '',
    settings: {
      percentage: Number(
        contest?.distribution?.scoring_percentage ??
          data?.league.scoring_percentage ??
          0.6,
      ),
      maximum:
        contest?.distribution?.maximum_scoring_positions ??
        data?.league.maximum_scoring_positions ??
        10,
      tiePolicy: 'earliest_submission',
    },
    players,
    games,
    entries,
    events: [],
    history: [],
    draft:
      entries.find((e) => e.id === contest?.userId)?.playerIds ??
      Array(9).fill(''),
    saved: entries.some((e) => e.id === contest?.userId),
  };
  const adapted = {
    state,
    positions: contest?.distribution?.scoring_positions ?? 0,
    playerScores: Object.fromEntries(
      contest?.stats!.map((s) => [s.player_id, Number(s.fantasy_points)]) ?? [],
    ),
    results:
      contest?.results!.map((r) => ({
        id: r.user_id,
        rank: r.finish,
        score: Number(r.fantasy_score),
        points: r.league_points,
        tied: r.tied,
      })) ?? ([] as RankedResult[]),
  };
  const allGamesFinal =
    games.length > 0 && games.every((game) => game.status === 'final');
  const finalPoints = (playerId: string) => {
    const points = adapted.playerScores[playerId];
    return Number.isFinite(points) ? points : 0;
  };
  const lowestFinalPoints = Math.min(
    0,
    ...Object.values(adapted.playerScores).filter(Number.isFinite),
  );
  const bestLineup =
    bestOpen && allGamesFinal
      ? optimizeLineup(
          players
            .filter(
              (player) =>
                Number.isSafeInteger(player.salary) && player.salary >= 0,
            )
            .map((player) => ({
              playerId: player.id,
              position: player.position,
              projectedFp: finalPoints(player.id) - lowestFinalPoints,
              salary: player.salary,
              eligible: player.available,
            })),
          50_000,
        )
      : null;
  const commissioner = !!data && data.userId === data.league.commissioner_id;
  const selectedLineup = entries.find((e) => e.id === member);
  const ownLineup = entries.find((e) => e.id === contest?.userId);
  const statPlayer = players.find((player) => player.id === statPlayerId);
  const statGame = games.find((game) => game.id === statPlayer?.gameId);
  const comparingOpponent = !!member && member !== contest?.userId;
  const selectedScore =
    adapted.results.find((result) => result.id === member)?.score ?? 0;
  const ownScore =
    adapted.results.find((result) => result.id === contest?.userId)?.score ?? 0;
  const postgamePlayer = (id: string | undefined) => {
    const player = players.find((item) => item.id === id);
    return (
      <div className="live-player">
        <strong>{player?.name ?? 'Player unavailable'}</strong>
        <span>{id ? finalPoints(id).toFixed(1) : '0.0'} pts</span>
        <span>{player ? `$${player.salary.toLocaleString()}` : '—'}</span>
      </div>
    );
  };
  const statStatus =
    statGame?.status === 'final'
      ? 'FINAL'
      : statGame?.status === 'live' || statGame?.status === 'halftime'
        ? 'LIVE'
        : 'Not started';
  const visibleStatFields = statPlayer
    ? playerStatFields[statPlayer.position].filter(
        (field) => typeof statPlayer.stats[field] === 'number',
      )
    : [];
  const lineupTotals = (ids: readonly string[]) => ({
    points: ids.reduce((sum, id) => sum + finalPoints(id), 0),
    salary: ids.reduce(
      (sum, id) => sum + (players.find((player) => player.id === id)?.salary ?? 0),
      0,
    ),
  });
  const ownPostgameTotals = lineupTotals(ownLineup?.playerIds ?? []);
  const bestPostgameTotals = lineupTotals(bestLineup?.playerIds ?? []);
  const livePlayer = (id: string | undefined, own: boolean) => {
    if (!id || id === 'hidden')
      return (
        <div className="live-player hidden-player">
          <strong>{own ? 'No player selected' : 'Not started yet'}</strong>
        </div>
      );
    const player = players.find((item) => item.id === id);
    const game = games.find((item) => item.id === player?.gameId);
    const started = !!game && game.status !== 'upcoming';
    if (!own && !started)
      return (
        <div className="live-player hidden-player">
          <strong>Not started yet</strong>
        </div>
      );
    const gameStatus =
      game?.status === 'final'
        ? 'FINAL'
        : game?.status === 'live' || game?.status === 'halftime'
          ? 'LIVE'
          : null;
    return (
      <div className="live-player">
        {player ? (
          <button
            className="live-player-name"
            type="button"
            onClick={() => setStatPlayerId(player.id)}
          >
            {player.name}
          </button>
        ) : (
          <strong>Player unavailable</strong>
        )}
        <span>
          {started
            ? `${(adapted.playerScores[id] ?? 0).toFixed(1)} pts`
            : 'Not started'}
        </span>
        {started && gameStatus && (
          <span
            className={`live-status ${gameStatus === 'LIVE' ? 'live' : 'final'}`}
          >
            {gameStatus}
          </span>
        )}
      </div>
    );
  };
  const completedWeeks = data ? resolveFinalizedHistorySlates(data.slates) : undefined;
  const userSeasonPoints =
    data?.results
      .filter((result) => !result.provisional && result.user_id === data.userId)
      .reduce((total, result) => total + result.league_points, 0) ?? 0;
  const seasonStandings = (data?.members ?? [])
    .map((leagueMember) => {
      const finalized = (data?.results ?? []).filter(
        (result) =>
          !result.provisional && result.user_id === leagueMember.user_id,
      );
      return {
        id: leagueMember.user_id,
        name: leagueMember.profiles.display_name,
        points: finalized.reduce(
          (total, result) => total + result.league_points,
          0,
        ),
        fantasyPoints: finalized.reduce(
          (total, result) => total + Number(result.fantasy_score),
          0,
        ),
      };
    })
    .sort(
      (a, b) =>
        b.points - a.points ||
        b.fantasyPoints - a.fantasyPoints ||
        a.name.localeCompare(b.name),
    )
    .map((standing, index) => ({ ...standing, rank: index + 1 }));
  const podiumMembers = [2, 1, 3]
    .map((rank) => seasonStandings.find((standing) => standing.rank === rank))
    .filter((standing): standing is (typeof seasonStandings)[number] =>
      Boolean(standing),
    );
  const currentUser = data?.members.find(
    (leagueMember) => leagueMember.user_id === data?.userId,
  );
  const currentWeekSubmissions = new Map(
    (data?.lineupStatuses ?? []).map((submission) => [
      submission.user_id,
      submission,
    ]),
  );
  const currentLineupIds = (ownLineup?.playerIds ?? []).filter(
    (playerId) => playerId && playerId !== 'hidden',
  );
  const currentLineupSalary = currentLineupIds.reduce(
    (total, playerId) =>
      total + (players.find((player) => player.id === playerId)?.salary ?? 0),
    0,
  );
  const lineupStatus = state.saved
    ? phase === 'upcoming'
      ? 'Submitted'
      : 'Locked'
    : 'Not submitted';

  const navigation: NavigationItem[] = [
    {
      id: 'live',
      label: 'Game day',
      icon: Activity,
      href: `/leagues/${leagueId}?view=live`,
    },
    {
      id: 'lineup',
      label: 'Lineup',
      icon: LayoutDashboard,
      href: `/leagues/${leagueId}?view=lineup`,
    },
    {
      id: 'standings',
      label: 'Standings',
      icon: Trophy,
      href: `/leagues/${leagueId}?view=standings`,
    },
    {
      id: 'history',
      label: 'Weekly history',
      icon: History,
      href: `/leagues/${leagueId}?view=history`,
    },
    {
      id: 'members',
      label: commissioner ? 'Members & settings' : 'Members',
      icon: Users,
      href: `/leagues/${leagueId}?view=members`,
    },
    { id: 'profile', label: 'Your profile', icon: UserRound, href: `/profile?league=${leagueId}` },
    {
      id: 'schedule',
      label: 'NFL schedule',
      icon: CalendarDays,
      href: `/schedule?league=${leagueId}`,
    },
    {
      id: 'switch',
      label: 'Switch league',
      icon: ArrowLeftRight,
      href: '/leagues',
    },
    {
      id: 'signout',
      label: 'Sign out',
      icon: LogOut,
      disabled: busy,
      onSelect: () => {
        if (mutationPending.current) return;
        mutationPending.current = true;
        setBusy(true);
        void browserClient()
          .auth.signOut()
          .then(({ error }) => {
            if (error) throw error;
            router.push('/auth');
            router.refresh();
          })
          .catch((error) => {
            setMessage(
              error instanceof Error ? error.message : 'Unable to sign out.',
            );
            setMessageError(true);
          })
          .finally(() => {
            mutationPending.current = false;
            setBusy(false);
          });
      },
    },
  ];
  const leagueSectionTabs: { view: LeagueTab; label: string }[] = [
    { view: 'live', label: 'Overview' },
    { view: 'lineup', label: 'Lineup' },
    { view: 'standings', label: 'Standings' },
    { view: 'history', label: 'Results' },
    { view: 'members', label: 'Members' },
  ];
  if (!data)
    return (
      <main className="page">
        <Link className="brand" href="/leagues">
          podium<span className="gold">.</span>
        </Link>
        {leagueError ? (
          <div className="notice error" role="alert">
            {leagueError}
            <button className="btn" onClick={() => void load()}>
              Try again
            </button>
            <Link className="btn" href="/leagues">
              Back to your leagues
            </Link>
          </div>
        ) : (
          <output className="panel dashboard-loading">
            Loading your league…
          </output>
        )}
      </main>
    );
  return (
    <LeagueShell
      name={data.league.name}
      active={tab}
      items={navigation}
      connection={connection}
      pageClassName={
        tab === 'live'
          ? 'game-day-view'
          : tab === 'standings'
            ? 'standings-view-page'
          : tab === 'lineup'
            ? 'lineup-view-page'
            : undefined
      }
    >
      {tab === 'live' ? (
        <header className="league-overview-header">
          <Link
            className="league-back-button"
            href="/leagues"
            aria-label="Back to your leagues"
          >
            <ChevronLeft size={24} />
          </Link>
          <span className="league-icon" aria-hidden="true">
            <Trophy size={25} />
          </span>
          <div className="league-overview-title">
            <h1>{data.league.name}</h1>
            <p>
              {data.members.length}{' '}
              {data.members.length === 1 ? 'member' : 'members'}
              {commissioner ? ' · Commissioner' : ''}
            </p>
          </div>
          <Link
            className="league-settings-button"
            href={`/leagues/${leagueId}?view=members`}
            aria-label="League settings"
          >
            <Settings size={23} />
          </Link>
        </header>
      ) : (
        <div className="page-heading">
          <div>
            <span className="eyebrow">
              {data.league.current_season} SEASON · PRIVATE LEAGUE
            </span>
            <h1 style={{ marginTop: 12 }}>{data.league.name}</h1>
            <p className="heading-sub">
              {active
                ? `Week ${active.week} · First kickoff ${new Date(active.lock_at).toLocaleString('en-US', { timeZone: 'America/New_York' })} ET`
                : 'No slate has been published for this season yet.'}
            </p>
          </div>
          {data.slates.length ? (
            <div className="week-controls">
              <label className="muted" style={{ fontSize: 13 }}>
                Week{' '}
                <select
                  className="input"
                  value={slate}
                  disabled={busy}
                  onChange={(e) => setSlate(e.target.value)}
                >
                  {data.slates.map((weekOption) => (
                    <option key={weekOption.id} value={weekOption.id}>
                      Week {weekOption.week} · {weekOption.status}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}
        </div>
      )}
      <nav className="league-section-tabs" aria-label="League sections">
        {leagueSectionTabs.map(({ view, label }) => (
          <Link
            key={view}
            className={tab === view ? 'active' : undefined}
            href={`/leagues/${leagueId}?view=${view}`}
            aria-current={tab === view ? 'page' : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      {message && tab !== 'lineup' && (
        <output
          className={messageError ? 'notice error' : 'notice'}
          aria-live={messageError ? 'assertive' : 'polite'}
        >
          {message}
        </output>
      )}
      {busy && tab !== 'lineup' && <output className="notice">Saving your changes…</output>}
      {(leagueError || contestError) && (
        <div className="notice error" role="alert">
          Showing the last available update. {leagueError || contestError}
          <button
            className="btn"
            disabled={leagueRefreshing || contestRefreshing}
            onClick={() => {
              void load();
              void loadContest();
            }}
          >
            Retry refresh
          </button>
        </div>
      )}
      {connection !== 'Connected' && (
        <output className="connection-notice">
          {connection}. Scores may be behind; automatic checks continue every
          minute.
        </output>
      )}
      {active && tab !== 'live' && tab !== 'lineup' && (
        <p className="contest-state">
          <span className="pill">
            {phase === 'final' ? 'FINAL' : phase === 'live' ? 'LOCKED' : 'OPEN'}
          </span>
          {phase === 'final'
            ? 'This week is final. Any corrections are recorded.'
            : phase === 'live'
              ? 'Games are underway. Started players are locked; later games remain editable.'
              : state.saved
                ? 'Your lineup is submitted. You can edit until kickoff.'
                : 'Build your starting nine before the slate locks.'}
        </p>
      )}
      {slate && !contest && !contestError && (
        <output className="notice">
          Loading Week {active?.week} players and results…
        </output>
      )}
      {phase === 'live' &&
        contest &&
        games.length > 0 &&
        games.every((g) => g.status === 'upcoming') && (
          <output className="notice">
            Kickoff has passed. Waiting for the provider’s first game update.
          </output>
        )}
      {tab !== 'live' && tab !== 'lineup' && (
        <section
          className={`league-summary ${tab === 'standings' ? 'standings-summary' : ''}`}
          aria-label="League overview"
        >
          <article>
            {tab === 'standings' && <span className="standings-summary-icon"><Users size={15} /></span>}
            <span>Members</span>
            <strong>{data.members.length}</strong>
          </article>
          <article>
            {tab === 'standings' && <span className="standings-summary-icon"><Trophy size={15} /></span>}
            <span>Your Podium Points</span>
            <strong>{userSeasonPoints}</strong>
          </article>
          <article>
            {tab === 'standings' && <span className="standings-summary-icon"><CalendarDays size={15} /></span>}
            <span>Current week</span>
            <strong>{active ? `Week ${active.week}` : 'Not published'}</strong>
          </article>
          <article>
            {tab === 'standings' && <span className="standings-summary-icon"><Activity size={15} /></span>}
            <span>Contest status</span>
            <strong>{active ? phase : 'Preparing'}</strong>
          </article>
        </section>
      )}
      {tab === 'lineup' &&
        (lineupModel && lineupModel.players.length ? (
          <Builder
            key={slate}
            model={lineupModel}
            busy={busy}
            gameDayHref={`/leagues/${leagueId}?view=live`}
            onSubmit={async (ids) => {
              const saved = await mutation('/api/lineups', {
                leagueId,
                slateId: slate,
                playerIds: ids,
              });
              if (!saved)
                throw new Error(
                  'Unable to submit your lineup. Your draft is preserved; review the error above and try again.',
                );
            }}
          />
        ) : (
          <div className="panel panel-heading">
            <p>
              {slate && !contest
                ? 'Waiting for this week’s player pool.'
                : 'Players and salaries will appear when the platform administrator publishes this week’s slate.'}
            </p>
          </div>
        ))}
      {tab === 'live' && (
        <>
          <div className="league-overview-layout">
            <section
              className="current-podium-card"
              aria-labelledby="current-podium-title"
            >
              <div className="current-podium-heading">
                <h2 id="current-podium-title">
                  <Trophy size={22} aria-hidden="true" />
                  Current Podium
                </h2>
                {phase === 'live' && (
                  <span className="live-standings-badge">
                    <i aria-hidden="true" /> Live Standings
                  </span>
                )}
              </div>
              <div className="podium-stage">
                {podiumMembers.map((standing) => (
                  <article
                    className={`podium-place place-${standing.rank}`}
                    key={standing.id}
                  >
                    <span className="podium-place-marker">
                      {standing.rank === 1 && (
                        <Crown
                          className="podium-crown"
                          size={28}
                          strokeWidth={2.4}
                          aria-hidden="true"
                        />
                      )}
                      <span className="podium-rank">
                        {standing.rank === 1
                          ? '1st'
                          : standing.rank === 2
                            ? '2nd'
                            : '3rd'}
                      </span>
                    </span>
                    <svg
                      className="podium-shell"
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      aria-hidden="true"
                      focusable="false"
                    >
                      <defs>
                        <linearGradient
                          id={`podium-front-${standing.rank}`}
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <stop
                            offset="0"
                            stopColor="var(--podium-front-top)"
                          />
                          <stop
                            offset="0.3"
                            stopColor="var(--podium-front-mid)"
                          />
                          <stop
                            offset="1"
                            stopColor="var(--podium-front-bottom)"
                          />
                        </linearGradient>
                        <linearGradient
                          id={`podium-top-${standing.rank}`}
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <stop
                            offset="0"
                            stopColor="var(--podium-top-highlight)"
                          />
                          <stop
                            offset="1"
                            stopColor="var(--podium-top-shadow)"
                          />
                        </linearGradient>
                        <linearGradient
                          id={`podium-reflection-${standing.rank}`}
                          x1="0"
                          y1="0"
                          x2="1"
                          y2="1"
                        >
                          <stop offset="0" stopColor="#ffffff20" />
                          <stop offset="0.42" stopColor="#ffffff05" />
                          <stop offset="0.72" stopColor="#ffffff00" />
                        </linearGradient>
                      </defs>
                      <path
                        className="podium-shell-front"
                        d="M4 8 H96 Q98 8 98 12 V96 Q98 99 95 99 H5 Q2 99 2 96 V12 Q2 8 4 8 Z"
                        fill={`url(#podium-front-${standing.rank})`}
                      />
                      <path
                        className="podium-shell-reflection"
                        d="M5 9 H34 L21 99 H5 Q2 99 2 96 V12 Q2 9 5 9 Z"
                        fill={`url(#podium-reflection-${standing.rank})`}
                      />
                      <path
                        className="podium-shell-top"
                        d="M7 1 H93 Q97 1 98 4 L99 7 Q99 9 96 9 H4 Q1 9 1 7 L2 4 Q3 1 7 1 Z"
                        fill={`url(#podium-top-${standing.rank})`}
                      />
                      <path
                        className="podium-shell-top-edge"
                        d="M4 8 H96"
                      />
                      <path
                        className="podium-shell-side-edge"
                        d="M98 12 V95"
                      />
                    </svg>
                    <span className="podium-content">
                      <span className="podium-avatar" aria-hidden="true">
                        {standing.name.trim().charAt(0).toUpperCase() || '?'}
                      </span>
                      <strong title={standing.name}>{standing.name}</strong>
                      <span className="podium-points">
                        {standing.points}{' '}
                        {standing.points === 1 ? 'pt' : 'pts'}
                      </span>
                    </span>
                  </article>
                ))}
                <span className="podium-base" aria-hidden="true" />
              </div>
              <p className="podium-explainer">
                League leaders · Ties broken by total fantasy points.
              </p>
              <Link
                className="btn primary podium-lineup-action"
                href={`/leagues/${leagueId}?view=lineup`}
              >
                Build / Edit Lineup
              </Link>
            </section>

            <section
              className="overview-quick-actions"
              aria-label="League shortcuts"
            >
              <Link href={`/leagues/${leagueId}?view=standings`}>
                <span className="quick-action-icon">
                  <Trophy size={22} />
                </span>
                <span>
                  <strong>Standings</strong>
                  <small>View current rankings</small>
                </span>
                <ChevronRight size={20} aria-hidden="true" />
              </Link>
              <Link href={`/leagues/${leagueId}?view=history`}>
                <span className="quick-action-icon">
                  <History size={22} />
                </span>
                <span>
                  <strong>Results</strong>
                  <small>Past weeks &amp; history</small>
                </span>
                <ChevronRight size={20} aria-hidden="true" />
              </Link>
              <Link href={`/leagues/${leagueId}?view=members`}>
                <span className="quick-action-icon">
                  <Users size={22} />
                </span>
                <span>
                  <strong>League</strong>
                  <small>View members &amp; lineup status</small>
                </span>
                <ChevronRight size={20} aria-hidden="true" />
              </Link>
              <Link href={`/leagues/${leagueId}?view=members`}>
                <span className="quick-action-icon">
                  <Settings size={22} />
                </span>
                <span>
                  <strong>League Settings</strong>
                  <small>Rules, scoring &amp; preferences</small>
                </span>
                <ChevronRight size={20} aria-hidden="true" />
              </Link>
            </section>

            <section className="your-team-card" aria-labelledby="your-team-title">
              <div className="your-team-heading">
                <h2 id="your-team-title">Your Team</h2>
                <Link href={`/leagues/${leagueId}?view=lineup`}>
                  View Lineup <ChevronRight size={18} aria-hidden="true" />
                </Link>
              </div>
              <div className="your-team-content">
                <span className="your-team-avatar" aria-hidden="true">
                  {(currentUser?.profiles.display_name ?? '')
                    .trim()
                    .charAt(0)
                    .toUpperCase() || '?'}
                </span>
                <div className="your-team-identity">
                  <strong>{currentUser?.profiles.display_name ?? 'You'}</strong>
                  <span className={state.saved ? 'submitted' : 'not-submitted'}>
                    {lineupStatus}
                  </span>
                </div>
                <div className="your-team-stat">
                  <strong>
                    $
                    {Math.max(0, 50000 - currentLineupSalary).toLocaleString()}
                  </strong>
                  <span>Remaining</span>
                </div>
                <div className="your-team-stat">
                  <strong>
                    {currentLineupIds.length} / {ROSTER.length}
                  </strong>
                  <span>Players</span>
                </div>
              </div>
            </section>
          </div>

          <section className="overview-weekly-section" aria-labelledby="current-week-title">
            <div className="overview-weekly-heading">
              <div>
                <span className="eyebrow">CURRENT WEEK</span>
                <h2 id="current-week-title">
                  {active ? `Week ${active.week}` : 'Preparing next slate'}
                </h2>
                {active && <span className="pill">{phase.toUpperCase()}</span>}
              </div>
              {data.slates.length ? (
                <div className="week-controls">
                  <select
                    className="input"
                    aria-label="Select week"
                    value={slate}
                    disabled={busy}
                    onChange={(event) => setSlate(event.target.value)}
                  >
                    {data.slates.map((weekOption) => (
                      <option key={weekOption.id} value={weekOption.id}>
                        Week {weekOption.week} · {weekOption.status}
                      </option>
                    ))}
                  </select>
                  {allGamesFinal && (
                    <button className="btn ghost" onClick={() => setBestOpen(true)}>
                      Best Lineup
                    </button>
                  )}
                </div>
              ) : null}
            </div>
          </section>
          <div className="main-grid overview-live-grid">
            <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>
                  {phase === 'final' ? 'Final results' : 'Weekly leaderboard'}
                </h2>
                <p>
                  {contest?.distribution
                    ? `${contest.distribution.participant_count} participants · Top ${contest.distribution.scoring_positions} earn points`
                    : 'Participation freezes at kickoff'}
                </p>
              </div>
              <span className="pill">{phase.toUpperCase()}</span>
            </div>
            {adapted.results.length ? (
              <div className="table-wrap">
                <table
                  className="standings-table responsive-table weekly-leaderboard-table"
                  aria-label="Weekly leaderboard"
                >
                  <thead>
                    <tr>
                      <th scope="col">RANK</th>
                      <th scope="col">MEMBER</th>
                      <th scope="col">FPTS</th>
                      <th scope="col">GAP</th>
                      <th scope="col">PTS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {adapted.results.map((r) => (
                      <tr key={r.id}>
                        <td data-label="Rank">
                          #{r.rank}
                          {r.tied ? ' · TIE' : ''}
                        </td>
                        <td data-label="Member" data-primary="true">
                          <button
                            className="btn ghost"
                            onClick={() => setMember(r.id)}
                          >
                            {entries.find((e) => e.id === r.id)?.name ??
                              'Member'}
                          </button>
                        </td>
                        <td data-label="Fantasy points">
                          <button
                            className="btn ghost live-score-button"
                            aria-label={`View live roster matchup with ${entries.find((entry) => entry.id === r.id)?.name ?? 'member'}`}
                            onClick={() => setMember(r.id)}
                          >
                            {r.score.toFixed(2)}
                          </button>
                        </td>
                        <td data-label="From lead">
                          {(adapted.results[0].score - r.score).toFixed(2)}
                        </td>
                        <td data-label="League points" className="gold">
                          <span className="league-points-value">+{r.points}</span>
                          <small className="result-certainty">
                            {contest?.results!.find(
                              (result) => result.user_id === r.id,
                            )?.provisional
                              ? 'Provisional'
                              : 'Final'}
                          </small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="rules-list">
                {!contest && slate
                  ? 'Loading this week’s field…'
                  : phase !== 'upcoming'
                    ? 'No results have been recorded for this week yet.'
                    : state.saved
                      ? 'Your lineup is submitted. The leaderboard opens at kickoff.'
                      : 'Submit a lineup to join this week’s points race.'}
              </p>
            )}
            <div className="panel-footer">
              {phase === 'final'
                ? 'Finalized results. Corrections are versioned.'
                : 'League points are provisional until all games are final.'}
            </div>
            </section>
            <section className="panel">
            <div className="panel-heading">
              <h2>Stat changes</h2>
            </div>
            <div className="activity">
              {contest?.events!.length ? (
                contest.events!.map((e) => (
                  <div className="event" key={e.id}>
                    <div>
                      <strong>
                        {players.find((p) => p.id === e.player_id)?.name}{' '}
                        {Number(e.delta) >= 0 ? '+' : ''}
                        {Number(e.delta).toFixed(2)} FPTS
                      </strong>
                      <p className="muted">
                        {Object.entries(e.stats_after)
                          .filter(
                            ([k, v]) =>
                              v !== e.stats_before[k as keyof Player['stats']],
                          )
                          .map(
                            ([k, v]) =>
                              `${k}: ${e.stats_before[k as keyof Player['stats']] ?? 0} → ${v}`,
                          )
                          .join(' · ')}
                      </p>
                    </div>
                  </div>
                ))
              ) : (
                <p className="empty-feed">
                  No stat changes recorded for this slate yet.
                </p>
              )}
            </div>
            </section>
          </div>
        </>
      )}
      {tab === 'standings' && (
        <section className="panel">
          <div className="panel-heading">
            <h2>Season Standings</h2>
            <span className="muted">Finalized weeks only</span>
          </div>
          <div className="table-wrap">
            <table
              className="standings-table responsive-table season-standings-table"
              aria-label="Season standings"
            >
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">Member</th>
                  <th scope="col">Points</th>
                  <th scope="col">Wins</th>
                  <th scope="col">Finishes</th>
                  <th scope="col">Weeks</th>
                  <th scope="col">Total FP</th>
                </tr>
              </thead>
              <tbody>
                {data?.members
                  .map((m) => {
                    const rows = data.results.filter(
                      (r) => !r.provisional && r.user_id === m.user_id,
                    );
                    return {
                      name: m.profiles.display_name,
                      id: m.user_id,
                      points: rows.reduce((n, r) => n + r.league_points, 0),
                      wins: rows.filter((r) => r.finish === 1).length,
                      finishes: rows.filter((r) => r.league_points > 0).length,
                      weeks: rows.length,
                      total: rows.reduce(
                        (n, r) => n + Number(r.fantasy_score),
                        0,
                      ),
                    };
                  })
                  .sort((a, b) => b.points - a.points || b.total - a.total)
                  .map((m, index) => (
                    <tr key={m.id}>
                      <td data-label="#">#{index + 1}</td>
                      <td data-label="Member" data-primary="true">
                        <span className="standings-member">
                          <span className="standings-member-avatar" aria-hidden="true">
                            {m.name.trim().charAt(0).toUpperCase() || '?'}
                          </span>
                          <span className="standings-member-name">{m.name}</span>
                        </span>
                      </td>
                      <td data-label="Points" className="gold">
                        {m.points}
                      </td>
                      <td data-label="Wins">{m.wins}</td>
                      <td data-label="Finishes">{m.finishes}</td>
                      <td data-label="Weeks">{m.weeks}</td>
                      <td data-label="Total FP">{m.total.toFixed(2)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {tab === 'history' && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Weekly history</h2>
              <p>Only finalized weeks count toward season standings.</p>
            </div>
            <span className="pill">{completedWeeks?.length ?? 0} FINAL</span>
          </div>
          {completedWeeks?.length ? (
            <div className="table-wrap">
              <table
                className="standings-table responsive-table"
                aria-label="Weekly history"
              >
                <thead>
                  <tr>
                    <th scope="col">WEEK</th>
                    <th scope="col">YOUR FINISH</th>
                    <th scope="col">FPTS</th>
                    <th scope="col">PODIUM POINTS</th>
                    <th scope="col">PARTICIPANTS</th>
                  </tr>
                </thead>
                <tbody>
                  {completedWeeks.map((week) => {
                    const result = data.results.find(
                      (item) =>
                        item.slate_id === week.id &&
                        item.user_id === data.userId &&
                        !item.provisional,
                    );
                    const participants = data.results.filter(
                      (item) => item.slate_id === week.id && !item.provisional,
                    ).length;
                    return (
                      <tr key={week.id}>
                        <td data-label="Week" data-primary="true">
                          <button
                            className="btn ghost"
                            disabled={busy}
                            onClick={() => {
                              setSlate(week.id);
                              setMember(null);
                              setTab('live');
                            }}
                          >
                            Week {week.week} · View results →
                          </button>
                        </td>
                        <td data-label="Your finish">
                          {result ? `#${result.finish}` : 'Did not enter'}
                        </td>
                        <td data-label="Fantasy points">
                          {result
                            ? Number(result.fantasy_score).toFixed(2)
                            : '—'}
                        </td>
                        <td data-label="Podium points" className="gold">
                          {result ? `+${result.league_points}` : '—'}
                        </td>
                        <td data-label="Participants">{participants}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="dashboard-empty">
              <strong>Your season history will build here.</strong>
              <p>The first finalized Sunday will appear automatically.</p>
            </div>
          )}
        </section>
      )}
      {tab === 'members' && (
        <div className="settings-grid">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>Your crew</h2>
                <p>Current week lineup status</p>
              </div>
            </div>
            {!data.members.length && (
              <p className="rules-list">No members to display.</p>
            )}
            {data?.members.map((m) => (
              <div className="slot-row member-status-row" key={m.user_id}>
                <span className="member-status-avatar" aria-hidden="true">
                  {m.profiles.display_name.trim().charAt(0).toUpperCase() || '?'}
                </span>
                <div className="member-status-identity">
                  <strong>{m.profiles.display_name}</strong>
                  <p className="member-sub">
                    {m.role === 'commissioner' ? 'Commissioner' : 'Member'}
                  </p>
                </div>
                <span
                  className={`member-submission-status ${currentWeekSubmissions.has(m.user_id) ? 'submitted' : 'not-submitted'}`}
                >
                  <i aria-hidden="true" />
                  {currentWeekSubmissions.has(m.user_id)
                    ? 'Submitted'
                    : 'Not Submitted'}
                </span>
                {commissioner && m.user_id !== data.userId && (
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => {
                      if (
                        window.confirm(
                          `Remove ${m.profiles.display_name}? Their historical results will remain.`,
                        )
                      )
                        void mutation(
                          '/api/league',
                          { leagueId, memberId: m.user_id },
                          'DELETE',
                        );
                    }}
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </section>
          {commissioner && (
            <section className="panel">
              <div className="panel-heading">
                <h2>Commissioner tools</h2>
              </div>
              <form
                className="form-stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  void mutation(
                    '/api/league',
                    {
                      leagueId,
                      name: settingsName ?? data.league.name,
                      percentage:
                        (pct ?? Number(data.league.scoring_percentage) * 100) /
                        100,
                      maximum: cap ?? data.league.maximum_scoring_positions,
                    },
                    'PATCH',
                  );
                }}
              >
                <label>
                  League name
                  <input
                    disabled={busy}
                    className="input"
                    value={settingsName ?? data.league.name}
                    onChange={(e) => setSettingsName(e.target.value)}
                    required
                  />
                </label>
                <label>
                  Scoring percentage
                  <input
                    disabled={busy}
                    className="input"
                    type="number"
                    min={0}
                    max={100}
                    value={pct ?? Number(data.league.scoring_percentage) * 100}
                    onChange={(e) => setPct(Number(e.target.value))}
                  />
                </label>
                <label>
                  Maximum positions
                  <input
                    disabled={busy}
                    className="input"
                    type="number"
                    min={1}
                    max={100}
                    value={cap ?? data.league.maximum_scoring_positions}
                    onChange={(e) => setCap(Number(e.target.value))}
                  />
                </label>
                <p className="member-sub">
                  Changes apply to future unlocked weeks.
                </p>
                <button className="btn primary" disabled={busy}>
                  Save settings
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={async () => {
                    const d = await mutation('/api/commissioner', {
                      leagueId,
                      slateId: slate || undefined,
                      action: 'invite',
                    });
                    if (d) {
                      setInvite(d.code);
                      setInviteCopied(false);
                    }
                  }}
                >
                  Generate invitation
                </button>
                {invite && (
                  <div className="notice invite-code">
                    <span>
                      Invite code: <strong>{invite}</strong>
                    </span>
                    <button
                      type="button"
                      className="btn"
                      onClick={async () => {
                        await navigator.clipboard.writeText(invite);
                        setInviteCopied(true);
                      }}
                    >
                      {inviteCopied ? 'Copied' : 'Copy code'}
                    </button>
                  </div>
                )}
                <button
                  type="button"
                  className="btn"
                  disabled={busy || phase !== 'final'}
                  onClick={() =>
                    mutation('/api/commissioner', {
                      leagueId,
                      slateId: slate,
                      action: 'recalculate',
                    })
                  }
                >
                  Recalculate final results
                </button>
                {phase === 'final' && (
                  <>
                    <h3>Exceptional score correction</h3>
                    <label>
                      Member
                      <select
                        className="input"
                        disabled={busy}
                        value={adjustMember}
                        onChange={(e) => setAdjustMember(e.target.value)}
                      >
                        <option value="">Choose a participant</option>
                        {contest?.results!.map((r) => (
                          <option key={r.user_id} value={r.user_id}>
                            {data?.members.find((m) => m.user_id === r.user_id)
                              ?.profiles.display_name ?? r.user_id}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Fantasy point adjustment
                      <input
                        disabled={busy}
                        className="input"
                        type="number"
                        step=".01"
                        min={-1000}
                        max={1000}
                        value={adjustDelta}
                        onChange={(e) => setAdjustDelta(e.target.value)}
                      />
                    </label>
                    <label>
                      Reason (visible in the audit history)
                      <input
                        disabled={busy}
                        className="input"
                        minLength={10}
                        maxLength={500}
                        value={adjustReason}
                        onChange={(e) => setAdjustReason(e.target.value)}
                      />
                    </label>
                    <p className="member-sub">
                      Replaces this member’s prior adjustment. Raw statistics
                      are preserved.
                    </p>
                    <button
                      type="button"
                      className="btn"
                      disabled={
                        busy || !adjustMember || adjustReason.length < 10
                      }
                      onClick={() =>
                        mutation('/api/commissioner', {
                          leagueId,
                          slateId: slate,
                          action: 'adjust',
                          memberId: adjustMember,
                          delta: Number(adjustDelta),
                          reason: adjustReason,
                        })
                      }
                    >
                      Apply correction and recalculate
                    </button>
                  </>
                )}
              </form>
            </section>
          )}
        </div>
      )}
      <Dialog open={!!member} onOpenChange={(open) => !open && setMember(null)}>
        <DialogContent className="live-comparison-dialog">
          <DialogTitle>
            {comparingOpponent
              ? `Live matchup · ${selectedLineup?.name ?? 'Opponent'}`
              : 'My live roster'}
          </DialogTitle>
          <DialogDescription>
            Week {active?.week} · Live fantasy points
          </DialogDescription>
          <div className="modal-roster live-comparison">
            {(!selectedLineup || (comparingOpponent && !ownLineup)) && (
              <p className="notice">
                {phase === 'upcoming'
                  ? 'Other members’ lineups become visible after kickoff.'
                  : 'No submitted lineup is available for this member.'}
              </p>
            )}
            {selectedLineup && (!comparingOpponent || ownLineup) && (
              <>
                <div
                  className={`live-comparison-head ${comparingOpponent ? '' : 'own-only'}`}
                >
                  <div>
                    <span>ME</span>
                    <strong>{ownScore.toFixed(1)} pts</strong>
                  </div>
                  {comparingOpponent && <b>VS</b>}
                  {comparingOpponent && (
                    <div>
                      <span>{selectedLineup.name}</span>
                      <strong>{selectedScore.toFixed(1)} pts</strong>
                    </div>
                  )}
                </div>
                <div className={comparingOpponent ? '' : 'own-live-roster'}>
                  {ROSTER.map((slot, index) => (
                    <div
                      className={`live-comparison-row ${comparingOpponent ? '' : 'own-only'}`}
                      key={`${slot}-${index}`}
                    >
                      <span className="position">{slot}</span>
                      {livePlayer(
                        (comparingOpponent ? ownLineup : selectedLineup)
                          ?.playerIds[index],
                        true,
                      )}
                      {comparingOpponent && <b>VS</b>}
                      {comparingOpponent &&
                        livePlayer(selectedLineup.playerIds[index], false)}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
          <button className="btn" onClick={() => setMember(null)}>
            Back to leaderboard
          </button>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!statPlayer}
        onOpenChange={(open) => !open && setStatPlayerId(null)}
      >
        <DialogContent className="live-stat-dialog">
          <DialogTitle>{statPlayer?.name ?? 'Player statistics'}</DialogTitle>
          <DialogDescription>
            {statPlayer?.position} · {statPlayer?.team}
            {statPlayer?.opponent ? ` vs ${statPlayer.opponent}` : ''}
          </DialogDescription>
          {statPlayer && (
            <>
              <div className="live-stat-summary">
                <span>{finalPoints(statPlayer.id).toFixed(1)} pts</span>
                <span
                  className={`live-status ${statStatus === 'LIVE' ? 'live' : 'final'}`}
                >
                  {statStatus}
                </span>
              </div>
              {visibleStatFields.length ? (
                <dl className="player-detail-stats">
                  {visibleStatFields.map((field) => (
                    <div key={field}>
                      <dt>{playerStatLabels[field] ?? field}</dt>
                      <dd>{statPlayer.stats[field]}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="notice">No game statistics are available yet.</p>
              )}
            </>
          )}
          <button className="btn" type="button" onClick={() => setStatPlayerId(null)}>
            Back to matchup
          </button>
        </DialogContent>
      </Dialog>
      <Dialog
        open={bestOpen && allGamesFinal}
        onOpenChange={(open) => setBestOpen(open)}
      >
        <DialogContent className="live-comparison-dialog">
          <DialogTitle>Best Lineup · Week {active?.week}</DialogTitle>
          <DialogDescription>
            Your submitted lineup compared with the highest-scoring valid
            lineup under the $50,000 cap.
          </DialogDescription>
          <div className="modal-roster live-comparison">
            {(!ownLineup || !bestLineup) && (
              <p className="notice">
                {!ownLineup
                  ? 'No submitted lineup is available for this week.'
                  : 'A valid Best Lineup is not available for this week.'}
              </p>
            )}
            {ownLineup && bestLineup && (
              <>
                <div className="live-comparison-head">
                  <div>
                    <span>ME</span>
                  </div>
                  <b>VS</b>
                  <div>
                    <span>BEST</span>
                  </div>
                </div>
                <div>
                  {ROSTER.map((slot, index) => (
                    <div
                      className="live-comparison-row"
                      key={`${slot}-${index}`}
                    >
                      <span className="position">{slot}</span>
                      {postgamePlayer(ownLineup.playerIds[index])}
                      <b>VS</b>
                      {postgamePlayer(bestLineup.playerIds[index])}
                    </div>
                  ))}
                </div>
                <div className="best-lineup-totals">
                  <div>
                    <span>ME</span>
                    <strong>{ownPostgameTotals.points.toFixed(1)} pts</strong>
                    <small>
                      ${ownPostgameTotals.salary.toLocaleString()}
                    </small>
                  </div>
                  <b>VS</b>
                  <div>
                    <span>BEST</span>
                    <strong>{bestPostgameTotals.points.toFixed(1)} pts</strong>
                    <small>
                      ${bestPostgameTotals.salary.toLocaleString()}
                    </small>
                  </div>
                </div>
              </>
            )}
          </div>
          <button className="btn" onClick={() => setBestOpen(false)}>
            Back to Game Day
          </button>
        </DialogContent>
      </Dialog>
    </LeagueShell>
  );
}

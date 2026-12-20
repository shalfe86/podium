'use client';
import { useState, useRef, useMemo, useEffect } from 'react';
import Link from 'next/link';
import { MemberAvatar } from '@/components/league/member-avatar';
import { useRouter, useSearchParams } from 'next/navigation';
import { navigateLeagueQuery } from '@/lib/client/league-local-navigation';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Builder } from '@/components/lineup/lineup-builder';
import { LiveScoreTicker } from '@/components/league/live-score-ticker';
import { toLiveScoreTicker } from '@/lib/features/live-score-ticker/ticker-model';
import { LeagueShell } from '@/components/league/league-shell';
import { LeagueOverview } from '@/components/league/league-overview';
import { LeaguePodium } from '@/components/league/league-podium';
import destinationStyles from '@/components/league/league-destinations.module.css';
import dialogStyles from '@/components/league/league-dialogs.module.css';
import { sprintRules } from '@/lib/domain/scoring';
import type { ChampionshipSprint } from '@/lib/contracts/championship-sprint';
import { SprintPanel } from '@/components/league/championship-sprint';
import { WeekResults } from '@/components/league/week-results';
import { GameDayModeSelector } from '@/components/game-day/game-day-mode-selector';
import { GameDay } from '@/components/game-day/game-day';
import { toGameDayViewModel } from '@/lib/features/game-day/game-day-view-model';
import { gameCenterHref } from '@/lib/features/game-center/game-center-navigation';
import { summarizeOverviewEntry } from '@/lib/features/leagues/overview-entry';
import { FeedbackState } from '@/components/ui/feedback-state';
import {
  createLeagueNavigation,
  resolveLeagueDestination,
  leagueDestinationHref,
  selectFinishedWeek,
  type GameDayMode,
  isGameDayDestination,
  resolveLeagueView,
  type LeagueView,
} from '@/lib/features/leagues/league-navigation';
import type { DemoState, Game, Player, RankedResult } from '@/lib/domain/types';
import { useRefreshResource } from '@/lib/client/use-refresh-resource';
import { useContestResource } from '@/lib/features/contest/use-contest-resource';
import { toLegacyContest } from '@/lib/adapters/legacy-contest';
import { toLineupViewModel } from '@/lib/features/lineup/contest-lineup-mapper';
import { resolveLeagueViewContexts, resolveSelectedSlatePhase, resolveFinalizedHistorySlates } from '@/lib/features/leagues/period-selection';
import { ROSTER } from '@/lib/domain/scoring';
import { optimizeLineup } from '@/lib/domain/lineup-optimizer';
export type LeagueTab = LeagueView;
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
  canManagePasswordRecovery?: boolean;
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
    avatarSrc?: string | null;
    profiles: { display_name: string; avatar_url: string | null };
  }[];
  avatarsExpireAt?: number;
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

export function ConnectedLeague(props: {
  leagueId: string;
  initialTab?: LeagueTab;
  initialGameDayMode?: GameDayMode;
  initialSlateId?: string;
  initiallyExpandedStandings?: boolean;
}) {
  return <ConnectedLeagueView key={props.leagueId} {...props} />;
}

function ConnectedLeagueView({
  leagueId,
  initialTab = 'overview',
  initialGameDayMode = 'current',
  initialSlateId = '',
  initiallyExpandedStandings = false,
}: {
  leagueId: string;
  initialTab?: LeagueTab;
  initialGameDayMode?: GameDayMode;
  initialSlateId?: string;
  initiallyExpandedStandings?: boolean;
}) {
  const router = useRouter();
  const query = useSearchParams();
  const queryString = query.toString();
  useEffect(() => {
    // Query navigation may mount a destination containing the requested anchor.
    const hash = window.location.hash;
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [queryString]);
  const destination = resolveLeagueDestination(resolveLeagueView(query.get('view') ?? initialTab));
  const requestedMode = query.has('view') || query.has('mode')
    ? query.get('mode') === 'finished' ? 'finished' : 'current'
    : initialGameDayMode;
  const requestedSlate = query.has('view') ? query.get('slate') ?? '' : initialSlateId;
  const tab = destination.view;
  const finishedWeeks = tab === 'live' && (
    destination.gameDayMode === 'finished' || requestedMode === 'finished'
  );
  const expandStandings = destination.expandedStandings || (query.has('view')
    ? query.get('standings') === 'all' : initiallyExpandedStandings);
  const gameDay = isGameDayDestination(tab);
  const setTab = (next: LeagueTab) =>
    navigateLeagueQuery(leagueDestinationHref(leagueId, next, next === 'history' && active?.status === 'final' ? slate : undefined));
  const {
    data,
    refresh: load,
    error: leagueError,
    refreshing: leagueRefreshing,
  } = useRefreshResource<LeagueData>(
    `/api/league?id=${encodeURIComponent(leagueId)}`,
  );
  useEffect(() => {
    if (!data?.avatarsExpireAt) return;
    // One league-level renewal, retained across all member identity surfaces.
    const timer = setTimeout(() => void load(), Math.max(60_000, data.avatarsExpireAt - Date.now() - 300_000));
    return () => clearTimeout(timer);
  }, [data?.avatarsExpireAt, load]);
  const [chosenSlate, setSlate] = useState('');
  const finishedSelection = selectFinishedWeek(data?.slates ?? [], requestedSlate || chosenSlate);
  const viewContexts = resolveLeagueViewContexts(
    data ? { leagueId, season: data.league.current_season } : null,
    data?.slates.map(item => ({
      slateId: item.id, week: item.week, status: item.status, firstKickoff: item.lock_at,
    })) ?? [],
    finishedWeeks ? (finishedSelection?.id ?? '') : chosenSlate,
    data?.activeSlateId ?? null,
  );
  const slate = viewContexts.selected?.slateId ?? '';
  const tickerSlate = viewContexts.playing?.slateId ?? data?.activeSlateId ?? '';
  const {
    contest: contestResponse,
    error: contestError,
    refreshing: contestRefreshing,
    connection,
    live: liveResource,
    stable: stableResource,
    scoreboard,
    scoreboardError,
    refreshAll: loadContest,
  } = useContestResource({ leagueId, slateId: slate, activeSlateId: tickerSlate, userId: data?.userId,
    stableIsFinal: data?.slates.some(item => item.id === slate && item.status === 'final'),
  }, load);
  const ticker = toLiveScoreTicker(
    { leagueId, slateId: tickerSlate, userId: data?.userId ?? '' },
    stableResource.data, liveResource.data, scoreboard,
  );
  // Temporary bridge retains the legacy UI assumption of arrays on successful reads.
  const contest = useMemo(() => contestResponse ? toLegacyContest(contestResponse) : null, [contestResponse]);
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
  const [historyDetailId, setHistoryDetailId] = useState<string | null>(null);
  const [settingsName, setSettingsName] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [cap, setCap] = useState<number | null>(null);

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
  const selectedDisplayTime = new Date();
  const phase = resolveSelectedSlatePhase(
    active ? { status: active.status, firstKickoff: active.lock_at } : undefined,
    selectedDisplayTime,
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
    const canonicalGame = player ? contestResponse?.games.find((item) => item.gameId === player.gameId) : null;
    const gameHref = player ? gameCenterHref(canonicalGame, player.id, leagueId, { finished: finishedWeeks, slateId: slate }) : null;
    return (
      <div className="live-player">
        {player ? (
          <button
            className="live-player-name"
            type="button"
            onClick={() => setStatPlayerId(player.id)}
            title={player.name}
          >
            <strong>{player.name}</strong>
            <span className={dialogStyles.playerScoreLine}>
              {started
                ? `${(adapted.playerScores[id] ?? 0).toFixed(1)} pts`
                : 'Not started'}
              {started && gameStatus && (
                <>
                  {' · '}
                  <span className={`live-status ${gameStatus === 'LIVE' ? 'live' : 'final'}`}>
                    {gameStatus}
                  </span>
                </>
              )}
            </span>
          </button>
        ) : (
          <>
            <strong>Player unavailable</strong>
            <span>
              {started ? `${(adapted.playerScores[id] ?? 0).toFixed(1)} pts` : 'Not started'}
            </span>
            {started && gameStatus && (
              <span className={`live-status ${gameStatus === 'LIVE' ? 'live' : 'final'}`}>
                {gameStatus}
              </span>
            )}
          </>
        )}
        {gameHref && canonicalGame && (
          <Link className={dialogStyles.gameLink} href={gameHref}
            aria-label={`View NFL game: ${canonicalGame.awayTeam} at ${canonicalGame.homeTeam} for ${player?.name}`}>
            {canonicalGame.awayTeam} @ {canonicalGame.homeTeam}
          </Link>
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
        avatarSrc: leagueMember.avatarSrc,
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
        b.fantasyPoints - a.fantasyPoints,
    )
    .map((standing, index) => ({ ...standing, rank: index + 1 }));
  // Render the summary with the league. Only scoped live data can supply awards.
  const rules = active && data && sprintRules({ season: data.league.current_season, week: active.week });
  const sprint: ChampionshipSprint | undefined = liveResource.data?.championshipSprint ??
    (rules && !liveResource.data && !contestError
      ? { ...rules, status: 'waiting', breakdown: null, leaderboard: [] }
      : undefined);
  const easternDate = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York' });
  const showGameChecks = gameDay && !finishedWeeks && active?.status !== 'final' && (
    liveResource.data?.games.some(game => game.status === 'live' || game.status === 'halftime') ||
    stableResource.data?.games.some(game => Number.isFinite(Date.parse(game.kickoff)) &&
      easternDate.format(Date.parse(game.kickoff)) === easternDate.format(selectedDisplayTime))
  );
  const viewerStandingIndex = seasonStandings.findIndex(standing => standing.id === data?.userId);
  const viewerStanding = seasonStandings[viewerStandingIndex];
  const sprintProjection = sprint?.status === 'projected' && sprint.breakdown && viewerStanding
    ? (() => {
        const weekly = new Map(liveResource.data?.results?.filter(result => result.provisional)
          .map(result => [result.userId, result]));
        const viewerPoints = viewerStanding.points + sprint.breakdown.total;
        const viewerFantasy = viewerStanding.fantasyPoints + Number(weekly.get(viewerStanding.id)?.fantasyScore ?? 0);
        return 1 + seasonStandings.filter(standing => {
          const result = weekly.get(standing.id);
          const points = standing.points + (result?.leaguePoints ?? 0);
          const fantasy = standing.fantasyPoints + Number(result?.fantasyScore ?? 0);
          return standing.id !== viewerStanding.id && (points > viewerPoints ||
            (points === viewerPoints && (fantasy > viewerFantasy ||
              (fantasy === viewerFantasy && standing.rank < viewerStanding.rank))));
        }).length;
      })()
    : null;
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

  const onSignOut = () => {
    if (mutationPending.current) return;
    mutationPending.current = true;
    setBusy(true);
    void fetch('/api/auth/signout', { method: 'POST', body: '{}' })
      .then((response) => {
        if (!response.ok) throw new Error('Unable to sign out.');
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
  };
  const gameDayModel = gameDay && data && contestResponse && viewContexts.selected
    ? toGameDayViewModel(
        contestResponse,
        viewContexts.selected,
        phase,
        data.userId,
        data.members.map(member => ({
          userId: member.user_id,
          name: member.profiles.display_name,
          avatarSrc: member.avatarSrc,
        })),
      )
    : null;
  const navigation = createLeagueNavigation(leagueId, commissioner, data?.canManagePasswordRecovery);
  const pageTitle = tab === 'live' ? 'Game Day' : navigation.find((item) => item.view === tab)?.label ?? 'Overview';
  const ownProfile = data?.members.find(member => member.user_id === data.userId)?.profiles;
  const account = data ? {
    userId: data.userId,
    name: ownProfile?.display_name ?? 'Your account',
    avatarPath: ownProfile?.avatar_url ?? null,
    avatarSrc: data.members.find(member => member.user_id === data.userId)?.avatarSrc ?? null,
  } : undefined;
  if (!data)
    return (
      <LeagueShell
        name="Your league"
        active={tab}
        items={navigation}
        leagueId={leagueId}
        account={account}
        header={{ title: pageTitle, subtitle: 'Your private league' }}
        busy
        onSignOut={onSignOut}
        feedback={
          leagueError ? (
            <FeedbackState
              tone="error"
              actions={
                <>
                  <button type="button" onClick={() => void load()}>
                    Try again
                  </button>
                  <Link href="/leagues">Back to your leagues</Link>
                </>
              }
            >
              {leagueError}
            </FeedbackState>
          ) : (
            <FeedbackState>Loading your league…</FeedbackState>
          )
        }
      />
    );
  return (
    <LeagueShell
      name={data.league.name}
      scoreTicker={<LiveScoreTicker model={ticker} returnView={tab} finishedSlateId={finishedWeeks ? slate : undefined} />}
      active={tab}
      items={navigation}
      leagueId={leagueId}
      account={account}
      busy={busy}
      onSignOut={onSignOut}
      header={{
        title: pageTitle,
        eyebrow: tab === 'overview' || tab === 'lineup'
          ? `${data.league.current_season} SEASON`
          : `${data.league.name} · ${data.league.current_season} SEASON`,
        status: finishedWeeks ? undefined : (tab === 'overview' || gameDay) && active ? (
          phase === 'final' ? 'Final' : phase === 'live' ? 'Live' : 'Upcoming'
        ) : undefined,
        subtitle: finishedWeeks ? 'Completed competitions · Final results' : gameDay
          ? active
            ? `Week ${active.week} · ${active.status === 'final' ? 'Historical contest' : 'Selected contest'} · ${data.members.length} members`
            : 'No slate has been published for this season yet.'
          : active
            ? `Week ${active.week} · First kickoff ${new Date(active.lock_at).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET`
            : 'No slate has been published for this season yet.',
        actions: (finishedWeeks ? completedWeeks?.length : data.slates.length) ? (
          <div className="week-controls">
            <label className={destinationStyles.weekControl}>
              <span className={destinationStyles.srOnly}>{finishedWeeks ? 'Finished week' : 'Week'}</span>
              <select
                className="input"
                value={slate}
                disabled={busy}
                onChange={(e) => finishedWeeks
                  ? navigateLeagueQuery(leagueDestinationHref(leagueId, 'history', e.target.value))
                  : setSlate(e.target.value)}
              >
                {(finishedWeeks ? completedWeeks ?? [] : data.slates).map((weekOption) => (
                  <option key={weekOption.id} value={weekOption.id}>
                    Week {weekOption.week} · {weekOption.status}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : undefined,
      }}
      feedback={
        <>
          {message && tab !== 'lineup' && (
            <FeedbackState tone={messageError ? 'error' : 'info'}>
              {message}
            </FeedbackState>
          )}
          {busy && tab !== 'lineup' && (
            <FeedbackState>Saving your changes…</FeedbackState>
          )}
          {(leagueError || contestError) && (
            <FeedbackState
              tone="error"
              actions={
                <button
                  type="button"
                  disabled={leagueRefreshing || contestRefreshing}
                  onClick={() => {
                    void load();
                    void loadContest();
                  }}
                >
                  Retry refresh
                </button>
              }
            >
              Showing the last available update. {leagueError || contestError}
            </FeedbackState>
          )}
          {scoreboardError && <FeedbackState tone="warning">NFL scores may be behind.</FeedbackState>}
          {!finishedWeeks && connection.startsWith('Offline') && (
            <FeedbackState tone="warning">{connection}</FeedbackState>
          )}
          {slate && !contest && !contestError && (
            <FeedbackState>
              Loading Week {active?.week} players and results…
            </FeedbackState>
          )}
        </>
      }
      pageClassName={tab === 'lineup' ? 'lineup-view-page' : undefined}
    >
      {active && tab === 'members' && (
        <p className={destinationStyles.contestNote}>
          <strong>
            {phase === 'final' ? 'FINAL' : phase === 'live' ? 'LIVE' : 'OPEN'}
          </strong>
          {phase === 'final'
            ? 'This week is final. Any corrections are recorded.'
            : phase === 'live'
              ? 'Games are underway. Started players are locked; later games remain editable.'
              : state.saved
                ? 'Your lineup is submitted. Each player locks at their game’s kickoff.'
                : 'Build your starting nine using players whose games have not started.'}
        </p>
      )}
      {phase === 'live' &&
        contest &&
        games.length > 0 &&
        games.every((g) => g.status === 'upcoming') && (
          <output className="notice">
            Kickoff has passed. Waiting for the provider’s first game update.
          </output>
        )}
      {tab === 'members' && (
        <dl className={destinationStyles.summary} aria-label="League overview">
          <div>
            <dt>Members</dt>
            <dd>{data.members.length}</dd>
          </div>
          <div>
            <dt>Your Podium Points</dt>
            <dd>{userSeasonPoints}</dd>
          </div>
          <div>
            <dt>Current week</dt>
            <dd>{active ? `Week ${active.week}` : 'Not published'}</dd>
          </div>
          <div>
            <dt>Contest status</dt>
            <dd>{active ? phase : 'Preparing'}</dd>
          </div>
        </dl>
      )}
      {sprint && (['lineup', 'overview', 'live', 'standings'].includes(tab) ||
        (tab === 'history' && historyDetailId === slate)) && (
        <SprintPanel
          key={`sprint-${slate}`}
          sprint={sprint}
          viewer={viewerStanding}
          standingsHref={leagueDestinationHref(leagueId, 'standings')}
          projectedRank={sprintProjection}
          lineupOnly={tab === 'lineup'}
          showLeaderboard={Boolean(liveResource.data) && (tab === 'live' || tab === 'history')}
        />
      )}
      {tab === 'lineup' &&
        (lineupModel && lineupModel.players.length ? (
          <Builder
            key={`lineup-${slate}`}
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
      {tab === 'overview' && (
        <LeagueOverview
          key={`overview-${expandStandings}`}
          initiallyExpanded={expandStandings}
          season={data.league.current_season}
          week={active?.week ?? null}
          phase={phase}
          memberCount={data.members.length}
          participantCount={contestResponse?.distribution?.participantCount ?? null}
          viewerId={data.userId}
          entry={summarizeOverviewEntry(
            lineupModel,
            currentLineupSalary,
            contestResponse?.results?.find(result => result.userId === data.userId),
            selectedDisplayTime.getTime(),
          )}
          standings={seasonStandings}
          games={contestResponse?.games ?? []}
          onNavigate={setTab}
        />
      )}
      {gameDay && (
        <GameDayModeSelector
          mode={finishedWeeks ? 'finished' : 'current'}
          onChange={mode => setTab(mode === 'finished' ? 'history' : 'live')}
        />
      )}
      {gameDay && finishedWeeks && (finishedSelection ? (
        <WeekResults
          week={finishedSelection.week}
          slateId={finishedSelection.id}
          viewerId={data.userId}
          members={data.members.map(member => ({ userId: member.user_id, name: member.profiles.display_name, avatarSrc: member.avatarSrc }))}
          results={contestResponse?.results ?? []}
          loaded={contestResponse?.context.slateId === finishedSelection.id}
          onCompare={setMember}
        />
      ) : <FeedbackState>No finished weeks yet. Final results will appear here.</FeedbackState>)}
      {gameDay && !finishedWeeks && gameDayModel && (
        <GameDay
          model={gameDayModel}
          showNflScoreboard={!ticker.visible || gameDayModel.historical || gameDayModel.phase === 'final'}
          live={liveResource.data}
          connection={showGameChecks ? connection : 'Connected'}
          refreshing={liveResource.refreshing}
          onLineup={() => setTab('lineup')}
          onResults={() => setTab('history')}
          onStandings={() => setTab('standings')}
          onMember={setMember}
          onPlayer={setStatPlayerId}
          onBestLineup={() => setBestOpen(true)}
        />
      )}
      {tab === 'standings' && (
        <div style={{ display: 'grid', gap: 'var(--podium-space-5)' }}>
          <LeaguePodium
            standings={seasonStandings}
            viewerId={data.userId}
            subtitle={`${data.league.current_season} SEASON STANDINGS`}
          />
        <section className={destinationStyles.section}>
          <div className={destinationStyles.sectionHeading}>
            <h2>Season rankings</h2>
            <span className={destinationStyles.secondary}>
              Finalized weeks only
            </span>
          </div>
          <div className={destinationStyles.tableWrap}>
            <table
              className={`${destinationStyles.table} ${destinationStyles.standingsTable}`}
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
                    <tr
                      key={m.id}
                      className={
                        m.id === data.userId
                          ? destinationStyles.viewerRow
                          : undefined
                      }
                    >
                      <td data-label="#">#{index + 1}</td>
                      <th
                        scope="row"
                        data-label="Member"
                        data-primary="true"
                        aria-label={`${m.name}${m.id === data.userId ? ', You' : ''}`}
                      >
                        <span className={destinationStyles.memberIdentity}>
                          <MemberAvatar name={m.name} src={data.members.find(member => member.user_id === m.id)?.avatarSrc} className={destinationStyles.avatar} />
                          <span className={destinationStyles.memberName}>
                            {m.name}
                            {m.id === data.userId && (
                              <small className={destinationStyles.you}>
                                You
                              </small>
                            )}
                            <span className={destinationStyles.standingMeta} aria-hidden="true">
                              {m.total.toFixed(2)} FP · {m.weeks} weeks · {m.wins} wins · {m.finishes} finishes
                            </span>
                          </span>
                        </span>
                      </th>
                      <td
                        data-label="Points"
                        className={destinationStyles.points}
                      >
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
        </div>
      )}
      {tab === 'history' && (
        historyDetailId === slate && active?.status === 'final' ? (
          <WeekResults
            week={active.week} slateId={slate} viewerId={data.userId}
            members={data.members.map(member => ({ userId: member.user_id, name: member.profiles.display_name, avatarSrc: member.avatarSrc }))}
            results={contestResponse?.results ?? []}
            loaded={!!contestResponse}
            onBack={() => setHistoryDetailId(null)}
            onCompare={setMember}
          />
        ) : <section className={destinationStyles.section}>
          <div className={destinationStyles.sectionHeading}>
            <div>
              <h2>Weekly history</h2>
              <p>Only finalized weeks count toward season standings.</p>
            </div>
            <span className={destinationStyles.finalStatus}>
              {completedWeeks?.length ?? 0} FINAL
            </span>
          </div>
          {completedWeeks?.length ? (
            <div className={destinationStyles.tableWrap}>
              <table
                className={`${destinationStyles.table} ${destinationStyles.resultsTable}`}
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
                      <tr
                        key={week.id}
                        className={
                          week.id === slate
                            ? destinationStyles.selectedWeek
                            : undefined
                        }
                      >
                        <td data-label="Week" data-primary="true">
                          <button
                            className={destinationStyles.textAction}
                            aria-current={
                              week.id === slate ? 'true' : undefined
                            }
                            disabled={busy}
                            onClick={() => {
                              setSlate(week.id);
                              setMember(null);
                              setHistoryDetailId(week.id);
                            }}
                          >
                            Week {week.week}<span aria-hidden="true"> ›</span>
                          </button>
                        </td>
                        <td data-label="Your finish">
                          {result ? `#${result.finish}` : <span aria-label="Did not enter">—</span>}
                        </td>
                        <td data-label="Fantasy points">
                          {result
                            ? Number(result.fantasy_score).toFixed(2)
                            : '—'}<span className={destinationStyles.mobileUnit} aria-hidden="true"> FP</span>
                        </td>
                        <td
                          data-label="Podium points"
                          className={destinationStyles.points}
                        >
                          {result ? `+${result.league_points}` : '—'}<span className={destinationStyles.mobileUnit} aria-hidden="true"> PP</span>
                        </td>
                        <td data-label="Participants">{participants}<span className={destinationStyles.mobileUnit} aria-hidden="true"> participants</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className={destinationStyles.empty}>
              <strong>Your season history will build here.</strong>
              <p>The first finalized Sunday will appear automatically.</p>
            </div>
          )}
        </section>
      )}
      {tab === 'members' && (
        <div className={destinationStyles.membersLayout}>
          <section className={destinationStyles.section}>
            <div className={destinationStyles.sectionHeading}>
              <div>
                <h2>Your crew</h2>
                <p>Current week lineup status</p>
              </div>
            </div>
            {!data.members.length && (
              <p className={destinationStyles.empty}>No members to display.</p>
            )}
            {data?.members.map((m) => (
              <div
                className={destinationStyles.memberRow}
                key={m.user_id}
                data-viewer={m.user_id === data.userId ? 'true' : undefined}
              >
                <MemberAvatar name={m.profiles.display_name} src={m.avatarSrc} className={destinationStyles.avatar} />
                <div className={destinationStyles.memberInfo}>
                  <strong>
                    {m.profiles.display_name}
                    {m.user_id === data.userId && (
                      <small className={destinationStyles.you}>You</small>
                    )}
                  </strong>
                  <p className={destinationStyles.secondary}>
                    {m.role === 'commissioner' ? 'Commissioner' : 'Member'}
                  </p>
                </div>
                <span
                  className={
                    currentWeekSubmissions.has(m.user_id)
                      ? destinationStyles.submitted
                      : destinationStyles.notSubmitted
                  }
                >
                  {currentWeekSubmissions.has(m.user_id)
                    ? 'Submitted'
                    : 'Not Submitted'}
                </span>
                {commissioner && m.user_id !== data.userId && (
                  <button
                    className={destinationStyles.removeAction}
                    aria-label={`Remove ${m.profiles.display_name}`}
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
            <section
              className={destinationStyles.section}
              id="commissioner-tools"
            >
              <div className={destinationStyles.sectionHeading}>
                <h2>Commissioner tools</h2>
              </div>
              <form
                className={destinationStyles.form}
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
                    className={destinationStyles.control}
                    value={settingsName ?? data.league.name}
                    onChange={(e) => setSettingsName(e.target.value)}
                    required
                  />
                </label>
                <label>
                  Scoring percentage
                  <input
                    disabled={busy}
                    className={destinationStyles.control}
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
                    className={destinationStyles.control}
                    type="number"
                    min={1}
                    max={100}
                    value={cap ?? data.league.maximum_scoring_positions}
                    onChange={(e) => setCap(Number(e.target.value))}
                  />
                </label>
                <p className={destinationStyles.secondary}>
                  Changes apply to future unlocked weeks.
                </p>
                <button
                  className={destinationStyles.primaryAction}
                  disabled={busy}
                >
                  Save settings
                </button>
                <button
                  type="button"
                  className={destinationStyles.secondaryAction}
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
                  <div className={destinationStyles.inviteCode}>
                    <span>
                      Invite code: <strong>{invite}</strong>
                    </span>
                    <button
                      type="button"
                      className={destinationStyles.secondaryAction}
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
                  className={destinationStyles.secondaryAction}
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
                        className={destinationStyles.control}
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
                        className={destinationStyles.control}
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
                        className={destinationStyles.control}
                        minLength={10}
                        maxLength={500}
                        value={adjustReason}
                        onChange={(e) => setAdjustReason(e.target.value)}
                      />
                    </label>
                    <p className={destinationStyles.secondary}>
                      Replaces this member’s prior adjustment. Raw statistics
                      are preserved.
                    </p>
                    <button
                      type="button"
                      className={destinationStyles.secondaryAction}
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
        <DialogContent className={`${dialogStyles.dialog} ${dialogStyles.comparisonDialog}`}>
          <DialogTitle>
            {comparingOpponent
              ? `${finishedWeeks ? 'Final' : 'Live'} matchup · ${selectedLineup?.name ?? 'Opponent'}`
              : finishedWeeks ? 'My final roster' : 'My live roster'}
          </DialogTitle>
          <DialogDescription>
            Week {active?.week} · {finishedWeeks ? 'Final' : 'Live'} fantasy points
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
                    <span><MemberAvatar name={ownProfile?.display_name ?? "You"} src={account?.avatarSrc} /> ME</span>
                    <strong>{ownScore.toFixed(1)} pts</strong>
                  </div>
                  {comparingOpponent && <b>VS</b>}
                  {comparingOpponent && (
                    <div>
                      <span><MemberAvatar name={selectedLineup.name} src={data.members.find(m => m.user_id === member)?.avatarSrc} /> {selectedLineup.name}</span>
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
          <button
            className={dialogStyles.returnAction}
            onClick={() => setMember(null)}
          >
            Back to leaderboard
          </button>
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!statPlayer}
        onOpenChange={(open) => !open && setStatPlayerId(null)}
      >
        <DialogContent className={dialogStyles.dialog}>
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
          <button
            className={dialogStyles.returnAction}
            type="button"
            onClick={() => setStatPlayerId(null)}
          >
            Back to matchup
          </button>
        </DialogContent>
      </Dialog>
      <Dialog
        open={bestOpen && allGamesFinal}
        onOpenChange={(open) => setBestOpen(open)}
      >
        <DialogContent className={dialogStyles.dialog}>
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
                    <span><MemberAvatar name={ownProfile?.display_name ?? "You"} src={account?.avatarSrc} /> ME</span>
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
                    <span><MemberAvatar name={ownProfile?.display_name ?? "You"} src={account?.avatarSrc} /> ME</span>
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
          <button
            className={dialogStyles.returnAction}
            onClick={() => setBestOpen(false)}
          >
            Back to Game Day
          </button>
        </DialogContent>
      </Dialog>
    </LeagueShell>
  );
}

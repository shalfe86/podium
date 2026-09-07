'use client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { browserClient } from '@/lib/supabase/browser';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Builder } from './podium';
import type { DemoState, Game, Player, RankedResult } from '@/lib/domain/types';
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
};
type Contest = {
  userId: string;
  pool: {
    player_id: string;
    salary: number;
    expected_fantasy_points: number | null;
    game_id: string;
    nfl_players: {
      name: string;
      position: Player['position'];
      team_id: string;
      injury_status: string | null;
      jersey_number: number | null;
      active: boolean;
    };
    games: {
      id: string;
      home_team: string;
      away_team: string;
      kickoff: string;
      status: Game['status'];
      clock: string;
      home_score: number;
      away_score: number;
    };
  }[];
  lineups: {
    id: string;
    user_id: string;
    submitted_at: string;
    locked_at: string | null;
    lineup_players: { slot: number; player_id: string }[];
  }[];
  results: Result[];
  stats: {
    player_id: string;
    fantasy_points: number;
    stats: Player['stats'];
  }[];
  distribution: {
    participant_count: number;
    scoring_positions: number;
    scoring_percentage: number;
    maximum_scoring_positions: number;
  } | null;
  events: {
    id: number;
    player_id: string;
    delta: number;
    stats_before: Player['stats'];
    stats_after: Player['stats'];
  }[];
  availability?: {
    player_id: string;
    game_id: string;
    availability_status: string;
    available_for_game: boolean;
    catalog_snapshot_at: string;
    locked_at: string | null;
  }[];
};
export function ConnectedLeague({
  leagueId,
  initialTab = 'live',
}: {
  leagueId: string;
  initialTab?: LeagueTab;
}) {
  const [data, setData] = useState<LeagueData | null>(null);
  const [contest, setContest] = useState<Contest | null>(null);
  const [slate, setSlate] = useState('');
  const [tab, setTab] = useState<LeagueTab>(initialTab);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [invite, setInvite] = useState('');
  const [adjustMember, setAdjustMember] = useState('');
  const [adjustDelta, setAdjustDelta] = useState('0');
  const [adjustReason, setAdjustReason] = useState('');
  const [member, setMember] = useState<string | null>(null);
  const [connection, setConnection] = useState('Connecting');
  const [settingsName, setSettingsName] = useState('');
  const [pct, setPct] = useState(60);
  const [cap, setCap] = useState(10);
  const load = useCallback(async () => {
    const r = await fetch(`/api/league?id=${leagueId}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    setData(d);
    setSettingsName(d.league.name);
    setPct(Number(d.league.scoring_percentage) * 100);
    setCap(d.league.maximum_scoring_positions);
    setSlate(
      (current) =>
        current ||
        d.slates.find((s: { status: string }) => s.status !== 'final')?.id ||
        d.slates[0]?.id ||
        '',
    );
  }, [leagueId]);
  const loadContest = useCallback(async () => {
    if (!slate) return;
    const r = await fetch(`/api/contest?league=${leagueId}&slate=${slate}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    setContest(d);
  }, [leagueId, slate]);
  useEffect(() => {
    void Promise.resolve()
      .then(load)
      .catch((e) => setMessage(e.message));
  }, [load]);
  useEffect(() => {
    void Promise.resolve()
      .then(loadContest)
      .catch((e) => setMessage(e.message));
  }, [loadContest]);
  useEffect(() => {
    let cleanup = () => {};
    try {
      const db = browserClient();
      const channel = db
        .channel(`league:${leagueId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'weekly_results',
            filter: `league_id=eq.${leagueId}`,
          },
          () => {
            void Promise.resolve()
              .then(loadContest)
              .catch((e) => setMessage(e.message));
            void Promise.resolve()
              .then(load)
              .catch((e) => setMessage(e.message));
          },
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'games',
            filter: `slate_id=eq.${slate}`,
          },
          () => loadContest().catch((e) => setMessage(e.message)),
        )
        .subscribe((status) =>
          setConnection(
            status === 'SUBSCRIBED'
              ? 'Connected'
              : status === 'CHANNEL_ERROR'
                ? 'Reconnecting…'
                : status,
          ),
        );
      const timer = setInterval(() => {
        if (document.visibilityState === 'visible')
          void Promise.resolve()
            .then(loadContest)
            .catch((e) => setMessage(e.message));
      }, 60000);
      cleanup = () => {
        clearInterval(timer);
        void db.removeChannel(channel);
      };
    } catch (e) {
      queueMicrotask(() => setMessage(String(e)));
    }
    return cleanup;
  }, [leagueId, slate, load, loadContest]);
  async function mutation(
    url: string,
    body: unknown,
    method: 'POST' | 'PATCH' | 'DELETE' = 'POST',
  ) {
    setBusy(true);
    setMessage('');
    try {
      const r = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setMessage('Saved.');
      await load();
      await loadContest();
      return d;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Unable to save');
    } finally {
      setBusy(false);
    }
  }
  const active = data?.slates.find((s) => s.id === slate);
  const phase =
    active?.status === 'upcoming' && new Date(active.lock_at) <= new Date()
      ? 'live'
      : (active?.status ?? 'upcoming');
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
        gameId: p.game_id,
        salary: p.salary,
        average: Number(p.expected_fantasy_points ?? 0),
        status:
          availability?.availability_status ??
          p.nfl_players.injury_status ??
          'active',
        number: p.nfl_players.jersey_number ?? 0,
        available:
          p.nfl_players.active && (availability?.available_for_game ?? true),
        stats:
          contest.stats.find((s) => s.player_id === p.player_id)?.stats ?? {},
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
    contest?.lineups.map((l) => ({
      id: l.user_id,
      name:
        data?.members.find((m) => m.user_id === l.user_id)?.profiles
          .display_name ?? 'Former member',
      teamName: '',
      color: '#559ef8',
      playerIds: l.lineup_players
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
      maximum: contest?.distribution?.maximum_scoring_positions ?? 10,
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
      contest?.stats.map((s) => [s.player_id, Number(s.fantasy_points)]) ?? [],
    ),
    results:
      contest?.results.map((r) => ({
        id: r.user_id,
        rank: r.finish,
        score: Number(r.fantasy_score),
        points: r.league_points,
        tied: r.tied,
      })) ?? ([] as RankedResult[]),
  };
  const commissioner = data?.userId === data?.league.commissioner_id;
  const selectedLineup = entries.find((e) => e.id === member);
  const completedWeeks = data?.slates
    .filter((item) => item.status === 'final')
    .sort((a, b) => b.week - a.week);
  const userSeasonPoints =
    data?.results
      .filter((result) => !result.provisional && result.user_id === data.userId)
      .reduce((total, result) => total + result.league_points, 0) ?? 0;

  if (!data)
    return (
      <main className="page" style={{ maxWidth: 1300 }}>
        <Link className="brand" href="/leagues">
          podium<span className="gold">.</span>
        </Link>
        <section className="panel dashboard-loading">
          <span className="live-dot" /> Loading your league…
        </section>
        {message && <output className="notice error">{message}</output>}
      </main>
    );
  return (
    <main className="page" style={{ maxWidth: 1300 }}>
      <div className="page-heading">
        <Link className="brand" href="/leagues">
          podium<span className="gold">.</span>
        </Link>
        <div className="button-group">
          <span className="live-label">{connection}</span>
          <Link className="btn" href="/profile">
            Profile
          </Link>
          <Link className="btn" href="/schedule">
            Schedule
          </Link>
          <Link className="btn" href="/leagues">
            Switch league
          </Link>
        </div>
      </div>
      <div className="page-heading">
        <div>
          <span className="eyebrow">
            {data?.league.current_season} SEASON · PRIVATE LEAGUE
          </span>
          <h1 style={{ marginTop: 12 }}>
            {data?.league.name ?? 'Your league'}
          </h1>
          <p className="heading-sub">
            {active
              ? `Week ${active.week} · Locks ${new Date(active.lock_at).toLocaleString('en-US', { timeZone: 'America/New_York' })} ET`
              : 'No slate has been published for this season yet.'}
          </p>
        </div>
        {data?.slates.length ? (
          <label className="muted" style={{ fontSize: 13 }}>
            Week{' '}
            <select
              className="input"
              value={slate}
              onChange={(e) => setSlate(e.target.value)}
            >
              {data.slates.map((s) => (
                <option key={s.id} value={s.id}>
                  Week {s.week} · {s.status}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      {message && <output className="notice">{message}</output>}
      <section className="league-summary" aria-label="League overview">
        <article>
          <span>Members</span>
          <strong>{data.members.length}</strong>
        </article>
        <article>
          <span>Your Podium Points</span>
          <strong>{userSeasonPoints}</strong>
        </article>
        <article>
          <span>Current week</span>
          <strong>{active ? `Week ${active.week}` : 'Not published'}</strong>
        </article>
        <article>
          <span>Contest status</span>
          <strong>{active ? phase : 'Preparing'}</strong>
        </article>
      </section>
      <Tabs value={tab} onValueChange={(value) => setTab(value as LeagueTab)}>
        <TabsList className="h-12 mb-6">
          {(['live', 'lineup', 'standings', 'history', 'members'] as const).map(
            (item) => (
              <TabsTrigger className="px-5" key={item} value={item}>
                {item === 'live'
                  ? 'Dashboard'
                  : item === 'members'
                    ? 'Members & settings'
                    : item[0].toUpperCase() + item.slice(1)}
              </TabsTrigger>
            ),
          )}
        </TabsList>
      </Tabs>
      {tab === 'lineup' &&
        (contest && players.length ? (
          <Builder
            key={slate + state.draft.join()}
            data={adapted}
            busy={busy}
            action={async (_, ids) => {
              await mutation('/api/lineups', {
                leagueId,
                slateId: slate,
                playerIds: ids,
              });
            }}
          />
        ) : (
          <div className="panel panel-heading">
            <p>
              Players and salaries will appear when the platform administrator
              publishes this week’s slate.
            </p>
          </div>
        ))}
      {tab === 'live' && (
        <div className="main-grid">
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
                <table className="standings-table">
                  <thead>
                    <tr>
                      <th>RANK</th>
                      <th>MEMBER</th>
                      <th>FPTS</th>
                      <th>GAP</th>
                      <th>PTS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {adapted.results.map((r) => (
                      <tr key={r.id}>
                        <td>
                          #{r.rank}
                          {r.tied ? ' · TIE' : ''}
                        </td>
                        <td>
                          <button
                            className="btn ghost"
                            onClick={() => setMember(r.id)}
                          >
                            {entries.find((e) => e.id === r.id)?.name ??
                              'Member'}
                          </button>
                        </td>
                        <td>{r.score.toFixed(2)}</td>
                        <td>
                          {(adapted.results[0].score - r.score).toFixed(2)}
                        </td>
                        <td className="gold">+{r.points}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="rules-list">
                {state.saved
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
              {contest?.events.length ? (
                contest.events.map((e) => (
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
      )}
      {tab === 'standings' && (
        <section className="panel">
          <div className="panel-heading">
            <h2>Season standings</h2>
            <span className="muted">Finalized weeks only</span>
          </div>
          <div className="table-wrap">
            <table className="standings-table">
              <thead>
                <tr>
                  <th>MEMBER</th>
                  <th>POINTS</th>
                  <th>WINS</th>
                  <th>SCORING FINISHES</th>
                  <th>WEEKS</th>
                  <th>TOTAL FPTS</th>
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
                  .map((m) => (
                    <tr key={m.id}>
                      <td>{m.name}</td>
                      <td className="gold">{m.points}</td>
                      <td>{m.wins}</td>
                      <td>{m.finishes}</td>
                      <td>{m.weeks}</td>
                      <td>{m.total.toFixed(2)}</td>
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
              <table className="standings-table">
                <thead>
                  <tr>
                    <th>WEEK</th>
                    <th>YOUR FINISH</th>
                    <th>FPTS</th>
                    <th>PODIUM POINTS</th>
                    <th>PARTICIPANTS</th>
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
                        <td>Week {week.week}</td>
                        <td>
                          {result ? `#${result.finish}` : 'Did not enter'}
                        </td>
                        <td>
                          {result
                            ? Number(result.fantasy_score).toFixed(2)
                            : '—'}
                        </td>
                        <td className="gold">
                          {result ? `+${result.league_points}` : '—'}
                        </td>
                        <td>{participants}</td>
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
              <h2>Your crew</h2>
            </div>
            {data?.members.map((m) => (
              <div className="slot-row" key={m.user_id}>
                <div style={{ flex: 1 }}>
                  <strong>{m.profiles.display_name}</strong>
                  <p className="member-sub">{m.role}</p>
                </div>
                {commissioner && m.user_id !== contest?.userId && (
                  <button
                    className="btn"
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
                      name: settingsName,
                      percentage: pct / 100,
                      maximum: cap,
                    },
                    'PATCH',
                  );
                }}
              >
                <label>
                  League name
                  <input
                    className="input"
                    value={settingsName}
                    onChange={(e) => setSettingsName(e.target.value)}
                    required
                  />
                </label>
                <label>
                  Scoring percentage
                  <input
                    className="input"
                    type="number"
                    min={0}
                    max={100}
                    value={pct}
                    onChange={(e) => setPct(Number(e.target.value))}
                  />
                </label>
                <label>
                  Maximum positions
                  <input
                    className="input"
                    type="number"
                    min={1}
                    max={100}
                    value={cap}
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
                  onClick={async () => {
                    const d = await mutation('/api/commissioner', {
                      leagueId,
                      slateId: slate || undefined,
                      action: 'invite',
                    });
                    if (d) setInvite(d.code);
                  }}
                >
                  Generate invitation
                </button>
                {invite && (
                  <p className="notice" style={{ overflowWrap: 'anywhere' }}>
                    Invite code: {invite}
                  </p>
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
                        value={adjustMember}
                        onChange={(e) => setAdjustMember(e.target.value)}
                      >
                        <option value="">Choose a participant</option>
                        {contest?.results.map((r) => (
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
        <DialogContent>
          <DialogTitle>{selectedLineup?.name}’s lineup</DialogTitle>
          <DialogDescription>
            Week {active?.week} · Individual contributions
          </DialogDescription>
          <div className="modal-roster">
            {selectedLineup?.playerIds.map((id, i) => {
              const p = players.find((p) => p.id === id);
              return (
                <div className="slot-row" key={id}>
                  <span className="position">
                    {
                      ['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'FLEX', 'DST'][
                        i
                      ]
                    }
                  </span>
                  <div style={{ flex: 1 }}>
                    <strong>{p?.name}</strong>
                    <p className="member-sub">
                      {p?.team} vs {p?.opponent} ·{' '}
                      {games.find((g) => g.id === p?.gameId)?.status}
                    </p>
                    <p className="member-sub">
                      {Object.entries(p?.stats ?? {})
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(' · ')}
                    </p>
                  </div>
                  <strong>
                    {adapted.playerScores[id]?.toFixed(2) ?? '0.00'}
                  </strong>
                </div>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}

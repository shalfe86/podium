'use client';
import { useEffect, useState, useCallback, useRef } from 'react';
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Crown,
  Flag,
  History,
  LayoutDashboard,
  Lock,
  LogIn,
  Play,
  Plus,
  Search,
  Settings,
  Shield,
  Target,
  Trophy,
  Users,
  X,
  Zap,
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type {
  DemoState,
  RankedResult,
  Entry,
  Player,
} from '@/lib/domain/types';
const EMPTY: DemoState = {
  phase: 'live',
  tick: 0,
  week: 7,
  leagueName: 'The Sunday Club',
  settings: { percentage: 0.6, maximum: 10, tiePolicy: 'earliest_submission' },
  players: [],
  games: [],
  entries: [],
  events: [],
  history: [],
  draft: [],
  saved: false,
};
type View = 'live' | 'lineup' | 'standings' | 'history' | 'settings';
type Data = {
  historicalScores?: Record<number, Record<string, number>>;
  state: DemoState;
  results: RankedResult[];
  positions: number;
  playerScores: Record<string, number>;
};
const slots = ['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'FLEX', 'DST'];
const nav = [
  { label: 'Game day', href: '/demo', icon: Activity, view: 'live' },
  {
    label: 'My lineup',
    href: '/demo?view=lineup',
    icon: LayoutDashboard,
    view: 'lineup',
  },
  {
    label: 'Standings',
    href: '/demo?view=standings',
    icon: Trophy,
    view: 'standings',
  },
  {
    label: 'Weekly history',
    href: '/demo?view=history',
    icon: History,
    view: 'history',
  },
  {
    label: 'League settings',
    href: '/demo?view=settings',
    icon: Settings,
    view: 'settings',
  },
];
function Pick({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  label: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger aria-label={label} className="min-h-10 min-w-28">
        <SelectValue>
          {options.find((o) => o.value === value)?.label}
        </SelectValue>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
export function Podium({ view }: { view: View }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  const [invite, setInvite] = useState(false);
  const current = useRef(data);
  useEffect(() => {
    current.current = data;
  }, [data]);
  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const saved = sessionStorage.getItem('podium-demo-v1');
        const response = saved
          ? await fetch('/api/demo', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                state: JSON.parse(saved),
                action: 'view',
              }),
            })
          : await fetch('/api/demo');
        if (!response.ok) {
          const fresh = await fetch('/api/demo');
          if (!fresh.ok) throw new Error('Unable to load Podium');
          if (alive) setData(await fresh.json());
        } else if (alive) setData(await response.json());
      } catch {
        if (alive) setError('Unable to connect. Please reload to try again.');
      }
    }
    void load();
    if ('serviceWorker' in navigator)
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const action = useCallback(async (name: string, payload?: unknown) => {
    if (!current.current) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/demo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: current.current.state,
          action: name,
          payload,
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setData(result);
      current.current = result;
      sessionStorage.setItem('podium-demo-v1', JSON.stringify(result.state));
      if (['draft', 'settings', 'finish', 'lock'].includes(name))
        setToast(
          {
            draft: 'Lineup submitted. You’re in.',
            settings: 'League settings saved.',
            finish: 'Week finalized. Season standings updated.',
            lock: 'Lineups locked. Let Sunday begin.',
          }[name] ?? 'Saved',
        );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (!auto || data?.state.phase !== 'live') return;
    const timer = setInterval(() => action('tick'), 15000);
    return () => clearInterval(timer);
  }, [auto, data?.state.phase, action]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 4000);
    return () => clearTimeout(timer);
  }, [toast]);
  const state = data?.state ?? EMPTY;
  const results = data?.results ?? [];
  const you = results.find((r) => r.id === 'm0');
  const selectedEntry = state.entries.find((e) => e.id === selected);
  const isLive = state.phase === 'live';
  return (
    <div className="shell">
      <aside className="rail">
        <a href="/demo" className="brand" aria-label="Podium demo home">
          <span className="brand-mark">
            <i />
            <i />
            <i />
          </span>
          <span className="brand-text">
            podium<span className="gold">.</span>
          </span>
        </a>
        <button className="league-switch" onClick={() => setInvite(true)}>
          <span className="league-icon">
            <Shield size={19} />
          </span>
          <span style={{ flex: 1 }}>
            <strong style={{ fontSize: 12 }}>{state.leagueName}</strong>
            <span className="member-sub" style={{ display: 'block' }}>
              Private league · 18 members
            </span>
          </span>
          <ChevronDown size={13} />
        </button>
        <span className="eyebrow">Your league</span>
        <nav className="nav" aria-label="Main navigation">
          {nav.map((n) => (
            <a
              key={n.view}
              href={n.href}
              className={view === n.view ? 'active' : ''}
              aria-current={view === n.view ? 'page' : undefined}
            >
              <n.icon size={19} />
              <span className="nav-label">{n.label}</span>
              {n.view === 'live' && isLive && <span className="live-dot" />}
            </a>
          ))}
        </nav>
        <div className="rail-bottom">
          <div className="rule-mini">
            <Trophy size={21} className="gold" />
            <h3 style={{ marginTop: 13, fontSize: 13 }}>
              A new Sunday. A new shot.
            </h3>
            <p>
              Fresh lineups every week.
              <br />
              Season-long bragging rights.
            </p>
          </div>
          <a href="/auth" className="profile">
            <span className="avatar">SH</span>
            <span style={{ flex: 1 }}>
              <strong style={{ fontSize: 13 }}>Steve Halfen</strong>
              <span className="member-sub" style={{ display: 'block' }}>
                Demo commissioner
              </span>
            </span>
            <LogIn size={16} className="muted" />
          </a>
        </div>
      </aside>
      <div className="content">
        <header className="topbar">
          <div className="desktop-crumb">
            My leagues{' '}
            <span style={{ margin: '0 13px', color: '#4b596d' }}>/</span>{' '}
            <strong>{state.leagueName}</strong>
          </div>
          <a className="brand mobile-brand" href="/">
            <span className="brand-mark">
              <i />
              <i />
              <i />
            </span>
            podium<span className="gold">.</span>
          </a>
          <div className="top-actions">
            <span className="muted">2025 demo season</span>
            <span className="pill">DEMO MODE</span>
            <a href="/auth" className="avatar" aria-label="Sign in">
              SH
            </a>
          </div>
        </header>
        <main className="page">
          <div className="page-heading">
            <div>
              <div className="eyebrow" style={{ marginBottom: 10 }}>
                THE SUNDAY CLUB / WEEK {state.week}
              </div>
              <h1>
                {view === 'live'
                  ? isLive
                    ? 'Sunday, in full swing.'
                    : state.phase === 'final'
                      ? 'That’s a wrap.'
                      : 'Your Sunday starts here.'
                  : view === 'lineup'
                    ? 'Build your Sunday.'
                    : view === 'standings'
                      ? 'The season is a marathon.'
                      : view === 'history'
                        ? 'Every Sunday counts.'
                        : 'Your league. Your rules.'}
              </h1>
              <p className="heading-sub">
                {view === 'live'
                  ? isLive
                    ? 'The afternoon is unfolding. Every point changes the picture.'
                    : state.phase === 'final'
                      ? 'Final scores are in. See who made their move.'
                      : 'Nine roster spots. $50,000. A whole new opportunity.'
                  : view === 'lineup'
                    ? 'Find your edge. Put together a lineup worth watching.'
                    : view === 'standings'
                      ? 'One league. A fresh race every week. A season to remember.'
                      : view === 'history'
                        ? 'Relive the finishes, the points, and the moves that mattered.'
                        : 'Manage your Sunday crew and the competition.'}
              </p>
            </div>
            <div className="button-group">
              {view === 'live' ? (
                <a href="/demo?view=lineup" className="btn">
                  <LayoutDashboard size={14} />
                  My lineup
                  <ArrowUpRight size={14} />
                </a>
              ) : view === 'settings' ? (
                <button className="btn" onClick={() => setInvite(true)}>
                  <Users size={15} />
                  Invite members
                </button>
              ) : (
                <span className="pill">WEEK {state.week}</span>
              )}
            </div>
          </div>
          {error && (
            <div role="alert" className="notice error">
              {error}
            </div>
          )}
          {!data && !error && (
            <output className="notice">Loading your league…</output>
          )}
          {view === 'live' && (
            <>
              <div className="score-strip">
                <div className="slate-label">
                  <span className="eyebrow">Sunday slate</span>
                  <span style={{ fontSize: 12 }}>
                    {state.games.length} eligible games
                  </span>
                </div>
                {state.games.map((g) => (
                  <div className="game-tile" key={g.id}>
                    <span className="team-code">
                      <span className="team-chip">{g.away}</span>
                      {g.away}
                    </span>
                    <strong>
                      {g.status === 'upcoming' ? '—' : g.awayScore}
                    </strong>
                    <span className="team-code">
                      <span className="team-chip">{g.home}</span>
                      {g.home}
                    </span>
                    <strong>
                      {g.status === 'upcoming' ? '—' : g.homeScore}
                    </strong>
                    <span className="game-clock">
                      {g.status === 'live' && (
                        <span className="live-dot" style={{ marginRight: 6 }} />
                      )}
                      {g.clock}
                    </span>
                  </div>
                ))}
                <div className="slate-note">
                  Sunday afternoons only.
                  <br />
                  One slate. All the action.
                </div>
              </div>
              <div className="summary-grid">
                <div className="summary-card featured">
                  <div className="summary-top">
                    Your fantasy score <Target size={16} className="gold" />
                  </div>
                  <div key={you?.score} className="big-number mono score-flash">
                    {you?.score.toFixed(2) ?? '—'}
                    <small>PTS</small>
                  </div>
                  <div className="summary-foot">
                    <span className="gold">
                      #{you?.rank ?? '—'} in your league
                    </span>
                    <span>·</span>
                    <span>
                      {you
                        ? ((results[0]?.score ?? 0) - you.score).toFixed(2)
                        : '—'}{' '}
                      from the lead
                    </span>
                  </div>
                </div>
                <div className="summary-card">
                  <div className="summary-top">
                    {isLive ? 'Projected' : 'Weekly'} league points{' '}
                    <Trophy size={16} className="muted" />
                  </div>
                  <div className="big-number mono gold">
                    +{you?.points ?? 0}
                    <small>season pts</small>
                  </div>
                  <div className="summary-foot">
                    {isLive ? (
                      <>
                        <span className="live-dot" />
                        Provisional · the race is still on
                      </>
                    ) : state.phase === 'final' ? (
                      'Finalized and awarded'
                    ) : (
                      'Estimated from submitted lineups'
                    )}
                  </div>
                </div>
                <div className="summary-card">
                  <div className="summary-top">
                    The points race <Users size={16} className="muted" />
                  </div>
                  <div className="big-number mono">
                    Top {data?.positions ?? '—'}
                    <small>of {results.length}</small>
                  </div>
                  <div className="rank-track">
                    {Array.from({ length: results.length || 10 }, (_, i) => (
                      <i
                        key={i}
                        className={i < (data?.positions ?? 0) ? 'lit' : ''}
                      />
                    ))}
                  </div>
                  <div className="summary-foot">
                    {state.settings.percentage * 100}% of participants ·{' '}
                    {state.settings.maximum}-position cap
                  </div>
                </div>
              </div>
              {state.phase === 'upcoming' && (
                <div className="notice">
                  <strong>
                    Your lineup {state.saved ? 'is submitted' : 'needs you'}.
                  </strong>{' '}
                  {state.saved
                    ? 'You can edit until the slate locks.'
                    : 'Build all nine positions to join this week’s competition.'}{' '}
                  <a href="/demo?view=lineup" className="gold">
                    Open lineup →
                  </a>
                </div>
              )}
              <div className="main-grid">
                <section className="panel">
                  <div className="panel-heading">
                    <div>
                      <h2>
                        {isLive
                          ? 'Live leaderboard'
                          : state.phase === 'final'
                            ? 'Final leaderboard'
                            : 'This week’s field'}
                      </h2>
                      <p>
                        {results.length} participants · Week {state.week} ·
                        Sunday afternoon
                      </p>
                    </div>
                    <span className="live-label">
                      {isLive && <span className="live-dot" />}
                      {isLive
                        ? 'SIMULATED LIVE'
                        : state.phase === 'final'
                          ? 'FINAL'
                          : 'PRE-SLATE'}
                    </span>
                  </div>
                  <Leaderboard data={data} onSelect={setSelected} />
                  <div className="panel-footer">
                    <Shield size={13} />
                    {isLive
                      ? 'League points are provisional until all eligible games are final.'
                      : 'Only valid submitted lineups count as participants.'}
                  </div>
                </section>
                <div className="side-stack">
                  <section className="panel">
                    <div className="panel-heading">
                      <div className="lineup-title">
                        <LayoutDashboard size={17} className="gold" />
                        <h2>Your starting nine</h2>
                      </div>
                      <Lock size={13} className="muted" />
                    </div>
                    {state.entries[0] && (
                      <Roster entry={state.entries[0]} data={data} />
                    )}
                    <a
                      className="panel-footer"
                      style={{ justifyContent: 'center' }}
                      href="/demo?view=lineup"
                    >
                      View full lineup <ArrowRight size={13} />
                    </a>
                  </section>
                  <section className="panel">
                    <div className="panel-heading">
                      <h2>Around the league</h2>
                      <Activity size={16} className="muted" />
                    </div>
                    <div className="activity">
                      {state.events.length ? (
                        state.events.slice(0, 4).map((e) => (
                          <div className="event" key={e.id}>
                            <span className="event-icon">
                              <Zap size={14} />
                            </span>
                            <div>
                              <strong>{e.text}</strong>
                              <span className="green">
                                {' '}
                                +{e.delta.toFixed(1)}
                              </span>
                              <br />
                              <small>
                                Simulated stat update ·{' '}
                                {new Date(e.time).toLocaleTimeString('en-US', {
                                  hour: 'numeric',
                                  minute: '2-digit',
                                })}
                              </small>
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="empty-feed">
                          The feed is ready for the next play. Advance the
                          simulation to see verified stat changes appear here.
                        </div>
                      )}
                    </div>
                  </section>
                </div>
              </div>
            </>
          )}
          {view === 'lineup' && data && (
            <Builder
              key={data.state.week + data.state.draft.join()}
              data={data}
              action={action}
              busy={busy}
            />
          )}
          {view === 'standings' && data && (
            <Standings data={data} onSelect={setSelected} />
          )}
          {view === 'history' && data && (
            <HistoryView data={data} onSelect={setSelected} />
          )}
          {view === 'settings' && data && (
            <SettingsView data={data} action={action} busy={busy} />
          )}
          <div className="demo-bar">
            <div>
              <strong>Explore a Sunday on Podium</strong>
              <p>
                Illustrative rosters, schedules, and stats. No real NFL results
                or accounts.
              </p>
            </div>
            <div className="button-group">
              {isLive && (
                <>
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => action('tick')}
                  >
                    <Play size={13} />
                    Next play
                  </button>
                  <button className="btn" onClick={() => setAuto(!auto)}>
                    {auto ? 'Pause' : 'Auto-play'}
                  </button>
                  <button
                    className="btn"
                    disabled={busy}
                    onClick={() => action('finish')}
                  >
                    Finalize week
                  </button>
                </>
              )}
              {state.phase === 'upcoming' ? (
                <button
                  className="btn primary"
                  disabled={busy}
                  onClick={() => action('lock')}
                >
                  <Lock size={13} />
                  Simulate kickoff
                </button>
              ) : (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => action('practice')}
                >
                  Practice lineup
                </button>
              )}
              <button
                className="btn ghost"
                disabled={busy}
                onClick={() => action('reset')}
              >
                Reset demo
              </button>
            </div>
          </div>
          <p
            className="muted"
            style={{ fontSize: 11, marginTop: 19, textAlign: 'center' }}
          >
            PODIUM · FRESH LINEUPS. LASTING RIVALRIES.
          </p>
        </main>
      </div>
      <Dialog
        open={!!selected}
        onOpenChange={(open) => !open && setSelected(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogTitle>{selectedEntry?.name}’s lineup</DialogTitle>
          <DialogDescription>
            {selectedEntry?.teamName} · Current demo week {state.week}
          </DialogDescription>
          <div className="modal-roster">
            {selectedEntry && <Roster entry={selectedEntry} data={data} />}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={invite} onOpenChange={setInvite}>
        <DialogContent>
          <DialogTitle>Bring your Sunday crew</DialogTitle>
          <DialogDescription>
            Demo league invitations do not create real memberships. Sign in to
            create or join a connected league.
          </DialogDescription>
          <a href="/auth" className="btn primary">
            Create or join a league <ArrowRight size={15} />
          </a>
        </DialogContent>
      </Dialog>
      {toast && <output className="toast-status">{toast}</output>}
    </div>
  );
}
function Leaderboard({
  data,
  onSelect,
}: {
  data: Data | null;
  onSelect: (id: string) => void;
}) {
  return (
    <>
      <div className="leader-head">
        <span>RK</span>
        <span>MEMBER / PLAYERS</span>
        <span style={{ textAlign: 'right' }}>FPTS</span>
        <span style={{ textAlign: 'right' }}>GAP</span>
        <span style={{ textAlign: 'right' }}>PTS</span>
      </div>
      {data?.results.map((r, i) => {
        const e = data.state.entries.find((e) => e.id === r.id)!;
        const statuses = e.playerIds.map(
          (id) =>
            data.state.games.find(
              (g) =>
                g.id === data.state.players.find((p) => p.id === id)?.gameId,
            )?.status,
        );
        return (
          <div key={r.id}>
            {i === data.positions && (
              <div className="cutoff">WEEKLY POINTS CUTOFF</div>
            )}
            <button
              className={`leader-row ${r.id === 'm0' ? 'you' : ''}`}
              onClick={() => onSelect(r.id)}
              aria-label={`View ${e.name}'s lineup, rank ${r.rank}`}
            >
              <span className={`rank ${i === 0 ? 'first' : ''}`}>
                {i === 0 ? <Crown size={18} /> : r.rank}
              </span>
              <span className="member">
                <span
                  className="avatar"
                  style={{ background: e.color + '24', color: e.color }}
                >
                  {e.name.slice(0, 2).toUpperCase()}
                </span>
                <span>
                  <span className="member-name">
                    {e.name}
                    {e.id === 'm0' && <span className="you-label">YOU</span>}
                    {r.tied && <span className="you-label">TIE</span>}
                  </span>
                  <span className="member-sub" style={{ display: 'block' }}>
                    {statuses.filter((s) => s === 'final').length} final ·{' '}
                    <span className="green">
                      {
                        statuses.filter((s) => s === 'live' || s === 'halftime')
                          .length
                      }{' '}
                      live
                    </span>{' '}
                    · {statuses.filter((s) => s === 'upcoming').length} left
                  </span>
                </span>
              </span>
              <span key={r.score} className="score mono score-flash">
                {r.score.toFixed(2)}
              </span>
              <span className="behind mono">
                {i === 0
                  ? '—'
                  : `−${(data.results[0].score - r.score).toFixed(1)}`}
              </span>
              <span className={`points ${r.points ? '' : 'zero'}`}>
                {r.points ? '+' : ''}
                {r.points}
              </span>
            </button>
          </div>
        );
      })}
    </>
  );
}
function Roster({ entry, data }: { entry: Entry; data: Data | null }) {
  return (
    <>
      {entry.playerIds.map((id, i) => {
        const p = data?.state.players.find((p) => p.id === id);
        if (!p) return null;
        const game = data?.state.games.find((g) => g.id === p.gameId);
        return (
          <div className="roster-row" key={i}>
            <span className="position">{slots[i]}</span>
            <div>
              <span className="player-name">{p.name}</span>
              <p className="player-meta">
                {p.team} vs {p.opponent} · {game?.clock}
              </p>
            </div>
            <span className="player-score mono">
              {data?.playerScores[id]?.toFixed(1)}
              <small>
                {game?.status === 'live'
                  ? '● LIVE'
                  : game?.status === 'final'
                    ? 'FINAL'
                    : game?.status === 'halftime'
                      ? 'HALFTIME'
                      : 'UPCOMING'}
              </small>
            </span>
          </div>
        );
      })}
    </>
  );
}
export function Builder({
  data,
  action,
  busy,
}: {
  data: Data;
  action: (name: string, payload?: unknown) => Promise<void>;
  busy: boolean;
}) {
  const [ids, setIds] = useState(data.state.draft);
  const [position, setPosition] = useState('ALL');
  const [query, setQuery] = useState('');
  const [team, setTeam] = useState('ALL');
  const [sort, setSort] = useState('salary');
  const [message, setMessage] = useState('');

  const locked = data.state.phase !== 'upcoming';
  const salary = ids.reduce(
    (sum, id) =>
      sum + (data.state.players.find((p) => p.id === id)?.salary ?? 0),
    0,
  );
  const pool = data.state.players
    .filter(
      (p) =>
        (position === 'ALL' ||
          p.position === position ||
          (position === 'FLEX' && ['RB', 'WR', 'TE'].includes(p.position))) &&
        (team === 'ALL' || p.team === team) &&
        p.name.toLowerCase().includes(query.toLowerCase()),
    )
    .sort((a, b) =>
      sort === 'salary' ? b.salary - a.salary : b.average - a.average,
    );
  function add(p: Player) {
    setMessage('');
    if (ids.includes(p.id)) return;
    if (p.available === false) {
      setMessage(`${p.name} is not currently available for this slate.`);
      return;
    }
    const index = slots.findIndex(
      (s, i) =>
        !ids[i] &&
        (s === p.position ||
          (s === 'FLEX' && ['RB', 'WR', 'TE'].includes(p.position))),
    );
    if (index === -1) {
      setMessage('No eligible slot is open. Remove a player first.');
      return;
    }
    if (salary + p.salary > 50000) {
      setMessage('This player would put your lineup over the salary cap.');
      return;
    }
    setIds(ids.map((id, i) => (i === index ? p.id : id)));
  }
  return (
    <>
      {locked && (
        <div className="notice">
          <Lock size={14} style={{ display: 'inline', marginRight: 7 }} />
          This week is locked. Select <strong>Practice lineup</strong> below to
          build a fresh demo lineup.
        </div>
      )}
      {message && (
        <div className="notice error" role="alert">
          {message}
        </div>
      )}
      <div className="builder">
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>The player pool</h2>
              <p>Sunday afternoon · Weekly salaries</p>
            </div>
            <span className="muted" style={{ fontSize: 12 }}>
              {pool.length} players
            </span>
          </div>
          <div className="filters">
            <div className="filter-input">
              <Search size={16} />
              <input
                className="input"
                placeholder="Find a player…"
                aria-label="Search players"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            <Pick
              label="Filter by team"
              value={team}
              onChange={setTeam}
              options={[
                'ALL',
                ...new Set(data.state.players.map((p) => p.team)),
              ].map((t) => ({
                value: t,
                label: t === 'ALL' ? 'All teams' : t,
              }))}
            />
            <Pick
              label="Sort players"
              value={sort}
              onChange={setSort}
              options={[
                { value: 'salary', label: 'Salary ↓' },
                { value: 'average', label: 'Avg. points ↓' },
              ]}
            />
            <Tabs
              value={position}
              onValueChange={(v) => setPosition(String(v))}
              style={{ width: '100%' }}
            >
              <TabsList className="w-full h-10">
                {['ALL', 'QB', 'RB', 'WR', 'TE', 'FLEX', 'DST'].map((p) => (
                  <TabsTrigger key={p} value={p}>
                    {p}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
          <div className="player-pool">
            {pool.length === 0 && (
              <div className="empty-feed">
                No players match. Try another name or filter.
              </div>
            )}
            {pool.map((p) => (
              <div key={p.id} className="pool-row">
                <span className="jersey">
                  {p.number || <Shield size={19} />}
                </span>
                <div>
                  <p className="player-name">
                    {p.name}
                    {p.status.toLowerCase() === 'questionable' && (
                      <span style={{ color: '#82c3fa', marginLeft: 6 }}>Q</span>
                    )}
                  </p>
                  <p className="player-meta">
                    {p.position} · {p.team} vs {p.opponent} ·{' '}
                    {new Date(
                      data.state.games.find((g) => g.id === p.gameId)
                        ?.kickoff ?? '',
                    ).toLocaleTimeString('en-US', {
                      timeZone: 'America/New_York',
                      hour: 'numeric',
                      minute: '2-digit',
                    })}{' '}
                    ET
                  </p>
                </div>
                <strong style={{ fontSize: 13 }}>
                  ${p.salary.toLocaleString()}
                </strong>
                <div
                  className="average"
                  style={{ fontSize: 13, textAlign: 'right' }}
                >
                  {p.average || '—'}
                  <small
                    className="muted"
                    style={{ display: 'block', fontSize: 9, marginTop: 4 }}
                  >
                    AVG FPTS
                  </small>
                </div>
                <button
                  className="small-btn"
                  disabled={
                    locked || ids.includes(p.id) || p.available === false
                  }
                  onClick={() => add(p)}
                  aria-label={`Add ${p.name}`}
                >
                  {p.available === false ? (
                    'OUT'
                  ) : ids.includes(p.id) ? (
                    <Check size={16} />
                  ) : (
                    <Plus size={16} />
                  )}
                </button>
              </div>
            ))}
          </div>
        </section>
        <section className="panel">
          <div className="panel-heading">
            <h2>Your lineup</h2>
            <span className="pill">{ids.filter(Boolean).length} / 9</span>
          </div>
          <div className="salary-head">
            <div>
              <small>Salary remaining</small>
              <strong className="gold mono">
                ${(50000 - salary).toLocaleString()}
              </strong>
            </div>
            <div style={{ textAlign: 'right' }}>
              <small>Salary used</small>
              <strong className="mono">${salary.toLocaleString()}</strong>
            </div>
          </div>
          {slots.map((slot, i) => {
            const p = data.state.players.find((p) => p.id === ids[i]);
            return (
              <div className="slot-row" key={i}>
                <span className="position">{slot}</span>
                <div className="slot-player">
                  {p ? (
                    <>
                      <p className="player-name">{p.name}</p>
                      <p className="player-meta">
                        {p.team} · ${p.salary.toLocaleString()}
                      </p>
                    </>
                  ) : (
                    <span className="empty-slot">
                      Select {slot === 'FLEX' ? 'RB, WR, or TE' : `a ${slot}`}
                    </span>
                  )}
                </div>
                {p && !locked && (
                  <button
                    className="btn ghost"
                    style={{ padding: 5 }}
                    aria-label={`Remove ${p.name}`}
                    onClick={() =>
                      setIds(ids.map((id, j) => (j === i ? '' : id)))
                    }
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            );
          })}
          <div style={{ padding: 20 }}>
            <button
              className="btn primary"
              style={{ width: '100%' }}
              disabled={locked || busy || ids.filter(Boolean).length !== 9}
              onClick={() => action('draft', ids)}
            >
              {locked ? (
                <>
                  <Lock size={14} />
                  Lineup locked
                </>
              ) : (
                <>
                  <Check size={15} />
                  Submit lineup
                </>
              )}
            </button>
            <p
              className="member-sub"
              style={{ textAlign: 'center', marginTop: 12 }}
            >
              All nine slots required · $50,000 maximum
            </p>
          </div>
        </section>
      </div>
    </>
  );
}
function Standings({
  data,
  onSelect,
}: {
  data: Data;
  onSelect: (id: string) => void;
}) {
  const standings = data.state.entries
    .map((e) => {
      const weeks = data.state.history.flatMap((h) =>
        h.results.filter((r) => r.id === e.id),
      );
      return {
        ...e,
        points: weeks.reduce((a, r) => a + r.points, 0),
        wins: weeks.filter((r) => r.rank === 1).length,
        finishes: weeks.filter((r) => r.points > 0).length,
        total: weeks.reduce((a, r) => a + r.score, 0),
        best: Math.max(0, ...weeks.map((r) => r.score)),
        weeks: weeks.length,
      };
    })
    .sort((a, b) => b.points - a.points || b.total - a.total);
  return (
    <>
      <div className="summary-grid">
        <div className="summary-card featured">
          <div className="summary-top">
            Your season points <Trophy size={16} />
          </div>
          <div className="big-number gold">
            {standings.find((s) => s.id === 'm0')?.points}
            <small>PTS</small>
          </div>
          <div className="summary-foot">From finalized weeks only</div>
        </div>
        <div className="summary-card">
          <div className="summary-top">Weeks in the books</div>
          <div className="big-number">
            {data.state.history.length}
            <small>completed</small>
          </div>
        </div>
        <div className="summary-card">
          <div className="summary-top">The Sunday Club</div>
          <div className="big-number">
            18<small>members</small>
          </div>
        </div>
      </div>
      <section className="panel">
        <div className="panel-heading">
          <h2>Season standings</h2>
          <span className="pill">2025 DEMO</span>
        </div>
        <div className="table-wrap">
          <table className="standings-table">
            <thead>
              <tr>
                {[
                  'RANK',
                  'MEMBER',
                  'LEAGUE PTS',
                  'WINS',
                  'SCORING FINISHES',
                  'TOTAL FPTS',
                  'AVG FPTS',
                  'BEST WEEK',
                  'WEEKS',
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {standings.map((s, i) => (
                <tr
                  key={s.id}
                  style={
                    s.id === 'm0' ? { background: '#559ef80b' } : undefined
                  }
                >
                  <td>
                    {i === 0 ? <Crown size={18} className="gold" /> : i + 1}
                  </td>
                  <td>
                    <button
                      className="member btn ghost"
                      style={{ padding: 0 }}
                      onClick={() => onSelect(s.id)}
                    >
                      <span
                        className="avatar"
                        style={{ background: s.color + '22', color: s.color }}
                      >
                        {s.name.slice(0, 2).toUpperCase()}
                      </span>
                      {s.name}
                      {s.id === 'm0' && <span className="you-label">YOU</span>}
                    </button>
                  </td>
                  <td
                    className="gold"
                    style={{ fontSize: 20, fontWeight: 700 }}
                  >
                    {s.points}
                  </td>
                  <td>{s.wins}</td>
                  <td>{s.finishes}</td>
                  <td>{s.total.toFixed(2)}</td>
                  <td>{(s.total / (s.weeks || 1)).toFixed(2)}</td>
                  <td>{s.best.toFixed(2)}</td>
                  <td>{s.weeks}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="panel-footer">
          Season points sum the stored weekly awards. Recalculating a week
          replaces its award; it never adds it twice.
        </div>
      </section>
    </>
  );
}
function HistoryView({
  data,
  onSelect: _onSelect,
}: {
  data: Data;
  onSelect: (id: string) => void;
}) {
  const [week, setWeek] = useState(data.state.history[0]?.week);
  const [historyMember, setHistoryMember] = useState<string | null>(null);
  const h =
    data.state.history.find((h) => h.week === week) ?? data.state.history[0];
  return (
    <>
      <div className="history-grid">
        {data.state.history.map((h) => (
          <button
            className={`history-card ${week === h.week ? 'selected' : ''}`}
            key={h.week}
            onClick={() => setWeek(h.week)}
          >
            <span className="eyebrow">FINAL · REVISION {h.revision}</span>
            <h3>Week {h.week}</h3>
            <p>
              {h.participants} participants
              <br />
              <span className="gold">
                Top {h.scoringPositions} earned points
              </span>
            </p>
          </button>
        ))}
      </div>
      {h && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Week {h.week} · Final results</h2>
              <p>
                {h.participants} participants · {h.percentage * 100}% · Maximum{' '}
                {h.maximum} scoring positions
              </p>
            </div>
            <Flag size={18} className="gold" />
          </div>
          <div className="table-wrap">
            <table className="standings-table">
              <thead>
                <tr>
                  <th>FINISH</th>
                  <th>MEMBER</th>
                  <th>FANTASY SCORE</th>
                  <th>LEAGUE POINTS</th>
                </tr>
              </thead>
              <tbody>
                {h.results.map((r) => (
                  <tr key={r.id}>
                    <td>
                      #{r.rank}
                      {r.tied ? ' · TIE' : ''}
                    </td>
                    <td>
                      <button
                        className="btn ghost"
                        onClick={() => setHistoryMember(r.id)}
                      >
                        {data.state.entries.find((e) => e.id === r.id)?.name} →
                      </button>
                    </td>
                    <td className="mono">{r.score.toFixed(2)}</td>
                    <td>
                      <span className={`points ${r.points ? '' : 'zero'}`}>
                        +{r.points}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="panel-footer">
            <Lock size={13} />
            Historical participation and point settings are preserved for this
            week.
          </div>
        </section>
      )}
      <Dialog
        open={!!historyMember}
        onOpenChange={(open) => !open && setHistoryMember(null)}
      >
        <DialogContent>
          <DialogTitle>
            Week {h?.week} ·{' '}
            {h?.lineups?.find((e) => e.id === historyMember)?.name}
          </DialogTitle>
          <DialogDescription>
            Final lineup and player contributions for this completed week.
          </DialogDescription>
          <div className="modal-roster">
            {h?.lineups
              ?.find((e) => e.id === historyMember)
              ?.playerIds.map((id, i) => (
                <div className="slot-row" key={i}>
                  <span className="position">{slots[i]}</span>
                  <span style={{ flex: 1 }}>
                    {h.playerSnapshots?.find((p) => p.id === id)?.name}
                  </span>
                  <strong>
                    {data.historicalScores?.[h.week]?.[id]?.toFixed(2) ?? '—'}
                  </strong>
                </div>
              ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
function SettingsView({
  data,
  action,
  busy,
}: {
  data: Data;
  action: (name: string, payload?: unknown) => Promise<void>;
  busy: boolean;
}) {
  const [name, setName] = useState(data.state.leagueName);
  const [percentage, setPercentage] = useState(
    String(data.state.settings.percentage * 100),
  );
  const [maximum, setMaximum] = useState(String(data.state.settings.maximum));
  return (
    <div className="settings-grid">
      <section className="panel">
        <div className="panel-heading">
          <h2>League essentials</h2>
          <Shield size={18} className="gold" />
        </div>
        <form
          className="form-stack"
          onSubmit={(e) => {
            e.preventDefault();
            void action('settings', {
              name,
              percentage: Number(percentage) / 100,
              maximum: Number(maximum),
            });
          }}
        >
          <label>
            League name
            <input
              className="input"
              value={name}
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </label>
          <label>
            Participants who earn points (%)
            <input
              className="input"
              type="number"
              min="0"
              max="100"
              step="1"
              value={percentage}
              onChange={(e) => setPercentage(e.target.value)}
              required
            />
          </label>
          <label>
            Maximum scoring positions
            <input
              className="input"
              type="number"
              min="1"
              max="100"
              step="1"
              value={maximum}
              onChange={(e) => setMaximum(e.target.value)}
              required
            />
          </label>
          <p className="member-sub">
            Settings freeze at kickoff. Start a practice week to change the next
            week’s rules.
          </p>
          <button
            className="btn primary"
            disabled={busy || data.state.phase !== 'upcoming'}
          >
            Save league settings
          </button>
        </form>
      </section>
      <section className="panel">
        <div className="panel-heading">
          <h2>The rulebook</h2>
          <Trophy size={18} className="gold" />
        </div>
        <div className="rules-list">
          <p>
            <strong>The slate</strong>
            <br />
            Sunday 1:00, 4:05, and 4:25 PM Eastern games. Every lineup locks at
            the first eligible kickoff.
          </p>
          <br />
          <p>
            <strong>The roster</strong>
            <br />1 QB · 2 RB · 3 WR · 1 TE · 1 FLEX · 1 DST
            <br />
            $50,000 salary cap. FLEX accepts RB, WR, TE.
          </p>
          <br />
          <p>
            <strong>The points</strong>
            <br />
            Round participants × {data.state.settings.percentage * 100}% to the
            nearest whole number. Cap at {data.state.settings.maximum}.
            Descending whole-number awards.
          </p>
          <br />
          <p>
            <strong>Tied fantasy scores</strong>
            <br />
            Earlier valid submission wins the tiebreaker, then member ID. Ties
            remain labeled. Every finishing slot awards exactly its assigned
            points.
          </p>
          <br />
          <p>
            <strong>Corrections</strong>
            <br />
            Finalization requires all games to be final. Corrected results
            replace the prior revision, with an audit record retained.
          </p>
        </div>
      </section>
    </div>
  );
}

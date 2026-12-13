'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Sheet, SheetTrigger, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { passwordRecoveryDestination } from '@/lib/features/leagues/league-navigation';
import {
  CalendarCheck,
  CalendarDays,
  Check,
  ChevronRight,
  CircleAlert,
  Ellipsis,
  KeyRound,
  ClipboardList,
  Plus,
  Shield,
  Trophy,
  Users,
} from 'lucide-react';

type League = {
  league_id: string;
  role: 'commissioner' | 'member';
  joined_at: string;
  leagues: {
    id: string;
    name: string;
    current_season: number;
    commissioner_id: string;
  };
  memberCount: number;
  currentRank: number;
  lineup: {
    submitted: boolean;
    submittedAt: string | null;
    lockedAt: string | null;
    playerCount: number;
  };
};

type DashboardData = {
  canManagePasswordRecovery?: boolean;
  user: { id: string; email: string; displayName: string };
  leagues: League[];
  upcomingGames: {
    id: string;
    week: number;
    kickoff: string;
    status: string;
    home_team: string;
    away_team: string;
  }[];
  activeSlate: {
    id: string;
    season: number;
    week: number;
    status: string;
    lock_at: string;
  } | null;
  preparingWeek: number | null;
  currentPeriod: {
    season: number | null;
    week: number | null;
    status: string | null;
    lockAt: string | null;
    lineupsOpen: boolean;
  };
  rosterSize: number;
};

export default function Leagues() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [openAction, setOpenAction] = useState<'create' | 'join' | null>(null);

  async function load() {
    const response = await fetch('/api/leagues', { cache: 'no-store' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error);
    setData(payload);
  }

  useEffect(() => {
    void Promise.resolve()
      .then(load)
      .catch((error) => setMessage(error.message));
  }, []);

  async function submit(action: 'create' | 'join') {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/leagues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, name, code: code.trim() }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error);
      router.push(`/leagues/${payload.id}`);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : 'Unable to update league',
      );
      setBusy(false);
    }
  }

  const initials =
    data?.user.displayName
      .split(/\s+/)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() ?? 'P';
  const lineupsOpen = data?.currentPeriod.lineupsOpen ?? false;
  const lineupNeeded =
    lineupsOpen && data
      ? data.leagues.filter((league) => !league.lineup.submitted).length
      : 0;
  const lineupState = data?.activeSlate
    ? lineupsOpen
      ? 'Lineups open'
      : data.activeSlate.status === 'live'
        ? 'Week live'
        : 'Lineups locked'
    : 'Schedule pending';

  function ordinal(rank: number) {
    const remainder = rank % 100;
    if (remainder >= 11 && remainder <= 13) return `${rank}th`;
    return `${rank}${rank % 10 === 1 ? 'st' : rank % 10 === 2 ? 'nd' : rank % 10 === 3 ? 'rd' : 'th'}`;
  }

  function dueLabel(lockAt: string | null) {
    if (!lockAt) return null;
    return `First kickoff ${new Date(lockAt).toLocaleString('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
      hour: 'numeric',
      minute: '2-digit',
    })}`;
  }

  return (
    <div className="dashboard-home">
      <header className="dashboard-appbar">
        <Link className="brand dashboard-brand" href="/leagues">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="brand-text">
            podium<span className="gold">.</span>
          </span>
        </Link>
        <div className="dashboard-appbar-actions">
          {data?.canManagePasswordRecovery && (
            <Sheet>
              <SheetTrigger className="btn ghost" aria-label="More options">
                <Ellipsis size={20} aria-hidden="true" /> More
              </SheetTrigger>
              <SheetContent side="bottom" className="podium-sheet more-sheet">
                <SheetTitle>More</SheetTitle>
                <SheetDescription>Account administration</SheetDescription>
                <nav className="more-destinations" aria-label="More options">
                  <Link href={passwordRecoveryDestination.href} prefetch={false}>
                    <KeyRound size={20} aria-hidden="true" /> {passwordRecoveryDestination.label}
                  </Link>
                </nav>
              </SheetContent>
            </Sheet>
          )}
          <Link href="/schedule" aria-label="View NFL schedule">
            <CalendarDays size={22} />
          </Link>
          <Link className="dashboard-avatar" href="/profile" aria-label="Open profile">
            {initials}
          </Link>
        </div>
      </header>

      <main className="dashboard-page">
        <section className="dashboard-welcome">
          <h1>Welcome, {data?.user.displayName?.split(' ')[0] ?? 'member'}</h1>
          <p>
            {data?.currentPeriod.week ? `Week ${data.currentPeriod.week}` : 'NFL season'}
            {data?.currentPeriod.season ? ` · ${data.currentPeriod.season} Season` : ''}
          </p>
        </section>

        {message && <output className="notice error">{message}</output>}

        <section className="dashboard-overview" aria-label="Your overview">
          <h2>Your overview</h2>
          <div className="dashboard-overview-grid">
            <article>
              <span className="dashboard-icon"><Users size={22} /></span>
              <strong>{data?.leagues.length ?? '—'}</strong>
              <b>Leagues</b>
              <small>You’re a member</small>
            </article>
            <article>
              <span className="dashboard-icon"><ClipboardList size={22} /></span>
              <strong>{data ? lineupNeeded : '—'}</strong>
              <b>{lineupNeeded === 1 ? 'Lineup Needed' : 'Lineups Needed'}</b>
              <small>{lineupNeeded ? 'Get it set' : 'You’re set'}</small>
            </article>
            <article>
              <span className="dashboard-icon"><CalendarCheck size={22} /></span>
              <strong>{data?.currentPeriod.week ? `Week ${data.currentPeriod.week}` : '—'}</strong>
              <b>{data?.currentPeriod.season ? `${data.currentPeriod.season} Season` : 'Current week'}</b>
              <small>{lineupState}</small>
            </article>
          </div>
        </section>

        <nav className="dashboard-primary-actions" aria-label="Dashboard actions">
          <button type="button" onClick={() => setOpenAction(openAction === 'join' ? null : 'join')}>
            <span className="dashboard-action-icon"><Plus size={21} /></span>
            <span>Join League</span>
          </button>
          <button type="button" onClick={() => setOpenAction(openAction === 'create' ? null : 'create')}>
            <span className="dashboard-action-icon"><Users size={21} /></span>
            <span>Create League</span>
          </button>
          <Link href="/schedule">
            <span className="dashboard-action-icon"><CalendarDays size={21} /></span>
            <span>View Schedule</span>
          </Link>
        </nav>

        {openAction && (
          <section className="dashboard-action-form" aria-label={`${openAction} league`}>
            <div>
              <h2>{openAction === 'create' ? 'Create a league' : 'Join a league'}</h2>
              <p>{openAction === 'create' ? 'You’ll be the commissioner.' : 'Use the invite code from your commissioner.'}</p>
            </div>
            {openAction === 'create' ? (
              <form
                className="form-stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit('create');
                }}
              >
                <label>
                  League name
                  <input
                    className="input"
                    minLength={2}
                    maxLength={60}
                    required
                    placeholder="Sunday legends"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
                <button className="btn primary" disabled={busy}>
                  {busy ? 'Creating…' : 'Create league'}
                </button>
              </form>
            ) : (
              <form
                className="form-stack"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit('join');
                }}
              >
                <label>
                  Invite code
                  <input
                    className="input mono"
                    minLength={8}
                    required
                    autoComplete="off"
                    placeholder="Enter invite code"
                    value={code}
                    onChange={(event) => setCode(event.target.value)}
                  />
                </label>
                <button className="btn" disabled={busy}>
                  Join league
                </button>
              </form>
            )}
          </section>
        )}

        <section className="dashboard-leagues-section">
          <div className="dashboard-section-heading">
            <div>
              <span className="eyebrow">YOUR PODIUM</span>
              <h2>Your Leagues</h2>
            </div>
            {data && <span>{data.leagues.length}</span>}
          </div>
          <div className="dashboard-league-list">
            {data?.leagues.map((membership) => {
              const due = dueLabel(data.currentPeriod.lockAt);
              return (
                <Link
                  className="dashboard-league-card"
                  key={membership.league_id}
                  href={`/leagues/${membership.league_id}`}
                >
                  <span className="dashboard-league-head">
                    <span className="dashboard-league-icon"><Shield size={27} /></span>
                    <span className="dashboard-league-title">
                      <strong>{membership.leagues.name}</strong>
                      <small>
                        {membership.memberCount} {membership.memberCount === 1 ? 'member' : 'members'}
                        {membership.role === 'commissioner' && ' · Commissioner'}
                      </small>
                    </span>
                    <ChevronRight size={23} />
                  </span>
                  <span className="dashboard-league-stats">
                    <span>
                      <Trophy size={18} />
                      <strong>{membership.currentRank > 0 ? ordinal(membership.currentRank) : '—'}</strong>
                      <small>Your Rank</small>
                    </span>
                    <span className="dashboard-lineup-state">
                      <b className={membership.lineup.submitted ? 'submitted' : 'needed'}>
                        {membership.lineup.submitted ? <Check size={13} /> : <CircleAlert size={13} />}
                        {membership.lineup.submitted ? 'Submitted' : 'Not Submitted'}
                      </b>
                      <small>
                        {membership.lineup.submitted
                          ? 'Lineup complete'
                          : lineupsOpen
                            ? due ?? 'Lineup open'
                            : 'Lineup closed'}
                      </small>
                    </span>
                    <span>
                      <strong>{membership.lineup.playerCount} / {data.rosterSize}</strong>
                      <small>Players Selected</small>
                    </span>
                  </span>
                </Link>
              );
            })}
            {data && data.leagues.length === 0 && (
              <div className="dashboard-empty dashboard-league-empty">
                <Shield size={30} />
                <strong>Your first league starts here.</strong>
                <p>Join a league with an invite code or create one for your group.</p>
                <div>
                  <button className="btn primary" onClick={() => setOpenAction('join')}>Join League</button>
                  <button className="btn" onClick={() => setOpenAction('create')}>Create League</button>
                </div>
              </div>
            )}
            {!data && <div className="dashboard-empty">Loading leagues…</div>}
          </div>
        </section>
      </main>
    </div>
  );
}

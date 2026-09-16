'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  CalendarDays,
  ChevronRight,
  LogOut,
  Plus,
  Shield,
  Trophy,
  UserRound,
  Users,
} from 'lucide-react';
import { browserClient } from '@/lib/supabase/browser';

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
};

type DashboardData = {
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
};

export default function Leagues() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function load() {
    let response = await fetch('/api/leagues', { cache: 'no-store' });
    if (response.status === 401) {
      const { error } = await browserClient().auth.refreshSession();
      if (!error)
        response = await fetch('/api/leagues', { cache: 'no-store' });
    }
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
  const nextGame = data?.upcomingGames[0];

  return (
    <div className="account-shell">
      <aside className="account-rail">
        <Link className="brand" href="/leagues">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span className="brand-text">
            podium<span className="gold">.</span>
          </span>
        </Link>
        <nav className="account-nav" aria-label="Account navigation">
          <Link className="active" href="/leagues">
            <Trophy size={18} /> Dashboard
          </Link>
          <Link href="/schedule">
            <CalendarDays size={18} /> NFL schedule
          </Link>
          <Link href="/profile">
            <UserRound size={18} /> Profile
          </Link>
        </nav>
        <div className="account-user">
          <span className="avatar">{initials}</span>
          <span>
            <strong>{data?.user.displayName ?? 'Loading…'}</strong>
            <small>{data?.user.email}</small>
          </span>
        </div>
        <button
          className="btn ghost account-signout"
          onClick={async () => {
            await browserClient().auth.signOut();
            location.href = '/auth';
          }}
        >
          <LogOut size={17} /> Sign out
        </button>
      </aside>

      <main className="account-main">
        <header className="account-topbar">
          <div>
            <span className="eyebrow">YOUR PODIUM</span>
            <h1>
              Welcome, {data?.user.displayName?.split(' ')[0] ?? 'member'}.
            </h1>
          </div>
          <Link className="btn" href="/schedule">
            View the 2026 schedule <ChevronRight size={16} />
          </Link>
        </header>

        {message && <output className="notice error">{message}</output>}

        <section className="dashboard-summary" aria-label="Season overview">
          <article className="summary-card featured">
            <div className="summary-top">
              <span>Your leagues</span>
              <Shield size={18} />
            </div>
            <div className="big-number">{data?.leagues.length ?? '—'}</div>
            <p className="summary-foot">
              Private groups competing every Sunday afternoon
            </p>
          </article>
          <article className="summary-card">
            <div className="summary-top">
              <span>Next NFL game</span>
              <CalendarDays size={18} />
            </div>
            <div className="dashboard-game">
              {nextGame ? (
                <>
                  <strong>
                    {nextGame.away_team} @ {nextGame.home_team}
                  </strong>
                  <span>
                    Week {nextGame.week} ·{' '}
                    {new Date(nextGame.kickoff).toLocaleString('en-US', {
                      timeZone: 'America/New_York',
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                    })}
                  </span>
                </>
              ) : (
                <span>Schedule is ready for the season.</span>
              )}
            </div>
          </article>
          <article className="summary-card">
            <div className="summary-top">
              <span>Podium slate</span>
              <Trophy size={18} />
            </div>
            <div className="dashboard-game">
              {data?.activeSlate ? (
                <>
                  <strong>Week {data.activeSlate.week}</strong>
                  <span>{data.activeSlate.status}</span>
                </>
              ) : (
                <>
                  <strong>
                    {data?.preparingWeek
                      ? `Preparing Week ${data.preparingWeek}`
                      : 'Preparing upcoming slate'}
                  </strong>
                  <span>Player catalog and schedule are loaded</span>
                </>
              )}
            </div>
          </article>
        </section>

        <div className="dashboard-columns">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <h2>Your leagues</h2>
                <p>Open a league to manage your lineup and standings.</p>
              </div>
              <span className="pill">
                <Users size={13} /> {data?.leagues.length ?? 0}
              </span>
            </div>
            <div className="league-list">
              {data?.leagues.map((membership) => (
                <Link
                  className="league-row"
                  key={membership.league_id}
                  href={`/leagues/${membership.league_id}`}
                >
                  <span className="league-icon">
                    <Shield size={19} />
                  </span>
                  <span>
                    <strong>{membership.leagues.name}</strong>
                    <small>
                      {membership.role} · {membership.leagues.current_season}{' '}
                      season
                    </small>
                  </span>
                  <ChevronRight size={18} />
                </Link>
              ))}
              {data && data.leagues.length === 0 && (
                <div className="dashboard-empty">
                  <Shield size={28} />
                  <strong>Your first league starts here.</strong>
                  <p>Create one for your group or join with an invite code.</p>
                </div>
              )}
              {!data && <div className="dashboard-empty">Loading leagues…</div>}
            </div>
          </section>

          <div className="dashboard-actions">
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>Create a league</h2>
                  <p>You’ll be the commissioner.</p>
                </div>
                <Plus size={19} className="gold" />
              </div>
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
            </section>

            <section className="panel">
              <div className="panel-heading">
                <div>
                  <h2>Join a league</h2>
                  <p>Paste the code from your commissioner.</p>
                </div>
                <Users size={19} className="gold" />
              </div>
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
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}

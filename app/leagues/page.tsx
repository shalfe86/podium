'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { browserClient } from '@/lib/supabase/browser';
type League = {
  league_id: string;
  role: string;
  leagues: { id: string; name: string; current_season: number };
};
export default function Leagues() {
  const [leagues, setLeagues] = useState<League[]>([]);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function load() {
    const r = await fetch('/api/leagues');
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    setLeagues(d);
  }
  useEffect(() => {
    void Promise.resolve()
      .then(load)
      .catch((e) => setMessage(e.message));
  }, []);
  async function submit(action: 'create' | 'join') {
    setBusy(true);
    setMessage('');
    try {
      const r = await fetch('/api/leagues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, name, code }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      await load();
      setMessage(
        action === 'create'
          ? 'League created. Invite your crew.'
          : 'You’re in. Welcome to the league.',
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Unable to update league');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="page" style={{ maxWidth: 1100 }}>
      <div className="page-heading">
        <Link className="brand" href="/">
          podium.
        </Link>
        <div className="button-group">
          <Link className="btn" href="/schedule">
            NFL schedule
          </Link>
          <Link className="btn" href="/profile">
            Your profile
          </Link>
          <button
            className="btn"
            onClick={async () => {
              try {
                await browserClient().auth.signOut();
                location.href = '/auth';
              } catch (e) {
                setMessage(String(e));
              }
            }}
          >
            Sign out
          </button>
        </div>
      </div>
      <h1>Your Sunday leagues.</h1>
      <p className="heading-sub">
        Create a private league or join your friends.
      </p>
      {message && <output className="notice">{message}</output>}
      <div className="settings-grid" style={{ marginTop: 25 }}>
        <section className="panel">
          <div className="panel-heading">
            <h2>Create a league</h2>
          </div>
          <form
            className="form-stack"
            onSubmit={(e) => {
              e.preventDefault();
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
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <button className="btn primary" disabled={busy}>
              Create league
            </button>
          </form>
        </section>
        <section className="panel">
          <div className="panel-heading">
            <h2>Join the crew</h2>
          </div>
          <form
            className="form-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void submit('join');
            }}
          >
            <label>
              Invite code
              <input
                className="input"
                minLength={8}
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <button className="btn primary" disabled={busy}>
              Join league
            </button>
          </form>
        </section>
      </div>
      <div className="history-grid" style={{ marginTop: 25 }}>
        {leagues.map((l) => (
          <Link
            className="history-card"
            key={l.league_id}
            href={`/leagues/${l.league_id}`}
          >
            <span className="eyebrow">{l.role}</span>
            <h3>{l.leagues.name}</h3>
            <p>{l.leagues.current_season} season →</p>
          </Link>
        ))}
      </div>
      {leagues.length === 0 && (
        <p className="empty-feed">
          Your leagues will appear here.{' '}
          <Link className="gold" href="/auth">
            Sign in
          </Link>{' '}
          to get started.
        </p>
      )}
    </main>
  );
}

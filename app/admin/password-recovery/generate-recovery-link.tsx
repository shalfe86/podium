'use client';

import Link from 'next/link';
import { useState } from 'react';

export type RecoveryUser = { id: string; name: string; email: string };
type IssuedLink = { url: string; expiresAt: string };

export function GenerateRecoveryLink({ users }: { users: RecoveryUser[] }) {
  const [selected, setSelected] = useState('');
  const [link, setLink] = useState<IssuedLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  async function generate(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setLink(null);
    setCopied(false);
    setError('');
    try {
      const response = await fetch('/api/admin/password-recovery', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: selected }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'The link could not be generated.');
      setLink(result);
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'The link could not be generated.');
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      setError('');
    } catch {
      setError('Select and copy the link from the field below.');
    }
  }

  return (
    <form className="form-stack" method="post" onSubmit={generate} aria-busy={busy}>
      <p>Create a one-time link to text privately. The link works for 30 minutes.</p>
      <label>
        Podium user
        <select className="input" value={selected} required disabled={busy} onChange={(event) => {
          setSelected(event.target.value);
          setLink(null);
          setCopied(false);
          setError('');
        }}>
          <option value="">Select a user</option>
          {users.map((user) => <option key={user.id} value={user.id}>{user.name} ({user.email})</option>)}
        </select>
      </label>
      <button className="btn primary" disabled={!selected || busy}>{busy ? 'Generating…' : 'Generate reset link'}</button>
      {link && (
        <>
          <label>
            One-time reset link
            <input className="input" type="url" readOnly value={link.url} onFocus={(event) => event.target.select()} />
          </label>
          <output className="notice">
            {copied ? 'Link copied. ' : ''}
            Expires at {new Date(link.expiresAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.
          </output>
          <button type="button" className="btn ghost" onClick={() => void copy()}>Copy link</button>
        </>
      )}
      {error && <p className="notice error" role="alert">{error}</p>}
      <Link href="/leagues" className="auth-link">Back to your leagues</Link>
    </form>
  );
}

'use client';

import Link from 'next/link';
import { useState } from 'react';
import { RecoveryPanel } from '../recovery-panel';

export default function ForgotPasswordPage() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get('email');
    setBusy(true);
    setMessage('');
    setError('');

    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (response.ok) {
        setMessage((await response.json()).message);
      } else if (response.status === 429) {
        setError('Too many requests. Try again in a minute.');
      } else if (response.status === 400) {
        setError('Enter a valid email address.');
      } else {
        setError('Password recovery is temporarily unavailable. Try again shortly.');
      }
    } catch {
      setError('Couldn’t reach Podium. Try again shortly.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <RecoveryPanel title="Forgot password?">
      <form className="form-stack" method="post" onSubmit={submit} aria-busy={busy}>
        <label>
          Email
          <input className="input" name="email" type="email" autoComplete="email" maxLength={254} required />
        </label>
        {message && <output className="notice">{message}</output>}
        {error && <p className="notice error" role="alert">{error}</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
        <Link href="/auth" className="auth-link">Back to sign in</Link>
      </form>
    </RecoveryPanel>
  );
}

'use client';
import { useState } from 'react';
import Link from 'next/link';
import { checkSigninResponse } from '@/lib/client/signin-response';

export default function Auth() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: React.SubmitEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/auth/signin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      await checkSigninResponse(response);
      location.href = '/leagues';
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="page">
      <Link href="/" className="brand">
        <span className="brand-mark"><i /><i /><i /></span>
        podium.
      </Link>
      <div className="auth-page panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">YOUR SUNDAY CREW IS WAITING</span>
            <h1 style={{ fontSize: 30, marginTop: 15 }}>Welcome back.</h1>
          </div>
        </div>
        <p className="muted">Sign in with your existing Podium email and password.</p>
        <form className="form-stack" onSubmit={submit}>
          <label>Email<input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" /></label>
          <label>Password<input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
          {message && <output className="notice">{message}</output>}
          <button className="btn primary" disabled={busy}>{busy ? 'One moment…' : 'Sign in'}</button>
        </form>
      </div>
    </main>
  );
}

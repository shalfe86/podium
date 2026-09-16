'use client';
import { useState, useEffect } from 'react';
import Link from 'next/link';
import { browserClient } from '@/lib/supabase/browser';
export default function Auth() {
  const [mode, setMode] = useState<'signin' | 'signup' | 'reset' | 'password'>(
    'signin',
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (new URLSearchParams(location.search).has('recovery'))
      queueMicrotask(() => setMode('password'));
  }, []);
  async function submit(e: React.SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      if (mode === 'signin') {
        const response = await fetch('/api/auth/signin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password }),
        });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? 'Unable to sign in.');
        location.href = '/leagues';
        return;
      }
      const db = browserClient();
      let error;
      if (mode === 'signup') {
        ({ error } = await db.auth.signUp({
          email,
          password,
          options: {
            data: { display_name: name },
            emailRedirectTo: `${location.origin}/auth/callback`,
          },
        }));
        if (!error) setMessage('Check your email to confirm your account.');
      } else if (mode === 'reset') {
        ({ error } = await db.auth.resetPasswordForEmail(email, {
          redirectTo: `${location.origin}/auth/callback?type=recovery`,
        }));
        if (!error)
          setMessage('If an account exists, a reset link is on its way.');
      } else if (mode === 'password') {
        ({ error } = await db.auth.updateUser({ password }));
        if (!error) location.href = '/leagues';
      }
      if (error) throw error;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="page">
      <Link href="/" className="brand">
        <span className="brand-mark">
          <i />
          <i />
          <i />
        </span>
        podium.
      </Link>
      <div className="auth-page panel">
        <div className="panel-heading">
          <div>
            <span className="eyebrow">YOUR SUNDAY CREW IS WAITING</span>
            <h1 style={{ fontSize: 30, marginTop: 15 }}>
              {mode === 'signup'
                ? 'Join the competition.'
                : mode === 'reset'
                  ? 'Let’s get you back in.'
                  : mode === 'password'
                    ? 'Set a new password.'
                    : 'Welcome back.'}
            </h1>
          </div>
        </div>
        <form className="form-stack" onSubmit={submit}>
          {mode === 'signup' && (
            <label>
              Display name
              <input
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                minLength={2}
                maxLength={40}
                required
                autoComplete="name"
              />
            </label>
          )}
          {mode !== 'password' && (
            <label>
              Email
              <input
                className="input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </label>
          )}
          {mode !== 'reset' && (
            <label>
              Password
              <input
                className="input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={10}
                required
                autoComplete={
                  mode === 'signin' ? 'current-password' : 'new-password'
                }
              />
            </label>
          )}
          {message && <output className="notice">{message}</output>}
          <button className="btn primary" disabled={busy}>
            {busy
              ? 'One moment…'
              : mode === 'signup'
                ? 'Create account'
                : mode === 'reset'
                  ? 'Send reset link'
                  : mode === 'password'
                    ? 'Update password'
                    : 'Sign in'}
          </button>
          <button
            className="btn ghost"
            type="button"
            onClick={() => {
              setMode(mode === 'signup' ? 'signin' : 'signup');
              setMessage('');
            }}
          >
            {mode === 'signup'
              ? 'Already a member? Sign in'
              : 'New here? Create an account'}
          </button>
          {mode === 'signin' && (
            <button
              type="button"
              className="btn ghost"
              onClick={() => setMode('reset')}
            >
              Forgot your password?
            </button>
          )}
          <Link href="/demo" className="btn">
            Explore the demo instead →
          </Link>
        </form>
      </div>
    </main>
  );
}

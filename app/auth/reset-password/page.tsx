'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { RecoveryPanel } from '../recovery-panel';

function PasswordField({ name, label }: { name: string; label: string }) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="form-stack-password">
      <label htmlFor={name}>{label}</label>
      <input id={name} className="input" name={name} type={visible ? 'text' : 'password'}
        autoComplete="new-password" minLength={8} maxLength={128} aria-describedby="password-rules" required />
      <button type="button" className="btn ghost" aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
        aria-controls={name} onClick={() => setVisible(!visible)}>{visible ? 'Hide' : 'Show'}</button>
    </div>
  );
}

export default function ResetPasswordPage() {
  const [token, setToken] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    function readRecoveryLink() {
      const fragment = window.location.hash;
      const candidate = new URLSearchParams(fragment.slice(1)).get('token');
      if (fragment) window.history.replaceState(window.history.state, '', window.location.pathname);
      setToken(candidate && /^[A-Za-z0-9]{24}$/.test(candidate) ? candidate : '');
      setError('');
    }

    const frame = requestAnimationFrame(readRecoveryLink);
    function onHashChange() {
      cancelAnimationFrame(frame);
      readRecoveryLink();
    }
    window.addEventListener('hashchange', onHashChange);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  async function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const newPassword = fields.get('password');
    if (newPassword !== fields.get('confirmation')) {
      setError('The passwords must match.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword }),
      });
      if (response.ok) {
        window.location.replace('/auth?password=updated');
        return;
      }
      const { code } = await response.json();
      if (code === 'INVALID_TOKEN' || code === 'USER_NOT_FOUND') {
        setToken('');
      } else if (code === 'PASSWORD_TOO_SHORT' || code === 'PASSWORD_TOO_LONG') {
        setError('Use between 8 and 128 characters.');
      } else if (response.status === 429) {
        setError('Too many attempts. Try again in a minute.');
      } else {
        setError('Couldn’t reset your password. Try again shortly.');
      }
    } catch {
      setError('Couldn’t reach Podium. Try again shortly.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <RecoveryPanel title="Reset password">
      {token === undefined ? (
        <output className="form-stack">Loading…</output>
      ) : !token ? (
        <div className="form-stack">
          <p className="notice error" role="alert">This reset link is expired, invalid, or has already been used.</p>
          {process.env.NEXT_PUBLIC_PODIUM_RECOVERY_EMAIL_ENABLED === 'true'
            ? <Link className="btn primary" href="/auth/forgot-password">Request a new reset link</Link>
            : <p>Ask your league admin for a new reset link.</p>}
          <Link href="/auth" className="auth-link">Back to sign in</Link>
        </div>
      ) : (
        <form className="form-stack" method="post" onSubmit={submit} aria-busy={busy}>
          <div id="password-rules">Use between 8 and 128 characters.</div>
          <PasswordField name="password" label="New password" />
          <PasswordField name="confirmation" label="Confirm password" />
          {error && <p className="notice error" role="alert">{error}</p>}
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Set new password'}</button>
          {process.env.NEXT_PUBLIC_PODIUM_RECOVERY_EMAIL_ENABLED === 'true' &&
            <Link href="/auth/forgot-password" className="auth-link">Request a new reset link</Link>}
        </form>
      )}
    </RecoveryPanel>
  );
}

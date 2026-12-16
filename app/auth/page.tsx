'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { checkSigninResponse } from '@/lib/client/signin-response';
import { FlipCard3D, FlipTriggerButton } from '@/components/motion/flip-card-3d';
import { use3DCapability } from '@/components/motion/use-3d-capability';
import { WebGLErrorBoundary } from '@/components/motion/webgl-error-boundary';
import { triggerPodiumIntroReplay } from '@/components/intro/podium-launch-intro';
import styles from './auth.module.css';

const PodiumIntroScene3D = dynamic(
  () =>
    import('@/components/intro/podium-intro-scene-3d').then(
      (mod) => mod.PodiumIntroScene3D,
    ),
  { ssr: false },
);

export default function Auth() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (new URLSearchParams(location.search).get('password') === 'updated') {
        setPasswordUpdated(true);
        history.replaceState(history.state, '', location.pathname);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const [flipped, setFlipped] = useState(false);
  const { canRender3D } = use3DCapability();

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
      setMessage(
        error instanceof Error ? error.message : 'Unable to sign in.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.screen}>
      <div className={styles.stadiumGlow} aria-hidden="true" />
      <div className={styles.gridLines} aria-hidden="true" />

      <header className={styles.topbar}>
        <Link href="/" className="brand">
          <span className="brand-mark">
            <i />
            <i />
            <i />
          </span>
          podium<span className="gold">.</span>
        </Link>
        <button
          type="button"
          className={styles.replayBtn}
          onClick={triggerPodiumIntroReplay}
        >
          Intro ↻
        </button>
      </header>

      <div className={styles.center}>
        <div className={styles.heroStage} aria-hidden="true">
          <div className={styles.heroFallback}>
            <i />
            <i />
            <i />
          </div>
          {canRender3D && (
            <div className={styles.heroCanvas}>
              <WebGLErrorBoundary fallback={null}>
                <PodiumIntroScene3D />
              </WebGLErrorBoundary>
            </div>
          )}
          <span className={styles.heroBadge}>SUNDAY COMMAND · 3D STAGE</span>
        </div>

        <FlipCard3D
          enableTilt={false}
          flipped={flipped}
          front={
            <section className={styles.cardShell} aria-label="Sign in to Podium">
              <div className={styles.cardHead}>
                <div>
                  <span className={styles.kicker}>YOUR SUNDAY CREW IS WAITING</span>
                  <h1 className={styles.heading}>Enter the Club.</h1>
                </div>
                <FlipTriggerButton
                  flipped={flipped}
                  onToggle={() => setFlipped((v) => !v)}
                  frontLabel="Rules ↻"
                  backLabel="Sign In ↺"
                />
              </div>

              <form className={styles.form} onSubmit={submit}>
                <label className={styles.field}>
                  Email
                  <input
                    className={styles.input}
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@sundaycrew.com"
                    required
                    autoComplete="email"
                  />
                </label>
                <label className={styles.field}>
                  Password
                  <input
                    className={styles.input}
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    autoComplete="current-password"
                  />
                </label>
                {process.env.NEXT_PUBLIC_PODIUM_RECOVERY_EMAIL_ENABLED === 'true' && (
                  <Link href="/auth/forgot-password" className="auth-link">Forgot password?</Link>
                )}
                {passwordUpdated && <output className="notice">Password updated. Sign in with your new password.</output>}
                {message && (
                  <output className={styles.errorBox}>{message}</output>
                )}
                <button className={styles.submitBtn} disabled={busy}>
                  {busy ? 'Authenticating…' : 'Sign In →'}
                </button>
              </form>
            </section>
          }
          back={
            <section className={styles.cardShell} aria-label="How Podium works">
              <div className={styles.cardHead}>
                <div>
                  <span className={styles.kicker}>CONTEST FORMAT</span>
                  <h2 className={styles.heading}>How Sunday Works</h2>
                </div>
                <FlipTriggerButton
                  flipped={flipped}
                  onToggle={() => setFlipped((v) => !v)}
                  frontLabel="Rules ↻"
                  backLabel="Sign In ↺"
                />
              </div>
              <ul className={styles.rulesList}>
                <li>
                  <strong>$50,000 Salary Cap · 9 Slots</strong>
                  <span>
                    Draft QB, 2 RB, 3 WR, TE, FLEX &amp; D/ST from the Sunday afternoon slate.
                  </span>
                </li>
                <li>
                  <strong>Per-Game Lock &amp; Privacy</strong>
                  <span>
                    Rival picks stay hidden until each NFL game kicks off live.
                  </span>
                </li>
                <li>
                  <strong>Chase Season Podium Points</strong>
                  <span>
                    Top weekly finishes earn Podium Points toward the season crown.
                  </span>
                </li>
              </ul>
              <button
                type="button"
                className={styles.submitBtn}
                style={{ width: '100%' }}
                onClick={() => setFlipped(false)}
              >
                ← Back to Sign In
              </button>
            </section>
          }
        />
      </div>

      <footer className={styles.footer}>
        Sunday Afternoon NFL Salary-Cap Fantasy · Real-Time League Scoring
      </footer>
    </main>
  );
}

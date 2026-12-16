'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Sheet, SheetTrigger, SheetContent, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { passwordRecoveryDestination } from '@/lib/features/leagues/league-navigation';
import { AnimatePresence, m } from 'motion/react';
import {
  CalendarDays,
  Check,
  ChevronRight,
  CircleAlert,
  Ellipsis,
  KeyRound,
  Plus,
  Shield,
  Trophy,
  Users,
} from 'lucide-react';
import { FlipCard3D, FlipTriggerButton } from '@/components/motion/flip-card-3d';
import { ScrollHeroStage, ScrollReveal } from '@/components/motion/scroll-motion';
import { triggerPodiumIntroReplay } from '@/components/intro/podium-launch-intro';
import styles from './leagues.module.css';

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

function ordinal(rank: number) {
  const remainder = rank % 100;
  if (remainder >= 11 && remainder <= 13) return `${rank}TH`;
  return `${rank}${
    rank % 10 === 1
      ? 'ST'
      : rank % 10 === 2
        ? 'ND'
        : rank % 10 === 3
          ? 'RD'
          : 'TH'
  }`;
}

function dueLabel(lockAt: string | null) {
  if (!lockAt) return null;
  return `Locks ${new Date(lockAt).toLocaleString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })} ET`;
}

function LeaguePassCard({
  membership,
  rosterSize,
  lineupsOpen,
  lockAt,
}: {
  membership: League;
  rosterSize: number;
  lineupsOpen: boolean;
  lockAt: string | null;
}) {
  const [flipped, setFlipped] = useState(false);
  const due = dueLabel(lockAt);
  const fillPct = Math.min(
    100,
    Math.round((membership.lineup.playerCount / Math.max(1, rosterSize)) * 100),
  );

  return (
    <FlipCard3D
      flipped={flipped}
      front={
        <article className={styles.passCard}>
          <div className={styles.passTop}>
            <div className={styles.passIdentity}>
              <span className={styles.crest} aria-hidden="true">
                <Shield size={24} />
              </span>
              <div className={styles.leagueTitle}>
                <strong>{membership.leagues.name}</strong>
                <small>
                  {membership.memberCount}{' '}
                  {membership.memberCount === 1 ? 'member' : 'members'}
                  {membership.role === 'commissioner' ? ' · Commissioner' : ''}
                </small>
              </div>
            </div>
            <FlipTriggerButton
              flipped={flipped}
              onToggle={() => setFlipped((v) => !v)}
              frontLabel="Pass ↻"
              backLabel="Front ↺"
              ariaLabel={`Flip ${membership.leagues.name} pass card`}
            />
          </div>

          <div className={styles.metricsStrip}>
            <div className={styles.metricCell}>
              <strong>
                <Trophy size={16} color="#e5b84b" aria-hidden="true" />
                {membership.currentRank > 0
                  ? ordinal(membership.currentRank)
                  : '—'}
              </strong>
              <small>Season Rank</small>
            </div>

            <div className={styles.metricCell}>
              <strong
                className={
                  membership.lineup.submitted
                    ? styles.statusSubmitted
                    : styles.statusNeeded
                }
              >
                {membership.lineup.submitted ? (
                  <Check size={15} aria-hidden="true" />
                ) : (
                  <CircleAlert size={15} aria-hidden="true" />
                )}
                {membership.lineup.submitted ? 'LOCKED IN' : 'OPEN'}
              </strong>
              <small>
                {membership.lineup.submitted
                  ? 'Entry submitted'
                  : lineupsOpen
                    ? due ?? 'Lineups open'
                    : 'Slate closed'}
              </small>
            </div>

            <div className={styles.metricCell}>
              <strong>
                {membership.lineup.playerCount} / {rosterSize}
              </strong>
              <small>Roster Slots</small>
            </div>
          </div>

          <div className={styles.passFooter}>
            <div className={styles.rosterBarWrap} aria-hidden="true">
              <div className={styles.rosterBarTrack}>
                <div
                  className={styles.rosterBarFill}
                  style={{ width: `${fillPct}%` }}
                />
              </div>
            </div>
            <Link
              className={styles.enterLink}
              href={`/leagues/${membership.league_id}`}
            >
              Enter Club <ChevronRight size={17} aria-hidden="true" />
            </Link>
          </div>
        </article>
      }
      back={
        <article className={`${styles.passCard} ${styles.passCardBack}`}>
          <div className={styles.passTop}>
            <div className={styles.leagueTitle}>
              <small style={{ color: '#e5b84b', fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                {membership.leagues.current_season} ALL-ACCESS CREDENTIAL
              </small>
              <strong>{membership.leagues.name}</strong>
              <small>{due ?? 'Jump directly into any league room below'}</small>
            </div>
            <FlipTriggerButton
              flipped={flipped}
              onToggle={() => setFlipped((v) => !v)}
              frontLabel="Pass ↻"
              backLabel="Front ↺"
            />
          </div>

          <div className={styles.backQuickGrid}>
            <Link
              className={styles.quickRoomLink}
              href={`/leagues/${membership.league_id}?view=overview`}
            >
              <span>3D Podium &amp; Overview</span>
              <ChevronRight size={16} />
            </Link>
            <Link
              className={styles.quickRoomLink}
              href={`/leagues/${membership.league_id}?view=lineup`}
            >
              <span>Lineup Builder</span>
              <ChevronRight size={16} />
            </Link>
            <Link
              className={styles.quickRoomLink}
              href={`/leagues/${membership.league_id}?view=live`}
            >
              <span>Game Day Live</span>
              <ChevronRight size={16} />
            </Link>
            <Link
              className={styles.quickRoomLink}
              href={`/leagues/${membership.league_id}?view=standings`}
            >
              <span>Full Standings</span>
              <ChevronRight size={16} />
            </Link>
          </div>
        </article>
      }
    />
  );
}

export default function Leagues() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [openAction, setOpenAction] = useState<'create' | 'join' | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      const response = await fetch('/api/leagues', { cache: 'no-store' });
      const payload = await response.json();
      if (!active) return;
      if (response.status === 401) {
        router.replace('/auth');
        return;
      }
      if (!response.ok) throw new Error(payload.error);
      setData(payload);
    }
    void Promise.resolve()
      .then(load)
      .catch((error) => {
        if (active) setMessage(error.message);
      });
    return () => {
      active = false;
    };
  }, [router]);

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
        ? 'Sunday live'
        : 'Slate locked'
    : 'Schedule ready';

  return (
    <div className={styles.hub}>
      <header className={styles.appbar}>
        <Link className="brand" href="/leagues">
          <span className="brand-mark" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <span>
            podium<span className="gold">.</span>
          </span>
        </Link>
        <div className={styles.appbarActions}>
          {data?.canManagePasswordRecovery && (
            <Sheet>
              <SheetTrigger className={styles.iconPill} aria-label="More options">
                <Ellipsis size={18} aria-hidden="true" />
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
          <button
            type="button"
            className={styles.iconPill}
            onClick={triggerPodiumIntroReplay}
          >
            Intro ↻
          </button>
          <Link
            href="/schedule"
            className={styles.iconPill}
            aria-label="View NFL schedule"
          >
            <CalendarDays size={15} aria-hidden="true" />
            <span>NFL</span>
          </Link>
          <Link
            className={styles.avatarBadge}
            href="/profile"
            aria-label="Open profile"
          >
            {initials}
          </Link>
        </div>
      </header>

      <main className={styles.container}>
        <ScrollHeroStage>
          <section className={styles.heroBanner} aria-label="Sunday command overview">
            <span className={styles.heroEyebrow}>
              <span className={styles.pulseDot} aria-hidden="true" />
              {data?.currentPeriod.week
                ? `WEEK ${data.currentPeriod.week} · ${lineupState.toUpperCase()}`
                : 'SUNDAY COMMAND CENTER'}
            </span>
            <h1 className={styles.heroTitle}>
              {data?.user.displayName
                ? `READY FOR KICKOFF, ${data.user.displayName.split(' ')[0]}.`
                : 'LOADING YOUR CLUBHOUSE…'}
            </h1>

            {data?.currentPeriod.season === 2026 &&
              data.currentPeriod.week !== null && data.currentPeriod.week >= 15 &&
              data.currentPeriod.week <= 18 && (
                <p className={styles.finalSprint}>
                  <strong>Final Sprint · Weeks 15–18</strong>
                  <span>It’s still anyone’s game.</span>
                </p>
              )}

            <div className={styles.heroStatsGrid}>
              <article className={styles.statTile}>
                <strong>{data?.leagues.length ?? '—'}</strong>
                <b>Leagues</b>
                <small>Active clubs</small>
              </article>
              <article className={styles.statTile}>
                <strong style={{ color: lineupNeeded > 0 ? '#f4cf72' : '#2ee585' }}>
                  {data ? lineupNeeded : '—'}
                </strong>
                <b>{lineupNeeded === 1 ? 'Entry Open' : 'Entries Open'}</b>
                <small>{lineupNeeded ? 'Needs lineup' : 'All set'}</small>
              </article>
              <article className={styles.statTile}>
                <strong>
                  {data?.currentPeriod.week ? `WK ${data.currentPeriod.week}` : '—'}
                </strong>
                <b>{data?.currentPeriod.season ?? 'NFL'}</b>
                <small>{lineupState}</small>
              </article>
            </div>
          </section>
        </ScrollHeroStage>

        {message && <output className="notice error">{message}</output>}

        <ScrollReveal delay={0.04}>
          <nav className={styles.quickActions} aria-label="Clubhouse actions">
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() =>
                setOpenAction(openAction === 'join' ? null : 'join')
              }
            >
              <span className={styles.actionIcon}>
                <Plus size={18} />
              </span>
              <span>Join League</span>
            </button>
            <button
              type="button"
              className={styles.actionBtn}
              onClick={() =>
                setOpenAction(openAction === 'create' ? null : 'create')
              }
            >
              <span className={styles.actionIcon}>
                <Users size={18} />
              </span>
              <span>Create League</span>
            </button>
            <Link href="/schedule" className={styles.actionBtn}>
              <span className={styles.actionIcon}>
                <CalendarDays size={18} />
              </span>
              <span>NFL Slate</span>
            </Link>
          </nav>
        </ScrollReveal>

        <AnimatePresence>
          {openAction && (
            <m.section
              key={openAction}
              initial={{ opacity: 0, y: -10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -10, scale: 0.98 }}
              transition={{ duration: 0.2 }}
              className={styles.drawerForm}
              aria-label={`${openAction} league`}
            >
              <div>
                <h2>
                  {openAction === 'create' ? 'Create a League' : 'Join with Invite Code'}
                </h2>
                <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                  {openAction === 'create'
                    ? 'You’ll be commissioner of the new club.'
                    : 'Paste the 8+ character invite code from your commissioner.'}
                </p>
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
                      placeholder="Sunday Legends"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                    />
                  </label>
                  <button className="btn primary" disabled={busy}>
                    {busy ? 'Creating…' : 'Launch League →'}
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
                  <button className="btn primary" disabled={busy}>
                    {busy ? 'Joining…' : 'Join League →'}
                  </button>
                </form>
              )}
            </m.section>
          )}
        </AnimatePresence>

        <section aria-label="Your leagues">
          <div className={styles.sectionHeader} style={{ marginBottom: 14 }}>
            <div>
              <span className="eyebrow">TAP PASS ↻ TO FLIP CREDENTIAL</span>
              <h2 style={{ marginTop: 4 }}>Your Leagues</h2>
            </div>
            {data && (
              <span className={styles.sectionCount}>{data.leagues.length}</span>
            )}
          </div>

          <div className={styles.leagueGrid}>
            {data?.leagues.map((membership, index) => (
              <ScrollReveal key={membership.league_id} delay={index * 0.05}>
                <LeaguePassCard
                  membership={membership}
                  rosterSize={data.rosterSize}
                  lineupsOpen={lineupsOpen}
                  lockAt={data.currentPeriod.lockAt}
                />
              </ScrollReveal>
            ))}

            {data && data.leagues.length === 0 && (
              <div className="dashboard-empty dashboard-league-empty">
                <Shield size={30} />
                <strong>Your first league starts here.</strong>
                <p>
                  Join a league with an invite code or create one for your Sunday crew.
                </p>
                <div className="button-group" style={{ justifyContent: 'center', marginTop: 12 }}>
                  <button
                    className="btn primary"
                    onClick={() => setOpenAction('join')}
                  >
                    Join League
                  </button>
                  <button
                    className="btn"
                    onClick={() => setOpenAction('create')}
                  >
                    Create League
                  </button>
                </div>
              </div>
            )}

            {!data && (
              <div className="dashboard-empty">Syncing your leagues…</div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

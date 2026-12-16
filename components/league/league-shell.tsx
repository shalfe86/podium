'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { m } from 'motion/react';
import { PageHeader, type PageHeaderProps } from '@/components/ui/page-header';
import type {
  LeagueNavigationItem,
  LeagueView,
} from '@/lib/features/leagues/league-navigation';
import {
  LeagueDesktopNavigation,
  LeagueMobileNavigation,
} from './league-navigation';
import styles from './league-shell.module.css';
import {
  LeagueAccountControl,
  type LeagueAccount,
} from './league-account-control';

/** Persistent presentation frame. No contest data, transport or feature policy belongs here. */
export function LeagueShell({
  name,
  active,
  items,
  leagueId,
  account,
  header,
  feedback,
  scoreTicker,
  busy,
  onSignOut,
  pageClassName,
  children,
}: {
  name: string;
  active: LeagueView;
  items: readonly LeagueNavigationItem[];
  leagueId: string;
  account?: LeagueAccount;
  header: PageHeaderProps;
  feedback?: ReactNode;
  scoreTicker?: ReactNode;
  busy?: boolean;
  onSignOut: () => void;
  pageClassName?: string;
  children?: ReactNode;
}) {
  const navigation = { items, active, leagueName: name, busy, onSignOut };
  return (
    <div className={styles.shell}>
      <a className={styles.skipLink} href="#league-content">
        Skip to league content
      </a>
      <aside className={styles.rail}>
        <Link
          className={styles.brand}
          href="/leagues"
          aria-label="Podium — your leagues"
        >
          podium<span aria-hidden="true">.</span>
        </Link>
        <div className={styles.leagueIdentity}>
          <span>Your league</span>
          <strong>{name}</strong>
        </div>
        <LeagueDesktopNavigation {...navigation} />
      </aside>
      <div className={styles.content}>
        {scoreTicker}
        <header className={styles.topbar}>
          <div className={styles.context}>
            <Link href="/leagues" className={styles.contextLink}>
              Your leagues
            </Link>
            <span aria-hidden="true">/</span>
            <strong>{name}</strong>
          </div>
          <LeagueAccountControl
            leagueId={leagueId}
            account={account}
            busy={busy}
            onSignOut={onSignOut}
          />
        </header>
        <main className={styles.main} id="league-content" tabIndex={-1}>
          <PageHeader {...header} />
          {feedback != null && (
            <div className={styles.feedback}>{feedback}</div>
          )}
          <m.div
            key={active}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className={`${styles.featureContent} connected-page${pageClassName ? ` ${pageClassName}` : ''}`}
          >
            {children}
          </m.div>
        </main>
      </div>
      <LeagueMobileNavigation {...navigation} />
    </div>
  );
}

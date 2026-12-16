'use client';

import { useState } from 'react';
import Link from 'next/link';
import { m } from 'motion/react';
import { handleLeagueQueryClick } from '@/lib/client/league-local-navigation';
import {
  Activity,
  LayoutDashboard,
  ListChecks,
  Trophy,
  History,
  Users,
  Settings,
  UserRound,
  CalendarDays,
  ArrowLeftRight,
  LogOut,
  Ellipsis,
  KeyRound,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetClose,
} from '@/components/ui/sheet';
import {
  groupLeagueNavigation,
  isLeagueDestinationActive,
  type LeagueNavigationIcon,
  type LeagueNavigationItem,
  type LeagueView,
} from '@/lib/features/leagues/league-navigation';
import styles from './league-shell.module.css';

const icons: Record<LeagueNavigationIcon, LucideIcon> = {
  overview: LayoutDashboard,
  lineup: ListChecks,
  live: Activity,
  standings: Trophy,
  history: History,
  members: Users,
  settings: Settings,
  profile: UserRound,
  schedule: CalendarDays,
  switch: ArrowLeftRight,
  signout: LogOut,
  recovery: KeyRound,
};

type NavigationProps = {
  items: readonly LeagueNavigationItem[];
  active: LeagueView;
  leagueName: string;
  onSignOut: () => void;
  busy?: boolean;
};

export function LeagueNavigationDestination({
  item,
  active,
  onSignOut,
  busy,
  onNavigate,
  layoutGroup,
}: {
  item: LeagueNavigationItem;
  active: LeagueView;
  onSignOut: () => void;
  busy?: boolean;
  onNavigate?: () => void;
  layoutGroup?: 'desktop' | 'mobile';
}) {
  const Icon = icons[item.icon];
  const current = isLeagueDestinationActive(item, active);
  const content = (
    <>
      {current && layoutGroup && (
        <m.span
          layoutId={`league-nav-pill-${layoutGroup}`}
          className={styles.activePill}
          aria-hidden="true"
          transition={{ type: 'spring', stiffness: 420, damping: 34 }}
        />
      )}
      <Icon size={20} aria-hidden="true" />
      <span>{item.label}</span>
    </>
  );
  return item.action === 'signout' ? (
    <button
      className={styles.destination}
      type="button"
      disabled={busy}
      onClick={() => {
        onSignOut();
        onNavigate?.();
      }}
    >
      {content}
    </button>
  ) : (
    <Link
      className={styles.destination}
      href={item.href}
      prefetch={item.view ? false : undefined}
      aria-current={current ? 'page' : undefined}
      onClick={(event) => {
        handleLeagueQueryClick(event, item.href);
        onNavigate?.();
      }}
    >
      {content}
    </Link>
  );
}

export function LeagueDesktopNavigation({
  items,
  active,
  leagueName,
  onSignOut,
  busy,
}: NavigationProps) {
  const groups = groupLeagueNavigation(items);
  return (
    <>
      <nav
        className={styles.desktopNav}
        aria-label={`${leagueName} destinations`}
      >
        {groups.desktop.map((item) => (
          <LeagueNavigationDestination
            key={item.id}
            item={item}
            active={active}
            onSignOut={onSignOut}
            busy={busy}
            layoutGroup="desktop"
          />
        ))}
      </nav>
      <div className={styles.utilityNav}>
        <LeagueMoreMenu
          items={items}
          active={active}
          leagueName={leagueName}
          onSignOut={onSignOut}
          busy={busy}
        />
      </div>
    </>
  );
}

export function LeagueMobileNavigation({
  items,
  active,
  leagueName,
  onSignOut,
  busy,
}: NavigationProps) {
  const groups = groupLeagueNavigation(items);
  return (
    <nav className={styles.mobileNav} aria-label="Mobile league navigation">
      {groups.primary.map((item) => (
        <LeagueNavigationDestination
          key={item.id}
          item={item}
          active={active}
          onSignOut={onSignOut}
          busy={busy}
          layoutGroup="mobile"
        />
      ))}
      <LeagueMoreMenu
        items={items}
        active={active}
        leagueName={leagueName}
        onSignOut={onSignOut}
        busy={busy}
      />
    </nav>
  );
}

export function LeagueMoreMenu({
  items,
  active,
  leagueName,
  onSignOut,
  busy,
}: NavigationProps) {
  const [open, setOpen] = useState(false);
  const groups = groupLeagueNavigation(items);
  const moreActive = groups.more.some((item) =>
    isLeagueDestinationActive(item, active),
  );
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        className={styles.moreTrigger}
        aria-label="More league options"
        aria-current={moreActive ? 'page' : undefined}
      >
        <Ellipsis size={20} aria-hidden="true" />
        <span>More</span>
      </SheetTrigger>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className={styles.moreSheet}
      >
        <div className={styles.sheetHeading}>
          <div>
            <SheetTitle className={styles.sheetTitle}>{leagueName}</SheetTitle>
            <SheetDescription className={styles.sheetDescription}>
              Secondary league options
            </SheetDescription>
          </div>
          <SheetClose
            className={styles.sheetClose}
            aria-label="Close league menu"
          >
            <X size={20} aria-hidden="true" />
          </SheetClose>
        </div>
        <nav
          className={styles.moreDestinations}
          aria-label="More league options"
        >
          {groups.more.map((item) => (
            <LeagueNavigationDestination
              key={item.id}
              item={item}
              active={active}
              onSignOut={onSignOut}
              busy={busy}
              onNavigate={() => setOpen(false)}
            />
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  );
}

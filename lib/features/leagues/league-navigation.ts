import { resolveFinalizedHistorySlates } from './period-selection';

/** Presentation destinations only. Selected contest/period ownership stays separate. */
export type LeagueView =
  | 'overview'
  | 'live'
  | 'lineup'
  | 'standings'
  | 'history'
  | 'members';
export type LeagueNavigationIcon =
  | 'overview'
  | 'lineup'
  | 'live'
  | 'standings'
  | 'history'
  | 'members'
  | 'settings'
  | 'profile'
  | 'schedule'
  | 'switch'
  | 'signout'
  | 'recovery';
export type LeagueNavigationItem = {
  id: string;
  label: string;
  icon: LeagueNavigationIcon;
  group: 'destination' | 'utility';
  mobile: 'primary' | 'more';
  view?: LeagueView;
} & ({ href: string; action?: never } | { href?: never; action: 'signout' });

const views: readonly LeagueView[] = [
  'overview',
  'live',
  'lineup',
  'standings',
  'history',
  'members',
];

export function resolveLeagueView(view?: string): LeagueView {
  return views.find((candidate) => candidate === view) ?? 'overview';
}

/** Game Day keeps the existing live query destination, independent of its presentation. */
export function isGameDayDestination(view: LeagueView) {
  return view === 'live';
}

export const passwordRecoveryDestination = {
  id: 'password-recovery',
  label: 'Password recovery',
  icon: 'recovery',
  group: 'utility',
  mobile: 'more',
  href: '/admin/password-recovery',
} satisfies LeagueNavigationItem;

export function createLeagueNavigation(
  leagueId: string,
  commissioner: boolean,
  canManagePasswordRecovery = false,
): LeagueNavigationItem[] {
  const base = `/leagues/${encodeURIComponent(leagueId)}`;
  return [
    {
      id: 'overview',
      view: 'overview',
      label: 'Overview',
      icon: 'overview',
      group: 'destination',
      mobile: 'primary',
      href: `${base}?view=overview`,
    },
    {
      id: 'lineup',
      view: 'lineup',
      label: 'Lineup',
      icon: 'lineup',
      group: 'destination',
      mobile: 'primary',
      href: `${base}?view=lineup`,
    },
    {
      id: 'live',
      view: 'live',
      label: 'Game Day',
      icon: 'live',
      group: 'destination',
      mobile: 'primary',
      href: `${base}?view=live`,
    },
    {
      id: 'members',
      view: 'members',
      label: 'Members',
      icon: 'members',
      group: 'destination',
      mobile: 'more',
      href: `${base}?view=members`,
    },
    ...(commissioner
      ? [
          {
            id: 'settings',
            label: 'Commissioner tools',
            icon: 'settings' as const,
            group: 'utility' as const,
            mobile: 'more' as const,
            href: `${base}?view=members#commissioner-tools`,
          },
        ]
      : []),
    ...(canManagePasswordRecovery ? [passwordRecoveryDestination] : []),
    {
      id: 'schedule',
      label: 'NFL schedule',
      icon: 'schedule',
      group: 'utility',
      mobile: 'more',
      href: `/schedule?league=${encodeURIComponent(leagueId)}`,
    },
  ];
}

export function groupLeagueNavigation(items: readonly LeagueNavigationItem[]) {
  return {
    desktop: items.filter((item) => item.mobile === 'primary'),
    utility: items.filter((item) => item.mobile === 'more'),
    primary: items.filter((item) => item.mobile === 'primary'),
    more: items.filter((item) => item.mobile === 'more'),
  };
}

export function isLeagueDestinationActive(
  item: LeagueNavigationItem,
  active: LeagueView,
) {
  return item.view === active;
}

export type GameDayMode = 'current' | 'finished';

/** Old query destinations remain aliases; they do not create competing data scopes. */
export function resolveLeagueDestination(view: LeagueView) {
  return {
    view: (view === 'standings'
      ? 'overview'
      : view === 'history'
        ? 'live'
        : view) as LeagueView,
    expandedStandings: view === 'standings',
    gameDayMode: (view === 'history' ? 'finished' : 'current') as GameDayMode,
  };
}

export function leagueDestinationHref(
  leagueId: string,
  view: LeagueView,
  slateId?: string,
) {
  const base = `/leagues/${encodeURIComponent(leagueId)}`;
  if (view === 'standings') return `${base}?view=overview&standings=all`;
  if (view === 'history')
    return `${base}?view=live&mode=finished${slateId ? `&slate=${encodeURIComponent(slateId)}` : ''}`;
  return `${base}?view=${view}`;
}

export function createLeagueAccountNavigation(
  leagueId: string,
): LeagueNavigationItem[] {
  return [
    {
      id: 'profile',
      label: 'Profile / Account',
      icon: 'profile',
      group: 'utility',
      mobile: 'more',
      href: `/profile?league=${encodeURIComponent(leagueId)}`,
    },
    {
      id: 'switch',
      label: 'Switch league',
      icon: 'switch',
      group: 'utility',
      mobile: 'more',
      href: '/leagues',
    },
    {
      id: 'signout',
      label: 'Sign out',
      icon: 'signout',
      group: 'utility',
      mobile: 'more',
      action: 'signout',
    },
  ];
}

/** Keep finalized ordering; explicit historical identity wins only when it is final. */
export function selectFinishedWeek<
  T extends { id: string; status: string; week: number },
>(weeks: readonly T[], requestedId: string) {
  const finished = resolveFinalizedHistorySlates(weeks);
  return (
    finished.find((week) => week.id === requestedId) ?? finished[0] ?? null
  );
}

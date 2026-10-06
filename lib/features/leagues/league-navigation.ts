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
  | 'signout';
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

/** Temporary shared body: dedicated Overview/Game Day composition comes later. */
export function usesCombinedLeagueHome(view: LeagueView) {
  return view === 'overview' || view === 'live';
}

export function createLeagueNavigation(
  leagueId: string,
  commissioner: boolean,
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
      id: 'standings',
      view: 'standings',
      label: 'Standings',
      icon: 'standings',
      group: 'destination',
      mobile: 'more',
      href: `${base}?view=standings`,
    },
    // Results remains the existing finalized weekly-history destination.
    {
      id: 'history',
      view: 'history',
      label: 'Results',
      icon: 'history',
      group: 'destination',
      mobile: 'more',
      href: `${base}?view=history`,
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
    {
      id: 'profile',
      label: 'Your profile',
      icon: 'profile',
      group: 'utility',
      mobile: 'more',
      href: `/profile?league=${encodeURIComponent(leagueId)}`,
    },
    {
      id: 'schedule',
      label: 'NFL schedule',
      icon: 'schedule',
      group: 'utility',
      mobile: 'more',
      href: `/schedule?league=${encodeURIComponent(leagueId)}`,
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

export function groupLeagueNavigation(items: readonly LeagueNavigationItem[]) {
  return {
    desktop: items.filter((item) => item.group === 'destination'),
    utility: items.filter((item) => item.group === 'utility'),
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

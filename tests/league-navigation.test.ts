import { test } from 'node:test';
import { resolveMotionStub } from './support/motion-stubs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
  createLeagueNavigation,
  createLeagueAccountNavigation,
  resolveLeagueDestination,
  leagueDestinationHref,
  selectFinishedWeek,
  groupLeagueNavigation,
  isLeagueDestinationActive,
  resolveLeagueView,
  isGameDayDestination,
  type LeagueView,
} from '../lib/features/leagues/league-navigation';

const items = createLeagueNavigation('league', false);

void test('mobile primaries are Overview, Lineup and Game Day; secondary destinations belong to More', () => {
  const groups = groupLeagueNavigation(items);
  assert.deepEqual(
    groups.primary.map((item) => item.label),
    ['Overview', 'Lineup', 'Game Day'],
  );
  assert.deepEqual(
    groups.more.map((item) => item.id),
    ['members', 'schedule'],
  );
  assert.deepEqual(
    groups.desktop.map((item) => item.label),
    ['Overview', 'Lineup', 'Game Day'],
  );
  assert.equal(new Set(items.map((item) => item.id)).size, items.length);
});

void test('existing destination and account links retain their query meanings', () => {
  for (const view of ['live', 'lineup', 'members'] as const) {
    assert.equal(resolveLeagueView(view), view);
    assert.equal(
      items.find((item) => item.view === view)?.href,
      `/leagues/league?view=${view}`,
    );
  }
  assert.equal(
    createLeagueAccountNavigation('league').find(
      (item) => item.id === 'profile',
    )?.href,
    '/profile?league=league',
  );
  assert.equal(
    items.find((item) => item.id === 'schedule')?.href,
    '/schedule?league=league',
  );
  assert.equal(
    createLeagueAccountNavigation('league').find((item) => item.id === 'switch')
      ?.href,
    '/leagues',
  );
  assert.equal(
    createLeagueAccountNavigation('league').find(
      (item) => item.id === 'signout',
    )?.action,
    'signout',
  );
});

void test('Overview is the default independent destination; Game Day keeps the live view mapping', () => {
  assert.equal(resolveLeagueView('overview'), 'overview');
  assert.equal(resolveLeagueView(), 'overview');
  assert.equal(resolveLeagueView('unknown'), 'overview');
  assert.equal(isGameDayDestination('overview'), false);
  assert.equal(isGameDayDestination('live'), true);
  assert.equal(isGameDayDestination('history'), false);
  assert.equal(
    items.find((item) => item.id === 'overview')?.href,
    '/leagues/league?view=overview',
  );
});

void test('commissioner shortcut is role-gated and targets the existing guarded member tools', () => {
  assert.equal(
    items.some((item) => item.id === 'settings'),
    false,
  );
  const commissioner = createLeagueNavigation('league', true);
  assert.deepEqual(
    commissioner.filter((item) => item.id !== 'settings'),
    items,
  );
  assert.equal(
    commissioner.find((item) => item.id === 'settings')?.href,
    '/leagues/league?view=members#commissioner-tools',
  );
  assert.equal(
    groupLeagueNavigation(commissioner).more.some(
      (item) => item.id === 'settings',
    ),
    true,
  );
  assert.equal(
    groupLeagueNavigation(commissioner).utility.some(
      (item) => item.id === 'settings',
    ),
    true,
  );
});

void test('each view has one active destination; commissioner shortcut never produces a second active item', () => {
  const commissioner = createLeagueNavigation('league', true);
  for (const active of [
    'overview',
    'lineup',
    'live',
    'members',
  ] as LeagueView[]) {
    assert.deepEqual(
      commissioner
        .filter((item) => isLeagueDestinationActive(item, active))
        .map((item) => item.id),
      [active],
    );
  }
});

void test('link construction keeps identifiers encoded without changing their values', () => {
  const encoded = createLeagueNavigation('league/with spaces', false);
  assert.equal(
    encoded[0].href,
    '/leagues/league%2Fwith%20spaces?view=overview',
  );
  assert.equal(
    createLeagueAccountNavigation('league/with spaces').find(
      (item) => item.id === 'profile',
    )?.href,
    '/profile?league=league%2Fwith%20spaces',
  );
});

// Inspect actual presentation output using a tiny JSX runtime, not a browser.
// Existing Sheet focus/keyboard behavior remains the Base UI primitive's responsibility.
type Element = {
  type: string | symbol | Component;
  props: Record<string, unknown>;
};
type Component = (props: Record<string, unknown>) => unknown;
const fragment = Symbol('fragment');
const jsx = (type: Element['type'], props: Element['props']): Element => ({
  type,
  props,
});
const stateChanges: boolean[] = [];
const queryClicks: { event: unknown; href: string }[] = [];
const cache = new Map<string, Record<string, Component>>();
function presentation(path: string): Record<string, Component> {
  if (cache.has(path)) return cache.get(path)!;
  const source = readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const loadedModule = { exports: {} as Record<string, Component> };
  const require = (name: string): unknown => {
    if (name === 'react/jsx-runtime')
      return { jsx, jsxs: jsx, Fragment: fragment };
    if (name === 'react')
      return {
        useEffect: () => {},
        useState: (value: boolean) => [
          value,
          (next: boolean) => stateChanges.push(next),
        ],
      };
    if (name === '@/lib/client/league-local-navigation')
      return { handleLeagueQueryClick: (event: unknown, href: string) => queryClicks.push({ event, href }) };
    if (name === 'next/image') return { __esModule: true, default: 'img' };
    if (name === '@/lib/supabase/browser') return { browserClient: () => ({}) };
    if (name === '@/lib/features/profile/profile-settings')
      return { loadProfileAvatar: () => Promise.resolve('') };
    if (name === './league-account-control')
      return presentation('components/league/league-account-control.tsx');
    if (name === 'next/link') return { __esModule: true, default: 'a' };
    if (name.endsWith('.module.css'))
      return {
        __esModule: true,
        default: new Proxy({}, { get: (_target, key) => String(key) }),
      };
    if (name === 'lucide-react')
      return new Proxy(
        {},
        { get: () => (props: Record<string, unknown>) => jsx('svg', props) },
      );
    if (name === '@/lib/features/leagues/league-navigation')
      return {
        groupLeagueNavigation,
        isLeagueDestinationActive,
        createLeagueAccountNavigation,
      };
    if (name === './league-navigation')
      return presentation('components/league/league-navigation.tsx');
    if (name === '@/components/ui/page-header')
      return presentation('components/ui/page-header.tsx');
    if (name === '@/components/ui/sheet')
      return {
        Sheet: (props: Record<string, unknown>) => jsx(fragment, props),
        SheetTrigger: (props: Record<string, unknown>) => jsx('button', props),
        SheetClose: (props: Record<string, unknown>) => jsx('button', props),
        SheetContent: (props: Record<string, unknown>) =>
          jsx('section', { ...props, role: 'dialog' }),
        SheetTitle: (props: Record<string, unknown>) => jsx('h2', props),
        SheetDescription: (props: Record<string, unknown>) => jsx('p', props),
      };
    const motionStub = resolveMotionStub(name, jsx);
    if (motionStub !== undefined) return motionStub;
    throw new Error(`Unexpected presentation dependency: ${name}`);
  };
  runInNewContext(output, {
    module: loadedModule,
    exports: loadedModule.exports,
    require,
  });
  cache.set(path, loadedModule.exports);
  return loadedModule.exports;
}
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== 'object' || !('type' in value)) return [];
  const item = value as Element;
  if (typeof item.type === 'function') return elements(item.type(item.props));
  return [item, ...elements(item.props.children)];
}
function text(value: unknown): string {
  if (Array.isArray(value)) return value.map(text).join('');
  if (value === false || value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'bigint')
    return String(value);
  if (typeof value !== 'object') return '';
  const item = value as Element;
  return text(
    typeof item.type === 'function'
      ? item.type(item.props)
      : item.props.children,
  );
}
const navigation = presentation('components/league/league-navigation.tsx');

void test('navigation output uses labeled landmarks, active semantics, and hidden decorative icons', () => {
  const tree = elements(
    navigation.LeagueDesktopNavigation({
      items,
      active: 'live',
      leagueName: 'Sunday League',
      onSignOut: () => {},
    }),
  );
  assert.deepEqual(
    tree
      .filter((node) => node.type === 'nav')
      .map((node) => node.props['aria-label']),
    ['Sunday League destinations', 'More league options'],
  );
  const selected = tree.filter(
    (node) => node.type === 'a' && node.props['aria-current'] === 'page',
  );
  assert.equal(selected.length, 1);
  assert.equal(text(selected[0]), 'Game Day');
  assert.ok(
    tree
      .filter((node) => node.type === 'svg')
      .every((node) => node.props['aria-hidden'] === 'true'),
  );
});

void test('More indicates a secondary active view and closes after destination selection', () => {
  stateChanges.length = 0;
  const tree = elements(
    navigation.LeagueMobileNavigation({
      items,
      active: 'members',
      leagueName: 'Sunday League',
      onSignOut: () => {},
    }),
  );
  const trigger = tree.find(
    (node) =>
      node.props['aria-label'] === 'More league options' &&
      node.type === 'button',
  );
  assert.equal(trigger?.props['aria-current'], 'page');
  assert.ok(
    tree.some((node) => node.props['aria-label'] === 'Close league menu'),
  );
  const link = tree.find(
    (node) =>
      node.type === 'a' && node.props.href === '/leagues/league?view=members',
  );
  assert.ok(link);
  const event = { button: 0 };
  queryClicks.length = 0;
  (link.props.onClick as (event: unknown) => void)(event);
  assert.deepEqual(stateChanges, [false]);
  assert.deepEqual(queryClicks, [{ event, href: '/leagues/league?view=members' }]);
  const primary = elements(
    navigation.LeagueMobileNavigation({
      items,
      active: 'lineup',
      leagueName: 'Sunday League',
      onSignOut: () => {},
    }),
  );
  assert.equal(
    primary.find(
      (node) =>
        node.props['aria-label'] === 'More league options' &&
        node.type === 'button',
    )?.props['aria-current'],
    undefined,
  );
});

void test('sign-out stays an explicit callback and remains disabled during a pending mutation', () => {
  const item = createLeagueAccountNavigation('league').find(
    (item) => item.id === 'signout',
  )!;
  let calls = 0;
  const props = {
    item,
    active: 'overview',
    onSignOut: () => {
      calls++;
    },
  };
  const enabled = elements(navigation.LeagueNavigationDestination(props))[0];
  assert.equal(enabled.type, 'button');
  assert.equal(text(enabled), 'Sign out');
  (enabled.props.onClick as () => void)();
  assert.equal(calls, 1);
  assert.equal(
    elements(
      navigation.LeagueNavigationDestination({ ...props, busy: true }),
    )[0].props.disabled,
    true,
  );
});

void test('shell frames children and feedback with one main, destination title and skip target', () => {
  const shell = presentation('components/league/league-shell.tsx');
  const tree = elements(
    shell.LeagueShell({
      name: 'Sunday League',
      active: 'overview',
      items,
      leagueId: 'league',
      account: { userId: 'viewer', name: 'Sunday Member', avatarPath: null },
      header: {
        title: 'Overview',
        eyebrow: 'Sunday League · 2026',
        actions: jsx('button', { children: 'Week' }),
      },
      feedback: jsx('p', { children: 'Loading' }),
      onSignOut: () => {},
      children: jsx('section', {
        id: 'existing-feature',
        children: 'Feature body',
      }),
    }),
  );
  assert.equal(tree.filter((node) => node.type === 'main').length, 1);
  assert.equal(
    tree.find((node) => node.type === 'main')?.props.id,
    'league-content',
  );
  assert.equal(tree.find((node) => node.type === 'main')?.props.tabIndex, -1);
  assert.equal(text(tree.find((node) => node.type === 'h1')), 'Overview');
  assert.ok(
    tree.some(
      (node) => node.type === 'a' && node.props.href === '#league-content',
    ),
  );
  assert.ok(
    tree.some(
      (node) =>
        node.props.id === 'existing-feature' && text(node) === 'Feature body',
    ),
  );
  assert.ok(
    tree.some(
      (node) => node.props.className === 'feedback' && text(node) === 'Loading',
    ),
  );
});

void test('page-header supports compact context, actions and numeric status without a hero wrapper', () => {
  const header = presentation('components/ui/page-header.tsx');
  const tree = elements(
    header.PageHeader({
      title: 'Lineup',
      subtitle: 'Week 2',
      status: 0,
      actions: jsx('button', { children: 'Select week' }),
    }),
  );
  assert.equal(tree.filter((node) => node.type === 'h1').length, 1);
  assert.equal(
    text(tree.find((node) => node.props.className === 'status')),
    '0',
  );
  assert.equal(
    text(tree.find((node) => node.props.className === 'actions')),
    'Select week',
  );
});

void test('shared feedback retains status versus error announcements and caller-owned retry', () => {
  const feedback = presentation('components/ui/feedback-state.tsx');
  const error = elements(
    feedback.FeedbackState({
      tone: 'error',
      children: 'Last update retained',
      actions: jsx('button', { children: 'Retry refresh' }),
    }),
  );
  assert.equal(error[0].props.role, 'alert');
  assert.equal(
    text(error.find((node) => node.type === 'button')),
    'Retry refresh',
  );
  assert.equal(
    elements(feedback.FeedbackState({ children: 'Loading' }))[0].props.role,
    'status',
  );
});

void test('legacy standings/history aliases and deep finished identity preserve intent without visible destinations', () => {
  assert.equal(resolveLeagueView('standings'), 'standings');
  assert.equal(resolveLeagueView('history'), 'history');
  assert.equal(resolveLeagueDestination('standings').view, 'overview');
  assert.equal(resolveLeagueDestination('standings').expandedStandings, true);
  assert.equal(resolveLeagueDestination('history').view, 'live');
  assert.equal(resolveLeagueDestination('history').gameDayMode, 'finished');
  assert.equal(
    leagueDestinationHref('league', 'standings'),
    '/leagues/league?view=overview&standings=all',
  );
  assert.equal(
    leagueDestinationHref('league', 'history', 'week-3'),
    '/leagues/league?view=live&mode=finished&slate=week-3',
  );
  const weeks = [
    { id: 'first', status: 'final', week: 1 },
    { id: 'fourth', status: 'final', week: 4 },
    { id: 'fifth', status: 'upcoming', week: 5 },
  ];
  assert.equal(selectFinishedWeek(weeks, 'first')?.id, 'first');
  assert.equal(selectFinishedWeek(weeks, 'fifth')?.id, 'fourth');
  assert.equal(selectFinishedWeek(weeks, 'missing')?.id, 'fourth');
  assert.equal(selectFinishedWeek([], ''), null);
  assert.deepEqual(
    items.map((item) => item.id),
    ['overview', 'lineup', 'live', 'members', 'schedule'],
  );
});
void test('healthy shell exposes account control instead of Connected and account owns switch/sign-out', () => {
  const shell = presentation('components/league/league-shell.tsx');
  const tree = elements(
    shell.LeagueShell({
      leagueId: 'league',
      name: 'League',
      active: 'overview',
      items,
      header: { title: 'Overview' },
      account: { userId: 'viewer', name: 'Sunday Member', avatarPath: null },
      onSignOut: () => {},
    }),
  );
  assert.equal(text(tree).includes('Connected'), false);
  const trigger = tree.find(
    (node) =>
      node.props['aria-label'] === 'Open account menu for Sunday Member',
  );
  assert.ok(trigger);
  assert.equal(text(trigger), 'SM');
  assert.ok(
    tree.some(
      (node) =>
        node.type === 'a' && node.props.href === '/profile?league=league',
    ),
  );
  assert.equal(
    createLeagueAccountNavigation('league').filter(
      (item) => item.id === 'signout',
    ).length,
    1,
  );
  assert.ok(
    !items.some((item) => ['profile', 'signout', 'switch'].includes(item.id)),
  );
});

void test('shell places persistent score context before header and main without changing destination navigation', () => {
  const shell = presentation('components/league/league-shell.tsx');
  const tree = elements(shell.LeagueShell({
    name: 'Sunday League', active: 'overview', items, leagueId: 'league',
    header: { title: 'Overview' }, onSignOut: () => {},
    scoreTicker: { type: 'nav', props: { 'aria-label': 'Live NFL scores' } }, children: 'Overview content',
  }));
  const tickerIndex = tree.findIndex(node => node.props['aria-label'] === 'Live NFL scores');
  assert.ok(tickerIndex >= 0);
  assert.ok(tickerIndex < tree.findIndex(node => node.type === 'header'));
  assert.ok(tickerIndex < tree.findIndex(node => node.type === 'main'));
  assert.equal(tree.filter(node => node.type === 'main').length, 1);
});

void test('league destination links pass the original click through local-query handling and close the menu once', () => {
  queryClicks.length = 0;
  let closes = 0;
  const destination = items.find(item => item.id === 'lineup')!;
  const link = elements(navigation.LeagueNavigationDestination({
    item: destination,
    active: 'overview',
    onSignOut: () => {},
    onNavigate: () => { closes++; },
  }))[0];
  assert.equal(link.type, 'a');
  assert.equal(link.props.prefetch, false, 'same mounted resource owner needs no server-route prefetch');
  const event = { button: 0, metaKey: false };
  (link.props.onClick as (event: unknown) => void)(event);
  assert.deepEqual(queryClicks, [{ event, href: '/leagues/league?view=lineup' }]);
  assert.equal(closes, 1);
  const schedule = elements(navigation.LeagueNavigationDestination({
    item: items.find(item => item.id === 'schedule')!,
    active: 'overview',
    onSignOut: () => {},
  }))[0];
  assert.equal(schedule.props.prefetch, undefined, 'real route navigation keeps normal Next prefetch behavior');
});

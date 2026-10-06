import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
  createLeagueNavigation,
  groupLeagueNavigation,
  isLeagueDestinationActive,
  resolveLeagueView,
  usesCombinedLeagueHome,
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
    [
      'standings',
      'history',
      'members',
      'profile',
      'schedule',
      'switch',
      'signout',
    ],
  );
  assert.deepEqual(
    groups.desktop.map((item) => item.label),
    ['Overview', 'Lineup', 'Game Day', 'Standings', 'Results', 'Members'],
  );
  assert.equal(new Set(items.map((item) => item.id)).size, items.length);
});

void test('existing destination and account links retain their query meanings', () => {
  for (const view of [
    'live',
    'lineup',
    'standings',
    'history',
    'members',
  ] as const) {
    assert.equal(resolveLeagueView(view), view);
    assert.equal(
      items.find((item) => item.view === view)?.href,
      `/leagues/league?view=${view}`,
    );
  }
  assert.equal(
    items.find((item) => item.id === 'profile')?.href,
    '/profile?league=league',
  );
  assert.equal(
    items.find((item) => item.id === 'schedule')?.href,
    '/schedule?league=league',
  );
  assert.equal(items.find((item) => item.id === 'switch')?.href, '/leagues');
  assert.equal(items.find((item) => item.id === 'signout')?.action, 'signout');
});

void test('Overview is additive and default framing retains the existing combined home body', () => {
  assert.equal(resolveLeagueView('overview'), 'overview');
  assert.equal(resolveLeagueView(), 'overview');
  assert.equal(resolveLeagueView('unknown'), 'overview');
  assert.equal(usesCombinedLeagueHome('overview'), true);
  assert.equal(usesCombinedLeagueHome('live'), true);
  assert.equal(usesCombinedLeagueHome('history'), false);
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
    'standings',
    'history',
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
    encoded.find((item) => item.id === 'profile')?.href,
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
        useState: (value: boolean) => [
          value,
          (next: boolean) => stateChanges.push(next),
        ],
      };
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
      return { groupLeagueNavigation, isLeagueDestinationActive };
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
    ['Sunday League destinations', 'League and account options'],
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
      active: 'history',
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
      node.type === 'a' && node.props.href === '/leagues/league?view=history',
  );
  assert.ok(link);
  (link.props.onClick as () => void)();
  assert.deepEqual(stateChanges, [false]);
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
  const item = items.find((item) => item.id === 'signout')!;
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
      connection: 'Connected',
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

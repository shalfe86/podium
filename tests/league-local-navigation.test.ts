import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../lib/client/league-local-navigation.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
type Click = Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'defaultPrevented' | 'preventDefault'>;
function harness(initial = 'https://podium.example/leagues/league?view=overview') {
  const location = new URL(initial);
  const pushed: string[] = [];
  const lookups: string[] = [];
  const scrolls: string[] = [];
  const targets = new Set(['commissioner-tools']);
  const loaded = { exports: {} as { navigateLeagueQuery: (href: string) => boolean; handleLeagueQueryClick: (event: Click, href: string) => void } };
  runInNewContext(compiled, {
    exports: loaded.exports,
    module: loaded,
    URL,
    window: {
      location,
      history: {
        pushState: (state: unknown, unused: string, href: string) => {
          assert.equal(state, null);
          assert.equal(unused, '');
          pushed.push(href);
          location.href = new URL(href, location).href;
        },
      },
    },
    document: {
      getElementById: (id: string) => {
        lookups.push(id);
        return targets.has(id) ? { scrollIntoView: () => scrolls.push(id) } : null;
      },
    },
  });
  return { ...loaded.exports, location, pushed, lookups, scrolls, targets };
}
function click(overrides: Partial<Click> = {}) {
  let prevented = 0;
  const event: Click = {
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    preventDefault: () => { prevented++; },
    ...overrides,
  };
  return { event, prevented: () => prevented };
}

void test('same-league query destinations update native history without a page navigation', () => {
  const f = harness();
  for (const view of ['overview', 'lineup', 'live', 'members']) {
    assert.equal(f.navigateLeagueQuery(`/leagues/league?view=${view}`), true);
    assert.equal(f.location.search, `?view=${view}`);
  }
  assert.deepEqual(f.pushed, ['overview', 'lineup', 'live', 'members'].map(view => `/leagues/league?view=${view}`));
  assert.deepEqual(f.lookups, [], 'query navigation does not force a scroll reset');
});

void test('relative queries and same-origin absolute links preserve query and finished-week identity', () => {
  const f = harness();
  assert.equal(f.navigateLeagueQuery('?view=live&mode=finished&slate=week-3'), true);
  assert.equal(f.pushed[0], '/leagues/league?view=live&mode=finished&slate=week-3');
  assert.equal(f.navigateLeagueQuery('https://podium.example/leagues/league?view=overview&standings=all'), true);
  assert.equal(f.location.searchParams.get('standings'), 'all');
});

void test('legacy standings and history aliases keep their exact URL intent for the existing resolver', () => {
  const f = harness();
  for (const href of [
    '/leagues/league?view=standings',
    '/leagues/league?view=history&slate=week-2',
  ]) {
    assert.equal(f.navigateLeagueQuery(href), true);
    assert.equal(f.pushed.at(-1), href);
  }
});

void test('cross-origin, another league and nonleague destinations retain normal router navigation', () => {
  for (const href of [
    'https://outside.example/leagues/league?view=lineup',
    'http://podium.example/leagues/league?view=lineup',
    'https://podium.example:444/leagues/league?view=lineup',
    '/leagues/other?view=lineup',
    '/leagues',
    '/profile?league=league',
    '/schedule?league=league',
    '/games/game?view=live',
  ]) {
    const f = harness();
    assert.equal(f.navigateLeagueQuery(href), false, href);
    assert.deepEqual(f.pushed, []);
    const e = click();
    f.handleLeagueQueryClick(e.event, href);
    assert.equal(e.prevented(), 0, href);
    assert.deepEqual(f.pushed, []);
  }
});

void test('missing and unsupported views are not intercepted, including outside league pages', () => {
  const f = harness();
  for (const href of ['/leagues/league', '/leagues/league?view=unknown', '/leagues/league?view=profile']) {
    assert.equal(f.navigateLeagueQuery(href), false);
  }
  assert.deepEqual(f.pushed, []);
  const outside = harness('https://podium.example/profile?view=overview');
  assert.equal(outside.navigateLeagueQuery('?view=lineup'), false);
  assert.deepEqual(outside.pushed, []);
});

void test('encoded league identity stays encoded and cannot navigate to a different path', () => {
  const f = harness('https://podium.example/leagues/league%2Fwith%20spaces?view=overview');
  assert.equal(f.navigateLeagueQuery('/leagues/league%2Fwith%20spaces?view=lineup'), true);
  assert.equal(f.pushed[0], '/leagues/league%2Fwith%20spaces?view=lineup');
  assert.equal(f.navigateLeagueQuery('/leagues/league/with%20spaces?view=live'), false);
});

void test('hash remains in the URL and an existing target scrolls without throwing for a missing target', () => {
  const f = harness('https://podium.example/leagues/league?view=members');
  assert.equal(f.navigateLeagueQuery('/leagues/league?view=members#commissioner-tools'), true);
  assert.equal(f.location.hash, '#commissioner-tools');
  assert.deepEqual(f.scrolls, ['commissioner-tools']);
  assert.equal(f.navigateLeagueQuery('/leagues/league?view=members#not-present'), true);
  assert.deepEqual(f.lookups, ['commissioner-tools', 'not-present']);
  assert.deepEqual(f.scrolls, ['commissioner-tools']);
});

void test('normal left click intercepts only an eligible same-league destination', () => {
  const f = harness();
  const e = click();
  f.handleLeagueQueryClick(e.event, '/leagues/league?view=lineup');
  assert.equal(e.prevented(), 1);
  assert.deepEqual(f.pushed, ['/leagues/league?view=lineup']);
});

void test('modified, middle/new-tab and already-prevented clicks retain native browser behavior', () => {
  for (const overrides of [
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
    { button: 2 },
    { defaultPrevented: true },
  ]) {
    const f = harness();
    const e = click(overrides);
    f.handleLeagueQueryClick(e.event, '/leagues/league?view=live');
    assert.equal(e.prevented(), 0);
    assert.deepEqual(f.pushed, []);
  }
});

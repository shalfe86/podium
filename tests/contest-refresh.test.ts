import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { matchesContestScope } from '../lib/features/contest/compose-contest';

// Exercise the actual existing transport/hook bodies with local fake timers and
// requests. No rendered browser, Supabase client, credentials or network is used.
const source = readFileSync(new URL('../components/connected-league.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('connected-league.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function findNode(predicate: (node: ts.Node) => boolean): ts.Node {
  let found: ts.Node | undefined;
  function visit(node: ts.Node) {
    if (predicate(node)) found = node;
    if (!found) ts.forEachChild(node, visit);
  }
  visit(ast);
  assert.ok(found, 'Expected production boundary is present');
  return found;
}
function evaluate(body: string, environment: Record<string, unknown>) {
  const output = ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } }).outputText;
  // Only repository source inspected above is evaluated; never provider/input text.
  return runInNewContext(`${output}\nboundary;`, environment);
}
function transport() {
  const effect = findNode(node => ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' &&
    node.arguments[0]?.getText(ast).includes('setInterval(refreshVisible, 60000)')) as ts.CallExpression;
  const listeners = new Map<string, () => void>();
  const timers = new Map<number, () => void>();
  const subscriptions: { filter: Record<string, string>; callback: (payload: { new: Record<string, unknown> }) => void }[] = [];
  const counts = { league: 0, live: 0, full: 0, stable: 0, removed: 0 };
  const document = { visibilityState: 'visible', addEventListener: (name: string, fn: () => void) => listeners.set(name, fn), removeEventListener: (name: string) => listeners.delete(name) };
  const window = { addEventListener: document.addEventListener, removeEventListener: document.removeEventListener };
  const navigator = { onLine: true };
  let subscribed!: (status: string) => void;
  let poll!: () => void;
  let nextTimer = 0;
  const delays: number[] = [];
  const channel = {
    on(_event: string, filter: Record<string, string>, callback: (payload: { new: Record<string, unknown> }) => void) { subscriptions.push({ filter, callback }); return channel; },
    subscribe(callback: (status: string) => void) { subscribed = callback; },
  };
  const stableContestRef = { current: { context: { leagueId: 'league', slateId: 'selected', userId: 'viewer' }, games: [{ gameId: 'game', kickoff: '2026-09-13T17:00:00Z', homeTeam: 'ATL', awayTeam: 'TB' }] } };
  const run = evaluate(`const boundary = ${effect.arguments[0].getText(ast)};`, {
    leagueId: 'league', slate: 'selected', stableContestRef, matchesContestScope,
    browserClient: () => ({ channel: (name: string) => { assert.equal(name, 'league:league:selected'); return channel; }, removeChannel: () => { counts.removed++; } }),
    load: () => { counts.league++; }, loadLiveContest: () => { counts.live++; },
    loadContest: () => { counts.full++; }, loadStableContest: () => { counts.stable++; },
    setConnection: () => {}, document, window, navigator,
    setInterval: (fn: () => void, ms: number) => { assert.equal(ms, 60000); poll = fn; return 1; }, clearInterval: () => {},
    setTimeout: (fn: () => void, ms: number) => { delays.push(ms); timers.set(++nextTimer, fn); return nextTimer; },
    clearTimeout: (id: number) => timers.delete(id), queueMicrotask: (fn: () => void) => fn(),
  }) as () => () => void;
  const cleanup = run();
  const flush = () => { for (const fn of timers.values()) fn(); timers.clear(); };
  return { counts, subscriptions, subscribed: (status: string) => subscribed(status), poll: () => poll(), flush, cleanup, document, navigator, listeners, delays };
}

void test('score Realtime invalidation preserves filters/debounce and refreshes only live contest data', () => {
  const f = transport();
  assert.deepEqual(JSON.parse(JSON.stringify(f.subscriptions.map(s => s.filter))), [
    { event: '*', schema: 'public', table: 'weekly_results', filter: 'league_id=eq.league' },
    { event: 'UPDATE', schema: 'public', table: 'games', filter: 'slate_id=eq.selected' },
  ]);
  f.subscriptions[1].callback({ new: { id: 'game', home_score: 14, status: 'live', kickoff: '2026-09-13T17:00:00Z' } });
  f.subscriptions[1].callback({ new: { id: 'game', away_score: 7 } });
  f.flush();
  assert.deepEqual(f.counts, { league: 0, live: 1, full: 0, stable: 0, removed: 0 });
  assert.ok(f.delays.every(ms => ms === 250));
  f.subscriptions[0].callback({ new: { slate_id: 'other-history' } }); f.flush();
  assert.equal(f.counts.league, 1); assert.equal(f.counts.live, 1);
  f.subscriptions[0].callback({ new: { slate_id: 'selected' } }); f.flush();
  assert.equal(f.counts.league, 2); assert.equal(f.counts.live, 2);
  f.cleanup();
});

void test('polling, visibility, online and reconnect preserve existing lifecycle and live-only target', () => {
  const f = transport();
  f.poll(); f.flush();
  f.subscribed('SUBSCRIBED'); f.flush();
  f.listeners.get('visibilitychange')!(); f.flush();
  f.listeners.get('online')!(); f.flush();
  assert.equal(f.counts.live, 4); assert.equal(f.counts.league, 4);
  assert.equal(f.counts.full, 0); assert.equal(f.counts.stable, 0);
  f.document.visibilityState = 'hidden'; f.poll(); f.flush();
  f.document.visibilityState = 'visible'; f.navigator.onLine = false; f.poll(); f.flush();
  assert.equal(f.counts.live, 4);
  f.navigator.onLine = true; f.poll(); f.cleanup(); f.flush();
  assert.equal(f.counts.live, 4); assert.equal(f.counts.removed, 1); assert.equal(f.listeners.size, 0);
});

void test('known kickoff/matchup corrections invalidate stable facts without coupling score ticks to them', () => {
  const f = transport();
  f.subscriptions[1].callback({ new: { id: 'game', kickoff: '2026-09-13T18:00:00Z' } }); f.flush();
  assert.equal(f.counts.stable, 1); assert.equal(f.counts.live, 1);
  f.subscriptions[1].callback({ new: { id: 'game', home_team: 'NEW' } }); f.flush();
  assert.equal(f.counts.stable, 2);
  f.subscriptions[1].callback({ new: { id: 'unknown', kickoff: '2026-09-13T18:00:00Z' } }); f.flush();
  assert.equal(f.counts.stable, 2); assert.equal(f.counts.full, 0);
  f.cleanup();
});

type Deferred = { promise: Promise<{ ok: boolean; json: () => Promise<unknown> }>; resolve: (payload: unknown) => void };
function resourceHarness() {
  const hook = findNode(node => ts.isFunctionDeclaration(node) && node.name?.text === 'useRefreshResource');
  const acceptance = findNode(node => ts.isFunctionDeclaration(node) && node.name?.text === 'acceptsContestScope');
  const slots: unknown[] = [];
  let cursor = 0;
  const effects: (() => (() => void))[] = [];
  const cleanups: (() => void)[] = [];
  const requests: { url: string; signal: AbortSignal; deferred: Deferred }[] = [];
  const useState = (initial: unknown) => { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], (value: unknown) => { slots[index] = value; }]; };
  const useRef = (initial: unknown) => { const index = cursor++; if (!(index in slots)) slots[index] = { current: initial }; return slots[index]; };
  const useCallback = (fn: unknown) => { cursor++; return fn; };
  const useEffect = (effect: () => () => void) => { cursor++; effects.push(effect); };
  const boundary = evaluate(`${acceptance.getText(ast)}\n${hook.getText(ast)}\nconst boundary = (url: string) => useRefreshResource(url, acceptsContestScope);`, {
    useState, useRef, useCallback, useEffect, matchesContestScope, URLSearchParams, AbortController,
    fetch: (url: string, options: { signal: AbortSignal }) => {
      let resolve!: Deferred['resolve'];
      const promise = new Promise<{ ok: boolean; json: () => Promise<unknown> }>(done => { resolve = payload => done({ ok: true, json: async () => payload }); });
      requests.push({ url, signal: options.signal, deferred: { promise, resolve } }); return promise;
    },
  }) as (url: string) => { data: unknown; error: string; refresh: (force?: boolean) => Promise<unknown> };
  const render = (url: string, commitEffect = false) => {
    if (commitEffect) { cleanups.splice(0).forEach(fn => fn()); }
    cursor = 0; effects.length = 0;
    const result = boundary(url);
    if (commitEffect) effects.forEach(effect => cleanups.push(effect()));
    return result;
  };
  return { render, requests, cleanup: () => cleanups.splice(0).forEach(fn => fn()) };
}

void test('actual request resource rejects stale league/slate responses and mismatched loaded identity', async () => {
  const f = resourceHarness();
  const urlA = '/api/contest?league=A&slate=one&part=live';
  const urlB = '/api/contest?league=B&slate=two&part=live';
  f.render(urlA, true); await Promise.resolve();
  const old = f.requests[0];
  const fresh = f.render(urlB, true); await Promise.resolve();
  assert.equal(old.signal.aborted, true);
  old.deferred.resolve({ context: { leagueId: 'A', slateId: 'one', userId: 'viewer' } });
  const pending = fresh.refresh();
  f.requests[1].deferred.resolve({ context: { leagueId: 'B', slateId: 'two', userId: 'viewer' } });
  await pending;
  assert.deepEqual(f.render(urlB).data, { context: { leagueId: 'B', slateId: 'two', userId: 'viewer' } });
  const mismatch = f.render(urlB).refresh(true);
  f.requests[2].deferred.resolve({ context: { leagueId: 'B', slateId: 'one', userId: 'viewer' } });
  await mismatch;
  assert.match(f.render(urlB).error, /does not match/);
  assert.deepEqual(f.render(urlB).data, { context: { leagueId: 'B', slateId: 'two', userId: 'viewer' } });
  f.cleanup();
});

void test('forced reconciliation keeps abort/generation protection against older same-scope requests', async () => {
  const f = resourceHarness();
  const url = '/api/contest?league=A&slate=one&part=live';
  const resource = f.render(url, true); await Promise.resolve();
  const first = resource.refresh();
  const second = resource.refresh(true);
  f.requests[1].deferred.resolve({ context: { leagueId: 'A', slateId: 'one', userId: 'viewer' }, version: 2 }); await second;
  f.requests[0].deferred.resolve({ context: { leagueId: 'A', slateId: 'one', userId: 'viewer' }, version: 1 }); await first;
  assert.equal(f.requests[0].signal.aborted, true);
  assert.deepEqual(f.render(url).data, { context: { leagueId: 'A', slateId: 'one', userId: 'viewer' }, version: 2 });
  f.cleanup();
});

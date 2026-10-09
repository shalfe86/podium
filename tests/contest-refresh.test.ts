import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { canComposeContestResponse, composeContestResponse, matchesContestScope } from '../lib/features/contest/compose-contest';
import type { ContestResponse } from '../lib/contracts/contest';
import type { ContestAvailabilityState, ContestLiveState, ContestStableData } from '../lib/contracts/contest-read-models';

// Exercise the actual existing transport/hook bodies with local fake timers and
// requests. No rendered browser, Supabase client, credentials or network is used.
const source = readFileSync(new URL('../lib/features/contest/use-contest-resource.ts', import.meta.url), 'utf8');
const ast = ts.createSourceFile('use-contest-resource.ts', source, ts.ScriptTarget.Latest, true);
const resourceSource = readFileSync(new URL('../lib/client/use-refresh-resource.ts', import.meta.url), 'utf8');
const resourceAst = ts.createSourceFile('use-refresh-resource.ts', resourceSource, ts.ScriptTarget.Latest, true);
function findNode(predicate: (node: ts.Node) => boolean, tree = ast): ts.Node {
  let found: ts.Node | undefined;
  function visit(node: ts.Node) {
    if (predicate(node)) found = node;
    if (!found) ts.forEachChild(node, visit);
  }
  visit(tree);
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
    leagueId: 'league', slate: 'selected', scoreboardSlate: '', loadScoreboard: () => {}, stableContestRef, matchesContestScope,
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
  const hook = findNode(node => ts.isFunctionDeclaration(node) && node.name?.text === 'useRefreshResource', resourceAst);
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
  const boundary = evaluate(`${acceptance.getText(ast)}\n${hook.getText(resourceAst).replace(/^export /, '')}\nconst boundary = (url: string) => useRefreshResource(url, acceptsContestScope);`, {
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

// A small dependency-aware hook runner exercises the composed controller itself.
// It reuses the production request hook and keeps all I/O in local deferred reads.
type ControllerScope = { leagueId: string; slateId: string; userId?: string; activeSlateId?: string; stableIsFinal?: boolean };
type ControllerPart<T> = { data: T | null; acceptedScope: unknown; error: string; refreshing: boolean };
type Controller = {
  scoreboard: import('../lib/features/live-score-ticker/ticker-model').SlateScoreboard | null; scoreboardError: string;
  contest: ContestResponse | null; error: string; refreshing: boolean; connection: string;
  stable: ControllerPart<ContestStableData>; live: ControllerPart<ContestLiveState>;
  availability: ControllerPart<ContestAvailabilityState>;
  refreshLive: (force?: boolean) => Promise<unknown>;
  refreshAvailability: (force?: boolean) => Promise<unknown>;
  refreshStable: (force?: boolean) => Promise<unknown>;
  refreshAll: (force?: boolean) => Promise<unknown>;
};
function controllerHarness(initial: ControllerScope = { leagueId: 'league', slateId: 'historical', userId: 'viewer' }) {
  let now = 1_000;
  let compositions = 0;
  const slots: unknown[] = [];
  let cursor = 0;
  let scope = initial;
  const effectQueue: (() => void)[] = [];
  const effectCleanups = new Map<number, () => void>();
  const requests: { url: string; signal: AbortSignal; resolve: (payload: unknown, ok?: boolean) => void }[] = [];
  const timers = new Map<number, () => void>();
  const intervals = new Map<number, () => void>();
  const listeners = new Map<string, () => void>();
  let timerId = 0;
  let leagueRefreshes = 0;
  const removed: string[] = [];
  const channels: { name: string; callbacks: ((payload: { new: Record<string, unknown> }) => void)[]; subscriber?: (status: string) => void }[] = [];
  const changed = (before: unknown[] | undefined, after: unknown[]) => !before || before.length !== after.length || before.some((value, i) => !Object.is(value, after[i]));
  const useState = (initialValue: unknown) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initialValue;
    return [slots[index], (value: unknown) => { slots[index] = value; }];
  };
  const useRef = (value: unknown) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = { current: value };
    return slots[index];
  };
  const useCallback = (fn: unknown, deps: unknown[]) => {
    const index = cursor++;
    const prior = slots[index] as { fn: unknown; deps: unknown[] } | undefined;
    if (changed(prior?.deps, deps)) slots[index] = { fn, deps };
    return (slots[index] as { fn: unknown }).fn;
  };
  const useEffect = (effect: () => void | (() => void), deps: unknown[]) => {
    const index = cursor++;
    const prior = slots[index] as unknown[] | undefined;
    if (changed(prior, deps)) {
      slots[index] = deps;
      effectQueue.push(() => {
        effectCleanups.get(index)?.();
        effectCleanups.delete(index);
        const cleanup = effect();
        if (cleanup) effectCleanups.set(index, cleanup);
      });
    }
  };
  const low = findNode(node => ts.isFunctionDeclaration(node) && node.name?.text === 'useRefreshResource', resourceAst);
  const acceptance = findNode(node => ts.isFunctionDeclaration(node) && node.name?.text === 'acceptsContestScope');
  const high = findNode(node => ts.isFunctionDeclaration(node) && node.name?.text === 'useContestResource');
  const boundary = evaluate(`${low.getText(resourceAst).replace(/^export /, '')}\n${acceptance.getText(ast)}\n${high.getText(ast).replace(/^export /, '')}\nconst boundary = useContestResource;`, {
    useState, useRef, useCallback, useEffect,
    useMemo: (calculate: () => unknown, dependencies: unknown[]) => {
      const index = cursor++;
      const previous = slots[index] as { dependencies: unknown[]; value: unknown } | undefined;
      if (!previous || changed(previous.dependencies, dependencies))
        slots[index] = { dependencies, value: calculate() };
      return (slots[index] as { value: unknown }).value;
    },
    matchesContestScope,
    composeContestResponse: (...args: Parameters<typeof composeContestResponse>) => {
      compositions++;
      return composeContestResponse(...args);
    },
    canComposeContestResponse,
    Date: { now: () => now },
    URLSearchParams, AbortController,
    fetch: (url: string, options: { signal: AbortSignal; cache: string }) => {
      assert.equal(options.cache, 'no-store');
      return new Promise(resolve => requests.push({ url, signal: options.signal, resolve: (payload, ok = true) => resolve({ ok, json: async () => payload }) }));
    },
    browserClient: () => ({
      channel: (name: string) => {
        const record = { name, callbacks: [] as ((payload: { new: Record<string, unknown> }) => void)[], subscriber: undefined as ((status: string) => void) | undefined };
        channels.push(record);
        const channel = {
          on(_event: string, _filter: unknown, callback: (payload: { new: Record<string, unknown> }) => void) { record.callbacks.push(callback); return channel; },
          subscribe(fn: (status: string) => void) { record.subscriber = fn; },
          name,
        };
        return channel;
      },
      removeChannel: (channel: { name: string }) => { removed.push(channel.name); },
    }),
    document: { visibilityState: 'visible', addEventListener: (name: string, fn: () => void) => listeners.set(name, fn), removeEventListener: (name: string) => listeners.delete(name) },
    window: { addEventListener: (name: string, fn: () => void) => listeners.set(name, fn), removeEventListener: (name: string) => listeners.delete(name) },
    navigator: { onLine: true },
    setInterval: (fn: () => void, ms: number) => { assert.equal(ms, 60000); intervals.set(++timerId, fn); return timerId; },
    clearInterval: (id: number) => intervals.delete(id),
    setTimeout: (fn: () => void, ms: number) => { assert.equal(ms, 250); timers.set(++timerId, fn); return timerId; },
    clearTimeout: (id: number) => timers.delete(id), queueMicrotask,
  }) as (scope: ControllerScope, load: () => Promise<void>) => Controller;
  const load = async () => { leagueRefreshes++; };
  const render = (next = scope) => {
    scope = next; cursor = 0;
    const result = boundary(scope, load);
    effectQueue.splice(0).forEach(effect => effect());
    return result;
  };
  const settle = async () => { await new Promise<void>(resolve => setImmediate(resolve)); return render(); };
  const flush = () => { timers.forEach(fn => fn()); timers.clear(); };
  const part = (request: { url: string }) => new URLSearchParams(request.url.split('?')[1]).get('part');
  const payload = (request: { url: string }): ContestStableData | ContestLiveState | ContestAvailabilityState => {
    const q = new URLSearchParams(request.url.split('?')[1]);
    const context = { leagueId: q.get('league')!, slateId: q.get('slate')!, userId: scope.userId ?? 'viewer', season: 2026, week: 2 };
    if (part(request) === 'stable') return {
      context, players: [], eligibility: [], games: [{ gameId: 'game', homeTeam: 'ATL', awayTeam: 'TB', kickoff: '2026-09-13T17:00:00Z' }],
    };
    if (part(request) === 'games') return { context, games: [{ gameId: 'active-game', homeTeam: 'DAL', awayTeam: 'PHI', kickoff: '2026-10-11T17:00:00Z', status: 'live', clock: 'Q3 8:14', homeScore: 17, awayScore: 21 }] } as unknown as ContestLiveState;
    if (part(request) === 'live') return {
      context, lineups: [], results: [], distribution: null, scores: [], events: [],
      games: [{ gameId: 'game', status: 'final', clock: null, homeScore: 7, awayScore: 10 }],
    };
    return { context, players: [] };
  };
  const complete = async () => { requests.filter(request => !request.signal.aborted).forEach(request => request.resolve(payload(request))); return settle(); };
  const cleanup = () => { effectCleanups.forEach(fn => fn()); effectCleanups.clear(); };
  return { render, settle, requests, part, payload, complete, cleanup, channels, removed, intervals, timers, listeners, flush, leagueRefreshes: () => leagueRefreshes,
    advance: (ms: number) => { now += ms; }, compositions: () => compositions };
}

void test('controller initially loads all three parts in parallel and keeps a historical selected identity', async () => {
  const f = controllerHarness();
  assert.equal(f.render().contest, null);
  await f.settle();
  assert.deepEqual(f.requests.map(f.part).sort((a, b) => String(a).localeCompare(String(b))), ['availability', 'live', 'stable']);
  assert.ok(f.requests.every(request => request.url.includes('slate=historical')));
  assert.equal(f.channels[0].name, 'league:league:historical');
  const loaded = await f.complete();
  assert.equal(loaded.contest?.context.slateId, 'historical');
  assert.equal(loaded.contest?.games[0].homeScore, 7);
  assert.equal(loaded.refreshing, false);
  assert.equal(f.channels.length, 1, 'accepted data does not duplicate the subscription');
  assert.equal((loaded.live.acceptedScope as ControllerScope).slateId, 'historical');
  f.cleanup();
});

void test('controller refresh operations keep live, stable, availability and full reconciliation distinct', async () => {
  const f = controllerHarness(); f.render(); await f.settle(); let current = await f.complete();
  const liveRefresh = current.refreshLive();
  assert.equal(f.part(f.requests[3]), 'live');
  const live = f.payload(f.requests[3]) as ContestLiveState;
  f.requests[3].resolve({ ...live, games: [{ ...live.games[0], homeScore: 21 }] }); await liveRefresh; current = await f.settle();
  assert.equal(current.contest?.games[0].homeScore, 21);
  assert.equal(f.requests.length, 4);
  const stableRefresh = current.refreshStable(); assert.equal(f.part(f.requests[4]), 'stable');
  f.requests[4].resolve(f.payload(f.requests[4])); await stableRefresh; current = await f.settle();
  const observationRefresh = current.refreshAvailability(); assert.equal(f.part(f.requests[5]), 'availability');
  f.requests[5].resolve(f.payload(f.requests[5])); await observationRefresh; current = await f.settle();
  const all = current.refreshAll(true);
  assert.deepEqual(f.requests.slice(6).map(f.part).sort((a, b) => String(a).localeCompare(String(b))), ['availability', 'live', 'stable']);
  for (const request of f.requests.slice(6)) request.resolve(f.payload(request)); await all;
  assert.equal((await f.settle()).contest?.context.slateId, 'historical');
  f.cleanup();
});

void test('controller retains last-known live and availability data on same-scope refresh errors', async () => {
  const f = controllerHarness(); f.render(); await f.settle(); let current = await f.complete();
  const priorLive = current.live.data; const priorAvailability = current.availability.data;
  const failed = current.refreshLive(); f.requests[3].resolve({ error: 'Live temporarily unavailable' }, false); await failed; current = await f.settle();
  assert.strictEqual(current.live.data, priorLive); assert.equal(current.error, 'Live temporarily unavailable');
  assert.equal(current.contest?.games[0].homeScore, 7);
  const observationFailure = current.refreshAvailability(); f.requests[4].resolve({ error: 'Availability temporarily unavailable' }, false); await observationFailure; current = await f.settle();
  assert.strictEqual(current.availability.data, priorAvailability);
  assert.equal(current.availability.error, 'Availability temporarily unavailable');
  assert.equal(current.contest?.context.slateId, 'historical');
  f.cleanup();
});

for (const [name, next] of [
  ['league', { leagueId: 'other-league', slateId: 'historical', userId: 'viewer' }],
  ['slate', { leagueId: 'league', slateId: 'other-slate', userId: 'viewer' }],
  ['viewer', { leagueId: 'league', slateId: 'historical', userId: 'other-viewer' }],
] as const) {
  void test(`controller aborts and rejects previous ${name} responses while cleaning transport on scope change`, async () => {
    const f = controllerHarness(); f.render(); await f.settle();
    const old = [...f.requests];
    const oldPayloads = old.map(f.payload);
    assert.equal(f.render(next).contest, null); await f.settle();
    assert.ok(old.every(request => request.signal.aborted));
    assert.deepEqual(f.removed, ['league:league:historical']);
    assert.equal(f.intervals.size, 1); assert.equal(f.channels.length, 2);
    old.forEach((request, index) => request.resolve(oldPayloads[index]));
    const loaded = await f.complete();
    assert.equal(loaded.contest?.context.leagueId, next.leagueId);
    assert.equal(loaded.contest?.context.slateId, next.slateId);
    assert.equal(loaded.contest?.context.userId, next.userId);
    f.cleanup();
    assert.equal(f.intervals.size, 0); assert.equal(f.listeners.size, 0); assert.equal(f.timers.size, 0);
  });
}

void test('controller rejects mismatched viewer reads before they can replace accepted private live state', async () => {
  const f = controllerHarness(); f.render(); await f.settle(); let current = await f.complete();
  const saved = current.live.data;
  const wrongViewer = current.refreshLive(true);
  const payload = f.payload(f.requests[3]) as ContestLiveState;
  f.requests[3].resolve({ ...payload, context: { ...payload.context, userId: 'other-viewer' } });
  assert.equal(await wrongViewer, undefined); current = await f.settle();
  assert.strictEqual(current.live.data, saved);
  assert.equal(current.contest?.context.userId, 'viewer');
  assert.match(current.live.error, /does not match/);
  f.cleanup();
});

void test('controller keeps same-scope generations safe and cleans pending requests, timers and subscription', async () => {
  const f = controllerHarness(); f.render(); await f.settle(); let current = await f.complete();
  const older = current.refreshLive(); const newer = current.refreshLive(true);
  assert.equal(f.requests[3].signal.aborted, true);
  const live = f.payload(f.requests[4]) as ContestLiveState;
  f.requests[4].resolve({ ...live, games: [{ ...live.games[0], homeScore: 28 }] }); await newer;
  f.requests[3].resolve(f.payload(f.requests[3])); await older; current = await f.settle();
  assert.equal(current.contest?.games[0].homeScore, 28);
  const pending = current.refreshLive();
  f.channels[0].subscriber!('SUBSCRIBED'); f.flush();
  assert.equal(f.leagueRefreshes(), 1);
  assert.equal((await f.settle()).connection, 'Connected');
  f.channels[0].callbacks[1]({ new: { id: 'game', home_score: 35 } });
  f.cleanup();
  assert.equal(f.requests[5].signal.aborted, true);
  assert.equal(f.intervals.size, 0); assert.equal(f.listeners.size, 0); assert.equal(f.timers.size, 0);
  assert.deepEqual(f.removed, ['league:league:historical']);
  f.requests[5].resolve(f.payload(f.requests[5])); await pending;
});

void test('controller transport requests live only for sport ticks/reconciliation and stable only for known corrections', async () => {
  const f = controllerHarness(); f.render(); await f.settle(); let current = await f.complete();
  const savedStable = current.stable.data; const observations = current.availability.data;
  f.channels[0].callbacks[1]({ new: { id: 'game', home_score: 14 } }); f.flush(); await f.settle();
  assert.deepEqual(f.requests.slice(3).map(f.part), ['live']); current = await f.complete();
  assert.strictEqual(current.stable.data, savedStable); assert.strictEqual(current.availability.data, observations);
  f.intervals.forEach(fn => fn()); f.flush(); await f.settle();
  assert.equal(f.part(f.requests[4]), 'live'); await f.complete();
  f.listeners.get('visibilitychange')!(); f.flush(); await f.settle();
  assert.equal(f.part(f.requests[5]), 'live'); await f.complete();
  f.channels[0].subscriber!('SUBSCRIBED'); f.flush(); await f.settle();
  assert.equal(f.part(f.requests[6]), 'live'); current = await f.complete();
  assert.equal(current.connection, 'Connected'); assert.equal(f.leagueRefreshes(), 3);
  f.channels[0].callbacks[1]({ new: { id: 'game', kickoff: '2026-09-13T18:00:00Z' } }); f.flush(); await f.settle();
  assert.deepEqual(f.requests.slice(7).map(f.part).sort((a, b) => String(a).localeCompare(String(b))), ['live', 'stable']);
  assert.equal(f.requests.filter(request => f.part(request) === 'availability').length, 1);
  await f.complete(); f.cleanup();
});

void test('ticker reuses selected current resources with zero additional requests, channels or timers', async () => {
  const f = controllerHarness({ leagueId: 'league', slateId: 'current', activeSlateId: 'current', userId: 'viewer' });
  f.render(); await f.complete();
  assert.equal(f.requests.length, 3);
  assert.equal(f.channels.length, 1);
  assert.equal(f.channels[0].callbacks.length, 2);
  assert.equal(f.intervals.size, 1);
  f.cleanup();
});

void test('history uses one compact active scoreboard read on the same channel and refresh cadence', async () => {
  const f = controllerHarness({ leagueId: 'league', slateId: 'historical', activeSlateId: 'current', userId: 'viewer' });
  f.render(); await f.settle(); const current = await f.complete();
  assert.deepEqual(f.requests.map(f.part).sort((a, b) => String(a).localeCompare(String(b))), ['availability', 'games', 'live', 'stable']);
  assert.equal(current.contest?.context.slateId, 'historical');
  assert.equal(current.scoreboard?.context.slateId, 'current');
  assert.equal(current.scoreboard?.games[0].status, 'live');
  assert.equal(f.channels.length, 1); assert.equal(f.intervals.size, 1);
  f.channels[0].callbacks[2]({ new: { id: 'active-game', home_score: 21 } }); f.flush();
  assert.deepEqual(f.requests.slice(4).map(f.part), ['games']);
  await f.complete();
  f.intervals.forEach(fn => fn()); f.flush();
  assert.deepEqual(f.requests.slice(5).map(f.part).sort((a, b) => String(a).localeCompare(String(b))), ['games', 'live']);
  assert.equal(f.channels.length, 1); assert.equal(f.intervals.size, 1);
  f.cleanup();
});

void test('active ticker retains accepted refresh state, rejects stale history scopes and aborts old requests', async () => {
  const f = controllerHarness({ leagueId: 'league', slateId: 'historical', activeSlateId: 'current', userId: 'viewer' });
  f.render(); await f.settle(); const current = await f.complete();
  f.channels[0].callbacks[2]({ new: { id: 'active-game' } }); f.flush();
  const request = f.requests[4];
  assert.strictEqual(f.render().scoreboard, current.scoreboard);
  request.resolve({ error: 'Temporarily unavailable' }, false); await f.settle();
  assert.strictEqual(f.render().scoreboard, current.scoreboard);
  f.channels[0].callbacks[2]({ new: { id: 'active-game' } }); f.flush();
  const stale = f.requests[5];
  assert.equal(f.render({ leagueId: 'league', slateId: 'historical', activeSlateId: 'new-current', userId: 'viewer' }).scoreboard, null);
  assert.equal(stale.signal.aborted, true);
  stale.resolve(f.payload(stale)); await f.settle();
  assert.equal(f.render().scoreboard, null);
  await f.complete();
  assert.equal(f.render().scoreboard?.context.slateId, 'new-current');
  f.cleanup();
});

void test('accepted contest composition is reused through unrelated renders and refresh flags', async () => {
  const f = controllerHarness(); f.render(); await f.settle(); const loaded = await f.complete();
  const prior = f.compositions();
  for (let i = 0; i < 4; i++) assert.strictEqual(f.render().contest, loaded.contest);
  assert.equal(f.compositions(), prior, 'zero repeated player/game joins for unchanged accepted resources');
  const refresh = loaded.refreshLive();
  assert.strictEqual(f.render().contest, loaded.contest, 'updating flag does not discard/rebuild accepted composition');
  f.requests.at(-1)!.resolve(f.payload(f.requests.at(-1)!)); await refresh;
  assert.notStrictEqual((await f.settle()).contest, loaded.contest, 'accepted live snapshot still updates normally');
  f.cleanup();
});

void test('stable revisits reuse bounded mounted facts while private live/availability always reconcile', async () => {
  const first = { leagueId: 'league', slateId: 'final-one', userId: 'viewer', stableIsFinal: true };
  const second = { ...first, slateId: 'finished' };
  const f = controllerHarness(first); f.render(); await f.settle(); const current = await f.complete();
  f.render(second); await f.settle(); await f.complete();
  const count = f.requests.length;
  const returning = f.render(first);
  assert.equal(returning.live.data, null, 'no retained private live snapshot');
  assert.equal(returning.contest, null, 'no mixed historical/current composition');
  await f.settle();
  assert.deepEqual(f.requests.slice(count).map(f.part).sort((a, b) => String(a).localeCompare(String(b))), ['availability', 'live']);
  const loaded = await f.complete();
  assert.strictEqual(loaded.stable.data, current.stable.data);
  const forced = loaded.refreshStable(true);
  assert.equal(f.part(f.requests.at(-1)!), 'stable', 'explicit mutation/retry refresh bypasses retention');
  f.requests.at(-1)!.resolve(f.payload(f.requests.at(-1)!)); await forced; await f.settle();
  f.cleanup();
});

void test('stable retention expires and isolates league/viewer changes', async () => {
  for (const change of ['ttl', 'viewer', 'league'] as const) {
    const first = { leagueId: 'league', slateId: 'final-one', userId: 'viewer', stableIsFinal: true };
    const f = controllerHarness(first); f.render(); await f.settle(); await f.complete();
    f.render({ ...first, slateId: 'finished' }); await f.settle(); await f.complete();
    if (change === 'ttl') f.advance(120_000);
    const next = change === 'viewer' ? { ...first, userId: 'other' }
      : change === 'league' ? { ...first, leagueId: 'other' } : first;
    const count = f.requests.length;
    assert.equal(f.render(next).stable.data, null);
    await f.settle();
    assert.deepEqual(f.requests.slice(count).map(f.part).sort((a, b) => String(a).localeCompare(String(b))), ['availability', 'live', 'stable']);
    await f.complete(); f.cleanup();
  }
});

void test('stable retention evicts older slate entries instead of growing indefinitely', async () => {
  const first = { leagueId: 'league', slateId: 'week-one', userId: 'viewer', stableIsFinal: true };
  const f = controllerHarness(first);
  for (const slateId of ['week-one', 'week-two', 'week-three', 'week-four']) {
    f.render({ ...first, slateId }); await f.settle(); await f.complete();
  }
  const count = f.requests.length;
  assert.equal(f.render(first).stable.data, null); await f.settle();
  assert.equal(f.requests.slice(count).filter(r => f.part(r) === 'stable').length, 1);
  await f.complete(); f.cleanup();
});

void test('kickoff/matchup correction refresh bypasses a retained stable snapshot', async () => {
  const f = controllerHarness(); f.render(); await f.settle(); await f.complete();
  const count = f.requests.length;
  f.channels[0].callbacks[1]({ new: { id: 'game', kickoff: '2026-09-13T18:00:00Z' } });
  f.flush(); await f.settle();
  assert.deepEqual(f.requests.slice(count).map(f.part).sort((a, b) => String(a).localeCompare(String(b))), ['live', 'stable']);
  await f.complete(); f.cleanup();
});

void test('current/non-final stable facts always refetch after scope changes while final retention survives', async () => {
  const final = { leagueId: 'league', slateId: 'final', userId: 'viewer', stableIsFinal: true };
  const current = { ...final, slateId: 'current', stableIsFinal: false };
  const f = controllerHarness(final); f.render(); await f.settle(); const accepted = await f.complete();
  f.render(current); await f.settle(); await f.complete();
  let count = f.requests.length;
  f.render(final); await f.settle();
  assert.strictEqual(f.render().stable.data, accepted.stable.data);
  assert.deepEqual(f.requests.slice(count).map(f.part).sort((a, b) => String(a).localeCompare(String(b))), ['availability', 'live']); await f.complete();
  count = f.requests.length;
  assert.equal(f.render(current).stable.data, null); await f.settle();
  assert.deepEqual(f.requests.slice(count).map(f.part).sort((a, b) => String(a).localeCompare(String(b))), ['availability', 'live', 'stable']);
  await f.complete(); f.cleanup();
});

void test('a reopened non-final contest with the same URL bypasses historical retention', async () => {
  const final = { leagueId: 'league', slateId: 'same', userId: 'viewer', stableIsFinal: true };
  const f = controllerHarness(final); f.render(); await f.settle(); await f.complete();
  const count = f.requests.length;
  f.render({ ...final, stableIsFinal: false }); await f.settle();
  assert.deepEqual(f.requests.slice(count).map(f.part), ['stable']);
  await f.complete(); f.cleanup();
});

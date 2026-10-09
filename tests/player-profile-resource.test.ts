import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';
import ts from 'typescript';
import type { PlayerGameLogData } from '../lib/domain/player-game-log';

type Element = { type: string | ((props: Record<string, unknown>) => unknown); props: Record<string, unknown> };
type ResponseBody = { ok: boolean; json: () => Promise<unknown> };
type Request = { url: string; signal: AbortSignal; resolve: (response: ResponseBody) => void };
const history: PlayerGameLogData = { rows: [], seasonFantasyPoints: null };

function harness() {
  let cursor = 0, now = 0;
  const slots: unknown[] = [];
  const effects: (() => void)[] = [];
  const cleanups = new Map<number, () => void>();
  const requests: Request[] = [];
  const changed = (old: unknown[] | undefined, next: unknown[]) =>
    !old || old.length !== next.length || old.some((value, index) => !Object.is(value, next[index]));
  const hooks = {
    useState(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], (value: unknown) => {
        slots[index] = typeof value === 'function' ? value(slots[index]) : value;
      }];
    },
    useRef(initial: unknown) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useEffect(fn: () => void | (() => void), deps: unknown[]) {
      const index = cursor++;
      if (!changed(slots[index] as unknown[] | undefined, deps)) return;
      slots[index] = deps;
      effects.push(() => {
        cleanups.get(index)?.();
        const cleanup = fn();
        if (cleanup) cleanups.set(index, cleanup);
        else cleanups.delete(index);
      });
    },
  };
  const jsx = (type: Element['type'], props: Element['props']) => ({ type, props });
  const stub = (name: string) => (props: Element['props']) => jsx(name, props);
  const exports = { exports: {} as Record<string, (props: Record<string, unknown>) => Element> };
  const source = readFileSync(new URL('../components/player-detail/player-detail-sheet.tsx', import.meta.url), 'utf8');
  runInNewContext(ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText, {
    module: exports, exports: exports.exports, AbortController, URLSearchParams,
    Date: class extends Date { static now() { return now; } },
    fetch: (url: string, options: { signal: AbortSignal }) => new Promise<ResponseBody>((resolve) => {
      requests.push({ url, signal: options.signal, resolve });
    }),
    require: (dependency: string) => {
      if (dependency === 'react') return hooks;
      if (dependency === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
      if (dependency.endsWith('.css')) return { default: {} };
      if (dependency === '@/components/ui/sheet') return { Sheet: stub('sheet'), SheetContent: stub('sheet-content') };
      if (dependency === './player-detail-header') return { PlayerDetailHeader: stub('header') };
      if (dependency === './player-summary') return { PlayerSummary: stub('summary'), PlayerOverview: stub('overview') };
      if (dependency === './player-detail-tabs') return { PlayerDetailTabs: stub('tabs') };
      if (dependency === './player-game-log') return { PlayerGameLog: stub('log') };
      throw new Error(`Unexpected profile resource dependency ${dependency}`);
    },
  });
  let current: { id: string | null; season: number; demo: boolean } = { id: 'a', season: 2026, demo: false };
  const render = (id = current.id, season = current.season, demo = current.demo) => {
    current = { id, season, demo };
    cursor = 0;
    const tree = exports.exports.PlayerDetailSheet({
      player: id ? { id, name: `Player ${id}`, salary: 7000, position: 'QB' } : null,
      season, demo, onClose: () => {},
    });
    effects.splice(0).forEach((effect) => effect());
    return tree;
  };
  const find = (tree: unknown, name: string): Element | undefined => {
    if (Array.isArray(tree)) {
      for (const child of tree) { const match = find(child, name); if (match) return match; }
    } else if (tree && typeof tree === 'object' && 'type' in tree) {
      const node = tree as Element;
      if (typeof node.type === 'function') return find(node.type(node.props), name);
      if (node.type === name) return node;
      return find(node.props.children, name);
    }
  };
  const settle = async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    return render();
  };
  const respond = (index: number, data: unknown = history, ok = true) => {
    requests[index].resolve({ ok, json: async () => data });
  };
  return {
    render, settle, respond, requests,
    log: (tree = render()) => find(tree, 'log')!.props,
    summary: (tree = render()) => find(tree, 'summary')!.props,
    time: (value: number) => { now = value; },
    close: () => { cleanups.forEach((cleanup) => cleanup()); cleanups.clear(); },
  };
}

void test('close/reopen reuses accepted same-player history with no second request or loading state', async () => {
  const f = harness();
  f.render();
  await f.settle();
  assert.equal(f.requests.length, 1);
  f.respond(0);
  await f.settle();
  f.render(null);
  const reopen = f.render('a');
  assert.equal(f.requests.length, 1);
  assert.equal(f.log(reopen).data, history);
  assert.equal(f.log(reopen).loading, false);
  f.close();
});

void test('player and season keys keep histories independent; cached alternate player opens without refetch', async () => {
  const f = harness();
  f.render(); await f.settle(); f.respond(0); await f.settle();
  const b = f.render('b');
  await f.settle();
  assert.equal(f.log(b).data, null, 'Never show another player history during scope transition');
  assert.equal(f.requests.length, 2);
  const other = { rows: [], seasonFantasyPoints: 44.15 };
  f.respond(1, other); await f.settle();
  const retainedPlayer = f.render('a');
  assert.equal(f.log(retainedPlayer).data, history, 'Retained history is ready in the first returned render');
  await f.settle();
  assert.equal(f.requests.length, 2);
  assert.equal(f.log().data, history);
  const changedSeason = f.render('a', 2025);
  await f.settle();
  assert.equal(f.log(changedSeason).data, null);
  assert.equal(f.requests.length, 3);
  assert.match(f.requests[2].url, /season=2025/);
  f.close();
});

void test('retention expires at 60 seconds and cache hits never extend correction freshness', async () => {
  const f = harness();
  f.render(); await f.settle(); f.respond(0); await f.settle();
  f.time(59_999); f.render(null); f.render('a');
  assert.equal(f.requests.length, 1);
  f.time(60_000); f.render(null); f.render('a');
  await f.settle();
  assert.equal(f.requests.length, 2);
  assert.equal(f.log().loading, true);
  f.close();
});

void test('mounted retention is bounded to eight recently accessed player/season entries', async () => {
  const f = harness();
  for (let index = 0; index < 8; index++) {
    f.render(String(index)); await f.settle(); f.respond(f.requests.length - 1); await f.settle();
  }
  f.render('0');
  assert.equal(f.requests.length, 8, 'Recent access keeps the oldest viewed player');
  f.render('8'); await f.settle(); f.respond(8); await f.settle();
  f.render('0');
  assert.equal(f.requests.length, 9);
  f.render('1');
  await f.settle();
  assert.equal(f.requests.length, 10, 'Least recently accessed player was evicted');
  f.close();
});

void test('retry bypasses valid retention and accepts corrected historical values', async () => {
  const f = harness();
  f.render(); await f.settle(); f.respond(0); await f.settle();
  (f.log().onRetry as () => void)();
  f.render();
  await f.settle();
  assert.equal(f.requests.length, 2);
  const corrected = { rows: [], seasonFantasyPoints: 12.25 };
  f.respond(1, corrected); await f.settle();
  assert.equal(f.summary().seasonFantasyPoints, 12.25);
  f.render(null); f.render('a');
  assert.equal(f.requests.length, 2);
  assert.equal(f.log().data, corrected);
  f.close();
});

void test('aborted response-body completion cannot update visible state or populate history retention', async () => {
  const f = harness();
  f.render();
  await f.settle();
  let finish!: (value: unknown) => void;
  f.requests[0].resolve({ ok: true, json: () => new Promise((resolve) => { finish = resolve; }) });
  await f.settle();
  f.render('b');
  await f.settle();
  assert.equal(f.requests[0].signal.aborted, true);
  finish({ rows: [], seasonFantasyPoints: 99 });
  await f.settle();
  assert.equal(f.log().data, null);
  f.respond(1); await f.settle();
  f.render('a');
  await f.settle();
  assert.equal(f.requests.length, 3, 'An aborted history must be fetched again');
  f.close();
});

void test('errors are never retained; retry remains available and demo never requests or shows real history', async () => {
  const f = harness();
  f.render(); await f.settle(); f.respond(0, { error: 'Please try again.' }, false); await f.settle();
  assert.equal(f.log().error, 'Please try again.');
  f.render(null); f.render('a');
  await f.settle();
  assert.equal(f.requests.length, 2);
  f.respond(1); await f.settle();
  f.render('a', 2026, true);
  assert.equal(f.requests.length, 2);
  assert.equal(f.log().data, null);
  f.close();
});

void test('retained histories are isolated between mounted workflow instances', async () => {
  const first = harness();
  first.render(); await first.settle(); first.respond(0); await first.settle(); first.close();
  const second = harness();
  second.render();
  await second.settle();
  assert.equal(second.requests.length, 1);
  assert.equal(second.log().data, null);
  second.close();
});

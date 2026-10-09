import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { GameCenterResponse } from '../lib/contracts/game-center';
import { acceptsGameCenterSnapshot } from '../lib/features/game-center/game-center-acceptance';

function snapshot(
  id = 'game-a',
  at: string | null = '2026-10-09T12:00:00Z',
  score = 20,
): GameCenterResponse {
  return {
    game: {
      scheduleGameId: id,
      observedAt: at,
      homeScore: score,
      status: 'live',
    },
    freshness: 'current',
  } as GameCenterResponse;
}
void test('accepted game snapshots reject scope mismatch, older archives, empty replacements and final reopening', () => {
  const before = snapshot();
  assert.equal(acceptsGameCenterSnapshot(null, before, 'game-a'), true);
  assert.equal(
    acceptsGameCenterSnapshot(before, snapshot('game-b'), 'game-a'),
    false,
  );
  const archive = {
    ...snapshot('game-a', '2026-10-09T11:00:00Z'),
    freshness: 'stored' as const,
  };
  assert.equal(acceptsGameCenterSnapshot(before, archive, 'game-a'), false);
  assert.equal(
    acceptsGameCenterSnapshot(
      before,
      { ...snapshot('game-a', null), freshness: 'unavailable' },
      'game-a',
    ),
    false,
  );
  assert.equal(
    acceptsGameCenterSnapshot(
      { ...before, game: { ...before.game, status: 'final' } },
      snapshot(),
      'game-a',
    ),
    false,
  );
  assert.equal(
    acceptsGameCenterSnapshot(
      before,
      snapshot('game-a', '2026-10-09T12:01:00Z', 17),
      'game-a',
    ),
    true,
    'newer negative score corrections remain authoritative',
  );
  assert.equal(
    acceptsGameCenterSnapshot(
      before,
      snapshot('game-b', '2026-10-09T11:00:00Z'),
      'game-b',
    ),
    true,
    'new game has an independent baseline',
  );
});

// Mount the real game hook and generic generation/abort controller with local
// timers and requests. No browser, provider, Supabase or production job.
function harness() {
  let cursor = 0;
  let id = 'game-a';
  const slots: unknown[] = [];
  const cleanup = new Map<number, () => void>();
  const effects: (() => void)[] = [];
  const listeners = new Map<string, () => void>();
  const timers = new Map<number, () => void>();
  const requests: {
    url: string;
    signal: AbortSignal;
    resolve: (value: unknown, ok?: boolean) => void;
  }[] = [];
  const changed = (a: unknown[] | undefined, b: unknown[]) =>
    !a || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]));
  const hooks = {
    useState(value: unknown) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = value;
      return [
        slots[i],
        (next: unknown) => {
          slots[i] = next;
        },
      ];
    },
    useRef(value: unknown) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = { current: value };
      return slots[i];
    },
    useCallback(fn: unknown, deps: unknown[]) {
      const i = cursor++;
      const old = slots[i] as { fn: unknown; deps: unknown[] } | undefined;
      if (changed(old?.deps, deps)) slots[i] = { fn, deps };
      return (slots[i] as { fn: unknown }).fn;
    },
    useEffect(fn: () => void | (() => void), deps: unknown[]) {
      const i = cursor++;
      if (changed(slots[i] as unknown[] | undefined, deps)) {
        slots[i] = deps;
        effects.push(() => {
          cleanup.get(i)?.();
          const close = fn();
          if (close) cleanup.set(i, close);
          else cleanup.delete(i);
        });
      }
    },
  };
  const modules: Record<string, unknown> = {
    react: hooks,
    './game-center-acceptance': { acceptsGameCenterSnapshot },
  };
  const document = {
    visibilityState: 'visible',
    addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
  };
  const navigator = { onLine: true };
  const environment = {
    AbortController,
    Promise,
    document,
    navigator,
    window: {
      ...document,
      setInterval: (fn: () => void, ms: number) => {
        assert.equal(ms, 60_000);
        timers.set(1, fn);
        return 1;
      },
      clearInterval: (timer: number) => timers.delete(timer),
    },
    fetch: (url: string, options: { signal: AbortSignal }) =>
      new Promise((resolve) =>
        requests.push({
          url,
          signal: options.signal,
          resolve: (value, ok = true) =>
            resolve({ ok, json: async () => value }),
        }),
      ),
  };
  const load = (path: string) => {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const output = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
    const loaded = { exports: {} as Record<string, unknown> };
    runInNewContext(output, {
      ...environment,
      module: loaded,
      exports: loaded.exports,
      require: (name: string) => {
        assert.ok(modules[name], name);
        return modules[name];
      },
    });
    return loaded.exports;
  };
  modules['../../client/use-refresh-resource'] = load(
    '../lib/client/use-refresh-resource.ts',
  );
  const boundary = load(
    '../lib/features/game-center/use-game-center-resource.ts',
  ).useGameCenterResource as (id: string) => {
    data: GameCenterResponse | null;
    error: string;
    refresh: (force?: boolean) => Promise<unknown>;
  };
  const render = (next = id) => {
    id = next;
    cursor = 0;
    const result = boundary(id);
    effects.splice(0).forEach((fn) => fn());
    return result;
  };
  const settle = async () => {
    await new Promise<void>((resolve) => setImmediate(resolve));
    return render();
  };
  return {
    render,
    settle,
    requests,
    timers,
    listeners,
    document,
    navigator,
    close: () => {
      cleanup.forEach((fn) => fn());
      cleanup.clear();
    },
  };
}

void test('one-game polling retains last accepted snapshot, rejects old fallback, and accepts score corrections', async () => {
  const f = harness();
  f.render();
  await f.settle();
  assert.equal(f.requests[0].url, '/api/games/game-a');
  f.requests[0].resolve(snapshot());
  let r = await f.settle();
  assert.equal(r.data?.game.homeScore, 20);
  f.timers.get(1)!();
  assert.equal(f.requests.length, 2);
  assert.equal(f.render().data?.game.homeScore, 20);
  f.requests[1].resolve({
    ...snapshot('game-a', '2026-10-09T11:00:00Z'),
    freshness: 'stored',
  });
  r = await f.settle();
  assert.equal(r.data?.game.homeScore, 20);
  assert.match(r.error, /newer game update/);
  void r.refresh(true);
  f.requests[2].resolve(snapshot('game-a', '2026-10-09T12:01:00Z', 17));
  r = await f.settle();
  assert.equal(r.data?.game.homeScore, 17);
  assert.equal(r.error, '');
  f.document.visibilityState = 'hidden';
  f.timers.get(1)!();
  assert.equal(f.requests.length, 3);
  f.document.visibilityState = 'visible';
  f.navigator.onLine = false;
  f.timers.get(1)!();
  assert.equal(f.requests.length, 3);
  f.navigator.onLine = true;
  f.listeners.get('online')!();
  assert.equal(f.requests.length, 4);
  f.close();
  assert.equal(f.requests[3].signal.aborted, true);
  assert.equal(f.timers.size, 0);
  assert.equal(f.listeners.size, 0);
});

void test('scope changes abort old request and never show old-game data; final stops regular polling', async () => {
  const f = harness();
  f.render();
  await f.settle();
  const old = f.requests[0];
  const changed = f.render('game-b');
  assert.equal(changed.data, null);
  assert.equal(old.signal.aborted, true);
  await f.settle();
  old.resolve(snapshot());
  await f.settle();
  assert.equal(f.render().data, null);
  const final = snapshot('game-b');
  final.game.status = 'final';
  f.requests[1].resolve(final);
  const r = await f.settle();
  assert.equal(r.data?.game.scheduleGameId, 'game-b');
  assert.equal(f.timers.size, 0);
  assert.ok(
    f.listeners.has('visibilitychange'),
    'manual/visible reconciliation still supports final corrections',
  );
  f.close();
});

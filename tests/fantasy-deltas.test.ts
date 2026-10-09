import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type {
  ContestLiveState,
  ContestReadScope,
} from '../lib/contracts/contest-read-models';
import {
  acceptFantasyDeltaSnapshot,
  expireFantasyDeltas,
  fantasyDeltaValues,
  matchesFantasyDeltaScope,
  FANTASY_DELTA_DURATION_MS,
  type FantasyDeltaValues,
} from '../lib/features/game-day/fantasy-deltas';

const scope: ContestReadScope = {
  leagueId: 'league',
  slateId: 'selected',
  userId: 'viewer',
};
function snapshot(
  scores: Record<string, number | string>,
  viewer: number | string | null = 20,
  identity = scope,
): ContestLiveState {
  return {
    context: { ...identity },
    games: [],
    lineups: null,
    distribution: null,
    events: null,
    scores: Object.entries(scores).map(([playerId, fantasyPoints]) => ({
      playerId,
      slateId: identity.slateId,
      fantasyPoints,
      stats: {},
    })),
    results:
      viewer === null
        ? null
        : [
            {
              userId: identity.userId,
              slateId: identity.slateId,
              fantasyScore: viewer,
              finish: 1,
              leaguePoints: 3,
              provisional: true,
              tied: false,
            },
          ],
  };
}

void test('first accepted snapshot establishes player and viewer baselines without deltas', () => {
  const state = acceptFantasyDeltaSnapshot(
    null,
    scope,
    snapshot({ QB: 19, RB: '12.5' }),
    100,
  );
  assert.deepEqual(fantasyDeltaValues(state), { players: {}, viewer: null });
  assert.deepEqual(state.baseline, {
    players: { QB: 19, RB: 12.5 },
    viewer: 20,
  });
});

void test('same authoritative scores and duplicate accepted snapshots do not repeat or extend deltas', () => {
  const initial = acceptFantasyDeltaSnapshot(
    null,
    scope,
    snapshot({ QB: 10 }),
    0,
  );
  const unchanged = acceptFantasyDeltaSnapshot(
    initial,
    scope,
    snapshot({ QB: '10' }),
    20,
  );
  assert.deepEqual(fantasyDeltaValues(unchanged), {
    players: {},
    viewer: null,
  });
  const changed = acceptFantasyDeltaSnapshot(
    unchanged,
    scope,
    snapshot({ QB: 14 }, 24),
    100,
  );
  const duplicate = acceptFantasyDeltaSnapshot(
    changed,
    scope,
    snapshot({ QB: 14 }, 24),
    200,
  );
  assert.deepEqual(fantasyDeltaValues(duplicate), {
    players: { QB: 4 },
    viewer: 4,
  });
  assert.equal(duplicate.players.QB.expiresAt, 100 + FANTASY_DELTA_DURATION_MS);
  assert.equal(duplicate.viewer?.expiresAt, 100 + FANTASY_DELTA_DURATION_MS);
});

void test('positive updates and negative corrections use independent authoritative differences', () => {
  const initial = acceptFantasyDeltaSnapshot(
    null,
    scope,
    snapshot({ QB: 10, RB: 20 }, 42),
    0,
  );
  const state = acceptFantasyDeltaSnapshot(
    initial,
    scope,
    snapshot({ QB: 14, RB: 19 }, 44),
    100,
  );
  assert.deepEqual(fantasyDeltaValues(state), {
    players: { QB: 4, RB: -1 },
    viewer: 2,
  });
  const correction = acceptFantasyDeltaSnapshot(
    state,
    scope,
    snapshot({ QB: 12, RB: 19 }, 40),
    200,
  );
  assert.deepEqual(fantasyDeltaValues(correction), {
    players: { QB: -2, RB: -1 },
    viewer: -4,
  });
});

void test('successive equal increments get their own short lifetime and authoritative animation key', () => {
  assert.ok(
    FANTASY_DELTA_DURATION_MS >= 1500 && FANTASY_DELTA_DURATION_MS <= 2000,
  );
  const baseline = acceptFantasyDeltaSnapshot(
    null,
    scope,
    snapshot({ QB: 10 }, 10),
    0,
  );
  const first = acceptFantasyDeltaSnapshot(
    baseline,
    scope,
    snapshot({ QB: 12 }, 12),
    100,
  );
  const second = acceptFantasyDeltaSnapshot(
    first,
    scope,
    snapshot({ QB: 14 }, 14),
    1200,
  );
  assert.deepEqual(fantasyDeltaValues(second), {
    players: { QB: 2 },
    viewer: 2,
  });
  assert.equal(second.players.QB.expiresAt, 1200 + FANTASY_DELTA_DURATION_MS);
  assert.ok(
    expireFantasyDeltas(second, 100 + FANTASY_DELTA_DURATION_MS).players.QB,
  );
  assert.deepEqual(
    fantasyDeltaValues(
      expireFantasyDeltas(second, 1200 + FANTASY_DELTA_DURATION_MS),
    ),
    { players: {}, viewer: null },
  );
  const source = readFileSync(
    new URL('../components/game-day/game-day.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /<FantasyDelta\s+key=\{result\?\.fantasyScore\}/);
  assert.match(source, /<FantasyDelta\s+key=\{row\.fantasyScore\}/);
});

void test('player indicators expire independently and expiration preserves score baselines', () => {
  let state = acceptFantasyDeltaSnapshot(
    null,
    scope,
    snapshot({ QB: 10, RB: 20 }),
    0,
  );
  state = acceptFantasyDeltaSnapshot(
    state,
    scope,
    snapshot({ QB: 12, RB: 20 }),
    100,
  );
  state = acceptFantasyDeltaSnapshot(
    state,
    scope,
    snapshot({ QB: 12, RB: 23 }),
    200,
  );
  assert.deepEqual(
    fantasyDeltaValues(
      expireFantasyDeltas(state, 100 + FANTASY_DELTA_DURATION_MS - 1),
    ),
    {
      players: { QB: 2, RB: 3 },
      viewer: null,
    },
  );
  const partiallyExpired = expireFantasyDeltas(
    state,
    100 + FANTASY_DELTA_DURATION_MS,
  );
  assert.deepEqual(fantasyDeltaValues(partiallyExpired), {
    players: { RB: 3 },
    viewer: null,
  });
  const expired = expireFantasyDeltas(
    partiallyExpired,
    200 + FANTASY_DELTA_DURATION_MS,
  );
  assert.deepEqual(fantasyDeltaValues(expired), { players: {}, viewer: null });
  assert.deepEqual(expired.baseline, state.baseline);
  assert.deepEqual(
    fantasyDeltaValues(
      acceptFantasyDeltaSnapshot(
        expired,
        scope,
        snapshot({ QB: 12, RB: 23 }),
        5000,
      ),
    ),
    { players: {}, viewer: null },
  );
});

void test('new or missing scores establish observations without synthetic zero differences', () => {
  let state = acceptFantasyDeltaSnapshot(
    null,
    scope,
    snapshot({ QB: 10 }, null),
    0,
  );
  state = acceptFantasyDeltaSnapshot(
    state,
    scope,
    snapshot({ QB: 10, RB: 15 }, 30),
    100,
  );
  assert.deepEqual(fantasyDeltaValues(state), { players: {}, viewer: null });
  state = acceptFantasyDeltaSnapshot(
    state,
    scope,
    snapshot({ QB: 11 }, null),
    200,
  );
  assert.deepEqual(fantasyDeltaValues(state), {
    players: { QB: 1 },
    viewer: null,
  });
  state = acceptFantasyDeltaSnapshot(
    state,
    scope,
    snapshot({ QB: 11, RB: 18 }, 40),
    300,
  );
  assert.equal(state.players.RB, undefined);
  assert.equal(state.viewer, null);
});

void test('absent or invalid accepted score values cannot create a delta', () => {
  let state = acceptFantasyDeltaSnapshot(null, scope, snapshot({ QB: 10 }), 0);
  const unavailable = snapshot({ QB: 'not-a-score' }, 'not-a-score');
  state = acceptFantasyDeltaSnapshot(state, scope, unavailable, 100);
  assert.deepEqual(state.baseline, { players: {}, viewer: null });
  assert.deepEqual(fantasyDeltaValues(state), { players: {}, viewer: null });
  unavailable.scores = null;
  state = acceptFantasyDeltaSnapshot(state, scope, unavailable, 200);
  assert.deepEqual(fantasyDeltaValues(state), { players: {}, viewer: null });
});

void test('wrong league, slate or viewer responses are rejected without changing same-scope baselines', () => {
  const initial = acceptFantasyDeltaSnapshot(
    null,
    scope,
    snapshot({ QB: 10 }),
    0,
  );
  for (const wrong of [
    { ...scope, leagueId: 'other-league' },
    { ...scope, slateId: 'other-slate' },
    { ...scope, userId: 'other-viewer' },
  ]) {
    const rejected = acceptFantasyDeltaSnapshot(
      initial,
      scope,
      snapshot({ QB: 100 }, 100, wrong),
      100,
    );
    assert.deepEqual(rejected.baseline, initial.baseline);
    assert.deepEqual(fantasyDeltaValues(rejected), {
      players: {},
      viewer: null,
    });
  }
  assert.deepEqual(
    fantasyDeltaValues(acceptFantasyDeltaSnapshot(initial, scope, null, 100)),
    { players: {}, viewer: null },
  );
});

void test('league, slate, viewer and historical/current selection changes reset every baseline', () => {
  const initial = acceptFantasyDeltaSnapshot(
    null,
    scope,
    snapshot({ QB: 10 }),
    0,
  );
  const active = acceptFantasyDeltaSnapshot(
    initial,
    scope,
    snapshot({ QB: 12 }, 22),
    100,
  );
  for (const nextScope of [
    { ...scope, leagueId: 'other-league' },
    { ...scope, slateId: 'historical' },
    { ...scope, userId: 'other-viewer' },
  ]) {
    const reset = acceptFantasyDeltaSnapshot(active, nextScope, null, 200);
    assert.equal(reset.baseline, null);
    assert.deepEqual(fantasyDeltaValues(reset), { players: {}, viewer: null });
    const first = acceptFantasyDeltaSnapshot(
      reset,
      nextScope,
      snapshot({ QB: 50 }, 90, nextScope),
      300,
    );
    assert.deepEqual(fantasyDeltaValues(first), { players: {}, viewer: null });
    const returnToCurrent = acceptFantasyDeltaSnapshot(
      first,
      scope,
      snapshot({ QB: 15 }, 25),
      400,
    );
    assert.deepEqual(fantasyDeltaValues(returnToCurrent), {
      players: {},
      viewer: null,
    });
  }
});

void test('mismatched player/result slate entries and other member results are not viewer baselines', () => {
  const live = snapshot({ QB: 10 });
  live.scores![0].slateId = 'wrong';
  live.results![0].userId = 'opponent';
  const state = acceptFantasyDeltaSnapshot(null, scope, live, 0);
  assert.deepEqual(state.baseline, { players: {}, viewer: null });
});

// Local hook harness runs the production hook with fake effects and timers.
// It does not render a browser, connect to a provider or issue requests.
function hookHarness() {
  const source = readFileSync(
    new URL('../components/game-day/use-fantasy-deltas.ts', import.meta.url),
    'utf8',
  );
  const ast = ts.createSourceFile(
    'use-fantasy-deltas.ts',
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  const hook = ast.statements.find(
    (node) =>
      ts.isFunctionDeclaration(node) && node.name?.text === 'useFantasyDeltas',
  );
  assert.ok(hook);
  const slots: unknown[] = [];
  const effects = new Map<
    number,
    { dependencies: unknown[]; cleanup?: () => void }
  >();
  const pending: {
    index: number;
    dependencies: unknown[];
    callback: () => (() => void) | undefined;
  }[] = [];
  const microtasks: (() => void)[] = [];
  const timers = new Map<number, { callback: () => void; at: number }>();
  let cursor = 0;
  let now = 0;
  let timerId = 0;
  const useState = (initial: unknown) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = initial;
    return [
      slots[index],
      (value: unknown) => {
        slots[index] = value;
      },
    ];
  };
  const useRef = (initial: unknown) => {
    const index = cursor++;
    if (!(index in slots)) slots[index] = { current: initial };
    return slots[index];
  };
  const useEffect = (
    callback: () => (() => void) | undefined,
    dependencies: unknown[],
  ) => {
    const index = cursor++;
    const before = effects.get(index);
    if (
      !before ||
      dependencies.some((value, i) => !Object.is(value, before.dependencies[i]))
    )
      pending.push({ index, dependencies, callback });
  };
  const code = ts.transpileModule(
    `const boundary = ${hook.getText(ast).replace(/^export /, '')};`,
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.None,
      },
    },
  ).outputText;
  const boundary = runInNewContext(`${code}\nboundary;`, {
    useState,
    useRef,
    useEffect,
    acceptFantasyDeltaSnapshot,
    expireFantasyDeltas,
    fantasyDeltaValues,
    matchesFantasyDeltaScope,
    Date: { now: () => now },
    queueMicrotask: (callback: () => void) => microtasks.push(callback),
    setTimeout: (callback: () => void, delay: number) => {
      const id = ++timerId;
      timers.set(id, { callback, at: now + delay });
      return id;
    },
    clearTimeout: (id: number) => timers.delete(id),
  }) as (
    scope: ContestReadScope,
    live: ContestLiveState | null,
  ) => FantasyDeltaValues;
  function render(identity: ContestReadScope, live: ContestLiveState | null) {
    cursor = 0;
    const value = boundary(identity, live);
    for (const effect of pending.splice(0)) {
      effects.get(effect.index)?.cleanup?.();
      effects.set(effect.index, {
        dependencies: effect.dependencies,
        cleanup: effect.callback(),
      });
    }
    return JSON.parse(JSON.stringify(value)) as FantasyDeltaValues;
  }
  function flushMicrotasks() {
    microtasks.splice(0).forEach((callback) => callback());
  }
  function settle(identity: ContestReadScope, live: ContestLiveState | null) {
    render(identity, live);
    flushMicrotasks();
    return render(identity, live);
  }
  return {
    render,
    settle,
    flushMicrotasks,
    timers,
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of timers) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
    cleanup() {
      effects.forEach((effect) => effect.cleanup?.());
      effects.clear();
    },
  };
}

void test('hook displays accepted changes, expires them and cleans up its timer on unmount', () => {
  const hook = hookHarness();
  const first = snapshot({ QB: 10 });
  assert.deepEqual(hook.settle(scope, first), { players: {}, viewer: null });
  const next = snapshot({ QB: 13 }, 23);
  assert.deepEqual(hook.settle(scope, next), { players: { QB: 3 }, viewer: 3 });
  assert.equal(hook.timers.size, 1);
  hook.advance(FANTASY_DELTA_DURATION_MS);
  assert.deepEqual(hook.settle(scope, next), { players: {}, viewer: null });
  const third = snapshot({ QB: 14 }, 24);
  hook.settle(scope, third);
  assert.equal(hook.timers.size, 1);
  hook.cleanup();
  assert.equal(hook.timers.size, 0);
});

void test('hook hides old-scope deltas immediately and cancels queued updates/timers on selection change', () => {
  const hook = hookHarness();
  hook.settle(scope, snapshot({ QB: 10 }));
  hook.settle(scope, snapshot({ QB: 13 }, 23));
  const historical = { ...scope, slateId: 'historical' };
  assert.deepEqual(hook.render(historical, null), {
    players: {},
    viewer: null,
  });
  assert.equal(hook.timers.size, 0);
  hook.flushMicrotasks();
  assert.deepEqual(
    hook.settle(historical, snapshot({ QB: 100 }, 100, historical)),
    { players: {}, viewer: null },
  );
  hook.render(historical, snapshot({ QB: 101 }, 101, historical));
  hook.cleanup();
  hook.flushMicrotasks();
  assert.equal(hook.timers.size, 0);
});

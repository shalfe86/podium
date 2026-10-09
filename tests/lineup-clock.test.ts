import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { eligibleGame, gameHasStarted } from '../lib/domain/scoring';
import type { Game } from '../lib/domain/types';

// Exercise the real Builder clock effect with deterministic timers. This covers
// its state-update policy without duplicating any roster/late-swap rule.
const source = readFileSync(new URL('../components/lineup/lineup-builder.tsx', import.meta.url), 'utf8');
const ast = ts.createSourceFile('lineup-builder.tsx', source, ts.ScriptTarget.Latest, true);
let clockEffect: ts.CallExpression | undefined;
function visit(node: ts.Node) {
  if (ts.isCallExpression(node) && node.expression.getText(ast) === 'useEffect' && node.arguments[0]?.getText(ast).includes('setInterval(check, 1000)')) clockEffect = node;
  ts.forEachChild(node, visit);
}
visit(ast);
assert.ok(clockEffect);
const effectSource = ts.transpileModule(`const effect = ${clockEffect.arguments[0].getText(ast)};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;
const kickoff = Date.parse('2026-10-18T17:00:00Z');
function game(id = 'game', start = kickoff): Game {
  return { id, home: 'ATL', away: 'TB', kickoff: new Date(start).toISOString(), status: 'upcoming', clock: null, homeScore: 0, awayScore: 0 };
}
function harness(games: Game[], accepted = kickoff - 60_000, actual = accepted) {
  let clock = actual;
  let now = accepted;
  let changes = 0;
  let timer: (() => void) | undefined;
  const listeners = new Map<string, () => void>();
  let removed = false;
  const run = runInNewContext(`${effectSource}\neffect;`, {
    games,
    gameHasStarted,
    Date: { now: () => clock },
    setNowMs: (update: (previous: number) => number) => {
      const next = update(now);
      if (!Object.is(next, now)) { now = next; changes++; }
    },
    setInterval: (callback: () => void, delay: number) => {
      assert.equal(delay, 1000);
      timer = callback;
      return 1;
    },
    clearInterval: (id: number) => { assert.equal(id, 1); removed = true; },
    window: {
      addEventListener: (name: string, callback: () => void) => listeners.set(name, callback),
      removeEventListener: (name: string, callback: () => void) => { assert.equal(listeners.get(name), callback); listeners.delete(name); },
    },
  }) as () => () => void;
  const cleanup = run();
  return {
    tick: (next: number) => { clock = next; assert.ok(timer); timer(); },
    focus: (next: number) => { clock = next; listeners.get('focus')!(); },
    now: () => now,
    changes: () => changes,
    cleanup,
    removed: () => removed,
    listeners,
  };
}

void test('idle second checks retain accepted time and avoid whole Builder updates', () => {
  const f = harness([game()], kickoff - 120_000);
  for (let i = 1; i <= 60; i++) f.tick(kickoff - 120_000 + i * 1000);
  assert.equal(f.changes(), 0);
  assert.equal(f.now(), kickoff - 120_000);
  assert.equal(gameHasStarted(game(), f.now()), false);
});

void test('exact kickoff still locks at the existing one-second check boundary', () => {
  const g = game();
  const f = harness([g], kickoff - 1000);
  f.tick(kickoff - 1);
  assert.equal(f.changes(), 0);
  f.tick(kickoff);
  assert.equal(f.changes(), 1);
  assert.equal(gameHasStarted(g, f.now()), true);
  f.tick(kickoff + 1000);
  assert.equal(f.changes(), 1, 'no repeated state update after locking');
});

void test('later games preserve independent partially-locked transitions', () => {
  const first = game('early');
  const later = game('late', kickoff + 3600_000);
  const f = harness([first, later], kickoff - 1000);
  f.tick(kickoff);
  assert.equal(gameHasStarted(first, f.now()), true);
  assert.equal(gameHasStarted(later, f.now()), false);
  f.tick(kickoff + 3599_999);
  assert.equal(f.changes(), 1);
  f.tick(kickoff + 3600_000);
  assert.equal(f.changes(), 2);
  assert.equal(gameHasStarted(later, f.now()), true);
});

void test('focus catches a crossed kickoff immediately without updating idle time', () => {
  const f = harness([game()], kickoff - 1000);
  f.focus(kickoff - 1);
  assert.equal(f.changes(), 0);
  f.focus(kickoff + 5000);
  assert.equal(f.changes(), 1);
  assert.equal(f.now(), kickoff + 5000);
});

void test('backward clock corrections update when the started state changes', () => {
  const f = harness([game()], kickoff + 1000);
  f.tick(kickoff - 1000);
  assert.equal(f.changes(), 1);
  assert.equal(gameHasStarted(game(), f.now()), false);
  f.tick(kickoff);
  assert.equal(f.changes(), 2);
  assert.equal(gameHasStarted(game(), f.now()), true);
});

void test('new game metadata is checked immediately against actual time', () => {
  assert.equal(clockEffect!.arguments[1].getText(ast), '[games]');
  const f = harness([game()], kickoff - 60_000, kickoff + 1000);
  assert.equal(f.changes(), 1, 'effect setup catches kickoff changes before the next interval');
  assert.equal(gameHasStarted(game(), f.now()), true);
});

void test('live/final and invalid kickoffs preserve fail-closed lock semantics without ticking renders', () => {
  const games = [
    { ...game('live'), status: 'live' as const },
    { ...game('final'), status: 'final' as const },
    { ...game('invalid'), kickoff: 'not-a-date' },
  ];
  const f = harness(games);
  f.tick(kickoff + 1000);
  assert.equal(f.changes(), 0);
  assert.ok(games.every(item => gameHasStarted(item, f.now())));
});

void test('empty game sets do not advance presentation state; timer and focus are cleaned up', () => {
  const f = harness([]);
  f.tick(kickoff);
  assert.equal(f.changes(), 0);
  f.cleanup();
  assert.equal(f.removed(), true);
  assert.equal(f.listeners.size, 0);
});

void test('game eligibility index preserves existing some semantics, including duplicate IDs', () => {
  let memo: ts.CallExpression | undefined;
  function find(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && node.name.getText(ast) === 'eligibleGameIds') memo = node.initializer as ts.CallExpression;
    ts.forEachChild(node, find);
  }
  find(ast);
  assert.ok(memo);
  assert.equal(memo.arguments[1].getText(ast), '[games]');
  const fixtures = [
    game('early'),
    game('late', Date.parse('2026-10-18T20:25:00Z')),
    game('duplicate', Date.parse('2026-10-19T17:00:00Z')),
    game('duplicate'),
    game('excluded', Date.parse('2026-10-18T23:00:00Z')),
    { ...game('invalid'), kickoff: 'not-a-date' },
  ];
  let eligibilityChecks = 0;
  const compute = ts.transpileModule(`const compute = ${memo.arguments[0].getText(ast)};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const indexed = (runInNewContext(`${compute}\ncompute;`, {
    games: fixtures,
    eligibleGame: (kickoff: string) => { eligibilityChecks++; return eligibleGame(kickoff); },
  }) as () => Set<string>)();
  assert.equal(eligibilityChecks, fixtures.length, 'one kickoff qualification per game instead of per player');
  for (const gameId of ['early', 'late', 'duplicate', 'excluded', 'invalid', 'missing']) {
    assert.equal(indexed.has(gameId), fixtures.some(item => item.id === gameId && eligibleGame(item.kickoff)), gameId);
  }
});

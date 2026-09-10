import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  analyzeLineups,
  cheapestLineup,
  highestProjectedLineup,
  optimizeLineup,
  type LineupCandidate,
  type OptimizedLineup,
} from '../lib/domain/lineup-optimizer';
import type { Position } from '../lib/domain/types';

const POSITIONS: Position[] = ['QB', 'RB', 'WR', 'TE', 'DST'];
function fixture(counts = [2, 4, 5, 3, 2]): LineupCandidate[] {
  return POSITIONS.flatMap((position, p) =>
    Array.from({ length: counts[p] }, (_, i) => ({
      playerId: `${position}-${i}`,
      position,
      projectedFp: 5 + i * 4 + p,
      salary: 2_000 + i * 1_100 + p * 200,
    })),
  );
}

function assertValid(lineup: OptimizedLineup | null, cap = Infinity) {
  assert.ok(lineup);
  assert.equal(new Set(lineup.playerIds).size, 9);
  assert.deepEqual(
    lineup.slots.map((s) => s.slot),
    ['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'FLEX', 'DST'],
  );
  for (const { slot, player } of lineup.slots)
    assert.ok(
      slot === player.position ||
        (slot === 'FLEX' && ['RB', 'WR', 'TE'].includes(player.position)),
    );
  assert.equal(
    lineup.totalSalary,
    lineup.slots.reduce((sum, s) => sum + s.player.salary, 0),
  );
  assert.equal(
    lineup.totalProjectedFp,
    lineup.slots.reduce((sum, s) => sum + s.player.projectedFp, 0),
  );
  assert.ok(lineup.totalSalary <= cap);
}

// Independent subset enumeration is only a test oracle, never production logic.
function bruteForce(pool: LineupCandidate[], cap: number) {
  let minCost = Infinity,
    maxScore = -Infinity,
    cappedScore = -Infinity,
    cappedCost = Infinity;
  function visit(index: number, selected: LineupCandidate[]) {
    if (selected.length === 9) {
      const counts = Object.fromEntries(
        POSITIONS.map((p) => [
          p,
          selected.filter((s) => s.position === p).length,
        ]),
      );
      if (
        counts.QB !== 1 ||
        counts.DST !== 1 ||
        counts.RB < 2 ||
        counts.WR < 3 ||
        counts.TE < 1
      )
        return;
      const cost = selected.reduce((s, p) => s + p.salary, 0);
      const score = selected.reduce((s, p) => s + p.projectedFp, 0);
      minCost = Math.min(minCost, cost);
      maxScore = Math.max(maxScore, score);
      if (
        cost <= cap &&
        (score > cappedScore || (score === cappedScore && cost < cappedCost))
      ) {
        cappedScore = score;
        cappedCost = cost;
      }
      return;
    }
    if (pool.length - index < 9 - selected.length) return;
    for (let i = index; i < pool.length; i++)
      visit(i + 1, [...selected, pool[i]]);
  }
  visit(0, []);
  return { minCost, maxScore, cappedScore, cappedCost };
}

void test('all three objectives match exhaustive enumeration over varied small slates', () => {
  for (let seed = 1; seed <= 24; seed++) {
    let state = seed;
    const random = () => {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
      return state / 2 ** 32;
    };
    const pool = fixture().map((p) => ({
      ...p,
      projectedFp: Math.floor(random() * 400) / 10,
      salary: 2_000 + Math.floor(random() * 65) * 100,
    }));
    const cap = 32_000 + seed * 700;
    const expected = bruteForce(pool, cap);
    const result = analyzeLineups(pool, cap);
    assertValid(result.cheapest);
    assertValid(result.highestProjected);
    assert.equal(
      result.cheapest!.totalSalary,
      expected.minCost,
      `cheapest seed ${seed}`,
    );
    assert.ok(
      Math.abs(result.highestProjected!.totalProjectedFp - expected.maxScore) <
        1e-9,
      `unconstrained seed ${seed}`,
    );
    if (expected.cappedScore === -Infinity)
      assert.equal(result.bestUnderCap, null);
    else {
      assertValid(result.bestUnderCap, cap);
      assert.ok(
        Math.abs(result.bestUnderCap!.totalProjectedFp - expected.cappedScore) <
          1e-9,
        `budget seed ${seed}`,
      );
    }
  }
});

void test('FLEX can be RB, WR, or TE and never reuses a mandatory player', () => {
  for (const flex of ['RB', 'WR', 'TE'] as const) {
    const pool = fixture([1, 2, 3, 1, 1]);
    pool.push({
      playerId: `${flex}-extra`,
      position: flex,
      salary: 2_100,
      projectedFp: 1,
    });
    const result = analyzeLineups(pool);
    for (const lineup of [
      result.cheapest,
      result.highestProjected,
      result.bestUnderCap,
    ]) {
      assertValid(lineup);
      assert.equal(lineup!.slots[7].player.position, flex);
    }
  }
});

void test('missing positions, insufficient counts, and eight-player pools are infeasible', () => {
  for (const pool of [
    [],
    fixture([1, 2, 3, 1, 1]),
    fixture([3, 1, 8, 3, 2]),
    fixture([0, 5, 8, 3, 2]),
  ]) {
    const result = analyzeLineups(pool);
    assert.equal(result.cheapest, null);
    assert.equal(result.highestProjected, null);
    assert.equal(result.bestUnderCap, null);
  }
});

void test('budget is inclusive, exact in whole dollars, and does not round FP', () => {
  const pool = fixture([1, 3, 3, 1, 1]).map((p, i) => ({
    ...p,
    salary: 3_001 + i,
    projectedFp: 0.001 + i / 1_000,
  }));
  const cost = pool.reduce((sum, p) => sum + p.salary, 0);
  assertValid(optimizeLineup(pool, cost), cost);
  assert.equal(optimizeLineup(pool, cost - 1), null);
  assertValid(
    optimizeLineup(
      pool.map((p) => ({ ...p, salary: 0, projectedFp: 0 })),
      0,
    ),
    0,
  );
});

void test('DP retains precision and cheaper tied states with non-$100 salaries', () => {
  const pool = fixture().map((p, i) => ({
    ...p,
    salary: p.salary + i,
    projectedFp: i * 0.00001,
  }));
  const expected = bruteForce(pool, 35_123);
  const result = optimizeLineup(pool, 35_123);
  assertValid(result, 35_123);
  assert.ok(Math.abs(result!.totalProjectedFp - expected.cappedScore) < 1e-12);
  const ties = fixture().map((p) => ({ ...p, projectedFp: 1 }));
  assert.equal(
    optimizeLineup(ties)!.totalSalary,
    cheapestLineup(ties)!.totalSalary,
  );
});

void test('unavailable, unreviewed and nonselectable rows cannot enter any lineup', () => {
  const pool = fixture();
  const excluded = [
    { ...pool[0], playerId: 'unavailable', eligible: false },
    { ...pool[0], playerId: 'review', requiresReview: true },
    { ...pool[0], playerId: 'hidden', selectable: false },
  ].map((p) => ({ ...p, salary: 0, projectedFp: 100 }));
  assert.deepEqual(
    analyzeLineups([...pool, ...excluded]),
    analyzeLineups(pool),
  );
});

void test('duplicates and malformed inputs are rejected, including conflicting-position IDs', () => {
  const pool = fixture();
  assert.throws(
    () => optimizeLineup([...pool, { ...pool[0], position: 'RB' }]),
    /Duplicate/,
  );
  for (const invalid of [NaN, Infinity, -1])
    assert.throws(() =>
      highestProjectedLineup([{ ...pool[0], projectedFp: invalid }]),
    );
  for (const invalid of [NaN, Infinity, -1, 100.5]) {
    assert.throws(() => cheapestLineup([{ ...pool[0], salary: invalid }]));
    assert.throws(() => optimizeLineup(pool, invalid));
  }
});

void test('ties are deterministic across input order and inputs are not mutated', () => {
  const pool = fixture().map((p) =>
    Object.freeze({ ...p, projectedFp: 10, salary: 4_000 }),
  );
  Object.freeze(pool);
  assert.deepEqual(analyzeLineups(pool), analyzeLineups([...pool].reverse()));
});

void test(
  'full 600-player slate uses exact budget DP with a valid nine-player result',
  { timeout: 10_000 },
  () => {
    const pool = fixture([40, 180, 260, 88, 32]).map((p, i) => ({
      ...p,
      salary: 2_000 + Math.floor((((i * 29) % 400) / 400) * 75) * 100,
      projectedFp: ((i * 29) % 400) / 10,
    }));
    assert.ok(highestProjectedLineup(pool)!.totalSalary > 50_000);
    assertValid(optimizeLineup(pool), 50_000);
  },
);

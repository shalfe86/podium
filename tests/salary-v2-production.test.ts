import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  salaryV2Price,
  salaryV2Production,
  type SalaryV2Game,
} from '../lib/domain/salary';
import type { Position } from '../lib/domain/types';

function game(season: number, week: number, score: number): SalaryV2Game {
  return {
    gameId: `${season}-${week}`,
    season,
    week,
    kickoff: `${season}-09-01T17:00:00.000Z`,
    score,
  };
}

function production(
  position: Position,
  previousGames: SalaryV2Game[],
  currentGames: SalaryV2Game[] = [],
) {
  return salaryV2Production({
    position,
    targetSeason: 2026,
    targetWeek: 2,
    previousGames,
    currentGames,
  });
}

function nearlyEqual(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);
}

void test('games from S-2 or earlier have zero salary influence', () => {
  const withoutHistory = production('QB', []);
  const withStaleSpike = production('QB', [game(2024, 1, 40)]);
  assert.equal(withStaleSpike.previousSeasonGames, 0);
  assert.equal(withStaleSpike.previousSeasonFppg, null);
  assert.equal(withStaleSpike.previousSeasonConfidence, 0);
  assert.equal(withStaleSpike.priorAnchorFppg, 18);
  assert.equal(withStaleSpike.production, withoutHistory.production);
});

void test('zero S-1 games uses each position baseline with zero confidence', () => {
  for (const [position, baseline] of [
    ['QB', 18],
    ['RB', 10],
    ['WR', 10],
    ['TE', 7],
    ['DST', 6],
  ] as const) {
    const result = production(position, []);
    assert.equal(result.previousSeasonFppg, null);
    assert.equal(result.previousSeasonConfidence, 0);
    assert.equal(result.priorAnchorFppg, baseline);
  }
});

void test('one 40-point S-1 QB game is capped before Bayesian confidence', () => {
  const result = production('QB', [game(2025, 1, 40)]);
  assert.equal(result.previousSeasonFppg, 40);
  assert.equal(result.previousSeasonGames, 1);
  assert.equal(result.previousSeasonConfidence, 0.2);
  nearlyEqual(result.priorAnchorFppg, 19.2);
  nearlyEqual(result.production, 19.2);
});

void test('verified backup reaches the QB minimum; verified starter loses the multiplier', () => {
  const result = production('QB', [game(2025, 1, 40)]);
  const backup = salaryV2Price({
    position: 'QB',
    salaryFantasyValue: result.production * 0.25,
    replacementLevel: 16,
  });
  const starter = salaryV2Price({
    position: 'QB',
    salaryFantasyValue: result.production,
    replacementLevel: 16,
  });
  assert.equal(backup.finalSalary, 4000);
  assert.ok(starter.finalSalary > backup.finalSalary);
  nearlyEqual(result.priorAnchorFppg, 19.2);
});

void test('established S-1 QB production remains strongly represented', () => {
  for (const count of [15, 16, 17]) {
    const result = production(
      'QB',
      Array.from({ length: count }, (_, index) => game(2025, index + 1, 24)),
    );
    assert.equal(result.previousSeasonGames, count);
    nearlyEqual(result.previousSeasonConfidence, count / (count + 4));
    assert.equal(result.previousSeasonFppg, 24);
    nearlyEqual(result.priorAnchorFppg, 18 + (count / (count + 4)) * 6);
  }
});

void test('all offensive positions apply the small-sample cap in both directions', () => {
  for (const [position, baseline, cap] of [
    ['QB', 18, 6],
    ['RB', 10, 6],
    ['WR', 10, 6],
    ['TE', 7, 5],
  ] as const) {
    const high = production(position, [game(2025, 1, 100)]);
    const low = production(position, [game(2025, 1, -100)]);
    nearlyEqual(high.priorAnchorFppg, baseline + cap / 5);
    nearlyEqual(low.priorAnchorFppg, baseline - cap / 5);
  }
});

void test('future and older-season current games are excluded from the window', () => {
  const result = production('WR', [], [
    game(2024, 1, 50),
    game(2026, 1, 12),
    game(2026, 2, 40),
  ]);
  assert.equal(result.currentSeasonGames, 1);
  assert.equal(result.currentSeasonFppg, 12);
  assert.deepEqual(result.recentGames, ['2026-1']);
});

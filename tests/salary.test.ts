import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalTeamId,
  expectedPoints,
  median,
  projectionPerGame,
  salaryFor,
} from '../lib/domain/salary';

void test('salary model blends projections and history', () => {
  assert.equal(expectedPoints(20, 16), 19);
  assert.equal(expectedPoints(20, null), 20);
  assert.equal(expectedPoints(null, 16), 16);
});

void test('salary model rounds to hundreds and respects position bands', () => {
  assert.equal(salaryFor('QB', 20), 7600);
  assert.equal(salaryFor('RB', 20), 7400);
  assert.equal(salaryFor('TE', 0), 2500);
  assert.equal(salaryFor('DST', 100), 5000);
  assert.throws(() => salaryFor('WR', -1));
});

void test('projection totals become per-game values and malformed PPG is ignored', () => {
  assert.equal(
    projectionPerGame({
      projectionType: 'season',
      projectedFantasyPoints: 340,
      projectedPpg: 999,
    }),
    20,
  );
  assert.equal(
    projectionPerGame({
      projectionType: 'weekly',
      projectedFantasyPoints: 18.5,
      projectedPpg: null,
    }),
    18.5,
  );
});

void test('median and provider team aliases are deterministic', () => {
  assert.equal(median([3, 1, 2, 100]), 2.5);
  assert.equal(canonicalTeamId('WSH'), 'WAS');
  assert.equal(canonicalTeamId('PHI'), 'PHI');
});

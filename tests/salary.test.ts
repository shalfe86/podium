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

void test('normal valid PPG', () => {
  assert.equal(
    projectionPerGame({
      projectionType: 'weekly',
      projectedFantasyPoints: null,
      projectedPpg: 18.5,
    }),
    18.5,
  );
});

void test('anomalously high PPG invalidates projection', () => {
  assert.equal(
    projectionPerGame({
      projectionType: 'weekly',
      projectedFantasyPoints: null,
      projectedPpg: 320,
    }),
    null,
  );
});

void test('confirmed season-total normalization', () => {
  assert.equal(
    projectionPerGame({
      projectionType: 'season',
      projectedFantasyPoints: null,
      projectedPpg: 340,
    }),
    20,
  );
});

void test('consensus with one valid provider plus one invalid provider', () => {
  const p1 = projectionPerGame({
    projectionType: 'weekly',
    projectedFantasyPoints: null,
    projectedPpg: 18.5,
  });
  const p2 = projectionPerGame({
    projectionType: 'weekly',
    projectedFantasyPoints: null,
    projectedPpg: 320,
  });
  const valid = [p1, p2].filter((value): value is number => value !== null);
  assert.equal(median(valid), 18.5);
  assert.equal(expectedPoints(median(valid), 16), 17.875);
});

void test('consensus with no valid provider remaining falls back to historical', () => {
  const p1 = projectionPerGame({
    projectionType: 'weekly',
    projectedFantasyPoints: null,
    projectedPpg: 320,
  });
  const valid = [p1].filter((value): value is number => value !== null);
  assert.equal(median(valid), null);
  assert.equal(expectedPoints(median(valid), 16), 16);
});

void test('median and provider team aliases are deterministic', () => {
  assert.equal(median([3, 1, 2, 100]), 2.5);
  assert.equal(canonicalTeamId('WSH'), 'WAS');
  assert.equal(canonicalTeamId('PHI'), 'PHI');
});

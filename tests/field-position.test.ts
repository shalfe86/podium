import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  downDistanceLabel,
  fieldPositionLabel,
  fieldPositionPercent,
  relativeFieldPosition,
} from '../lib/features/game-center/field-position';

void test('own territory, midfield, opponent territory and goal lines map to the fixed home origin', () => {
  const cases = [
    ['own', 1, 1, 99],
    ['own', 20, 20, 80],
    ['midfield', 50, 50, 50],
    ['opponent', 35, 65, 35],
    ['opponent', 1, 99, 1],
    ['own', 0, 0, 100],
    ['opponent', 0, 100, 0],
  ] as const;
  for (const [territory, yards, home, away] of cases) {
    assert.equal(
      fieldPositionPercent(relativeFieldPosition(territory, yards, 'home')),
      home,
    );
    assert.equal(
      fieldPositionPercent(relativeFieldPosition(territory, yards, 'away')),
      away,
    );
  }
});

void test('unknown and malformed position remain unavailable instead of acquiring a fake ball location', () => {
  assert.equal(fieldPositionPercent(null), null);
  for (const yards of [-1, 101, NaN, Infinity])
    assert.equal(fieldPositionPercent({ yardsFromHomeGoalLine: yards }), null);
  assert.equal(relativeFieldPosition('own', 51, 'home'), null);
  assert.equal(relativeFieldPosition('opponent', -1, 'away'), null);
  assert.equal(relativeFieldPosition('midfield', 25, 'home'), null);
});

void test('field text supplies a nonvisual equivalent with teams and exact territory', () => {
  assert.equal(
    fieldPositionLabel({ yardsFromHomeGoalLine: 20 }, 'DAL', 'PHI'),
    'DAL 20',
  );
  assert.equal(
    fieldPositionLabel({ yardsFromHomeGoalLine: 65 }, 'DAL', 'PHI'),
    'PHI 35',
  );
  assert.equal(
    fieldPositionLabel({ yardsFromHomeGoalLine: 50 }, 'DAL', 'PHI'),
    'Midfield',
  );
  assert.equal(
    fieldPositionLabel({ yardsFromHomeGoalLine: 0 }, 'DAL', 'PHI'),
    'DAL goal line',
  );
  assert.equal(
    fieldPositionLabel({ yardsFromHomeGoalLine: 100 }, 'DAL', 'PHI'),
    'PHI goal line',
  );
  assert.equal(fieldPositionLabel(null, 'DAL', 'PHI'), null);
});

void test('down and distance preserve zeros and goal-to-go while rejecting incomplete or invalid downs', () => {
  assert.equal(downDistanceLabel(1, 10, false), '1st & 10');
  assert.equal(downDistanceLabel(3, 4, null), '3rd & 4');
  assert.equal(downDistanceLabel(1, null, true), '1st & Goal');
  assert.equal(downDistanceLabel(4, 0, false), '4th & 0');
  assert.equal(downDistanceLabel(0, 10, false), null);
  assert.equal(downDistanceLabel(5, 10, true), null);
  assert.equal(downDistanceLabel(2, null, null), null);
  assert.equal(downDistanceLabel(2, -1, false), null);
});

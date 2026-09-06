import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fantasyScore,
  leaguePointEngine,
  scoringPositions,
  validateLineup,
  eligibleGame,
  rankEntries,
  participants,
  fits,
} from '../lib/domain/scoring';
import { seedDemo } from '../lib/demo/seed';
import {
  demoAction,
  finalizeDemo,
  getDemoView,
} from '../lib/server/demo-service';
void test('passing scoring and 300-yard bonus', () =>
  assert.equal(
    fantasyScore({ passingYards: 300, passingTD: 2, interceptions: 1 }),
    22,
  ));
void test('rushing and bonus', () =>
  assert.equal(fantasyScore({ rushingYards: 100, rushingTD: 1 }), 19));
void test('receiving full PPR and bonus', () =>
  assert.equal(
    fantasyScore({ receivingYards: 100, receptions: 7, receivingTD: 1 }),
    26,
  ));
void test('turnovers and fractional yards', () =>
  assert.equal(
    fantasyScore({
      passingYards: 17,
      rushingYards: 3,
      fumblesLost: 2,
      interceptions: 1,
    }),
    -2.02,
  ));
void test('two point and return TD', () =>
  assert.equal(fantasyScore({ twoPointConversions: 1, returnTD: 1 }), 8));
for (const [pa, expected] of [
  [0, 10],
  [6, 7],
  [13, 4],
  [20, 1],
  [27, 0],
  [34, -1],
  [35, -4],
])
  void test(`DST points allowed ${pa}`, () =>
    assert.equal(fantasyScore({ pointsAllowed: pa }, true), expected));
void test('DST sacks turnovers scores', () =>
  assert.equal(
    fantasyScore(
      {
        sacks: 3,
        defensiveInterceptions: 2,
        fumbleRecoveries: 1,
        defensiveTD: 1,
        safeties: 1,
        blockedKicks: 1,
        pointsAllowed: 21,
      },
      true,
    ),
    19,
  ));
for (const [n, k] of [
  [0, 0],
  [3, 2],
  [4, 2],
  [5, 3],
  [6, 4],
  [7, 4],
  [8, 5],
  [10, 6],
  [15, 9],
  [17, 10],
  [18, 10],
  [1000, 10],
])
  void test(`${n} participants awards top ${k}`, () =>
    assert.equal(scoringPositions(n), k));
void test('standard .5 rounding', () =>
  assert.equal(scoringPositions(5, 0.5), 3));
void test('descending whole points and conserved total', () => {
  const r = leaguePointEngine(
    18,
    0.6,
    10,
    Array.from({ length: 18 }, (_, i) => ({ id: String(i), score: 100 - i })),
  );
  assert.deepEqual(
    r.map((r) => r.points),
    [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0],
  );
  assert.equal(
    r.reduce((n, r) => n + r.points, 0),
    55,
  );
});
void test('invalid counts and duplicate results rejected', () => {
  assert.throws(() => scoringPositions(-1));
  assert.throws(() => scoringPositions(1, NaN));
  assert.throws(() =>
    leaguePointEngine(2, 0.6, 10, [
      { id: 'a', score: 1 },
      { id: 'a', score: 0 },
    ]),
  );
});
void test('Sunday slate uses Eastern time including DST', () => {
  assert.ok(eligibleGame('2025-10-19T17:00:00Z'));
  assert.ok(eligibleGame('2025-11-09T18:00:00Z'));
  assert.ok(eligibleGame('2025-10-19T20:05:00Z'));
  for (const d of [
    '2025-10-20T00:20:00Z',
    '2025-10-19T13:30:00Z',
    '2025-10-20T17:00:00Z',
    'invalid',
  ])
    assert.equal(eligibleGame(d), false);
});
void test('FLEX eligibility', () => {
  for (const p of ['RB', 'WR', 'TE']) assert.ok(fits('FLEX', p));
  assert.equal(fits('FLEX', 'QB'), false);
  assert.equal(fits('FLEX', 'DST'), false);
});
void test('demo valid lineups and weekly participant distinction', () => {
  const s = seedDemo();
  for (const e of s.entries)
    assert.equal(
      validateLineup(e.playerIds, s.players, s.games).valid,
      true,
      e.name,
    );
  assert.equal(participants(s.entries, s.players, s.games).length, 10);
  assert.equal(s.entries.length, 18);
  s.entries[0].submittedAt = null;
  assert.equal(participants(s.entries, s.players, s.games).length, 9);
});
void test('duplicate, salary, missing and wrong-slot protection', () => {
  const s = seedDemo();
  const ids = [...s.draft];
  ids[1] = ids[2];
  assert.equal(validateLineup(ids, s.players, s.games).valid, false);
  assert.equal(validateLineup([], s.players, s.games).valid, false);
  assert.equal(
    validateLineup(
      s.draft,
      s.players.map((p) => ({ ...p, salary: 10000 })),
      s.games,
    ).valid,
    false,
  );
  ids[0] = 'p1';
  assert.equal(validateLineup(ids, s.players, s.games).valid, false);
});
void test('deterministic ties preserve all position awards', () => {
  const s = seedDemo();
  const entries = s.entries
    .slice(0, 5)
    .map((e) => ({ ...e, playerIds: s.draft }));
  const a = rankEntries(entries, s.players, s.settings);
  const b = rankEntries([...entries].reverse(), s.players, s.settings);
  assert.deepEqual(a, b);
  assert.ok(a.every((r) => r.tied));
  assert.equal(
    a.reduce((n, r) => n + r.points, 0),
    6,
  );
});
void test('locked lineups cannot be edited', () =>
  assert.throws(() => demoAction(seedDemo(), 'draft', seedDemo().draft)));
void test('practice, submit, lock freezes participation', () => {
  let s = demoAction(seedDemo(), 'practice', null);
  assert.equal(s.phase, 'upcoming');
  s = demoAction(s, 'draft', seedDemo().draft);
  s = demoAction(s, 'lock', null);
  assert.equal(getDemoView(s).results.length, 10);
  assert.equal(s.phase, 'live');
});
void test('finalization rejects active games, idempotent, corrections replace awards', () => {
  let s = seedDemo();
  assert.throws(() => finalizeDemo(s));
  s = demoAction(s, 'finish', null);
  assert.equal(s.history.length, 4);
  const revision = s.history[3].revision;
  s = finalizeDemo(s);
  assert.equal(s.history[3].revision, revision);
  s.players[0].stats.passingTD = 6;
  s = finalizeDemo(s);
  assert.equal(s.history.length, 4);
  assert.equal(s.history[3].revision, revision + 1);
});
void test('simulation events reflect actual stat deltas', () => {
  const s = seedDemo();
  const before = getDemoView(s);
  const after = getDemoView(demoAction(structuredClone(s), 'tick', null));
  assert.ok(after.state.events.length);
  assert.notDeepEqual(before.playerScores, after.playerScores);
});
void test('negative yardage is valid while negative counting stats are rejected', () => {
  assert.equal(fantasyScore({ rushingYards: -5, receivingYards: -3 }), -0.8);
  assert.throws(() => fantasyScore({ receptions: -1 }));
});

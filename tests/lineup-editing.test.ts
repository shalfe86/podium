import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  insertPlayer,
  minimumCompletion,
  type LineupCompletionPlayer,
} from '../lib/features/lineup/lineup-editing';
import { ROSTER } from '../lib/domain/scoring';
import type { Position } from '../lib/domain/types';

const empty = () => ROSTER.map(() => '');
const unlocked = new Set<string>();
function player(id: string, position: Position, salary = 5000): LineupCompletionPlayer {
  return { id, position, salary };
}
function pool(): LineupCompletionPlayer[] {
  return [
    player('qb', 'QB'), player('rb1', 'RB'), player('rb2', 'RB'),
    player('wr1', 'WR'), player('wr2', 'WR'), player('wr3', 'WR'),
    player('te', 'TE'), player('flex', 'RB'), player('dst', 'DST'),
  ];
}

void test('QB and DST fill only their own slots and cannot use FLEX', () => {
  for (const [position, index] of [['QB', 0], ['DST', 8]] as const) {
    const p = player(position, position);
    const expected = empty();
    expected[index] = p.id;
    assert.deepEqual(insertPlayer(empty(), p, [p], unlocked), expected);
    assert.equal(insertPlayer(expected, player('other', position), [p], unlocked), null);
  }
});

void test('RBs fill first RB, second RB, then FLEX; a fourth RB has no placement', () => {
  let ids = empty();
  for (const [id, index] of [['rb1', 1], ['rb2', 2], ['rb3', 7]] as const) {
    const p = player(id, 'RB');
    const expected = [...ids];
    expected[index] = id;
    assert.deepEqual(insertPlayer(ids, p, [], unlocked), expected);
    ids = expected;
  }
  assert.equal(insertPlayer(ids, player('rb4', 'RB'), [], unlocked), null);
});

void test('WR fills the three normal slots before FLEX; TE fills its normal slot before FLEX', () => {
  for (const [position, indices] of [['WR', [3, 4, 5, 7]], ['TE', [6, 7]]] as const) {
    let ids = empty();
    for (const index of indices) {
      const p = player(`${position}-${index}`, position);
      const expected = [...ids];
      expected[index] = p.id;
      assert.deepEqual(insertPlayer(ids, p, [], unlocked), expected);
      ids = expected;
    }
    assert.equal(insertPlayer(ids, player('extra', position), [], unlocked), null);
  }
});

void test('insertion does not overwrite an occupied slot; clearing it permits a new player', () => {
  const ids = pool().map(p => p.id);
  const replacement = player('new-qb', 'QB');
  assert.equal(insertPlayer(ids, replacement, pool(), unlocked), null);
  ids[0] = '';
  const expected = [...ids];
  expected[0] = replacement.id;
  assert.deepEqual(insertPlayer(ids, replacement, pool(), unlocked), expected);
});

void test('duplicate handling remains with caller toggle/validation rather than insertion', () => {
  const p = player('same-rb', 'RB');
  const ids = empty();
  ids[1] = p.id;
  const expected = [...ids];
  expected[2] = p.id;
  // Characterize helper scope, not a legal submitted lineup.
  assert.deepEqual(insertPlayer(ids, p, [p], unlocked), expected);
});

void test('adding relocates an unlocked FLEX player to the first matching positional gap', () => {
  for (const flexPosition of ['RB', 'WR', 'TE'] as const) {
    const players = pool();
    players[7] = player('existing-flex', flexPosition);
    const ids = players.map(p => p.id);
    const gap = ROSTER.indexOf(flexPosition);
    ids[gap] = '';
    const incoming = player('incoming', flexPosition === 'RB' ? 'WR' : 'RB');
    const expected = [...ids];
    expected[gap] = 'existing-flex';
    expected[7] = 'incoming';
    assert.deepEqual(insertPlayer(ids, incoming, players, unlocked), expected);
    assert.equal(insertPlayer(ids, incoming, players, new Set(['existing-flex'])), null);
    assert.equal(insertPlayer(ids, player('other-qb', 'QB'), players, unlocked), null);
    assert.equal(insertPlayer(ids, incoming, players.filter(p => p.id !== 'existing-flex'), unlocked), null);
  }
});

void test('direct compatible placement wins before any possible FLEX relocation', () => {
  const flex = player('flex-wr', 'WR');
  const ids = empty();
  ids[7] = flex.id;
  const expected = [...ids];
  expected[1] = 'new-rb';
  assert.deepEqual(insertPlayer(ids, player('new-rb', 'RB'), [flex], unlocked), expected);
});

void test('insertion has no salary policy and leaves cap checking to the existing caller', () => {
  const expensive = player('expensive', 'QB', 50001);
  const expected = empty();
  expected[0] = expensive.id;
  assert.deepEqual(insertPlayer(empty(), expensive, [expensive], unlocked), expected);
});

void test('empty, partial and complete rosters return additional completion cost only', () => {
  const players = pool();
  assert.equal(minimumCompletion(empty(), players), 45000);
  const ids = empty();
  ids[0] = 'qb';
  ids[1] = 'rb1';
  assert.equal(minimumCompletion(ids, players), 35000);
  assert.equal(minimumCompletion(players.map(p => p.id), players), 0);
});

void test('an empty FLEX chooses the cheapest unused eligible position, excluding QB and DST', () => {
  const players = pool();
  const ids = players.map(p => p.id);
  ids[7] = '';
  players.push(player('cheap-te', 'TE', 1000), player('cheap-qb', 'QB', 1), player('cheap-dst', 'DST', 1));
  assert.equal(minimumCompletion(ids, players), 1000);
});

void test('filled FLEX can be reassigned to an empty same-position slot for completion', () => {
  const players = pool();
  const ids = players.map(p => p.id);
  ids[1] = '';
  const selected = players.filter(p => p.id !== 'rb1');
  selected.push(player('cheapest-wr', 'WR', 1000));
  assert.equal(minimumCompletion(ids, selected), 1000);
  // Without a same-position gap, the selected FLEX stays assigned.
  ids[1] = 'rb1';
  ids[0] = '';
  assert.equal(minimumCompletion(ids, players), 5000);
});

void test('completion preserves positional-first greedy selection and excludes already selected IDs', () => {
  const players = pool();
  const ids = players.map(p => p.id);
  ids[1] = '';
  ids[7] = '';
  const choices = players.filter(p => p.id !== 'rb1' && p.id !== 'flex');
  choices.push(player('cheap-rb', 'RB', 1000), player('next-rb', 'RB', 2000), player('extra-te', 'TE', 9000));
  assert.equal(minimumCompletion(ids, choices), 3000);
  assert.equal(minimumCompletion(ids, choices.filter(p => p.id !== 'next-rb')), 10000);
});

void test('completion and caller cap comparison preserve exactly $50,000 and $50,001 boundaries', () => {
  const players = pool();
  const ids = players.map(p => p.id);
  ids[7] = '';
  players[7].salary = 10000;
  const savedSalary = 40000;
  const minimum = minimumCompletion(ids, players);
  assert.equal(minimum, 10000);
  assert.equal(savedSalary + minimum! > 50000, false);
  players[7].salary += 1;
  assert.equal(savedSalary + minimumCompletion(ids, players)! > 50000, true);
});

void test('completion does not round salary or add availability filtering to caller-provided pools', () => {
  const ids = pool().map(p => p.id);
  ids[7] = '';
  for (const salary of [0, 1, 1234.5]) {
    const p = { ...player('choice', 'TE', salary), available: false };
    assert.equal(minimumCompletion(ids, [p]), salary);
  }
});

void test('incomplete pools and repeated identities cannot complete missing compatible slots', () => {
  assert.equal(minimumCompletion(empty(), []), null);
  assert.equal(minimumCompletion(empty(), pool().filter(p => p.position !== 'TE')), null);
  const ids = pool().map(p => p.id);
  ids[1] = '';
  ids[7] = '';
  const repeated = player('only-one-id', 'RB', 1000);
  assert.equal(minimumCompletion(ids, [repeated, { ...repeated, salary: 2000 }]), null);
});

void test('completion treats unknown saved IDs as occupied and does not repair saved legality', () => {
  const ids = pool().map(p => p.id);
  ids[7] = 'unknown-flex';
  assert.equal(minimumCompletion(ids, []), 0);
  ids[1] = '';
  assert.equal(minimumCompletion(ids, [player('available-rb', 'RB', 2000)]), 2000);
});

void test('both rules leave frozen arrays, player objects and lock facts untouched', () => {
  const players = Object.freeze(pool().map(p => Object.freeze(p)));
  const ids = Object.freeze(empty());
  const locks = new Set(['already-locked']);
  assert.equal(minimumCompletion(ids, players), 45000);
  const result = insertPlayer(ids, players[0], players, locks);
  assert.ok(result);
  assert.notEqual(result, ids);
  assert.deepEqual(ids, empty());
  assert.deepEqual([...locks], ['already-locked']);
  result[0] = 'local-output-change';
  assert.equal(ids[0], '');
});

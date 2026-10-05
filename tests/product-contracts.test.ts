import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  gameHasStarted,
  leaguePointEngine,
  rankEntries,
  ROSTER,
  validateLineup,
} from '../lib/domain/scoring';
import type {
  Entry,
  Game,
  LeagueSettings,
  Player,
  Position,
} from '../lib/domain/types';
import { redactLineups } from '../lib/server/lineup-privacy';
import {
  calculateOpponentRanks,
  type OpponentHistoryRow,
} from '../lib/domain/opponent-rank';

const earlyKickoff = '2026-09-13T17:00:00Z';
const lateKickoff = '2026-09-13T20:05:00Z';

function lineupFixture(flex: Position = 'RB') {
  const games: Game[] = [earlyKickoff, lateKickoff].map((kickoff, index) => ({
    id: `game-${index}`,
    home: 'ATL',
    away: 'TB',
    kickoff,
    status: 'upcoming',
    homeScore: 0,
    awayScore: 0,
    clock: '',
  }));
  const players: Player[] = ROSTER.map((slot, index) => ({
    id: `player-${index}`,
    name: `Player ${index}`,
    position: slot === 'FLEX' ? flex : slot,
    team: 'ATL',
    opponent: 'TB',
    gameId: index === 0 ? games[0].id : games[1].id,
    salary: index === 0 ? 10_000 : 5_000,
    average: 0,
    status: 'active',
    available: true,
    number: index,
    stats: {},
  }));
  return { players, games, ids: players.map((player) => player.id) };
}

function entrant(id: string, submittedAt: string, playerIds: string[]): Entry {
  return {
    id,
    name: id,
    teamName: '',
    color: '#559ef8',
    submittedAt,
    playerIds: [...playerIds],
    locked: true,
  };
}

const settings: LeagueSettings = {
  percentage: 0.6,
  maximum: 10,
  tiePolicy: 'earliest_submission',
};

void test('the nine roster slots accept exactly $50,000 but reject a higher salary', () => {
  assert.deepEqual(ROSTER, [
    'QB',
    'RB',
    'RB',
    'WR',
    'WR',
    'WR',
    'TE',
    'FLEX',
    'DST',
  ]);
  const { ids, players, games } = lineupFixture();
  const atCap = validateLineup(ids, players, games);
  assert.equal(atCap.valid, true);
  assert.equal(atCap.salary, 50_000);
  const aboveCap = validateLineup(
    ids,
    players.map((player, index) => ({
      ...player,
      salary: player.salary + (index === 0 ? 1 : 0),
    })),
    games,
  );
  assert.equal(aboveCap.valid, false);
  assert.equal(aboveCap.salary, 50_001);
});

for (const flex of ['RB', 'WR', 'TE'] as const) {
  void test(`a complete roster permits ${flex} in FLEX without changing its nine-slot composition`, () => {
    const { ids, players, games } = lineupFixture(flex);
    assert.equal(validateLineup(ids, players, games).valid, true);
  });
}

void test('lineup validation rejects unavailable players and absent game mappings', () => {
  const { ids, players, games } = lineupFixture();
  assert.equal(
    validateLineup(
      ids,
      players.map((player, index) => ({ ...player, available: index !== 0 })),
      games,
    ).valid,
    false,
  );
  assert.equal(validateLineup(ids, players, games.slice(1)).valid, false);
});

void test('each game locks at its own kickoff, including when provider status is still upcoming', () => {
  const { games } = lineupFixture();
  const early = Date.parse(earlyKickoff);
  const late = Date.parse(lateKickoff);
  assert.equal(gameHasStarted(games[0], early - 1), false);
  assert.equal(gameHasStarted(games[0], early), true);
  assert.equal(gameHasStarted(games[1], early), false);
  assert.equal(gameHasStarted(games[1], late - 1), false);
  assert.equal(gameHasStarted(games[1], late), true);
});

void test('live, halftime and final game status lock a player even before the advertised kickoff', () => {
  const now = Date.parse(earlyKickoff) - 1;
  for (const status of ['live', 'halftime', 'final'] as const) {
    assert.equal(gameHasStarted({ kickoff: lateKickoff, status }, now), true);
  }
});

void test('an invalid kickoff cannot make a player appear editable', () => {
  assert.equal(
    gameHasStarted(
      { kickoff: 'invalid', status: 'upcoming' },
      Date.parse(earlyKickoff),
    ),
    true,
  );
});

void test('roster validation remains separate from temporal editability and submission enforcement', () => {
  const { ids, players, games } = lineupFixture();
  const finalGames = games.map((game) => ({
    ...game,
    status: 'final' as const,
  }));
  assert.equal(validateLineup(ids, players, finalGames).valid, true);
  assert.ok(
    finalGames.every((game) => gameHasStarted(game, Date.parse(lateKickoff))),
  );
  // This does not permit a final-slate submission: the database RPC owns that gate.
});

void test('weekly score takes precedence over submission time when ranking entrants', () => {
  const { ids, players } = lineupFixture();
  const higherScorer: Player = {
    ...players[0],
    id: 'higher-qb',
    stats: { passingYards: 25 },
  };
  const entries = [
    entrant('earlier', '2026-09-13T15:00:00Z', ids),
    entrant('later', '2026-09-13T16:00:00Z', [
      higherScorer.id,
      ...ids.slice(1),
    ]),
  ];
  const results = rankEntries(entries, [...players, higherScorer], settings);
  assert.deepEqual(
    results.map(({ id, score }) => ({ id, score })),
    [
      { id: 'later', score: 1 },
      { id: 'earlier', score: 0 },
    ],
  );
});

void test('equal weekly scores use earliest submission and then member ID as the final ordering', () => {
  const { ids, players } = lineupFixture();
  const entries = [
    entrant('a-later', '2026-09-13T16:00:00Z', ids),
    entrant('z-earlier', '2026-09-13T15:00:00Z', ids),
    entrant('b-earlier', '2026-09-13T15:00:00Z', ids),
  ];
  const results = rankEntries(entries, players, settings);
  assert.deepEqual(
    results.map((result) => result.id),
    ['b-earlier', 'z-earlier', 'a-later'],
  );
  assert.ok(results.every((result) => result.tied));
  assert.deepEqual(
    results,
    rankEntries([...entries].reverse(), players, settings),
  );
});

void test('member-ID weekly tie policy ignores the entrants submission-time ordering', () => {
  const { ids, players } = lineupFixture();
  const entries = [
    entrant('z-earlier', '2026-09-13T15:00:00Z', ids),
    entrant('a-later', '2026-09-13T16:00:00Z', ids),
  ];
  const results = rankEntries(entries, players, {
    ...settings,
    tiePolicy: 'member_id',
  });
  assert.deepEqual(
    results.map((result) => result.id),
    ['a-later', 'z-earlier'],
  );
});

void test('tied weekly scores retain distinct ordered awards across the last scoring position', () => {
  const ordered = ['first', 'second', 'third', 'fourth', 'fifth'].map((id) => ({
    id,
    score: 10,
  }));
  const results = leaguePointEngine(5, 0.6, 10, ordered);
  assert.deepEqual(
    results.map(({ id, rank, points, tied }) => ({ id, rank, points, tied })),
    [
      { id: 'first', rank: 1, points: 3, tied: true },
      { id: 'second', rank: 2, points: 2, tied: true },
      { id: 'third', rank: 3, points: 1, tied: true },
      { id: 'fourth', rank: 4, points: 0, tied: true },
      { id: 'fifth', rank: 5, points: 0, tied: true },
    ],
  );
});

void test('valid mixed-kickoff opponent lineups reveal started players while preserving later-player privacy', () => {
  const { ids, players, games } = lineupFixture();
  const viewer = 'owner';
  const picks = ids.map((player_id, slot) => ({ player_id, slot }));
  const raw = [
    { user_id: viewer, lineup_players: structuredClone(picks) },
    { user_id: 'opponent', lineup_players: structuredClone(picks) },
  ];
  const before = structuredClone(raw);
  const pool = players.map((player) => ({
    player_id: player.id,
    games: games.find((game) => game.id === player.gameId)!,
  }));
  const atEarlyKickoff = redactLineups(
    raw,
    pool,
    viewer,
    new Date(earlyKickoff),
  );
  assert.deepEqual(atEarlyKickoff?.[0].lineup_players, picks);
  assert.deepEqual(
    atEarlyKickoff?.[1].lineup_players,
    picks.map((pick, index) => ({
      slot: pick.slot,
      player_id: index === 0 ? pick.player_id : 'hidden',
    })),
  );
  const atLateKickoff = redactLineups(raw, pool, viewer, new Date(lateKickoff));
  assert.deepEqual(atLateKickoff?.[1].lineup_players, picks);
  assert.deepEqual(raw, before, 'redaction must not modify the source lineups');
  // Malformed/missing kickoff exposure is an unresolved privacy issue, not a preserved contract.
});

void test('OPRK ranks lower fantasy points allowed per game as harder and aggregates teammates within each game', () => {
  const positions = new Map<string, Position>([
    ['receiver-a', 'WR'],
    ['receiver-b', 'WR'],
  ]);
  const rows: OpponentHistoryRow[] = [
    {
      schedule_game_id: 'atl-a',
      player_id: 'receiver-a',
      opponent_team_id: 'ATL',
      season: 2026,
      week: 1,
      fantasy_points: 10,
    },
    {
      schedule_game_id: 'atl-a',
      player_id: 'receiver-b',
      opponent_team_id: 'ATL',
      season: 2026,
      week: 1,
      fantasy_points: 20,
    },
    {
      schedule_game_id: 'atl-b',
      player_id: 'receiver-a',
      opponent_team_id: 'ATL',
      season: 2026,
      week: 2,
      fantasy_points: 10,
    },
    {
      schedule_game_id: 'tb-a',
      player_id: 'receiver-a',
      opponent_team_id: 'TB',
      season: 2026,
      week: 1,
      fantasy_points: 18,
    },
    {
      schedule_game_id: 'tb-b',
      player_id: 'receiver-a',
      opponent_team_id: 'TB',
      season: 2026,
      week: 2,
      fantasy_points: 18,
    },
  ];
  const ranks = calculateOpponentRanks(rows, positions, 2026, 3);
  assert.deepEqual(
    [...ranks],
    [
      ['TB|WR', 1],
      ['ATL|WR', 2],
    ],
  );
  assert.deepEqual(
    ranks,
    calculateOpponentRanks([...rows].reverse(), positions, 2026, 3),
  );
});

void test('OPRK preserves the previous/current-season weighting transition without using future-week results', () => {
  const positions = new Map<string, Position>([['receiver', 'WR']]);
  const rows: OpponentHistoryRow[] = [
    {
      schedule_game_id: 'prior-atl',
      player_id: 'receiver',
      opponent_team_id: 'ATL',
      season: 2025,
      week: 1,
      fantasy_points: 0,
    },
    {
      schedule_game_id: 'prior-tb',
      player_id: 'receiver',
      opponent_team_id: 'TB',
      season: 2025,
      week: 1,
      fantasy_points: 20,
    },
    {
      schedule_game_id: 'current-atl',
      player_id: 'receiver',
      opponent_team_id: 'ATL',
      season: 2026,
      week: 1,
      fantasy_points: 10,
    },
    {
      schedule_game_id: 'current-tb',
      player_id: 'receiver',
      opponent_team_id: 'TB',
      season: 2026,
      week: 1,
      fantasy_points: 0,
    },
    {
      schedule_game_id: 'future',
      player_id: 'receiver',
      opponent_team_id: 'ATL',
      season: 2026,
      week: 4,
      fantasy_points: 1000,
    },
  ];
  assert.deepEqual(
    [...calculateOpponentRanks(rows, positions, 2026, 2)],
    [
      ['ATL|WR', 1],
      ['TB|WR', 2],
    ],
  );
  assert.deepEqual(
    [...calculateOpponentRanks(rows, positions, 2026, 3)],
    [
      ['TB|WR', 1],
      ['ATL|WR', 2],
    ],
  );
});

void test('current OPRK coercion treats a null stored fantasy result as zero (unresolved contract C6)', () => {
  const positions = new Map<string, Position>([['receiver', 'WR']]);
  const rows: OpponentHistoryRow[] = [
    {
      schedule_game_id: 'null-result',
      player_id: 'receiver',
      opponent_team_id: 'ATL',
      season: 2026,
      week: 1,
      fantasy_points: null,
    },
    {
      schedule_game_id: 'known-result',
      player_id: 'receiver',
      opponent_team_id: 'TB',
      season: 2026,
      week: 1,
      fantasy_points: 5,
    },
  ];
  // Characterizes Number(null) today; it does not choose zero over unknown as a product rule.
  assert.deepEqual(
    [...calculateOpponentRanks(rows, positions, 2026, 2)],
    [
      ['ATL|WR', 1],
      ['TB|WR', 2],
    ],
  );
});

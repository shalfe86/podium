import { test } from 'node:test';
import assert from 'node:assert/strict';
import type {
  ContestResponse,
  ContestResult,
  PlayerSummary,
  VisibleLineupSlot,
} from '../lib/contracts/contest';
import type { SelectedLeagueSlateContext } from '../lib/contracts/league-context';
import { ROSTER } from '../lib/domain/scoring';
import { showPregameSubmissionStatus } from '../lib/features/game-day/pregame-status';
import {
  gameDayScore,
  toGameDayViewModel,
} from '../lib/features/game-day/game-day-view-model';

const selected: SelectedLeagueSlateContext = {
  leagueId: 'league',
  slateId: 'selected-slate',
  season: 2026,
  week: 7,
  status: 'live',
  firstKickoff: '2026-10-18T17:00:00Z',
};
const members = [
  { userId: 'viewer', name: 'Current viewer' },
  { userId: 'opponent', name: 'Other member' },
];

void test('pregame readiness uses submitted records, never slots/results, and carries only boolean status', () => {
  const contest = fixture();
  contest.games[0].status = 'upcoming';
  contest.lineups = [
    { ...contest.lineups![0], slots: [] },
    { ...contest.lineups![1], slots: [{ slot: 1, visibility: 'hidden' }] },
  ];
  const model = toGameDayViewModel(contest, { ...selected, status: 'upcoming' }, 'upcoming', 'viewer', [
    ...members, { userId: 'missing', name: 'No submitted record' },
  ])!;
  assert.deepEqual(model.members.map(m => m.submitted), [true, true, false]);
  assert.deepEqual(Object.keys(model.members[1]).sort(), ['name', 'submitted', 'userId']);
  assert.equal(JSON.stringify(model.members).includes('private-opponent'), false);
  const kickoff = Date.parse(selected.firstKickoff!);
  assert.equal(showPregameSubmissionStatus(model, kickoff - 1), true);
  assert.equal(showPregameSubmissionStatus(model, kickoff), false);
  assert.equal(showPregameSubmissionStatus(model, kickoff + 1), false);
  model.games[0].status = 'live';
  assert.equal(showPregameSubmissionStatus(model, kickoff - 1), false);
  model.games[0].status = 'upcoming';
  model.phase = 'live';
  assert.equal(showPregameSubmissionStatus(model, kickoff - 1), false);
  model.phase = 'upcoming';
  model.historical = true;
  assert.equal(showPregameSubmissionStatus(model, kickoff - 1), false);
  model.historical = false;
  model.context.firstKickoff = null;
  assert.equal(showPregameSubmissionStatus(model, kickoff - 1), false);
  contest.lineups = null;
  assert.equal(toGameDayViewModel(contest, selected, 'live', 'viewer', members)!.members[0].submitted, null);
});
function player(
  playerId: string,
  position: PlayerSummary['position'] = 'QB',
): PlayerSummary {
  return {
    playerId,
    name: `Public ${playerId}`,
    position,
    team: 'ATL',
    injuryStatus: null,
    jerseyNumber: null,
    active: true,
    gameId: 'game',
    salary: 5500,
    expectedFantasyPoints: null,
    currentSeasonFppg: null,
    opponentRank: null,
    projectionConfidence: null,
    projectionSummary: null,
    currentAvailability: null,
  };
}
function fixture(): ContestResponse {
  return {
    context: {
      leagueId: 'league',
      slateId: 'selected-slate',
      userId: 'viewer',
      season: 2026,
      week: 7,
    },
    players: [
      player('quarterback'),
      player('running-back', 'RB'),
      player('private-opponent', 'WR'),
    ],
    games: [
      {
        gameId: 'game',
        homeTeam: 'ATL',
        awayTeam: 'TB',
        kickoff: '2026-10-18T17:00:00Z',
        status: 'live',
        clock: '8:14',
        homeScore: 17,
        awayScore: 14,
      },
    ],
    lineups: [
      {
        lineupId: 'private-owner-lineup',
        userId: 'viewer',
        submittedAt: '2026-10-18T16:00:00Z',
        lockedAt: null,
        slots: [
          { slot: 2, visibility: 'visible', playerId: 'running-back' },
          { slot: 1, visibility: 'visible', playerId: 'quarterback' },
        ],
      },
      {
        lineupId: 'private-opponent-lineup',
        userId: 'opponent',
        submittedAt: '2026-10-18T16:00:00Z',
        lockedAt: null,
        slots: [
          { slot: 1, visibility: 'hidden' },
          { slot: 4, visibility: 'visible', playerId: 'private-opponent' },
        ],
      },
    ],
    scores: [
      {
        playerId: 'quarterback',
        slateId: 'selected-slate',
        fantasyPoints: '12.75',
        stats: { passingYards: 200, passingTD: 1, receptions: 4 },
      },
    ],
    results: [
      {
        userId: 'opponent',
        slateId: 'selected-slate',
        fantasyScore: '19.25',
        finish: 1,
        leaguePoints: 10,
        tied: false,
        provisional: true,
      },
      {
        userId: 'viewer',
        slateId: 'selected-slate',
        fantasyScore: '12.75',
        finish: 2,
        leaguePoints: 8,
        tied: true,
        provisional: true,
      },
    ],
    distribution: {
      participantCount: 2,
      scoringPositions: 2,
      scoringPercentage: '50',
      maximumScoringPositions: 4,
    },
    events: [
      {
        id: 1,
        playerId: 'quarterback',
        delta: '2.5',
        statsBefore: {},
        statsAfter: { passingTD: 1 },
        createdAt: '2026-10-18T18:00:00Z',
      },
    ],
    availability: null,
  };
}
function map(
  contest = fixture(),
  context = selected,
  phase: 'upcoming' | 'live' | 'final' = 'live',
) {
  const model = toGameDayViewModel(contest, context, phase, 'viewer', members);
  assert.ok(model);
  return model;
}

void test('upcoming, live and finalized facts keep the supplied phase and selected identity', () => {
  for (const phase of ['upcoming', 'live', 'final'] as const) {
    const context = { ...selected, status: phase };
    const model = map(fixture(), context, phase);
    assert.deepEqual(model.context, context);
    assert.equal(model.phase, phase);
    assert.equal(model.historical, phase === 'final');
    assert.equal(model.viewerId, 'viewer');
    assert.equal(model.viewerName, 'Current viewer');
  }
});

void test('an explicitly selected historical slate remains selected independently of a playing slate', () => {
  const contest = fixture();
  contest.context.slateId = 'historical-slate';
  contest.context.week = 4;
  contest.results = contest.results!.map((row) => ({
    ...row,
    slateId: 'historical-slate',
    provisional: false,
  }));
  contest.scores = contest.scores!.map((row) => ({
    ...row,
    slateId: 'historical-slate',
  }));
  const model = map(
    contest,
    { ...selected, slateId: 'historical-slate', week: 4, status: 'final' },
    'final',
  );
  assert.equal(model.context.slateId, 'historical-slate');
  assert.equal(model.context.week, 4);
  assert.equal(model.historical, true);
  assert.equal(model.viewerResult?.slateId, 'historical-slate');
});

void test('viewer result copies authoritative score, finish, tie, allocation and provisional state', () => {
  const contest = fixture();
  const model = map(contest);
  assert.deepEqual(model.viewerResult, {
    ...contest.results![1],
    name: 'Current viewer',
    viewer: true,
  });
  assert.deepEqual(model.distribution, contest.distribution);
  assert.equal(model.memberCount, members.length);
  assert.equal(model.submitted, true);
});

void test('a missing viewer result or owner lineup does not invent score, rank or picks', () => {
  const contest = fixture();
  contest.results = contest.results!.filter((row) => row.userId !== 'viewer');
  contest.lineups = contest.lineups!.filter(
    (lineup) => lineup.userId !== 'viewer',
  );
  const model = map(contest);
  assert.equal(model.viewerResult, null);
  assert.equal(model.submitted, false);
  assert.deepEqual(
    model.players,
    ROSTER.map((label, index) => ({
      label,
      slot: index + 1,
      visibility: 'empty',
    })),
  );
  contest.results = contest.lineups = null;
  assert.deepEqual(map(contest).leaderboard, []);
});

void test('leaderboard preserves input result order rather than sorting or recomputing ranks', () => {
  const contest = fixture();
  contest.results = Array.from({ length: 9 }, (_, index) => ({
    userId: index === 7 ? 'viewer' : `member-${index}`,
    slateId: 'selected-slate',
    fantasyScore: 10 + index,
    finish: 9 - index,
    leaguePoints: index / 2,
    provisional: index % 2 === 0,
    tied: index === 3,
  }));
  const model = map(contest);
  assert.deepEqual(
    model.leaderboard.map((row) => row.userId),
    contest.results.map((row) => row.userId),
  );
  assert.deepEqual(
    model.remainingStandings.map((row) => row.userId),
    [],
  );
  assert.equal(
    model.leaderboard.length + model.remainingStandings.length,
    contest.results.length,
  );
  for (const row of [...model.leaderboard, ...model.remainingStandings]) {
    const source: ContestResult = contest.results.find(
      (result) => result.userId === row.userId,
    )!;
    assert.deepEqual({ ...source, name: row.name, viewer: row.viewer }, row);
  }
  assert.equal(model.leaderboard[0].name, 'Former member');
});

void test('the viewer already in the top rows is not duplicated', () => {
  const model = map();
  assert.equal(model.leaderboard.filter((row) => row.viewer).length, 1);
  assert.deepEqual(model.remainingStandings, []);
});

void test('owner player rows follow roster slot order and map only stored fantasy points and selected-slate statistics', () => {
  const model = map();
  assert.deepEqual(
    model.players.map((row) => row.label),
    ROSTER,
  );
  const quarterback = model.players[0];
  assert.equal(quarterback.visibility, 'visible');
  if (quarterback.visibility !== 'visible') return;
  assert.equal(quarterback.playerId, 'quarterback');
  assert.equal(quarterback.fantasyScore, 12.75);
  assert.deepEqual(quarterback.statistics, [
    { label: 'Pass yds', value: 200 },
    { label: 'Pass TD', value: 1 },
  ]);
  assert.deepEqual(quarterback.game, fixture().games[0]);
  const missingScore = model.players[1];
  assert.equal(missingScore.visibility, 'visible');
  if (missingScore.visibility !== 'visible') return;
  assert.equal(missingScore.fantasyScore, null);
  assert.deepEqual(missingScore.statistics, []);
});

void test('position-relevant statistics exclude unsupported, missing and nonfinite values', () => {
  const contest = fixture();
  const positions = ['QB', 'RB', 'WR', 'TE', 'DST'] as const;
  const slots = [1, 2, 4, 7, 9];
  contest.players = positions.map((position) => player(position, position));
  contest.lineups![0].slots = positions.map((position, index) => ({
    slot: slots[index],
    visibility: 'visible',
    playerId: position,
  }));
  contest.scores = positions.map((position) => ({
    playerId: position,
    slateId: 'selected-slate',
    fantasyPoints: '9.1',
    stats: {
      passingYards: 210,
      passingTD: 2,
      interceptions: 1,
      rushingYards: 32,
      rushingTD: 1,
      receptions: 4,
      receivingYards: 65,
      receivingTD: 1,
      targets: Number.POSITIVE_INFINITY,
      sacks: 3,
      defensiveInterceptions: 2,
      fumbleRecoveries: 1,
      pointsAllowed: 17,
    },
  }));
  const model = map(contest);
  const stats = slots.map((slot) => {
    const row = model.players[slot - 1];
    assert.equal(row.visibility, 'visible');
    return row.visibility === 'visible' ? row.statistics : [];
  });
  assert.deepEqual(
    stats.map((values) => values.map((value) => value.label)),
    [
      ['Pass yds', 'Pass TD', 'INT', 'Rush yds'],
      ['Rush yds', 'Rush TD', 'Rec', 'Rec yds'],
      ['Rec', 'Rec yds', 'Rec TD'],
      ['Rec', 'Rec yds', 'Rec TD'],
      ['Sacks', 'INT', 'FR', 'PA'],
    ],
  );
});

void test('hidden owner slots and missing catalog players remain opaque; no opponent picks reach the model', () => {
  const contest = fixture();
  contest.lineups![0].slots = [
    { slot: 1, visibility: 'hidden' },
    { slot: 2, visibility: 'visible', playerId: 'unmapped-id' },
  ];
  const model = map(contest);
  assert.deepEqual(model.players[0], {
    slot: 1,
    label: 'QB',
    visibility: 'hidden',
  });
  assert.deepEqual(model.players[1], {
    slot: 2,
    label: 'RB',
    visibility: 'hidden',
  });
  const serialized = JSON.stringify(model);
  for (const forbidden of [
    'private-owner-lineup',
    'private-opponent-lineup',
    'private-opponent',
    'unmapped-id',
    'submittedAt',
    'lockedAt',
    'scoring_audit',
  ])
    assert.equal(
      serialized.includes(forbidden),
      false,
      `Private data leaked: ${forbidden}`,
    );
});

void test('unknown reveal state remains fail-closed even when a malformed slot contains a catalog identity', () => {
  const contest = fixture();
  // Characterize defensive runtime handling, beyond the safe canonical union.
  const malformed = { slot: 1, visibility: 'unknown', playerId: 'quarterback' };
  contest.lineups![0].slots = [malformed as unknown as VisibleLineupSlot];
  assert.deepEqual(map(contest).players[0], {
    slot: 1,
    label: 'QB',
    visibility: 'hidden',
  });
});

void test('game metadata, status, clock and score values remain unchanged with no invented tracker fields', () => {
  const contest = fixture();
  assert.deepEqual(map(contest).games, contest.games);
  assert.equal(map(contest).allGamesFinal, false);
  contest.games[0].status = 'final';
  assert.equal(map(contest).allGamesFinal, true);
  contest.games = [];
  const model = map(contest);
  assert.equal(model.allGamesFinal, false);
  const row = model.players[0];
  assert.equal(row.visibility === 'visible' ? row.game : undefined, null);
  for (const field of [
    'possession',
    'down',
    'distance',
    'drive',
    'period',
    'plays',
  ])
    assert.equal(JSON.stringify(model).includes(`"${field}"`), false);
});

void test('mismatched loaded league, slate or private viewer rejects the entire model', () => {
  for (const field of ['leagueId', 'slateId', 'userId'] as const) {
    const contest = fixture();
    contest.context[field] = `previous-${field}`;
    assert.equal(
      toGameDayViewModel(contest, selected, 'live', 'viewer', members),
      null,
    );
  }
});

void test('scores and results from another slate cannot populate the selected contest', () => {
  const contest = fixture();
  contest.scores![0].slateId = 'another-slate';
  contest.results![1].slateId = 'another-slate';
  const model = map(contest);
  const row = model.players[0];
  assert.equal(
    row.visibility === 'visible' ? row.fantasyScore : undefined,
    null,
  );
  assert.equal(model.viewerResult, null);
  assert.deepEqual(
    model.leaderboard.map((result) => result.userId),
    ['opponent'],
  );
});

void test('recent persisted activity is bounded, ordered and public without opponent ownership or raw payloads', () => {
  const contest = fixture();
  contest.events = Array.from({ length: 8 }, (_, index) => ({
    id: 100 - index,
    playerId: 'quarterback',
    delta: index === 0 ? '-1.25' : '2.5',
    statsBefore: { passingTD: 2 },
    statsAfter: { passingTD: 1 },
    createdAt: `2026-10-18T18:0${index}:00Z`,
  }));
  const model = map(contest);
  assert.deepEqual(
    model.recentActivity.map((event) => event.id),
    [100, 99, 98, 97, 96],
  );
  assert.equal(model.recentActivity[0].delta, -1.25);
  assert.deepEqual(Object.keys(model.recentActivity[0]).sort(), [
    'createdAt',
    'delta',
    'id',
    'name',
  ]);
  assert.equal(
    JSON.stringify(model.recentActivity).includes('opponent'),
    false,
  );
  contest.events[0].playerId = 'unknown';
  contest.events[1].delta = 'not-a-number';
  assert.deepEqual(
    map(contest).recentActivity.map((event) => event.id),
    [98, 97, 96],
  );
});

void test('the pure mapper preserves its inputs and emits serializable presentation values', () => {
  const contest = fixture();
  const before = JSON.stringify(contest);
  const model = map(contest);
  assert.equal(JSON.stringify(contest), before);
  assert.deepEqual(JSON.parse(JSON.stringify(model)), model);
  assert.notEqual(model.context, selected);
});

void test('display score conversion preserves zero, corrections and missing values without metric fallbacks', () => {
  assert.equal(gameDayScore('0'), 0);
  assert.equal(gameDayScore('-1.25'), -1.25);
  assert.equal(gameDayScore('12.75'), 12.75);
  for (const missing of [
    undefined,
    null,
    'invalid',
    Number.NaN,
    Number.POSITIVE_INFINITY,
  ])
    assert.equal(gameDayScore(missing), null);
});

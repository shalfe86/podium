import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeEspnStatus,
  parseEspnScoreboard,
  parseEspnSummary,
} from '../lib/providers/espn-parser';
import {
  EspnProvider,
  type EspnFetchRecord,
  type EspnProviderStore,
} from '../lib/providers/espn-provider';
import {
  mergeStats,
  prepareGameChanges,
  preparePlayerChanges,
} from '../lib/server/live-state';

const gameId = '11111111-1111-4111-8111-111111111111';
const bakerId = '22222222-2222-4222-8222-222222222222';
const tampaDstId = '33333333-3333-4333-8333-333333333333';
const atlantaDstId = '44444444-4444-4444-8444-444444444444';

const finalStatus = {
  type: {
    name: 'STATUS_FINAL',
    state: 'post',
    completed: true,
    detail: 'Final',
    shortDetail: 'Final',
  },
};

const competitors = [
  {
    id: '1',
    homeAway: 'home',
    score: '20',
    team: { id: '1', abbreviation: 'ATL' },
  },
  {
    id: '27',
    homeAway: 'away',
    score: '23',
    team: { id: '27', abbreviation: 'TB' },
  },
];

const scoreboardFixture = {
  events: [
    {
      id: '401772830',
      date: '2025-09-07T17:00:00Z',
      status: finalStatus,
      competitions: [{ competitors }],
    },
  ],
};

function athlete(id: string, displayName: string, stats: string[]) {
  return { athlete: { id, displayName }, stats };
}

const summaryFixture = {
  header: {
    id: '401772830',
    competitions: [
      {
        id: '401772830',
        date: '2025-09-07T17:00:00Z',
        status: finalStatus,
        competitors,
      },
    ],
  },
  boxscore: {
    players: [
      {
        team: { id: '27', abbreviation: 'TB' },
        statistics: [
          {
            name: 'passing',
            keys: ['passingYards', 'passingTouchdowns', 'interceptions'],
            athletes: [athlete('3052587', 'Baker Mayfield', ['167', '3', '0'])],
          },
          {
            name: 'rushing',
            keys: ['rushingYards', 'rushingTouchdowns'],
            athletes: [athlete('3052587', 'Baker Mayfield', ['39', '0'])],
          },
          {
            name: 'kickReturns',
            keys: ['kickReturnTouchdowns'],
            athletes: [athlete('returner-27', 'Returner', ['1'])],
          },
        ],
      },
      {
        team: { id: '1', abbreviation: 'ATL' },
        statistics: [
          {
            name: 'receiving',
            keys: ['receptions', 'receivingYards', 'receivingTouchdowns'],
            athletes: [athlete('4430807', 'Bijan Robinson', ['6', '100', '1'])],
          },
        ],
      },
    ],
    teams: [
      {
        team: { id: '27', abbreviation: 'TB' },
        statistics: [
          { name: 'interceptions', value: 0, displayValue: '0' },
          { name: 'fumblesLost', value: 0, displayValue: '0' },
          { name: 'sacksYardsLost', value: '-', displayValue: '1-8' },
          { name: 'defensiveTouchdowns', value: 1, displayValue: '1' },
        ],
      },
      {
        team: { id: '1', abbreviation: 'ATL' },
        statistics: [
          { name: 'interceptions', value: 1, displayValue: '1' },
          { name: 'fumblesLost', value: 1, displayValue: '1' },
          { name: 'sacksYardsLost', value: '-', displayValue: '2-15' },
          { name: 'defensiveTouchdowns', value: 0, displayValue: '0' },
        ],
      },
    ],
  },
};

void test('ESPN game-state mapping covers scheduled, live, halftime, and final', () => {
  assert.equal(normalizeEspnStatus({ type: { state: 'pre' } }), 'upcoming');
  assert.equal(
    normalizeEspnStatus({ type: { state: 'in', shortDetail: 'Q3 04:12' } }),
    'live',
  );
  assert.equal(
    normalizeEspnStatus({ type: { state: 'in', description: 'Halftime' } }),
    'halftime',
  );
  assert.equal(normalizeEspnStatus(finalStatus), 'final');
});

void test('completed ESPN scoreboard and summary normalize cumulative player and DST stats', () => {
  const scoreboard = parseEspnScoreboard(scoreboardFixture);
  assert.deepEqual(scoreboard[0], {
    externalId: '401772830',
    kickoff: '2025-09-07T17:00:00.000Z',
    status: 'final',
    clock: 'Final',
    home: { externalId: '1', abbreviation: 'ATL', score: 20 },
    away: { externalId: '27', abbreviation: 'TB', score: 23 },
  });
  const summary = parseEspnSummary(summaryFixture);
  assert.deepEqual(
    summary.players.find((player) => player.externalPlayerId === '3052587')
      ?.stats,
    {
      passingYards: 167,
      passingTD: 3,
      interceptions: 0,
      rushingYards: 39,
      rushingTD: 0,
    },
  );
  assert.deepEqual(
    summary.defenses.find((defense) => defense.externalTeamId === '27')?.stats,
    {
      pointsAllowed: 20,
      sacks: 2,
      defensiveInterceptions: 1,
      fumbleRecoveries: 1,
      returnTD: 1,
      defensiveTD: 0,
    },
  );
});

function fakeStore(
  records: EspnFetchRecord[],
  status: 'upcoming' | 'live' | 'halftime' | 'final' = 'live',
): EspnProviderStore {
  return {
    async resolveGames(ids) {
      return ids.includes(gameId)
        ? [
            {
              gameId,
              externalId: '401772830',
              kickoff: '2025-09-07T17:00:00Z',
              homeTeamId: 'ATL',
              awayTeamId: 'TB',
              status,
            },
          ]
        : [];
    },
    async resolvePlayerIds(ids) {
      return new Map(ids.includes('3052587') ? [['3052587', bakerId]] : []);
    },
    async resolveTeamIds(ids) {
      const result = new Map<string, string>();
      if (ids.includes('1')) result.set('1', 'ATL');
      if (ids.includes('27')) result.set('27', 'TB');
      return result;
    },
    async resolveDstPlayerIds(ids) {
      const result = new Map<string, string>();
      if (ids.includes('1')) result.set('1', atlantaDstId);
      if (ids.includes('27')) result.set('27', tampaDstId);
      return result;
    },
    async recordFetch(record) {
      records.push(record);
    },
  };
}

void test('completed ESPN event maps external game, player, and team IDs to Podium IDs', async () => {
  const records: EspnFetchRecord[] = [];
  const request = async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    return Response.json(
      url.pathname.endsWith('/scoreboard') ? scoreboardFixture : summaryFixture,
    );
  };
  const provider = new EspnProvider(fakeStore(records), request);
  const result = await provider.statistics([gameId]);
  assert.equal(result.games[0].id, gameId);
  assert.equal(result.games[0].status, 'final');
  assert.equal(
    result.players.find((player) => player.playerId === bakerId)?.gameId,
    gameId,
  );
  assert.deepEqual(
    result.players.find((player) => player.playerId === tampaDstId)?.stats,
    parseEspnSummary(summaryFixture).defenses.find(
      (defense) => defense.externalTeamId === '27',
    )?.stats,
  );
  assert.deepEqual(
    records.map((record) => record.resourceType),
    ['scoreboard', 'game_summary'],
  );
});

void test('missing ESPN fields preserve valid current stats and unchanged totals do not update', () => {
  assert.deepEqual(
    mergeStats(
      { passingYards: 145, passingTD: 1, interceptions: 0 },
      { passingYards: 145 },
    ),
    { passingYards: 145, passingTD: 1, interceptions: 0 },
  );
  const current = [
    {
      game_id: gameId,
      player_id: bakerId,
      stats: { passingYards: 145, passingTD: 1, interceptions: 0 },
      fantasy_points: 9.8,
    },
  ];
  assert.equal(
    preparePlayerChanges(
      [
        {
          gameId,
          playerId: bakerId,
          stats: { passingYards: 145 },
          updatedAt: '2025-09-07T18:00:00Z',
        },
      ],
      current,
      new Map([[bakerId, 'QB']]),
    ).length,
    0,
  );
  const changed = preparePlayerChanges(
    [
      {
        gameId,
        playerId: bakerId,
        stats: { passingYards: 180 },
        updatedAt: '2025-09-07T18:01:00Z',
      },
    ],
    current,
    new Map([[bakerId, 'QB']]),
  );
  assert.equal(changed.length, 1);
  assert.deepEqual(changed[0].stats, {
    passingYards: 180,
    passingTD: 1,
    interceptions: 0,
  });
  assert.equal(changed[0].fantasyPoints, 11.2);
});

void test('game rows update only when ESPN current state changes', () => {
  const game = {
    id: gameId,
    home: 'ATL',
    away: 'TB',
    kickoff: '2025-09-07T17:00:00Z',
    status: 'live' as const,
    homeScore: 10,
    awayScore: 7,
    clock: 'Q2 05:00',
  };
  const current = [
    {
      id: gameId,
      status: 'live' as const,
      home_score: 10,
      away_score: 7,
      clock: 'Q2 05:00',
    },
  ];
  assert.equal(prepareGameChanges([game], current).length, 0);
  assert.equal(
    prepareGameChanges([{ ...game, status: 'final', clock: 'Final' }], current)
      .length,
    1,
  );
});

void test('a failed final summary does not erase stats or mark the game final', async () => {
  let summaryAttempts = 0;
  const provider = new EspnProvider(fakeStore([]), async (input) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname.endsWith('/scoreboard'))
      return Response.json(scoreboardFixture);
    summaryAttempts++;
    return Response.json({ error: 'temporarily unavailable' }, { status: 503 });
  });
  const result = await provider.statistics([gameId]);
  assert.equal(summaryAttempts, 2);
  assert.deepEqual(result, { games: [], players: [] });
});

void test('a game already final makes no further ESPN requests', async () => {
  let requests = 0;
  const provider = new EspnProvider(fakeStore([], 'final'), async () => {
    requests++;
    return Response.json(scoreboardFixture);
  });
  assert.deepEqual(await provider.statistics([gameId]), {
    games: [],
    players: [],
  });
  assert.equal(requests, 0);
});

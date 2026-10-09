import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  loadContest,
  loadContestStable,
  loadContestLive,
  loadContestAvailability,
  publicPricingDetail,
} from '../lib/server/contest-query';
import { toLegacyContest } from '../lib/adapters/legacy-contest';
import { redactLineups } from '../lib/server/lineup-privacy';
import { composeContestResponse } from '../lib/features/contest/compose-contest';

// Existing wire/value expectations remain independent checks through the temporary bridge.
async function loadLegacyContest(...args: Parameters<typeof loadContest>) {
  return toLegacyContest(await loadContest(...args));
}

const leagueId = '11111111-1111-4111-8111-111111111111';
const slateId = '22222222-2222-4222-8222-222222222222';
const userId = '33333333-3333-4333-8333-333333333333';
const privateMarker = 'PRIVATE_PROVIDER_RESPONSE_DO_NOT_EXPOSE';

// Independent API contract: widening a select requires an explicit review of
// which fields may cross the server/client boundary, including nested joins.
const expectedSelects = {
  league_members: 'role',
  weekly_player_salaries:
      'player_id,salary,expected_fantasy_points,game_id,pricing_detail,nfl_players(name,position,team_id,injury_status,jersey_number,active),games(id,schedule_game_id,home_team,away_team,kickoff,status,clock,home_score,away_score)',
  lineups: 'id,user_id,submitted_at,locked_at,lineup_players(slot,player_id)',
  weekly_results:
    'user_id,slate_id,fantasy_score,finish,league_points,provisional,tied',
  weekly_point_distributions:
    'participant_count,scoring_positions,scoring_percentage,maximum_scoring_positions',
  player_game_stats: 'player_id,fantasy_points,stats,games!inner(slate_id)',
  live_events: 'id,player_id,delta,stats_before,stats_after,created_at',
  slate_players:
    'player_id,game_id,availability_status,available_for_game,catalog_snapshot_at,locked_at',
} as const;
const expectedEnrichmentSelects = {
  slates: ['season,week'],
  historical_player_game_stats: [
    'schedule_game_id,player_id,opponent_team_id,season,week,fantasy_points',
    'player_id,fantasy_points',
  ],
  historical_team_game_stats: [
    'schedule_game_id,team_id,opponent_team_id,season,week,fantasy_points',
    'team_id,fantasy_points',
  ],
  nfl_players: ['id,position'],
  player_availability_snapshots: [
    'player_id,status,injury_status,captured_at,metadata',
  ],
} as const;
type BaseTable = keyof typeof expectedSelects;
type EnrichmentTable = keyof typeof expectedEnrichmentSelects;
type Table = BaseTable | EnrichmentTable;
type QueryResponse = { data: unknown; error: { message: string } | null };
type QueryCall = {
  table: Table;
  select: string | null;
  filters: [string, unknown][];
  orders: { column: string; options?: { ascending?: boolean } }[];
  limit: number | null;
  single: boolean;
  range: [number, number] | null;
};
interface MockQuery extends PromiseLike<QueryResponse> {
  select(columns: string): MockQuery;
  eq(column: string, value: unknown): MockQuery;
  gte(column: string, value: unknown): MockQuery;
  lte(column: string, value: unknown): MockQuery;
  lt(column: string, value: unknown): MockQuery;
  in(column: string, values: unknown[]): MockQuery;
  order(column: string, options?: { ascending?: boolean }): MockQuery;
  limit(count: number): MockQuery;
  single(): MockQuery;
  maybeSingle(): MockQuery;
  range(from: number, to: number): MockQuery;
}

function fixture() {
  const data: Record<Table, unknown> = {
    league_members: { role: 'member' },
    weekly_player_salaries: [
      {
        player_id: 'player-1',
        salary: 6700,
        expected_fantasy_points: 19.5,
        game_id: 'game-1',
        pricing_detail: {
          projection_confidence: 0.82,
          projection_summary: 'Expected receiving opportunity',
          model_version: 'internal-model',
          parameters: { adjustment: 1.14 },
          raw_payload: { vendor_token: privateMarker },
          provider_payload: { source_rows: [privateMarker] },
          salary_calculation: { intercept: 42, private_notes: privateMarker },
        },
        nfl_players: {
          name: 'Receiver',
          position: 'WR',
          team_id: 'ATL',
          injury_status: null,
          jersey_number: 8,
          active: true,
        },
        games: {
          id: 'game-1',
          home_team: 'ATL',
          away_team: 'TB',
          kickoff: '2026-09-13T17:00:00Z',
          status: 'live',
          clock: 'Q2 04:12',
          home_score: 7,
          away_score: 10,
        },
      },
    ],
    lineups: [
      {
        id: 'lineup-1',
        user_id: userId,
        submitted_at: '2026-09-13T16:00:00Z',
        locked_at: '2026-09-13T17:00:00Z',
        lineup_players: [{ slot: 1, player_id: 'player-1' }],
      },
    ],
    weekly_results: [
      {
        user_id: userId,
        slate_id: slateId,
        fantasy_score: 14.2,
        finish: 1,
        league_points: 3,
        provisional: true,
        tied: false,
      },
    ],
    weekly_point_distributions: [
      {
        participant_count: 5,
        scoring_positions: 3,
        scoring_percentage: 0.6,
        maximum_scoring_positions: 10,
      },
    ],
    player_game_stats: [
      {
        player_id: 'player-1',
        fantasy_points: 14.2,
        stats: { receptions: 4, receivingYards: 102 },
        games: { slate_id: slateId },
      },
    ],
    live_events: [
      {
        id: 1,
        player_id: 'player-1',
        delta: 2.2,
        stats_before: { receivingYards: 80 },
        stats_after: { receivingYards: 102 },
        created_at: '2026-09-13T18:00:00Z',
      },
    ],
    slate_players: [
      {
        player_id: 'player-1',
        game_id: 'game-1',
        availability_status: 'active',
        available_for_game: true,
        catalog_snapshot_at: '2026-09-13T15:00:00Z',
        locked_at: '2026-09-13T17:00:00Z',
      },
    ],
    slates: { season: 2026, week: 2 },
    historical_player_game_stats: [],
    historical_team_game_stats: [],
    nfl_players: [{ id: 'player-1', position: 'WR' }],
    player_availability_snapshots: [],
  };
  const calls: QueryCall[] = [];
  const executed: Table[] = [];
  const outcomes = new Map<
    Table,
    () => QueryResponse | Promise<QueryResponse>
  >();
  const onExecute = new Map<Table, () => void>();

  // This implements only the read interface used by loadContest. Unexpected
  // methods/tables fail locally; no client, credentials, or network are used.
  const db = {
    from(table: Table): MockQuery {
      assert.ok(Object.hasOwn(data, table), `Unexpected table ${table}`);
      const call: QueryCall = {
        table,
        select: null,
        filters: [],
        orders: [],
        limit: null,
        single: false,
        range: null,
      };
      calls.push(call);
      const query: MockQuery = {
        select(columns) {
          call.select = columns;
          return query;
        },
        eq(column, value) {
          call.filters.push([column, value]);
          return query;
        },
        gte(column, value) {
          call.filters.push([`gte.${column}`, value]);
          return query;
        },
        lte(column, value) {
          call.filters.push([`lte.${column}`, value]);
          return query;
        },
        lt(column, value) {
          call.filters.push([`lt.${column}`, value]);
          return query;
        },
        in(column, values) {
          call.filters.push([`in.${column}`, values]);
          return query;
        },
        order(column, options) {
          call.orders.push({ column, options });
          return query;
        },
        limit(count) {
          call.limit = count;
          return query;
        },
        single() {
          call.single = true;
          return query;
        },
        maybeSingle() {
          call.single = true;
          return query;
        },
        range(from, to) {
          call.range = [from, to];
          return query;
        },
        // eslint-disable-next-line unicorn/no-thenable -- Match Supabase's intentionally awaitable query interface.
        then(onFulfilled, onRejected) {
          const execute = async () => {
            executed.push(table);
            onExecute.get(table)?.();
            const outcome = outcomes.get(table);
            if (outcome) return outcome();
            const source = data[table];
            if (
              !Object.hasOwn(expectedEnrichmentSelects, table) ||
              !Array.isArray(source)
            )
              return { data: source, error: null };
            let rows = source.filter((row: Record<string, unknown>) =>
              call.filters.every(([key, value]) => {
                const [operator, column] = key.includes('.')
                  ? key.split('.')
                  : ['eq', key];
                if (operator === 'in')
                  return (value as unknown[]).includes(row[column]);
                if (operator === 'gte')
                  return Number(row[column]) >= Number(value);
                if (operator === 'lte')
                  return Number(row[column]) <= Number(value);
                if (operator === 'lt')
                  return Number(row[column]) < Number(value);
                return row[column] === value;
              }),
            );
            rows = [...rows].sort((left, right) => {
              for (const { column, options } of call.orders) {
                const a = left[column];
                const b = right[column];
                const compare =
                  typeof a === 'number' && typeof b === 'number'
                    ? a - b
                    : String(a).localeCompare(String(b));
                if (compare)
                  return options?.ascending === false ? -compare : compare;
              }
              return 0;
            });
            if (call.range) rows = rows.slice(call.range[0], call.range[1] + 1);
            return { data: rows, error: null };
          };
          return execute().then(onFulfilled, onRejected);
        },
      };
      return query;
    },
  } as unknown as SupabaseClient;
  return { db, data, calls, executed, outcomes, onExecute };
}

void test('contest queries select the explicit public field whitelist, including nested joins', async () => {
  const f = fixture();
  await loadLegacyContest(f.db, leagueId, slateId, userId, f.db);
  assert.equal(f.calls.length, 13);
  assert.deepEqual(
    Object.fromEntries(
      f.calls
        .filter((call) => Object.hasOwn(expectedSelects, call.table))
        .map((call) => [call.table, call.select]),
    ),
    expectedSelects,
  );
  for (const call of f.calls) {
    if (Object.hasOwn(expectedEnrichmentSelects, call.table)) {
      const allowed: readonly string[] =
        expectedEnrichmentSelects[call.table as EnrichmentTable];
      assert.ok(
        allowed.includes(call.select!),
        `Unexpected enrichment select for ${call.table}`,
      );
    }
    assert.doesNotMatch(
      call.select!,
      /\*|raw_payload|provider_payload|source_row|parameters/,
    );
  }
});

void test('membership resolves before any contest query is constructed or executed', async () => {
  const f = fixture();
  let releaseMembership!: (response: QueryResponse) => void;
  let markMembershipStarted!: () => void;
  const membership = new Promise<QueryResponse>((resolve) => {
    releaseMembership = resolve;
  });
  const started = new Promise<void>((resolve) => {
    markMembershipStarted = resolve;
  });
  f.outcomes.set('league_members', () => membership);
  f.onExecute.set('league_members', markMembershipStarted);
  const loading = loadLegacyContest(f.db, leagueId, slateId, userId, f.db);
  await started;
  assert.deepEqual(
    f.calls.map((call) => call.table),
    ['league_members'],
  );
  assert.deepEqual(f.executed, ['league_members']);
  assert.deepEqual(f.calls[0].filters, [
    ['league_id', leagueId],
    ['user_id', userId],
  ]);
  assert.equal(f.calls[0].single, true);
  releaseMembership({ data: { role: 'member' }, error: null });
  const response = await loading;
  assert.equal(response.userId, userId);
  assert.equal(f.executed.length, 13);
});

void test('same-league live scores include opponents without revealing future players', async () => {
  const member = fixture();
  const server = fixture();
  const opponentId = '44444444-4444-4444-8444-444444444444';
  member.data.weekly_player_salaries = [
    {
      ...(member.data.weekly_player_salaries as Record<string, unknown>[])[0],
      games: {
        ...((member.data.weekly_player_salaries as Record<string, unknown>[])[0]
          .games as Record<string, unknown>),
        kickoff: '2099-09-13T17:00:00Z',
      },
    },
  ];
  server.data.lineups = [
    ...(server.data.lineups as Record<string, unknown>[]),
    {
      id: 'lineup-2',
      user_id: opponentId,
      submitted_at: '2026-09-13T16:01:00Z',
      locked_at: '2026-09-13T17:00:00Z',
      lineup_players: [{ slot: 1, player_id: 'player-1' }],
    },
  ];
  server.data.weekly_results = [
    ...(server.data.weekly_results as Record<string, unknown>[]),
    {
      user_id: opponentId,
      slate_id: slateId,
      fantasy_score: 9.7,
      finish: 2,
      league_points: 2,
      provisional: true,
      tied: false,
    },
  ];

  const response = await loadLegacyContest(
    member.db,
    leagueId,
    slateId,
    userId,
    server.db,
  );

  assert.equal(
    response.results?.find((result) => result.user_id === opponentId)
      ?.fantasy_score,
    9.7,
  );
  assert.equal(
    response.lineups?.find((lineup) => lineup.user_id === opponentId)
      ?.lineup_players[0]?.player_id,
    'hidden',
  );
  assert.equal(
    member.calls.some((call) => call.table === 'weekly_results'),
    false,
  );
  assert.equal(
    server.calls.some((call) => call.table === 'weekly_results'),
    true,
  );
});

void test('lineup privacy keeps the owner visible and reveals an opponent only at that game kickoff', () => {
  const opponentId = '44444444-4444-4444-8444-444444444444';
  const raw = [
    { user_id: userId, lineup_players: [{ slot: 1, player_id: 'player-1' }] },
    {
      user_id: opponentId,
      lineup_players: [{ slot: 1, player_id: 'player-1' }],
    },
  ];
  const pool = [
    { player_id: 'player-1', games: { kickoff: '2026-09-13T20:00:00Z' } },
  ];

  const before = redactLineups(
    raw,
    pool,
    userId,
    new Date('2026-09-13T19:59:59Z'),
  );
  const after = redactLineups(
    raw,
    pool,
    userId,
    new Date('2026-09-13T20:00:00Z'),
  );

  assert.equal(before?.[0]?.lineup_players[0]?.player_id, 'player-1');
  assert.equal(before?.[1]?.lineup_players[0]?.player_id, 'hidden');
  assert.equal(after?.[1]?.lineup_players[0]?.player_id, 'player-1');
});

for (const [name, pool] of [
  ['missing mapping', []],
  ['missing game', [{ player_id: 'private-pick' }]],
  ['null game', [{ player_id: 'private-pick', games: null }]],
  ['nonobject game', [{ player_id: 'private-pick', games: 'invalid' }]],
  ['missing kickoff', [{ player_id: 'private-pick', games: {} }]],
  ['null kickoff', [{ player_id: 'private-pick', games: { kickoff: null } }]],
  ['empty kickoff', [{ player_id: 'private-pick', games: { kickoff: '' } }]],
  ['blank kickoff', [{ player_id: 'private-pick', games: { kickoff: ' ' } }]],
  ['invalid kickoff', [{ player_id: 'private-pick', games: { kickoff: 'invalid' } }]],
  ['unparsable kickoff', [{ player_id: 'private-pick', games: { kickoff: '2026-13-13T17:00:00Z' } }]],
  ['nonstring kickoff', [{ player_id: 'private-pick', games: { kickoff: 0 } }]],
  ['incomplete pool row', [null]],
  ['nonobject pool row', ['private-pick']],
] satisfies [string, unknown[]][]) {
  void test(`lineup privacy hides an opponent with ${name} and preserves the owner`, () => {
    const raw = [
      { user_id: userId, lineup_players: [{ slot: 4, player_id: 'private-pick' }] },
      { user_id: 'opponent', lineup_players: [{ slot: 4, player_id: 'private-pick' }] },
    ];
    const original = structuredClone(raw);
    const result = redactLineups(raw, pool, userId, new Date('2026-09-13T20:00:00Z'));

    assert.strictEqual(result?.[0], raw[0], 'owner data remains unchanged');
    assert.deepEqual(result?.[1]?.lineup_players, [{ slot: 4, player_id: 'hidden' }]);
    assert.deepEqual(raw, original, 'redaction must not modify stored input');
  });
}

void test('lineup privacy reveals a valid past kickoff and fails closed with an invalid server time', () => {
  const raw = [{ user_id: 'opponent', lineup_players: [{ slot: 0, player_id: 'player-1' }] }];
  const pool = [{ player_id: 'player-1', games: { kickoff: '2026-09-13T17:00:00Z' } }];

  assert.equal(
    redactLineups(raw, pool, userId, new Date('2026-09-13T17:00:01Z'))?.[0]?.lineup_players[0]?.player_id,
    'player-1',
  );
  assert.equal(
    redactLineups(raw, pool, userId, new Date('invalid'))?.[0]?.lineup_players[0]?.player_id,
    'hidden',
  );
});

void test('contest responses hide opponent picks absent from an incomplete pool without hiding known revealed picks', async () => {
  const member = fixture();
  const server = fixture();
  const pool = member.data.weekly_player_salaries as Record<string, unknown>[];
  (pool[0].games as Record<string, unknown>).kickoff = '2000-09-10T17:00:00Z';
  server.data.lineups = [
    { user_id: userId, lineup_players: [{ slot: 0, player_id: 'unpooled-owner-pick' }] },
    {
      user_id: 'opponent',
      lineup_players: [
        { slot: 0, player_id: 'unpooled-opponent-pick' },
        { slot: 1, player_id: 'player-1' },
      ],
    },
  ];

  const response = await loadLegacyContest(member.db, leagueId, slateId, userId, server.db);
  assert.equal(response.lineups?.[0]?.lineup_players[0]?.player_id, 'unpooled-owner-pick');
  assert.deepEqual(response.lineups?.[1]?.lineup_players, [
    { slot: 0, player_id: 'hidden' },
    { slot: 1, player_id: 'player-1' },
  ]);
  assert.equal(JSON.stringify(response).includes('unpooled-opponent-pick'), false);
});

for (const [name, membership] of [
  ['missing membership', { data: null, error: null }],
  ['membership query error', { data: null, error: { message: privateMarker } }],
  [
    'membership data accompanied by an error',
    { data: { role: 'member' }, error: { message: privateMarker } },
  ],
] satisfies [string, QueryResponse][]) {
  void test(`${name} rejects before any contest read and hides membership diagnostics`, async () => {
    const f = fixture();
    f.outcomes.set('league_members', () => membership);
    await assert.rejects(loadLegacyContest(f.db, leagueId, slateId, userId, f.db), {
      message: 'Membership permission required',
    });
    assert.deepEqual(
      f.calls.map((call) => call.table),
      ['league_members'],
    );
    assert.deepEqual(f.executed, ['league_members']);
  });
}

void test('membership transport rejection cannot start contest reads', async () => {
  const f = fixture();
  const error = new Error('Membership transport unavailable');
  f.outcomes.set('league_members', async () => {
    throw error;
  });
  await assert.rejects(
    loadLegacyContest(f.db, leagueId, slateId, userId, f.db),
    error,
  );
  assert.deepEqual(
    f.calls.map((call) => call.table),
    ['league_members'],
  );
});

void test('all contest reads are scoped and live events request only the latest twenty', async () => {
  const f = fixture();
  await loadLegacyContest(f.db, leagueId, slateId, userId, f.db);
  const expectedFilters: Record<BaseTable, [string, string][]> = {
    league_members: [
      ['league_id', leagueId],
      ['user_id', userId],
    ],
    weekly_player_salaries: [['slate_id', slateId]],
    lineups: [
      ['league_id', leagueId],
      ['slate_id', slateId],
    ],
    weekly_results: [
      ['league_id', leagueId],
      ['slate_id', slateId],
    ],
    weekly_point_distributions: [
      ['league_id', leagueId],
      ['slate_id', slateId],
    ],
    player_game_stats: [['games.slate_id', slateId]],
    live_events: [['slate_id', slateId]],
    slate_players: [['slate_id', slateId]],
  };
  for (const call of f.calls.filter((call) =>
    Object.hasOwn(expectedSelects, call.table),
  ))
    assert.deepEqual(call.filters, expectedFilters[call.table as BaseTable]);
  const meta = f.calls.filter((call) => call.table === 'slates');
  assert.equal(meta.length, 1);
  assert.ok(meta.every((call) => call.single));
  for (const call of meta) assert.deepEqual(call.filters, [['id', slateId]]);
  for (const table of [
    'historical_player_game_stats',
    'historical_team_game_stats',
  ] as const) {
    const history = f.calls.find(
      (call) =>
        call.table === table && call.select!.startsWith('schedule_game_id'),
    )!;
    assert.deepEqual(history.filters, [
      ['gte.season', 2025],
      ['lte.season', 2026],
    ]);
    assert.deepEqual(history.range, [0, 999]);
  }
  const currentHistory = f.calls.find(
    (call) =>
      call.table === 'historical_player_game_stats' &&
      call.select === 'player_id,fantasy_points',
  )!;
  assert.deepEqual(currentHistory.filters, [
    ['season', 2026],
    ['lt.week', 2],
    ['in.player_id', ['player-1']],
  ]);
  assert.deepEqual(currentHistory.range, [0, 999]);
  const availability = f.calls.find(
    (call) => call.table === 'player_availability_snapshots',
  )!;
  assert.deepEqual(availability.filters, [
    ['season', 2026],
    ['week', 2],
  ]);
  assert.deepEqual(availability.orders, [
    { column: 'captured_at', options: { ascending: false } },
    { column: 'id', options: { ascending: false } },
  ]);
  assert.deepEqual(availability.range, [0, 999]);
  const events = f.calls.find((call) => call.table === 'live_events')!;
  assert.deepEqual(events.orders, [
    { column: 'created_at', options: { ascending: false } },
  ]);
  assert.equal(events.limit, 20);
  assert.deepEqual(
    f.calls.find((call) => call.table === 'weekly_results')!.orders,
    [{ column: 'finish', options: undefined }],
  );
});

void test('contest DTO preserves public response fields and removes raw pricing and provider details', async () => {
  const f = fixture();
  const response = await loadLegacyContest(f.db, leagueId, slateId, userId, f.db);
  assert.deepEqual(Object.keys(response).sort(), [
    'availability',
    'distribution',
    'events',
    'lineups',
    'pool',
    'results',
    'season',
    'stats',
    'userId',
  ]);
  assert.deepEqual(Object.keys(response.pool[0]).sort(), [
    'current_availability',
    'current_season_fppg',
    'expected_fantasy_points',
    'game_id',
    'games',
    'nfl_players',
    'opponent_rank',
    'player_id',
    'projection_confidence',
    'projection_summary',
    'salary',
  ]);
  const publicPlayer: Record<string, unknown> = response.pool[0];
  assert.equal(publicPlayer.salary, 6700);
  assert.equal(publicPlayer.expected_fantasy_points, 19.5);
  assert.equal(response.season, 2026);
  assert.equal(publicPlayer.current_season_fppg, null);
  assert.equal(publicPlayer.current_availability, null);
  assert.equal(publicPlayer.opponent_rank, null);
  assert.equal(response.pool[0].projection_confidence, 0.82);
  assert.equal(
    response.pool[0].projection_summary,
    'Expected receiving opportunity',
  );
  assert.deepEqual(response.lineups, f.data.lineups);
  assert.deepEqual(response.results, f.data.weekly_results);
  assert.deepEqual(response.distribution, {
    participant_count: 5,
    scoring_positions: 3,
    scoring_percentage: 0.6,
    maximum_scoring_positions: 10,
  });
  assert.deepEqual(response.stats, f.data.player_game_stats);
  assert.deepEqual(response.events, f.data.live_events);
  assert.deepEqual(response.availability, f.data.slate_players);
  assert.equal(response.userId, userId);
  assert.doesNotMatch(
    JSON.stringify(response),
    /pricing_detail|raw_payload|provider_payload|salary_calculation|model_version|parameters|PRIVATE_PROVIDER_RESPONSE_DO_NOT_EXPOSE/,
  );
  // The sanitizer must not destroy the internal source object while projecting it.
  assert.match(
    JSON.stringify(f.data.weekly_player_salaries),
    new RegExp(privateMarker),
  );
});

void test('empty contests return an empty pool and no distribution', async () => {
  const f = fixture();
  for (const table of Object.keys(expectedSelects) as BaseTable[]) {
    if (table !== 'league_members') f.data[table] = [];
  }
  assert.deepEqual(await loadLegacyContest(f.db, leagueId, slateId, userId, f.db), {
    season: 2026,
    pool: [],
    lineups: [],
    results: [],
    distribution: null,
    stats: [],
    events: [],
    availability: [],
    userId,
  });
});

void test('canonical contest serializes product groups without database relation shapes', async () => {
  const f = fixture();
  const response = await loadContest(f.db, leagueId, slateId, userId, f.db);
  assert.deepEqual(Object.keys(response).sort(), [
    'availability', 'context', 'distribution', 'events', 'games', 'lineups',
    'players', 'results', 'scores',
  ]);
  assert.deepEqual(response.context, {
    leagueId, slateId, userId, season: 2026, week: 2,
  });
  assert.deepEqual(response.games, [{
    gameId: 'game-1', homeTeam: 'ATL', awayTeam: 'TB',
    kickoff: '2026-09-13T17:00:00Z', status: 'live', clock: 'Q2 04:12',
    homeScore: 7, awayScore: 10,
  }]);
  assert.equal(response.players[0].playerId, 'player-1');
  assert.equal(response.players[0].salary, 6700);
  assert.equal(response.players[0].expectedFantasyPoints, 19.5);
  assert.equal(response.players[0].currentSeasonFppg, null);
  assert.deepEqual(response.lineups?.[0].slots, [{
    slot: 1, visibility: 'visible', playerId: 'player-1',
  }]);
  assert.deepEqual(response.scores?.[0], {
    playerId: 'player-1', slateId, fantasyPoints: 14.2,
    stats: { receptions: 4, receivingYards: 102 },
  });
  assert.equal(response.events?.[0].createdAt, '2026-09-13T18:00:00Z');
  assert.deepEqual(JSON.parse(JSON.stringify(response)), response);
  assert.doesNotMatch(JSON.stringify(response), /nfl_players|home_team|player_id|pricing_detail|provider_payload/);
});

void test('canonical hidden slots have no identity and neither mapper nor adapter recovers it', async () => {
  const f = fixture();
  const secretPick = 'PRIVATE_UNMAPPED_OPPONENT_PICK';
  f.data.lineups = [{
    id: 'opponent-lineup', user_id: 'opponent', submitted_at: '2026-09-13T16:00:00Z',
    locked_at: null, lineup_players: [{ slot: 4, player_id: secretPick }],
    scoring_audit: { player_ids: [secretPick] },
  }];
  const response = await loadContest(f.db, leagueId, slateId, userId, f.db);
  assert.deepEqual(response.lineups?.[0], {
    lineupId: 'opponent-lineup', userId: 'opponent',
    submittedAt: '2026-09-13T16:00:00Z', lockedAt: null,
    slots: [{ slot: 4, visibility: 'hidden' }],
  });
  const legacy = toLegacyContest(response);
  assert.deepEqual(legacy.lineups?.[0].lineup_players, [{ slot: 4, player_id: 'hidden' }]);
  for (const payload of [response, legacy]) {
    assert.doesNotMatch(JSON.stringify(payload), /PRIVATE_UNMAPPED_OPPONENT_PICK|scoring_audit|player_ids/);
  }
});

void test('contract mapping preserves numeric transport values, null metrics and nullable clocks', async () => {
  const f = fixture();
  const pool = f.data.weekly_player_salaries as Record<string, unknown>[];
  pool[0].expected_fantasy_points = '19.50';
  (pool[0].games as Record<string, unknown>).clock = null;
  (f.data.weekly_results as Record<string, unknown>[])[0].fantasy_score = '14.20';
  (f.data.weekly_point_distributions as Record<string, unknown>[])[0].scoring_percentage = '0.60';
  (f.data.player_game_stats as Record<string, unknown>[])[0].fantasy_points = '14.20';
  (f.data.live_events as Record<string, unknown>[])[0].delta = '2.20';
  const response = await loadContest(f.db, leagueId, slateId, userId, f.db);
  assert.equal(response.players[0].expectedFantasyPoints, '19.50');
  assert.equal(response.players[0].currentSeasonFppg, null);
  assert.equal(response.results?.[0].fantasyScore, '14.20');
  assert.equal(response.distribution?.scoringPercentage, '0.60');
  assert.equal(response.scores?.[0].fantasyPoints, '14.20');
  assert.equal(response.events?.[0].delta, '2.20');
  assert.equal(response.games[0].clock, null);
  const legacy = toLegacyContest(response);
  assert.equal(legacy.pool[0].expected_fantasy_points, '19.50');
  assert.equal(legacy.pool[0].games.clock, null);
  assert.deepEqual(legacy.results, f.data.weekly_results);
  assert.deepEqual(legacy.stats, f.data.player_game_stats);
  assert.deepEqual(legacy.events, f.data.live_events);
});

void test('canonical contracts preserve null read collections rather than converting them to empty arrays', async () => {
  const f = fixture();
  for (const table of ['lineups', 'weekly_results', 'player_game_stats', 'live_events', 'slate_players'] as const) {
    f.data[table] = null;
  }
  f.data.slates = null;
  const response = await loadContest(f.db, leagueId, slateId, userId, f.db);
  assert.equal(response.context.season, null);
  assert.equal(response.context.week, null);
  const legacy = toLegacyContest(response);
  for (const key of ['lineups', 'results', 'events', 'availability'] as const) {
    assert.equal(response[key], null);
    assert.equal(legacy[key], null);
  }
  assert.equal(response.scores, null);
  assert.equal(legacy.stats, null);
});

void test('current-season FPPG uses only earlier-week stored results rather than the salary projection', async () => {
  const f = fixture();
  f.data.slates = { season: 2026, week: 3 };
  f.data.historical_player_game_stats = [
    {
      schedule_game_id: 'prior-season',
      player_id: 'player-1',
      opponent_team_id: 'TB',
      season: 2025,
      week: 1,
      fantasy_points: 1000,
    },
    {
      schedule_game_id: 'earlier-a',
      player_id: 'player-1',
      opponent_team_id: 'TB',
      season: 2026,
      week: 1,
      fantasy_points: 10,
    },
    {
      schedule_game_id: 'earlier-b',
      player_id: 'player-1',
      opponent_team_id: 'TB',
      season: 2026,
      week: 2,
      fantasy_points: 20,
    },
    {
      schedule_game_id: 'this-week',
      player_id: 'player-1',
      opponent_team_id: 'TB',
      season: 2026,
      week: 3,
      fantasy_points: 900,
    },
    {
      schedule_game_id: 'future-week',
      player_id: 'player-1',
      opponent_team_id: 'TB',
      season: 2026,
      week: 4,
      fantasy_points: 800,
    },
    {
      schedule_game_id: 'other-player',
      player_id: 'player-2',
      opponent_team_id: 'TB',
      season: 2026,
      week: 1,
      fantasy_points: 700,
    },
  ];
  const response = await loadLegacyContest(f.db, leagueId, slateId, userId, f.db);
  assert.equal(response.pool[0].current_season_fppg, 15);
  assert.equal(
    (response.pool[0] as Record<string, unknown>).expected_fantasy_points,
    19.5,
  );
  const positions = f.calls.find((call) => call.table === 'nfl_players')!;
  assert.equal(positions.select, 'id,position');
  assert.deepEqual(positions.filters, [['in.id', ['player-1', 'player-2']]]);
});

void test('DST current-season FPPG uses the associated team history instead of athlete history', async () => {
  const f = fixture();
  f.data.slates = { season: 2026, week: 3 };
  const pool = f.data.weekly_player_salaries as Record<string, unknown>[];
  pool[0].nfl_players = {
    ...(pool[0].nfl_players as Record<string, unknown>),
    position: 'DST',
  };
  f.data.nfl_players = [{ id: 'player-1', position: 'DST' }];
  f.data.historical_player_game_stats = [
    {
      schedule_game_id: 'athlete-game',
      player_id: 'player-1',
      opponent_team_id: 'TB',
      season: 2026,
      week: 1,
      fantasy_points: 99,
    },
  ];
  f.data.historical_team_game_stats = [
    {
      schedule_game_id: 'team-a',
      team_id: 'ATL',
      opponent_team_id: 'TB',
      season: 2026,
      week: 1,
      fantasy_points: 10,
    },
    {
      schedule_game_id: 'team-b',
      team_id: 'ATL',
      opponent_team_id: 'TB',
      season: 2026,
      week: 2,
      fantasy_points: 20,
    },
    {
      schedule_game_id: 'team-current',
      team_id: 'ATL',
      opponent_team_id: 'TB',
      season: 2026,
      week: 3,
      fantasy_points: 100,
    },
  ];
  const response = await loadLegacyContest(f.db, leagueId, slateId, userId, f.db);
  assert.equal(response.pool[0].current_season_fppg, 15);
  const teamHistory = f.calls.find(
    (call) =>
      call.table === 'historical_team_game_stats' &&
      call.select === 'team_id,fantasy_points',
  )!;
  assert.deepEqual(teamHistory.filters, [
    ['season', 2026],
    ['lt.week', 3],
    ['in.team_id', ['ATL']],
  ]);
  assert.deepEqual(teamHistory.range, [0, 999]);
});

void test('availability selects the latest current-week snapshot and exposes only its public fields', async () => {
  const f = fixture();
  const capturedAt = '2026-09-13T15:30:00Z';
  f.data.player_availability_snapshots = [
    {
      id: 7,
      player_id: 'player-1',
      season: 2026,
      week: 2,
      status: 'active',
      injury_status: null,
      captured_at: capturedAt,
      metadata: {},
    },
    {
      id: 8,
      player_id: 'player-1',
      season: 2026,
      week: 2,
      status: 'inactive',
      injury_status: 'Practice Squad',
      captured_at: capturedAt,
      metadata: { practice_squad: true, provider_payload: privateMarker },
    },
    {
      id: 9,
      player_id: 'player-1',
      season: 2026,
      week: 3,
      status: 'out',
      injury_status: 'Out',
      captured_at: '2026-09-20T15:00:00Z',
      metadata: {},
    },
    {
      id: 10,
      player_id: 'player-1',
      season: 2025,
      week: 2,
      status: 'out',
      injury_status: 'Out',
      captured_at: '2026-09-21T15:00:00Z',
      metadata: {},
    },
  ];
  const response = await loadLegacyContest(f.db, leagueId, slateId, userId, f.db);
  assert.deepEqual(response.pool[0].current_availability, {
    status: 'inactive',
    injury_status: 'Practice Squad',
    captured_at: capturedAt,
    practice_squad: true,
  });
  assert.doesNotMatch(
    JSON.stringify(response),
    /provider_payload|PRIVATE_PROVIDER_RESPONSE_DO_NOT_EXPOSE/,
  );
});

void test('missing slate metadata keeps FPPG unavailable rather than substituting the projection', async () => {
  const f = fixture();
  f.data.slates = null;
  const response = await loadLegacyContest(f.db, leagueId, slateId, userId, f.db);
  assert.equal(response.season, null);
  assert.equal(response.pool[0].current_season_fppg, null);
  assert.equal(response.pool[0].current_availability, null);
  assert.equal(
    (response.pool[0] as Record<string, unknown>).expected_fantasy_points,
    19.5,
  );
  assert.equal(
    f.calls.some((call) => call.table === 'historical_player_game_stats'),
    false,
  );
});

for (const table of [
  'historical_player_game_stats',
  'player_availability_snapshots',
] as const) {
  void test(`${table} enrichment failure cannot return a successful partial contest`, async () => {
    const f = fixture();
    f.outcomes.set(table, () => ({
      data: null,
      error: { message: `${table} unavailable` },
    }));
    await assert.rejects(loadLegacyContest(f.db, leagueId, slateId, userId, f.db), {
      message: `${table} unavailable`,
    });
  });
}

void test('public OPRK fallback accepts only an integer NFL-team rank from one through thirty-two', () => {
  for (const rank of [1, 16, 32])
    assert.equal(
      publicPricingDetail({ opponent_rank: rank }).opponent_rank,
      rank,
    );
  for (const rank of [0, 33, 1.5, NaN, Infinity, '12', null]) {
    assert.equal(
      publicPricingDetail({ opponent_rank: rank }).opponent_rank,
      null,
    );
  }
});

for (const table of Object.keys(expectedSelects) as BaseTable[]) {
  if (table === 'league_members') continue;
  void test(`${table} query error rejects the entire contest response`, async () => {
    const f = fixture();
    f.outcomes.set(table, () => ({
      data: f.data[table],
      error: { message: `${table} unavailable` },
    }));
    await assert.rejects(loadLegacyContest(f.db, leagueId, slateId, userId, f.db), {
      message: `${table} unavailable`,
    });
    assert.equal(f.executed[0], 'league_members');
    assert.ok(f.executed.includes(table));
  });
}

void test('a rejected contest query propagates failure instead of returning partial data', async () => {
  const f = fixture();
  const error = new Error('Contest transport unavailable');
  f.outcomes.set('weekly_results', async () => {
    throw error;
  });
  await assert.rejects(
    loadLegacyContest(f.db, leagueId, slateId, userId, f.db),
    error,
  );
});

void test('public pricing accepts only finite numeric confidence within the inclusive 0–1 range', () => {
  for (const confidence of [0, 0.5, 1]) {
    assert.deepEqual(
      publicPricingDetail({ projection_confidence: confidence }),
      {
        projection_confidence: confidence,
        projection_summary: null,
        opponent_rank: null,
      },
    );
  }
  for (const confidence of [
    -0.01,
    1.01,
    NaN,
    Infinity,
    -Infinity,
    '0.8',
    true,
    null,
    undefined,
    {},
    [],
  ]) {
    assert.equal(
      publicPricingDetail({ projection_confidence: confidence })
        .projection_confidence,
      null,
    );
  }
});

void test('public pricing bounds string summaries and never exposes arbitrary nested metadata', () => {
  assert.deepEqual(
    publicPricingDetail({
      projection_summary: 'x'.repeat(181),
      provider_payload: privateMarker,
    }),
    {
      projection_confidence: null,
      projection_summary: 'x'.repeat(180),
      opponent_rank: null,
    },
  );
  assert.equal(
    publicPricingDetail({ projection_summary: '' }).projection_summary,
    '',
  );
  for (const summary of [42, false, {}, [], null, undefined]) {
    assert.equal(
      publicPricingDetail({ projection_summary: summary }).projection_summary,
      null,
    );
  }
  for (const value of [
    null,
    undefined,
    42,
    true,
    'raw text',
    [],
    { raw_payload: privateMarker },
  ]) {
    assert.deepEqual(publicPricingDetail(value), {
      projection_confidence: null,
      projection_summary: null,
      opponent_rank: null,
    });
  }
});

// Split reads use the same in-memory read-only fixture. No credentials, network,
// hosted tables or mutation interface are involved in these checks.
const splitReaders = [
  {
    name: 'stable',
    read: (f: ReturnType<typeof fixture>) =>
      loadContestStable(f.db, leagueId, slateId, userId),
  },
  {
    name: 'live',
    read: (f: ReturnType<typeof fixture>) =>
      loadContestLive(f.db, leagueId, slateId, userId, f.db),
  },
  {
    name: 'availability',
    read: (f: ReturnType<typeof fixture>) =>
      loadContestAvailability(f.db, leagueId, slateId, userId),
  },
];

void test('stable metadata is read once alongside pool and eligibility after authorization', async () => {
  const f = fixture();
  let releaseMetadata!: (response: QueryResponse) => void;
  f.outcomes.set('slates', () => new Promise((resolve) => {
    releaseMetadata = resolve;
  }));
  const loading = loadContestStable(f.db, leagueId, slateId, userId);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(f.executed, ['league_members', 'weekly_player_salaries', 'slate_players', 'slates']);
  assert.equal(f.calls.filter(call => call.table === 'slates').length, 1);
  releaseMetadata({ data: { season: 2026, week: 2 }, error: null });
  const stable = await loading;
  assert.deepEqual(stable.context, { leagueId, slateId, userId, season: 2026, week: 2 });
  assert.equal(f.calls.filter(call => call.table === 'slates').length, 1);
});

void test('independent OPRK team history begins while player history is still pending', async () => {
  const f = fixture();
  let releasePlayerHistory!: (response: QueryResponse) => void;
  const playerHistory = new Promise<QueryResponse>((resolve) => {
    releasePlayerHistory = resolve;
  });
  f.outcomes.set('historical_player_game_stats', () => playerHistory);
  const loading = loadContestStable(f.db, leagueId, slateId, userId);
  await new Promise<void>((resolve) => setImmediate(resolve));
  const teamStartedBeforePlayerFinished = f.executed.includes('historical_team_game_stats');
  releasePlayerHistory({ data: [], error: null });
  await loading;
  assert.equal(teamStartedBeforePlayerFinished, true);
});

for (const metadata of [
  { data: null, error: null },
  { data: { season: 2026, week: 2 }, error: { message: privateMarker } },
] satisfies QueryResponse[]) {
  void test(`stable missing or failed shared metadata preserves nullable metrics (${metadata.error ? 'error' : 'missing'})`, async () => {
    const f = fixture();
    f.outcomes.set('slates', () => metadata);
    const stable = await loadContestStable(f.db, leagueId, slateId, userId);
    assert.deepEqual(stable.context, { leagueId, slateId, userId, season: null, week: null });
    assert.equal(stable.players[0].currentSeasonFppg, null);
    assert.equal(stable.players[0].opponentRank, null);
    assert.deepEqual(f.executed, ['league_members', 'weekly_player_salaries', 'slate_players', 'slates']);
    assert.doesNotMatch(JSON.stringify(stable), /PRIVATE_PROVIDER_RESPONSE_DO_NOT_EXPOSE/);
  });
}

void test('parallel OPRK history retains independently ordered pagination and current-season FPPG reads', async () => {
  const f = fixture();
  f.data.historical_player_game_stats = Array.from({ length: 1001 }, (_, index) => ({
    schedule_game_id: `game-${index}`, player_id: 'player-1', opponent_team_id: 'TB',
    season: 2026, week: 1, fantasy_points: 12,
  }));
  f.data.historical_team_game_stats = Array.from({ length: 1001 }, (_, index) => ({
    schedule_game_id: `game-${index}`, team_id: 'TB', opponent_team_id: 'ATL',
    season: 2026, week: 1, fantasy_points: 8,
  }));
  const stable = await loadContestStable(f.db, leagueId, slateId, userId);
  assert.equal(stable.players[0].currentSeasonFppg, 12);
  for (const table of ['historical_player_game_stats', 'historical_team_game_stats'] as const) {
    const historyCalls = f.calls.filter(call => call.table === table && call.select!.startsWith('schedule_game_id'));
    assert.deepEqual(historyCalls.map(call => call.range), [[0, 999], [1000, 1999]]);
    assert.ok(historyCalls.every(call => JSON.stringify(call.orders) === JSON.stringify([
      { column: 'season', options: undefined }, { column: 'week', options: undefined },
    ])));
  }
  const fppgCalls = f.calls.filter(call => call.table === 'historical_player_game_stats' && call.select === 'player_id,fantasy_points');
  assert.deepEqual(fppgCalls.map(call => call.range), [[0, 999], [1000, 1999]]);
});

for (const reader of splitReaders) {
  void test(`${reader.name} membership resolves before any split contest query is constructed`, async () => {
    const f = fixture();
    let releaseMembership!: (response: QueryResponse) => void;
    let markStarted!: () => void;
    const membership = new Promise<QueryResponse>((resolve) => {
      releaseMembership = resolve;
    });
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    f.outcomes.set('league_members', () => membership);
    f.onExecute.set('league_members', markStarted);
    const loading = reader.read(f);
    await started;
    assert.deepEqual(f.calls.map((call) => call.table), ['league_members']);
    assert.deepEqual(f.executed, ['league_members']);
    releaseMembership({ data: { role: 'member' }, error: null });
    await loading;
  });

  void test(`${reader.name} rejects missing or failed membership before all split reads`, async () => {
    for (const membership of [
      { data: null, error: null },
      { data: null, error: { message: privateMarker } },
      { data: { role: 'member' }, error: { message: privateMarker } },
    ]) {
      const f = fixture();
      f.outcomes.set('league_members', () => membership);
      await assert.rejects(reader.read(f), {
        message: 'Membership permission required',
      });
      assert.deepEqual(f.calls.map((call) => call.table), ['league_members']);
      assert.deepEqual(f.executed, ['league_members']);
    }
  });
}

void test('stable contest projects only player-pool, metric, matchup and frozen eligibility facts', async () => {
  const f = fixture();
  const stable = await loadContestStable(f.db, leagueId, slateId, userId);

  assert.deepEqual(Object.keys(stable).sort(), [
    'context', 'eligibility', 'games', 'players',
  ]);
  assert.deepEqual(stable.context, { leagueId, slateId, userId, season: 2026, week: 2 });
  assert.deepEqual(Object.keys(stable.games[0]).sort(), [
    'awayTeam', 'gameId', 'homeTeam', 'kickoff',
  ]);
  assert.deepEqual(Object.keys(stable.players[0]).sort(), [
    'active', 'currentSeasonFppg', 'expectedFantasyPoints', 'gameId',
    'injuryStatus', 'jerseyNumber', 'name', 'opponentRank', 'playerId',
    'position', 'projectionConfidence', 'projectionSummary', 'salary', 'team',
  ]);
  assert.deepEqual(stable.eligibility?.[0], {
    playerId: 'player-1', gameId: 'game-1', status: 'active',
    availableForGame: true, catalogSnapshotAt: '2026-09-13T15:00:00Z',
    lockedAt: '2026-09-13T17:00:00Z',
  });
  assert.ok(f.calls.some((call) => call.table === 'historical_player_game_stats'));
  assert.ok(f.calls.some((call) => call.table === 'historical_team_game_stats'));
  assert.ok(f.calls.some((call) => call.table === 'slate_players'));
  for (const table of [
    'lineups', 'weekly_results', 'weekly_point_distributions',
    'player_game_stats', 'live_events', 'player_availability_snapshots',
  ]) assert.equal(f.calls.some((call) => call.table === table), false, table);
  assert.doesNotMatch(JSON.stringify(stable), /currentAvailability|statsBefore|fantasyScore|scoring_audit|provider_payload|PRIVATE_PROVIDER_RESPONSE_DO_NOT_EXPOSE/);
});

void test('live contest reads only its narrow game/reveal mapping and mutable state', async () => {
  const member = fixture();
  const privileged = fixture();
  const live = await loadContestLive(member.db, leagueId, slateId, userId, privileged.db);

  assert.deepEqual(Object.keys(live).sort(), [
    'context', 'distribution', 'events', 'games', 'lineups', 'results', 'scores',
  ]);
  assert.deepEqual(live.context, { leagueId, slateId, userId });
  assert.deepEqual(live.games, [{
    gameId: 'game-1', status: 'live', clock: 'Q2 04:12', homeScore: 7, awayScore: 10,
  }]);
  assert.deepEqual(member.calls.map((call) => call.table).sort(), [
    'league_members', 'live_events', 'player_game_stats',
    'weekly_player_salaries', 'weekly_point_distributions',
  ].sort());
  assert.deepEqual(privileged.calls.map((call) => call.table).sort(), [
    'lineups', 'weekly_results',
  ]);
  const gameMapping = member.calls.find((call) => call.table === 'weekly_player_salaries')!;
  assert.equal(gameMapping.select, 'player_id,game_id,games(id,kickoff,status,clock,home_score,away_score)');
  assert.deepEqual(gameMapping.filters, [['slate_id', slateId]]);
  assert.doesNotMatch(gameMapping.select!, /salary|pricing_detail|nfl_players|expected_fantasy_points/);
  for (const call of [...member.calls, ...privileged.calls]) {
    if (call.table !== 'weekly_player_salaries')
      assert.equal(call.select, expectedSelects[call.table as BaseTable]);
  }
  assert.deepEqual(privileged.calls.find((call) => call.table === 'lineups')!.filters, [
    ['league_id', leagueId], ['slate_id', slateId],
  ]);
  assert.deepEqual(privileged.calls.find((call) => call.table === 'weekly_results')!.orders, [
    { column: 'finish', options: undefined },
  ]);
  const events = member.calls.find((call) => call.table === 'live_events')!;
  assert.equal(events.limit, 20);
  assert.deepEqual(events.orders, [{ column: 'created_at', options: { ascending: false } }]);
  assert.equal(member.calls.length + privileged.calls.length, 7);
  assert.doesNotMatch(JSON.stringify(live), /currentSeasonFppg|opponentRank|projectionConfidence|currentAvailability|pricing_detail|scoring_audit|PRIVATE_PROVIDER_RESPONSE_DO_NOT_EXPOSE/);
});

void test('live narrow mapping reveals started picks but hides future and absent-pool opponent picks', async () => {
  const member = fixture();
  const privileged = fixture();
  const originalPool = (member.data.weekly_player_salaries as Record<string, unknown>[])[0];
  member.data.weekly_player_salaries = [
    { ...originalPool, games: { ...(originalPool.games as Record<string, unknown>), kickoff: '2000-09-10T17:00:00Z' } },
    { ...originalPool, player_id: 'future-player', game_id: 'future-game', games: { ...(originalPool.games as Record<string, unknown>), id: 'future-game', kickoff: '2099-09-10T17:00:00Z' } },
  ];
  privileged.data.lineups = [
    { id: 'owner', user_id: userId, submitted_at: '2026-09-13T16:00:00Z', locked_at: null, lineup_players: [{ slot: 0, player_id: 'unpooled-owner' }] },
    {
      id: 'opponent', user_id: 'opponent', submitted_at: '2026-09-13T16:00:00Z', locked_at: null,
      lineup_players: [
        { slot: 0, player_id: 'player-1' },
        { slot: 1, player_id: 'future-player' },
        { slot: 2, player_id: 'private-unpooled-pick' },
      ],
      scoring_audit: { player_ids: ['private-unpooled-pick'] },
    },
  ];
  const live = await loadContestLive(member.db, leagueId, slateId, userId, privileged.db);
  assert.deepEqual(live.lineups?.[0].slots, [{ slot: 0, visibility: 'visible', playerId: 'unpooled-owner' }]);
  assert.deepEqual(live.lineups?.[1].slots, [
    { slot: 0, visibility: 'visible', playerId: 'player-1' },
    { slot: 1, visibility: 'hidden' },
    { slot: 2, visibility: 'hidden' },
  ]);
  assert.doesNotMatch(JSON.stringify(live), /private-unpooled-pick|scoring_audit|player_ids/);
});

void test('live narrow mapping remains fail closed for empty, null and invalid kickoff values', async () => {
  for (const kickoff of ['', null, 'invalid']) {
    const f = fixture();
    const pool = f.data.weekly_player_salaries as Record<string, unknown>[];
    (pool[0].games as Record<string, unknown>).kickoff = kickoff;
    f.data.lineups = [{
      id: 'opponent', user_id: 'opponent', submitted_at: '2026-09-13T16:00:00Z',
      locked_at: null, lineup_players: [{ slot: 0, player_id: 'player-1' }],
    }];
    const live = await loadContestLive(f.db, leagueId, slateId, userId, f.db);
    assert.deepEqual(live.lineups?.[0].slots, [{ slot: 0, visibility: 'hidden' }]);
  }
});

void test('availability refresh reads selected-period snapshots without pool, metrics or frozen eligibility', async () => {
  const f = fixture();
  f.data.player_availability_snapshots = [{
    id: 1, player_id: 'player-1', season: 2026, week: 2, status: 'out',
    injury_status: 'Out', captured_at: '2026-09-13T15:30:00Z',
    metadata: { provider_payload: privateMarker },
  }];
  const availability = await loadContestAvailability(f.db, leagueId, slateId, userId);
  assert.deepEqual(Object.keys(availability).sort(), ['context', 'players']);
  assert.deepEqual(availability.context, { leagueId, slateId, userId, season: 2026, week: 2 });
  assert.deepEqual(availability.players, [{
    playerId: 'player-1', currentAvailability: {
      status: 'out', injuryStatus: 'Out', capturedAt: '2026-09-13T15:30:00Z', practiceSquad: false,
    },
  }]);
  assert.deepEqual(f.calls.map((call) => call.table), [
    'league_members', 'slates', 'player_availability_snapshots',
  ]);
  const snapshotRead = f.calls[2];
  assert.deepEqual(snapshotRead.filters, [['season', 2026], ['week', 2]]);
  assert.deepEqual(snapshotRead.orders, [
    { column: 'captured_at', options: { ascending: false } },
    { column: 'id', options: { ascending: false } },
  ]);
  assert.deepEqual(snapshotRead.range, [0, 999]);
  assert.doesNotMatch(JSON.stringify(availability), /availableForGame|catalogSnapshotAt|provider_payload|PRIVATE_PROVIDER_RESPONSE_DO_NOT_EXPOSE/);
});

void test('availability missing metadata remains unavailable without history queries or guessed periods', async () => {
  const f = fixture();
  f.data.slates = null;
  const availability = await loadContestAvailability(f.db, leagueId, slateId, userId);
  assert.deepEqual(availability.context, { leagueId, slateId, userId, season: null, week: null });
  assert.deepEqual(availability.players, []);
  assert.deepEqual(f.calls.map((call) => call.table), ['league_members', 'slates']);
});

for (const scenario of ['baseline', 'null collections', 'missing metadata', 'DST metrics', 'numeric strings', 'mixed reveal'] as const) {
  void test(`separate stable/live/availability reads compose the broad contest values for ${scenario}`, async () => {
    const configure = (f: ReturnType<typeof fixture>) => {
      const pool = f.data.weekly_player_salaries as Record<string, unknown>[];
      if (scenario === 'null collections') {
        for (const table of ['lineups', 'weekly_results', 'player_game_stats', 'live_events', 'slate_players'] as const)
          f.data[table] = null;
      }
      if (scenario === 'missing metadata') f.data.slates = null;
      if (scenario === 'DST metrics') {
        f.data.slates = { season: 2026, week: 3 };
        pool[0].nfl_players = { ...(pool[0].nfl_players as Record<string, unknown>), position: 'DST' };
        f.data.historical_team_game_stats = [{
          schedule_game_id: 'earlier', team_id: 'ATL', opponent_team_id: 'TB',
          season: 2026, week: 1, fantasy_points: 13,
        }];
        f.data.player_availability_snapshots = [{
          id: 1, player_id: 'player-1', season: 2026, week: 3, status: 'questionable',
          injury_status: 'Questionable', captured_at: '2026-09-20T15:00:00Z', metadata: {},
        }];
      }
      if (scenario === 'numeric strings') {
        pool[0].expected_fantasy_points = '19.50';
        (f.data.weekly_results as Record<string, unknown>[])[0].fantasy_score = '14.20';
        (f.data.weekly_point_distributions as Record<string, unknown>[])[0].scoring_percentage = '0.60';
        (f.data.player_game_stats as Record<string, unknown>[])[0].fantasy_points = '14.20';
        (f.data.live_events as Record<string, unknown>[])[0].delta = '2.20';
      }
      if (scenario === 'mixed reveal') {
        const first = pool[0];
        (first.games as Record<string, unknown>).kickoff = '2000-09-10T17:00:00Z';
        pool.push({
          ...first, player_id: 'future-player', game_id: 'future-game',
          games: { ...(first.games as Record<string, unknown>), id: 'future-game', kickoff: '2099-09-10T17:00:00Z' },
        });
        f.data.lineups = [{
          id: 'opponent', user_id: 'opponent', submitted_at: '2026-09-13T16:00:00Z', locked_at: null,
          lineup_players: [{ slot: 0, player_id: 'player-1' }, { slot: 1, player_id: 'future-player' }, { slot: 2, player_id: 'private-unmapped' }],
        }];
      }
      return f;
    };
    const broadFixture = configure(fixture());
    const stableFixture = configure(fixture());
    const liveFixture = configure(fixture());
    const availabilityFixture = configure(fixture());
    const broad = await loadContest(broadFixture.db, leagueId, slateId, userId, broadFixture.db);
    const stable = await loadContestStable(stableFixture.db, leagueId, slateId, userId);
    const live = await loadContestLive(liveFixture.db, leagueId, slateId, userId, liveFixture.db);
    const availability = await loadContestAvailability(availabilityFixture.db, leagueId, slateId, userId);
    const composed = composeContestResponse(stable, live, availability);
    assert.deepEqual(composed, broad);
    assert.deepEqual(toLegacyContest(composed), toLegacyContest(broad));
    assert.deepEqual(JSON.parse(JSON.stringify(composed)), broad);
  });
}

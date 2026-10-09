import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { GameCenterIdentity } from '../lib/contracts/game-center';
import {
  readEspnGameCenterSource,
  sameEventPlayUrl,
} from '../lib/providers/game-center-source';
import { GameCenterReadError, loadGameCenter } from '../lib/server/game-center';

const scheduleId = '11111111-1111-4111-8111-111111111111';
const playerId = '22222222-2222-4222-8222-222222222222';
const observedAt = '2026-10-09T03:30:00.000Z';
const storedAt = '2025-09-07T21:00:00.000Z';
const fixture = async (name: string) =>
  JSON.parse(await readFile(`tests/fixtures/game-center/${name}.json`, 'utf8'));

function requestUrl(value: string | URL | Request): string {
  return typeof value === 'string'
    ? value
    : value instanceof URL
      ? value.href
      : value.url;
}

type Row = Record<string, unknown>;
type QueryCall = {
  table: string;
  columns: string;
  filters: [string, unknown][];
  limit?: number;
  orders: string[];
};

function database(rows: Record<string, Row[]>) {
  const calls: QueryCall[] = [];
  const client = {
    from(table: string) {
      assert.ok(table in rows, `Unexpected table ${table}`);
      const call: QueryCall = { table, columns: '', filters: [], orders: [] };
      calls.push(call);
      let single = false;
      let selected = rows[table];
      const result = () => ({
        data: single ? (selected[0] ?? null) : selected,
        error: null,
      });
      const query = {
        select(columns: string) {
          call.columns = columns;
          return query;
        },
        eq(column: string, value: unknown) {
          call.filters.push([column, value]);
          selected = selected.filter((row) => row[column] === value);
          return query;
        },
        in(column: string, values: unknown[]) {
          call.filters.push([column, values]);
          selected = selected.filter((row) => values.includes(row[column]));
          return query;
        },
        order(column: string) {
          call.orders.push(column);
          return query;
        },
        limit(count: number) {
          call.limit = count;
          selected = selected.slice(0, count);
          return query;
        },
        maybeSingle() {
          single = true;
          return query;
        },
        // Supabase read builders are thenable; this mirrors that public API.
        // oxlint-disable-next-line unicorn/no-thenable
        then(resolve: (value: ReturnType<typeof result>) => unknown) {
          return Promise.resolve(result()).then(resolve);
        },
        insert() {
          throw new Error('Game-center reads must never insert');
        },
        upsert() {
          throw new Error('Game-center reads must never upsert');
        },
        update() {
          throw new Error('Game-center reads must never update');
        },
        delete() {
          throw new Error('Game-center reads must never delete');
        },
      };
      return query;
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

function clients(
  summary: Row,
  status = 'final',
  options: {
    mapped?: boolean;
    archives?: Row[];
    schedule?: boolean;
    direct?: boolean;
  } = {},
) {
  const header = summary.header as {
    id: string;
    competitions: {
      date: string;
      competitors: {
        homeAway: string;
        team: { id: string; abbreviation: string; displayName?: string };
      }[];
    }[];
  };
  const competition = header.competitions[0];
  const home = competition.competitors.find(
    (row) => row.homeAway === 'home',
  )!.team;
  const away = competition.competitors.find(
    (row) => row.homeAway === 'away',
  )!.team;
  const user = database({
    nfl_schedule_games:
      options.schedule === false
        ? []
        : [
            {
              id: scheduleId,
              season: 2026,
              week: 5,
              kickoff: competition.date,
              status,
              home_team: home.abbreviation,
              away_team: away.abbreviation,
              provider: options.direct === false ? 'manual' : 'espn',
              provider_id: options.direct === false ? null : header.id,
            },
          ],
    nfl_teams: [home, away].map((team) => ({
      id: team.abbreviation,
      name: team.displayName ?? team.abbreviation,
      abbreviation: team.abbreviation,
    })),
  });
  const admin = database({
    provider_schedule_games: [
      {
        provider_id: 'espn',
        schedule_game_id: scheduleId,
        external_id: header.id,
      },
    ],
    provider_teams:
      options.mapped === false
        ? []
        : [home, away].map((team) => ({
            provider_id: 'espn',
            team_id: team.abbreviation,
            external_id: team.id,
          })),
    provider_players: [
      { provider_id: 'espn', external_id: '3052587', player_id: playerId },
    ],
    nfl_players: [{ id: playerId, position: 'QB' }],
    provider_fetches: options.archives ?? [
      {
        provider_id: 'espn',
        resource_type: 'game_summary',
        external_id: header.id,
        parse_status: 'parsed',
        http_status: 200,
        raw_payload: summary,
        fetched_at: storedAt,
      },
    ],
  });
  return { user, admin, eventId: header.id };
}

void test('canonical game reads accept final source and reuse mapped player stats without raw or league data', async () => {
  const summary = await fixture('espn-final-summary');
  const f = clients(summary);
  let requestedIdentity: GameCenterIdentity | undefined;
  const result = await loadGameCenter(
    f.user.client,
    f.admin.client,
    scheduleId,
    {
      source: async (identity) => {
        requestedIdentity = identity;
        return { summary, observedAt };
      },
    },
  );
  assert.equal(requestedIdentity?.scheduleGameId, scheduleId);
  assert.equal(result.game.status, 'final');
  assert.equal(result.game.homeScore, 20);
  assert.equal(result.game.awayScore, 23);
  assert.equal(result.game.observedAt, observedAt);
  assert.equal(result.freshness, 'current');
  assert.equal(result.situation, null);
  assert.ok(result.recentPlays.length > 0);
  const baker = result.boxScore.players.find(
    (row) => row.playerId === playerId,
  )!;
  assert.equal(baker.name, 'Baker Mayfield');
  assert.equal(baker.position, 'QB');
  assert.equal(baker.stats.passingYards, 167);
  assert.equal(
    f.admin.calls.some((call) => call.table === 'provider_fetches'),
    false,
  );
  const serialized = JSON.stringify(result);
  for (const forbidden of [
    'raw_payload',
    'scoring_audit',
    'lineup_players',
    '3052587',
    'sports.core.api.espn.com',
  ])
    assert.equal(serialized.includes(forbidden), false, forbidden);
});

void test('pregame has unknown scores and inactive situation; canonical provider fallback remains scoped', async () => {
  const summary = await fixture('espn-upcoming-summary');
  const f = clients(summary, 'upcoming', { direct: false });
  const result = await loadGameCenter(
    f.user.client,
    f.admin.client,
    scheduleId,
    {
      source: async () => ({ summary, observedAt }),
    },
  );
  assert.equal(result.game.status, 'upcoming');
  assert.equal(result.game.homeScore, null);
  assert.equal(result.game.awayScore, null);
  assert.equal(result.situation, null);
  assert.equal(result.currentDrive, null);
  const mapping = f.admin.calls.find(
    (call) => call.table === 'provider_schedule_games',
  )!;
  assert.deepEqual(mapping.filters, [
    ['provider_id', 'espn'],
    ['schedule_game_id', scheduleId],
  ]);
});

void test('live and halftime service fixtures preserve period/clock while halftime suppresses active situation', async () => {
  const summary = await fixture('espn-final-summary');
  const pass = await fixture('espn-core-pass');
  for (const phase of ['live', 'halftime'] as const) {
    const status = {
      period: phase === 'live' ? 1 : 2,
      displayClock: phase === 'live' ? '14:54' : '0:00',
      type:
        phase === 'live'
          ? {
              state: 'in',
              name: 'STATUS_IN_PROGRESS',
              description: 'In Progress',
            }
          : { state: 'in', name: 'STATUS_HALFTIME', description: 'Halftime' },
    };
    const snapshot = structuredClone(summary);
    snapshot.header.competitions[0].status = status;
    const f = clients(snapshot, phase);
    const result = await loadGameCenter(
      f.user.client,
      f.admin.client,
      scheduleId,
      {
        source: async () => ({
          summary: snapshot,
          status,
          situation: {
            down: pass.end.down,
            distance: pass.end.distance,
            yardLine: pass.end.yardLine,
            lastPlay: { $ref: pass.$ref },
            isRedZone: false,
          },
          lastPlay: pass,
          observedAt,
        }),
      },
    );
    assert.equal(result.game.status, phase);
    assert.equal(result.game.period, status.period);
    assert.equal(result.game.clock, status.displayClock);
    if (phase === 'live') {
      assert.equal(result.situation?.possessionTeamId, 'ATL');
      assert.equal(result.situation?.position?.yardsFromHomeGoalLine, 46);
      assert.equal(result.situation?.down, 1);
      assert.equal(result.situation?.distance, 10);
    } else {
      assert.equal(result.situation, null);
      assert.equal(result.currentDrive, null);
    }
  }
});

void test('accepted later provider correction replaces score without any persistence mutation', async () => {
  const summary = await fixture('espn-final-summary');
  const correction = structuredClone(summary);
  correction.header.competitions[0].competitors.find(
    (row: { homeAway: string }) => row.homeAway === 'home',
  ).score = '19';
  const f = clients(summary);
  const result = await loadGameCenter(
    f.user.client,
    f.admin.client,
    scheduleId,
    {
      source: async () => ({ summary: correction, observedAt }),
    },
  );
  assert.equal(result.game.homeScore, 19);
  assert.equal(result.freshness, 'current');
  assert.equal(
    f.admin.calls.some((call) => call.table === 'provider_fetches'),
    false,
  );
});

void test('source failure uses coherent same-game archive and original observation time', async () => {
  const summary = await fixture('espn-final-summary');
  const f = clients(summary);
  const result = await loadGameCenter(
    f.user.client,
    f.admin.client,
    scheduleId,
    {
      source: async () => {
        throw new Error('PRIVATE source response');
      },
    },
  );
  assert.equal(result.freshness, 'stored');
  assert.equal(result.game.observedAt, storedAt);
  assert.equal(result.game.homeScore, 20);
  assert.equal(result.situation, null);
  const archive = f.admin.calls.find(
    (call) => call.table === 'provider_fetches',
  )!;
  assert.deepEqual(archive.filters, [
    ['provider_id', 'espn'],
    ['resource_type', 'game_summary'],
    ['external_id', f.eventId],
    ['parse_status', 'parsed'],
    ['http_status', 200],
  ]);
  assert.deepEqual(archive.orders, ['fetched_at', 'id']);
  assert.equal(archive.limit, 5);
  assert.equal(JSON.stringify(result).includes('PRIVATE'), false);
});

void test('wrong event/team source is rejected and bad latest archive falls back to valid prior snapshot', async () => {
  const summary = await fixture('espn-final-summary');
  const wrong = structuredClone(summary);
  wrong.header.id = '999999999';
  const f = clients(summary, 'final', {
    archives: [
      {
        provider_id: 'espn',
        resource_type: 'game_summary',
        external_id: summary.header.id,
        parse_status: 'parsed',
        http_status: 200,
        raw_payload: wrong,
        fetched_at: observedAt,
      },
      {
        provider_id: 'espn',
        resource_type: 'game_summary',
        external_id: summary.header.id,
        parse_status: 'parsed',
        http_status: 200,
        raw_payload: summary,
        fetched_at: storedAt,
      },
    ],
  });
  const wrongTeam = structuredClone(summary);
  wrongTeam.header.competitions[0].competitors[0].team.id = 'unknown';
  const result = await loadGameCenter(
    f.user.client,
    f.admin.client,
    scheduleId,
    {
      source: async () => ({ summary: wrongTeam, observedAt }),
    },
  );
  assert.equal(result.freshness, 'stored');
  assert.equal(result.game.observedAt, storedAt);
  assert.equal(result.game.homeScore, 20);
});

void test('unmapped teams or missing source/archive yield safe schedule with unknown scores', async () => {
  const summary = await fixture('espn-final-summary');
  const unmapped = clients(summary, 'live', { mapped: false });
  const unavailable = await loadGameCenter(
    unmapped.user.client,
    unmapped.admin.client,
    scheduleId,
    {
      source: async () => {
        throw new Error('Must not request unmapped event');
      },
    },
  );
  assert.equal(unavailable.freshness, 'unavailable');
  assert.equal(unavailable.game.scheduleGameId, scheduleId);
  assert.equal(unavailable.game.homeScore, null);
  assert.equal(unavailable.situation, null);
  assert.equal(
    unmapped.admin.calls.some((call) => call.table === 'provider_fetches'),
    false,
  );
  const empty = clients(summary, 'final', { archives: [] });
  const result = await loadGameCenter(
    empty.user.client,
    empty.admin.client,
    scheduleId,
    {
      source: async () => {
        throw new Error('PRIVATE error');
      },
    },
  );
  assert.equal(result.freshness, 'unavailable');
  assert.equal(result.game.homeScore, null);
  assert.equal(result.game.observedAt, null);
});

void test('invalid/not-found canonical game rejects before privileged reads', async () => {
  const summary = await fixture('espn-final-summary');
  const f = clients(summary, 'final', { schedule: false });
  await assert.rejects(
    loadGameCenter(f.user.client, f.admin.client, '401772830'),
    (error: unknown) =>
      error instanceof GameCenterReadError && error.status === 400,
  );
  assert.equal(f.user.calls.length, 0);
  await assert.rejects(
    loadGameCenter(f.user.client, f.admin.client, scheduleId),
    (error: unknown) =>
      error instanceof GameCenterReadError && error.status === 404,
  );
  assert.equal(f.admin.calls.length, 0);
});

void test('final summary remains final when the separate core status lags behind', async () => {
  const summary = await fixture('espn-final-summary');
  const f = clients(summary);
  const result = await loadGameCenter(
    f.user.client,
    f.admin.client,
    scheduleId,
    {
      source: async () => ({
        summary,
        status: {
          type: { state: 'in', name: 'STATUS_IN_PROGRESS' },
          period: 4,
          displayClock: '0:20',
        },
        observedAt,
      }),
    },
  );
  assert.equal(result.freshness, 'current');
  assert.equal(result.game.status, 'final');
  assert.equal(result.game.homeScore, 20);
  assert.equal(result.game.clock, null);
  assert.equal(result.situation, null);
});

void test('final schedule cannot accept older live snapshots as final scores', async () => {
  const summary = await fixture('espn-final-summary');
  const live = structuredClone(summary);
  live.header.competitions[0].status = {
    type: { state: 'in', name: 'STATUS_IN_PROGRESS' },
    period: 2,
    displayClock: '8:14',
  };
  const f = clients(summary, 'final', {
    archives: [
      {
        provider_id: 'espn',
        resource_type: 'game_summary',
        external_id: summary.header.id,
        parse_status: 'parsed',
        http_status: 200,
        raw_payload: live,
        fetched_at: storedAt,
      },
    ],
  });
  const result = await loadGameCenter(
    f.user.client,
    f.admin.client,
    scheduleId,
    {
      source: async () => ({ summary: live, observedAt }),
    },
  );
  assert.equal(result.game.status, 'final');
  assert.equal(result.freshness, 'unavailable');
  assert.equal(result.game.homeScore, null);
});

void test('same-event references are rebuilt on fixed HTTPS origin; arbitrary URLs cannot be fetched', () => {
  const prefix =
    'http://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/401872980/competitions/401872980/plays/4018729804255';
  assert.equal(
    sameEventPlayUrl('401872980', { $ref: `${prefix}?lang=en&region=us` }),
    prefix.replace('http:', 'https:') + '?lang=en&region=us',
  );
  for (const ref of [
    'https://private.example/secret',
    prefix.replace('401872980/competitions', '999/competitions'),
    prefix.replace(
      'sports.core.api.espn.com',
      'sports.core.api.espn.com.evil.test',
    ),
    prefix.replace(
      'sports.core.api.espn.com',
      'user:password@sports.core.api.espn.com',
    ),
    prefix.replace('sports.core.api.espn.com', 'sports.core.api.espn.com:8443'),
    prefix + '/more',
    prefix + '#secret',
    prefix.replace('http:', 'file:'),
  ])
    assert.equal(sameEventPlayUrl('401872980', { $ref: ref }), null, ref);
  assert.equal(sameEventPlayUrl('../secret', { $ref: prefix }), null);
});

void test('read-only source requests fixed summary/status/situation and a validated latest play', async () => {
  const summary = await fixture('espn-final-second-game');
  const status = await fixture('espn-core-status');
  const situation = await fixture('espn-core-situation');
  const play = await fixture('espn-core-play');
  const f = clients(summary);
  const calls: string[] = [];
  const result = await loadGameCenter(
    f.user.client,
    f.admin.client,
    scheduleId,
    {
      source: (identity) =>
        readEspnGameCenterSource(identity, {
          now: () => new Date(observedAt),
          request: async (url, options) => {
            const href = requestUrl(url);
            calls.push(href);
            assert.equal(options?.cache, 'no-store');
            assert.equal(options?.redirect, 'error');
            const data = href.includes('/summary?')
              ? summary
              : href.includes('/status?')
                ? status
                : href.includes('/situation?')
                  ? situation
                  : play;
            return Response.json(data);
          },
        }),
    },
  );
  assert.equal(calls.length, 4);
  assert.ok(calls.every((url) => url.startsWith('https://')));
  assert.equal(result.freshness, 'current');
  assert.equal(result.game.status, 'final');
  assert.equal(result.situation, null);
});

void test('optional source failures do not fail usable summary; unsafe latest play ref is ignored', async () => {
  const summary = await fixture('espn-final-second-game');
  const f = clients(summary);
  const calls: string[] = [];
  const result = await loadGameCenter(
    f.user.client,
    f.admin.client,
    scheduleId,
    {
      source: (identity) =>
        readEspnGameCenterSource(identity, {
          now: () => new Date(observedAt),
          request: async (url) => {
            const href = requestUrl(url);
            calls.push(href);
            if (href.includes('/summary?')) return Response.json(summary);
            if (href.includes('/situation?'))
              return Response.json({
                lastPlay: { $ref: 'http://127.0.0.1/private' },
              });
            return new Response('', { status: 404 });
          },
        }),
    },
  );
  assert.equal(calls.length, 3);
  assert.equal(result.freshness, 'current');
  assert.equal(result.situation, null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import type { Game, Stats } from '../lib/domain/types';
import {
  EspnProvider,
  type EspnProviderStore,
  type EspnFetchRecord,
} from '../lib/providers/espn-provider';
import {
  syncSlate,
  syncSlates,
  type SyncDependencies,
  type SyncProvider,
} from '../lib/server/sync-service';
import {
  parseReconcileArgs,
  runReconciliation,
} from '../scripts/reconcile-slate';

const slateId = '11111111-1111-4111-8111-111111111111';
const otherSlateId = '11111111-1111-4111-8111-111111111112';
const gameId = '22222222-2222-4222-8222-222222222222';
const otherGameId = '22222222-2222-4222-8222-222222222223';
const playerId = '33333333-3333-4333-8333-333333333333';
const reason = 'Recover missed ESPN final summary';
type Row = Record<string, unknown>;
type Call = { target: string; method: string; body: Row; url: URL };

/** In-memory PostgREST/RPC transport. The real Supabase query builder runs, but
 * every request is intercepted here; no configured environment or network. */
class Fixture {
  time = Date.parse('2026-09-07T20:00:00Z');
  rows: Record<string, Row[]> = {
    slates: [],
    games: [],
    provider_sync_attempts: [],
    scoring_audit: [],
    fantasy_scoring_rules: [{ id: 'rules', rules: {} }],
    nfl_players: [{ id: playerId, position: 'QB' }],
    weekly_player_salaries: [
      { slate_id: slateId, game_id: gameId, player_id: playerId },
    ],
    player_game_stats: [],
    weekly_point_distributions: [],
  };
  calls: Call[] = [];
  logs: Row[] = [];
  providerCalls: { ids: string[]; includeFinal: boolean; dryRun: boolean }[] =
    [];
  failures = new Map<string, { left: number; message: string }>();
  scoreCalls: {
    slate: string;
    league: string;
    final: boolean;
    version: number;
  }[] = [];
  revisions = new Map<
    string,
    { version: number; revision: number; final: boolean }
  >();
  response: Awaited<
    ReturnType<NonNullable<SyncProvider['statisticsForSync']>>
  > = { games: [], players: [] };
  db = createClient('https://sync-unit.invalid', 'unit-test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => this.fetch(input, init) },
  });
  deps: SyncDependencies = {
    db: this.db,
    providerId: 'espn',
    now: () => this.time,
    log: (record) => {
      this.logs.push(record);
    },
    provider: ({ dryRun }) => ({
      statistics: async () => this.response,
      statisticsForSync: async (ids, { includeFinal }) => {
        this.providerCalls.push({ ids, includeFinal, dryRun });
        return this.response;
      },
    }),
    calculateContest: async (league, slate, final) => {
      const version = Number(this.slate(slate).stats_version);
      this.scoreCalls.push({ slate, league, final, version });
      const failure = this.takeFailure('score');
      if (failure) throw new Error(failure);
      const prior = this.revisions.get(league);
      if (prior?.final && !final)
        throw new Error('Cannot replace final scores with provisional results');
      if (final && prior?.final && prior.version === version) return;
      this.revisions.set(league, {
        version,
        revision: (prior?.revision ?? 0) + 1,
        final,
      });
    },
  };

  constructor() {
    this.addSlate(slateId, gameId);
    this.response = {
      games: [this.game()],
      players: [this.player({ passingYards: 180 })],
    };
  }
  addSlate(
    id: string,
    gid: string,
    status: 'live' | 'final' | 'upcoming' = 'live',
  ) {
    this.rows.slates.push({
      id,
      status,
      lock_at: new Date(this.time - 3_600_000).toISOString(),
      scoring_rules_id: 'rules',
      stats_version: 3,
      lease_until: null,
    });
    this.rows.games.push({
      id: gid,
      slate_id: id,
      status: status === 'final' ? 'final' : 'live',
      clock: 'Q3 04:12',
      home_score: 7,
      away_score: 10,
    });
    this.rows.weekly_point_distributions.push({
      league_id: `league-${id}`,
      slate_id: id,
    });
  }
  slate(id = slateId) {
    return this.rows.slates.find((row) => row.id === id)!;
  }
  game(id = gameId, status: Game['status'] = 'live'): Game {
    return {
      id,
      status,
      home: 'ATL',
      away: 'TB',
      kickoff: '2026-09-07T19:00:00Z',
      clock: status === 'final' ? 'Final' : 'Q3 04:12',
      homeScore: 7,
      awayScore: 10,
    };
  }
  player(stats: Stats, id = gameId) {
    return {
      gameId: id,
      playerId,
      stats,
      updatedAt: new Date(this.time).toISOString(),
    };
  }
  storeStats(stats: Stats, points = 8) {
    this.rows.player_game_stats.push({
      game_id: gameId,
      player_id: playerId,
      stats,
      fantasy_points: points,
      provider_updated_at: new Date(this.time - 60_000).toISOString(),
    });
  }
  fail(
    target: string,
    left = 1,
    message = 'Bearer secret-key https://private.invalid/?token=secret payload',
  ) {
    this.failures.set(target, { left, message });
  }
  takeFailure(target: string) {
    const fail = this.failures.get(target);
    if (!fail?.left) return null;
    fail.left--;
    return fail.message;
  }
  mutations() {
    return this.calls.filter((call) => call.method !== 'GET');
  }
  ingests() {
    return this.calls.filter((call) => call.target === 'rpc/ingest_stats');
  }
  attempts() {
    return this.rows.provider_sync_attempts;
  }
  matches(row: Row, url: URL) {
    for (const [key, value] of url.searchParams) {
      if (key === 'select') continue;
      if (key === 'or') {
        const cutoff = value.match(/lease_until\.lt\.([^)]*)/)?.[1];
        assert.ok(cutoff);
        if (typeof row.lease_until === 'string' && row.lease_until >= cutoff)
          return false;
      } else if (value.startsWith('eq.') && String(row[key]) !== value.slice(3))
        return false;
      else if (value.startsWith('neq.') && String(row[key]) === value.slice(4))
        return false;
      else if (value.startsWith('lte.') && String(row[key]) > value.slice(4))
        return false;
      else if (value.startsWith('gte.') && String(row[key]) < value.slice(4))
        return false;
      else if (
        value.startsWith('in.(') &&
        !value.slice(4, -1).split(',').includes(String(row[key]))
      )
        return false;
    }
    return true;
  }
  async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(input, init);
    const url = new URL(request.url);
    assert.equal(url.origin, 'https://sync-unit.invalid');
    const target = url.pathname.replace('/rest/v1/', '');
    const body: Row =
      request.method === 'GET' ? {} : JSON.parse(await request.text());
    this.calls.push({ target, method: request.method, body, url });
    const failure = this.takeFailure(`${request.method}:${target}`);
    if (failure)
      return Response.json(
        { message: failure, code: 'TEST_FAILURE' },
        { status: 400 },
      );
    if (target.startsWith('rpc/')) {
      const slate = this.slate(String(body.slate));
      if (target === 'rpc/claim_sync') {
        const claimed =
          slate.status !== 'final' &&
          Date.parse(String(slate.lock_at)) <= this.time &&
          (!slate.lease_until ||
            (typeof slate.lease_until === 'string' &&
              Date.parse(slate.lease_until) < this.time));
        if (claimed)
          slate.lease_until = new Date(this.time + 55_000).toISOString();
        return Response.json(claimed);
      }
      if (target === 'rpc/lock_slate') slate.status = 'live';
      else if (target === 'rpc/ingest_stats') {
        for (const game of body.game_updates as Game[]) {
          Object.assign(
            this.rows.games.find((row) => row.id === game.id)!,
            {
              status: game.status,
              clock: game.clock,
              home_score: game.homeScore,
              away_score: game.awayScore,
            },
          );
        }
        for (const update of body.updates as (ReturnType<Fixture['player']> & {
          fantasyPoints: number;
        })[]) {
          const existing = this.rows.player_game_stats.find(
            (row) =>
              row.game_id === update.gameId &&
              row.player_id === update.playerId,
          );
          const row = {
            game_id: update.gameId,
            player_id: update.playerId,
            stats: update.stats,
            fantasy_points: update.fantasyPoints,
            provider_updated_at: update.updatedAt,
          };
          if (existing) Object.assign(existing, row);
          else this.rows.player_game_stats.push(row);
        }
        slate.stats_version = Number(slate.stats_version) + 1;
      } else assert.equal(target, 'rpc/lock_slate', 'Unexpected mutating RPC');
      return Response.json(null);
    }
    assert.ok(this.rows[target], `Unknown table ${target}`);
    let rows = this.rows[target].filter((row) => this.matches(row, url));
    if (request.method === 'POST') {
      const row = { id: this.rows[target].length + 1, ...body };
      this.rows[target].push(row);
      rows = [row];
    } else if (request.method === 'PATCH') {
      rows.forEach((row) => Object.assign(row, body));
    } else assert.equal(request.method, 'GET');
    return Response.json(
      request.headers.get('accept')?.includes('vnd.pgrst.object+json')
        ? (rows[0] ?? null)
        : rows,
    );
  }
}

void test('a claimed sync journals running -> succeeded, merges partial stats, and uses stored scoring rules', async () => {
  const f = new Fixture();
  f.storeStats({ passingYards: 100, passingTD: 2, interceptions: 1 }, 11);
  f.rows.fantasy_scoring_rules[0].rules = { passingTD: 6 };
  const result = await syncSlate(slateId, f.deps);
  assert.equal(result.status, 'succeeded');
  assert.equal(result.playersUpdated, 1);
  assert.equal(result.attemptRecorded, true);
  assert.deepEqual(f.rows.player_game_stats[0].stats, {
    passingYards: 180,
    passingTD: 2,
    interceptions: 1,
  });
  assert.equal(f.rows.player_game_stats[0].fantasy_points, 18.2);
  assert.equal(f.scoreCalls[0].version, 4);
  assert.equal(f.scoreCalls[0].final, false);
  const mutations = f.mutations();
  assert.equal(mutations[0].target, 'rpc/claim_sync');
  assert.equal(mutations[1].body.status, 'running');
  assert.equal(f.attempts()[0].status, 'succeeded');
  assert.equal(f.attempts()[0].players_updated, 1);
  assert.ok(f.attempts()[0].finished_at);
});

void test('competing syncs share the 55-second lease and only one fetches or ingests', async () => {
  const f = new Fixture();
  const results = await Promise.all([
    syncSlate(slateId, f.deps),
    syncSlate(slateId, f.deps),
  ]);
  assert.deepEqual(results.map((row) => row.status).sort(), [
    'skipped',
    'succeeded',
  ]);
  assert.equal(f.providerCalls.length, 1);
  assert.equal(f.ingests().length, 1);
  assert.equal(Date.parse(String(f.slate().lease_until)) - f.time, 55_000);
  assert.equal(f.attempts().length, 2);
  assert.ok(
    f
      .attempts()
      .every((attempt) => attempt.finished_at && attempt.status !== 'running'),
  );
});

void test('one slate failure is sanitized, retains prior stats, and does not skip another slate', async () => {
  const f = new Fixture();
  f.addSlate(otherSlateId, otherGameId);
  f.rows.weekly_player_salaries.push({
    slate_id: otherSlateId, game_id: otherGameId, player_id: playerId,
  });
  f.storeStats({ passingYards: 100 }, 4);
  f.deps.provider = () => ({
    statistics: async (ids) => {
      if (ids.includes(gameId))
        throw new Error(
          'Bearer TOP_SECRET https://feed.invalid/?token=abc raw payload',
        );
      return {
        games: [f.game(otherGameId)],
        players: [f.player({ passingYards: 200 }, otherGameId)],
      };
    },
  });
  const result = await syncSlates([slateId, otherSlateId], f.deps);
  assert.equal(result.status, 'partial');
  assert.equal(result.failed, 1);
  assert.equal(result.updated, 1);
  assert.equal(f.rows.player_game_stats[0].fantasy_points, 4);
  assert.deepEqual(
    f.attempts().map((row) => row.status),
    ['failed', 'succeeded'],
  );
  assert.doesNotMatch(
    JSON.stringify([result, f.logs, f.attempts()]),
    /TOP_SECRET|Bearer|feed\.invalid|raw payload/,
  );
});

void test('partial provider success ingests healthy games but does not finalize a failed summary', async () => {
  const f = new Fixture();
  f.rows.games.push({ ...f.rows.games[0], id: otherGameId });
  f.response = {
    games: [f.game(gameId, 'final'), f.game(otherGameId, 'final')],
    players: [f.player({ passingYards: 200 })],
    failedGameIds: [otherGameId],
  };
  const result = await syncSlate(slateId, f.deps);
  assert.equal(result.status, 'partial');
  assert.equal(result.gamesRequested, 2);
  assert.equal(result.gamesUpdated, 1);
  assert.equal(result.playersUpdated, 1);
  assert.equal(f.rows.games[1].status, 'live');
  assert.equal(f.slate().status, 'live');
  assert.equal(f.scoreCalls[0].final, false);
  assert.equal(f.attempts()[0].status, 'partial');
});

void test('independent slates start without waiting for another provider to finish', async () => {
  const f = new Fixture();
  f.addSlate(otherSlateId, otherGameId);
  let releaseFirst!: () => void;
  const secondStarted = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  f.deps.providerTimeoutMs = 1000;
  f.deps.provider = () => ({
    statistics: async (ids) => {
      if (ids.includes(gameId)) await secondStarted;
      else releaseFirst();
      return { games: [f.game(ids[0])], players: [] };
    },
  });
  const result = await syncSlates([slateId, otherSlateId], f.deps);
  assert.equal(result.status, 'succeeded');
  assert.equal(result.results.length, 2);
});

void test('a slate read failure still records a sanitized terminal attempt when the journal is available', async () => {
  const f = new Fixture();
  f.fail('GET:slates');
  const result = await syncSlate(slateId, f.deps);
  assert.equal(result.status, 'failed');
  assert.equal(result.attemptRecorded, true);
  assert.equal(f.attempts()[0].status, 'failed');
  assert.equal(f.attempts()[0].error_message, 'load_slate: operation failed');
  assert.equal(f.providerCalls.length, 0);
});

void test('omitted game responses are partial, while stored finals are intentionally excluded', async () => {
  const f = new Fixture();
  f.rows.games.push({ ...f.rows.games[0], id: otherGameId, status: 'final' });
  f.response = { games: [], players: [] };
  const result = await syncSlate(slateId, f.deps);
  assert.equal(result.status, 'partial');
  assert.equal(result.gamesRequested, 1);
  assert.deepEqual(f.providerCalls[0].ids, [gameId]);
  assert.equal(f.ingests().length, 0);
});

void test('failed ingest retries after lease expiry and unchanged successful input does not increment stats_version', async () => {
  const f = new Fixture();
  f.fail('POST:rpc/ingest_stats');
  const failed = await syncSlate(slateId, f.deps);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.error, 'ingest_stats: operation failed');
  const diagnostic = f.logs.find(
    (record) => record.operation === 'ingest_stats_failed',
  );
  assert.deepEqual(diagnostic, {
    operation: 'ingest_stats_failed',
    slateId,
    rpc: 'ingest_stats',
    error: {
      code: 'TEST_FAILURE',
      message:
        'Bearer [REDACTED] https://private.invalid/?token=[REDACTED] payload',
      status: 400,
    },
  });
  assert.doesNotMatch(
    JSON.stringify(diagnostic),
    /secret-key|token=secret|Authorization|unit-test-key/,
  );
  assert.equal(f.slate().stats_version, 3);
  assert.equal((await syncSlate(slateId, f.deps)).status, 'skipped');
  f.time += 56_000;
  assert.equal((await syncSlate(slateId, f.deps)).status, 'succeeded');
  assert.equal(f.slate().stats_version, 4);
  f.time += 56_000;
  f.response.players[0].updatedAt = new Date(f.time).toISOString();
  const retry = await syncSlate(slateId, f.deps);
  assert.equal(retry.playersUpdated, 0);
  assert.equal(f.slate().stats_version, 4);
});

void test('stats outside published slate pairs are skipped while valid stats are ingested and scored', async () => {
  const f = new Fixture();
  const outsidePlayerId = '33333333-3333-4333-8333-333333333334';
  f.rows.nfl_players.push({ id: outsidePlayerId, position: 'WR' });
  f.response.players.push({
    ...f.player({ receivingYards: 35 }),
    playerId: outsidePlayerId,
  });

  const result = await syncSlate(slateId, f.deps);

  assert.equal(result.status, 'succeeded');
  assert.equal(result.playersUpdated, 1);
  assert.equal(f.ingests().length, 1);
  assert.deepEqual(
    (f.ingests()[0].body.updates as Row[]).map((row) => row.playerId),
    [playerId],
  );
  assert.equal(f.scoreCalls.length, 1);
  assert.deepEqual(
    f.logs.find((record) => record.operation === 'live_stats_filtered'),
    {
      operation: 'live_stats_filtered',
      slateId,
      statsReceived: 2,
      statsAccepted: 1,
      statsSkippedOutsideSlate: 1,
      skippedOutsideSlate: [{ gameId, playerId: outsidePlayerId }],
    },
  );
});

void test('unchanged retry repairs scoring that failed after a committed ingest', async () => {
  const f = new Fixture();
  f.fail('score');
  assert.equal((await syncSlate(slateId, f.deps)).status, 'failed');
  assert.equal(f.slate().stats_version, 4);
  f.time += 56_000;
  const retry = await syncSlate(slateId, f.deps);
  assert.equal(retry.status, 'succeeded');
  assert.equal(retry.playersUpdated, 0);
  assert.equal(retry.leaguesScored, 1);
  assert.equal(f.ingests().length, 1);
  assert.equal(f.revisions.get(`league-${slateId}`)?.version, 4);
});

void test('all-final scoring finishes every league before marking the slate final', async () => {
  const f = new Fixture();
  f.rows.weekly_point_distributions.push({
    slate_id: slateId,
    league_id: 'league-2',
  });
  f.response.games = [f.game(gameId, 'final')];
  const result = await syncSlate(slateId, f.deps);
  assert.equal(result.finalized, true);
  assert.equal(f.slate().status, 'final');
  assert.equal(f.scoreCalls.length, 2);
  assert.ok(f.scoreCalls.every((call) => call.final && call.version === 4));
  assert.equal((await syncSlate(slateId, f.deps)).status, 'skipped');
  assert.equal(f.ingests().length, 1);
});

void test('a version conflict leaves the slate live, and retry finalizes without re-ingestion', async () => {
  const f = new Fixture();
  f.response.games = [f.game(gameId, 'final')];
  f.fail('score', 1, 'Snapshot changed; retry scoring');
  const failure = await syncSlate(slateId, f.deps);
  assert.match(failure.error!, /snapshot changed/);
  assert.equal(f.slate().status, 'live');
  f.time += 56_000;
  const retry = await syncSlate(slateId, f.deps);
  assert.equal(retry.finalized, true);
  assert.equal(f.providerCalls.length, 1);
  assert.equal(f.ingests().length, 1);
});

void test('expired lease and provider timeout fail before stat writes and can be retried', async () => {
  const f = new Fixture();
  f.deps.provider = () => ({
    statistics: async () => {
      f.time += 55_000;
      return f.response;
    },
  });
  assert.match((await syncSlate(slateId, f.deps)).error!, /lease: expired/);
  assert.equal(f.ingests().length, 0);
  assert.equal(f.attempts()[0].status, 'failed');
  const timed = new Fixture();
  timed.deps.providerTimeoutMs = 5;
  timed.deps.provider = () => ({ statistics: () => new Promise(() => {}) });
  assert.match(
    (await syncSlate(slateId, timed.deps)).error!,
    /provider: timeout/,
  );
  assert.equal(timed.ingests().length, 0);
  assert.ok(timed.attempts()[0].finished_at);
});

void test('diagnostic write failures do not mask scoring; terminal writes retry and outages are visible', async () => {
  const recovered = new Fixture();
  recovered.fail('POST:provider_sync_attempts');
  const result = await syncSlate(slateId, recovered.deps);
  assert.equal(result.status, 'succeeded');
  assert.equal(result.attemptRecorded, true);
  assert.equal(recovered.ingests().length, 1);
  assert.equal(recovered.attempts()[0].status, 'succeeded');
  const retry = new Fixture();
  retry.fail('PATCH:provider_sync_attempts');
  assert.equal((await syncSlate(slateId, retry.deps)).attemptRecorded, true);
  const outage = new Fixture();
  outage.fail('PATCH:provider_sync_attempts', 2);
  const partial = await syncSlate(slateId, outage.deps);
  assert.equal(partial.status, 'partial');
  assert.equal(partial.attemptRecorded, false);
  assert.equal(partial.playersUpdated, 1);
  assert.doesNotMatch(
    JSON.stringify(outage.logs),
    /secret-key|private\.invalid/,
  );
});

void test('empty slates record a terminal skipped attempt after taking the lease', async () => {
  const f = new Fixture();
  f.rows.games = [];
  const result = await syncSlate(slateId, f.deps);
  assert.equal(result.status, 'skipped');
  assert.equal(result.skippedReason, 'no_games');
  assert.equal(f.attempts()[0].status, 'skipped');
  assert.ok(f.attempts()[0].finished_at);
});

void test('operator parser requires explicit slate/reason and bounded override; writes require --apply', () => {
  const base = ['--slate', slateId, '--reason', reason];
  assert.equal(parseReconcileArgs(base).options.apply, false);
  assert.equal(parseReconcileArgs([...base, '--apply']).options.apply, true);
  for (const args of [
    [],
    ['--slate', slateId],
    ['--slate', 'bad', '--reason', reason],
    [...base, '--window-hours', '169'],
    [...base, '--window-hours', '13'],
    [...base, '--window-hours', 'NaN'],
    [...base, '--apply', '--dry-run'],
    [...base, '--slate', otherSlateId],
    [...base, '--force'],
    ['--slate', slateId, '--reason', ' \n '],
  ])
    assert.throws(() => parseReconcileArgs(args));
});

void test('operator preview reports planned changes with no lease, attempts, scoring, or other writes', async () => {
  const f = new Fixture();
  const result = await runReconciliation(
    ['--slate', slateId, '--reason', reason],
    f.deps,
  );
  assert.equal(result.dryRun, true);
  assert.equal(result.playersPlanned, 1);
  assert.equal(result.playersUpdated, 0);
  assert.equal(f.providerCalls[0].dryRun, true);
  assert.deepEqual(f.mutations(), []);
  assert.deepEqual(f.scoreCalls, []);
  assert.equal(f.slate().stats_version, 3);
});

void test('time override is explicit and bounded after lock; future and too-old slates are skipped', async () => {
  const f = new Fixture();
  f.slate().lock_at = new Date(f.time - 20 * 3_600_000).toISOString();
  assert.equal(
    (await syncSlate(slateId, f.deps)).skippedReason,
    'outside_sync_window',
  );
  const preview = await runReconciliation(
    ['--slate', slateId, '--reason', reason, '--window-hours', '24'],
    f.deps,
  );
  assert.equal(preview.playersPlanned, 1);
  f.slate().lock_at = new Date(f.time + 1).toISOString();
  assert.equal(
    (
      await runReconciliation(
        ['--slate', slateId, '--reason', reason, '--window-hours', '168'],
        f.deps,
      )
    ).skippedReason,
    'outside_sync_window',
  );
  f.slate().lock_at = new Date(f.time - 169 * 3_600_000).toISOString();
  assert.equal(
    (
      await runReconciliation(
        ['--slate', slateId, '--reason', reason, '--window-hours', '168'],
        f.deps,
      )
    ).skippedReason,
    'outside_sync_window',
  );
});

void test('applied reconciliation audits reason before ingestion and fails closed if audit is unavailable', async () => {
  const f = new Fixture();
  const args = ['--slate', slateId, '--reason', reason, '--apply'];
  assert.equal((await runReconciliation(args, f.deps)).status, 'succeeded');
  assert.equal(
    f.rows.scoring_audit[0].action,
    'slate_reconciliation_requested',
  );
  assert.equal((f.rows.scoring_audit[0].detail as Row).reason, reason);
  assert.ok(
    f.calls.findIndex((call) => call.target === 'scoring_audit') <
      f.calls.findIndex((call) => call.target === 'rpc/ingest_stats'),
  );
  const unavailable = new Fixture();
  unavailable.fail('POST:scoring_audit');
  const result = await runReconciliation(args, unavailable.deps);
  assert.equal(result.status, 'failed');
  assert.equal(unavailable.ingests().length, 0);
  assert.equal(unavailable.providerCalls.length, 0);
  assert.equal(unavailable.attempts()[0].status, 'failed');
});

void test('final correction uses a conditional lease without reopening, and identical finals keep their version', async () => {
  const f = new Fixture();
  f.slate().status = 'final';
  Object.assign(f.rows.games[0], { status: 'final', clock: 'Final' });
  f.storeStats({ passingYards: 180 }, 7.2);
  f.response.games = [f.game(gameId, 'final')];
  f.revisions.set(`league-${slateId}`, {
    version: 3,
    revision: 2,
    final: true,
  });
  const args = ['--slate', slateId, '--reason', reason, '--apply'];
  assert.equal((await runReconciliation(args, f.deps)).status, 'skipped');
  assert.equal(f.providerCalls.length, 0);
  const result = await runReconciliation([...args, '--correct-final'], f.deps);
  assert.equal(result.status, 'succeeded');
  assert.equal(result.updated, false);
  assert.equal(f.providerCalls[0].includeFinal, true);
  assert.equal(f.slate().status, 'final');
  assert.equal(f.slate().stats_version, 3);
  assert.equal(f.revisions.get(`league-${slateId}`)?.revision, 2);
  assert.equal(f.ingests().length, 0);
  assert.equal(
    f.calls.some((call) => call.target === 'rpc/claim_sync'),
    false,
  );
  const lease = f.calls.find(
    (call) => call.target === 'slates' && call.method === 'PATCH',
  )!;
  assert.equal(lease.url.searchParams.get('status'), 'eq.final');
  assert.match(
    lease.url.searchParams.get('or')!,
    /lease_until\.is\.null,lease_until\.lt\./,
  );
  assert.equal(lease.body.status, undefined);
});

void test('explicit changed final correction increments input version once and never makes provisional results', async () => {
  const f = new Fixture();
  f.slate().status = 'final';
  Object.assign(f.rows.games[0], { status: 'final', clock: 'Final' });
  f.storeStats({ passingYards: 100 }, 4);
  f.response.games = [f.game(gameId, 'final')];
  f.revisions.set(`league-${slateId}`, {
    version: 3,
    revision: 1,
    final: true,
  });
  const args = [
    '--slate',
    slateId,
    '--reason',
    reason,
    '--apply',
    '--correct-final',
  ];
  const result = await runReconciliation(args, f.deps);
  assert.equal(result.status, 'succeeded');
  assert.equal(f.slate().stats_version, 4);
  assert.equal(f.revisions.get(`league-${slateId}`)?.revision, 2);
  f.time += 56_000;
  assert.equal((await runReconciliation(args, f.deps)).status, 'succeeded');
  assert.equal(f.slate().stats_version, 4);
  assert.equal(f.ingests().length, 1);
  assert.ok(f.scoreCalls.every((call) => call.final));
});

void test('partial or regressed final correction retains all prior final input and results', async () => {
  for (const partial of [true, false]) {
    const f = new Fixture();
    f.slate().status = 'final';
    Object.assign(f.rows.games[0], { status: 'final', clock: 'Final' });
    f.storeStats({ passingYards: 100 }, 4);
    if (partial) f.response.failedGameIds = [gameId];
    const result = await runReconciliation(
      ['--slate', slateId, '--reason', reason, '--apply', '--correct-final'],
      f.deps,
    );
    assert.equal(result.status, partial ? 'partial' : 'failed');
    assert.equal(f.ingests().length, 0);
    assert.equal(f.scoreCalls.length, 0);
    assert.equal(f.rows.player_game_stats[0].fantasy_points, 4);
    assert.equal(f.slate().status, 'final');
  }
});

void test('concurrent operator final corrections exclude each other', async () => {
  const f = new Fixture();
  f.slate().status = 'final';
  Object.assign(f.rows.games[0], { status: 'final', clock: 'Final' });
  f.response.games = [f.game(gameId, 'final')];
  const args = [
    '--slate',
    slateId,
    '--reason',
    reason,
    '--apply',
    '--correct-final',
  ];
  const results = await Promise.all([
    runReconciliation(args, f.deps),
    runReconciliation(args, f.deps),
  ]);
  assert.deepEqual(results.map((row) => row.status).sort(), [
    'skipped',
    'succeeded',
  ]);
  assert.equal(f.ingests().length, 1);
});

void test('stale provider timestamp cannot bump stats_version or replace newer cumulative stats', async () => {
  const f = new Fixture();
  f.storeStats({ passingYards: 250 }, 10);
  f.response.players[0].updatedAt = new Date(f.time - 120_000).toISOString();
  const result = await syncSlate(slateId, f.deps);
  assert.equal(result.playersUpdated, 0);
  assert.equal(f.slate().stats_version, 3);
  assert.equal(f.rows.player_game_stats[0].fantasy_points, 10);
});

void test('unexpected provider game IDs fail before any score mutations', async () => {
  const f = new Fixture();
  f.response.players[0].gameId = otherGameId;
  const result = await syncSlate(slateId, f.deps);
  assert.match(result.error!, /unexpected game/);
  assert.equal(f.ingests().length, 0);
});

function espnFixture(status: Game['status'] = 'final') {
  const records: EspnFetchRecord[] = [];
  let requests = 0;
  const competitors = [
    { homeAway: 'home', score: '7', team: { id: '1', abbreviation: 'ATL' } },
    { homeAway: 'away', score: '10', team: { id: '27', abbreviation: 'TB' } },
  ];
  const final = {
    type: {
      name: 'STATUS_FINAL',
      state: 'post',
      completed: true,
      detail: 'Final',
    },
  };
  const competition = {
    id: '401772830',
    date: '2026-09-07T19:00:00Z',
    status: final,
    competitors,
  };
  const scoreboard = {
    events: [{ ...competition, competitions: [competition] }],
  };
  const summary = {
    header: { id: '401772830', competitions: [competition] },
    boxscore: {
      players: [
        {
          team: { id: '27' },
          statistics: [
            {
              name: 'passing',
              keys: ['passingYards', 'passingTouchdowns', 'interceptions'],
              athletes: [
                {
                  athlete: { id: '3052587', displayName: 'Baker Mayfield' },
                  stats: ['180', '2', '0'],
                },
              ],
            },
          ],
        },
        {
          team: { id: '1' },
          statistics: [
            {
              name: 'passing',
              keys: ['passingYards'],
              athletes: [
                {
                  athlete: { id: 'other-qb', displayName: 'Other quarterback' },
                  stats: ['210'],
                },
              ],
            },
          ],
        },
      ],
      teams: [
        { team: { id: '1' }, statistics: [] },
        { team: { id: '27' }, statistics: [] },
      ],
    },
  };
  const store: EspnProviderStore = {
    resolveGames: async () => [
      {
        gameId,
        externalId: '401772830',
        kickoff: competition.date,
        homeTeamId: 'ATL',
        awayTeamId: 'TB',
        status,
      },
    ],
    resolvePlayerIds: async () => new Map([['3052587', playerId]]),
    resolveTeamIds: async () =>
      new Map([
        ['1', 'ATL'],
        ['27', 'TB'],
      ]),
    resolveDstPlayerIds: async () => new Map(),
    recordFetch: async (record) => {
      records.push(record);
    },
  };
  const request = async (input: string | URL | Request) => {
    requests++;
    const url = new URL(input instanceof Request ? input.url : input);
    return Response.json(
      url.pathname.endsWith('scoreboard') ? scoreboard : summary,
    );
  };
  return {
    store,
    request,
    records,
    summary,
    scoreboard,
    requests: () => requests,
  };
}

void test('real ESPN parser only re-fetches stored finals with the explicit sync option', async () => {
  const fixture = espnFixture();
  const provider = new EspnProvider(fixture.store, fixture.request);
  assert.deepEqual(await provider.statistics([gameId]), {
    games: [],
    players: [],
  });
  assert.equal(fixture.requests(), 0);
  const corrected = await provider.statisticsForSync([gameId], {
    includeFinal: true,
  });
  assert.equal(fixture.requests(), 2);
  assert.equal(corrected.games[0].status, 'final');
  assert.equal(corrected.players[0].stats.passingTD, 2);
  assert.equal(fixture.records.length, 2);
});

void test('ESPN summary timeout retries, reports partial diagnostics even with a live scoreboard fallback', async () => {
  const fixture = espnFixture('live');
  fixture.scoreboard.events[0].status = {
    type: {
      name: 'STATUS_IN_PROGRESS',
      state: 'in',
      completed: false,
      detail: 'Q3 04:12',
    },
  };
  fixture.scoreboard.events[0].competitions[0].status =
    fixture.scoreboard.events[0].status;
  let summaryRequests = 0;
  const provider = new EspnProvider(fixture.store, async (input) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.pathname.endsWith('/scoreboard'))
      return Response.json(fixture.scoreboard);
    summaryRequests++;
    throw new DOMException('Bearer never-log-me', 'TimeoutError');
  });
  const result = await provider.statisticsForSync([gameId]);
  assert.equal(summaryRequests, 2);
  assert.deepEqual(result.failedGameIds, [gameId]);
  assert.equal(result.games[0].status, 'live');
  assert.equal(result.players.length, 0);
  assert.doesNotMatch(JSON.stringify(fixture.records), /never-log-me/);
});

void test('ESPN final summaries missing a team boxscore or regressing to live cannot correct finals', async () => {
  for (const missingBoxscore of [true, false]) {
    const fixture = espnFixture();
    if (missingBoxscore) fixture.summary.boxscore.players.pop();
    else
      fixture.summary.header.competitions[0].status = {
        type: {
          name: 'STATUS_IN_PROGRESS',
          state: 'in',
          completed: false,
          detail: 'Q3 04:12',
        },
      };
    const provider = new EspnProvider(fixture.store, fixture.request);
    const result = await provider.statisticsForSync([gameId], {
      includeFinal: true,
    });
    assert.deepEqual(result.failedGameIds, [gameId]);
    assert.deepEqual(result.games, []);
    assert.deepEqual(result.players, []);
  }
});

void test('real ESPN final fixture flows through correction merge and versioned scoring', async () => {
  const f = new Fixture();
  const fixture = espnFixture();
  f.slate().status = 'final';
  Object.assign(f.rows.games[0], { status: 'final', clock: 'Final' });
  f.storeStats({ passingYards: 100, rushingYards: 20 }, 6);
  f.deps.provider = ({ dryRun }) =>
    new EspnProvider(
      dryRun
        ? { ...fixture.store, recordFetch: async () => {} }
        : fixture.store,
      fixture.request,
    );
  const args = ['--slate', slateId, '--reason', reason, '--correct-final'];
  assert.equal((await runReconciliation(args, f.deps)).playersPlanned, 1);
  assert.equal(fixture.records.length, 0);
  assert.deepEqual(f.mutations(), []);
  assert.equal(
    (await runReconciliation([...args, '--apply'], f.deps)).status,
    'succeeded',
  );
  assert.deepEqual(f.rows.player_game_stats[0].stats, {
    passingYards: 180,
    rushingYards: 20,
    passingTD: 2,
    interceptions: 0,
  });
  assert.equal(f.rows.player_game_stats[0].fantasy_points, 17.2);
  assert.equal(f.scoreCalls[0].final, true);
});

void test('cron requires its configured bearer secret before creating dependencies; CLI help is safe', () => {
  const script = `
    const { GET } = await import('./app/api/cron/sync/route.ts');
    globalThis.fetch = () => { throw new Error('Network is forbidden'); };
    process.env.CRON_SECRET = 'unit-secret';
    for (const authorization of ['', 'Bearer wrong', 'unit-secret']) {
      const response = await GET(new Request('http://localhost/api/cron/sync', { headers: { authorization } }));
      if (response.status !== 401) throw new Error('Unauthenticated cron accepted');
    }
    delete process.env.CRON_SECRET;
    if ((await GET(new Request('http://localhost/api/cron/sync', { headers: { authorization: 'Bearer unit-secret' } }))).status !== 401) throw new Error('Unconfigured cron accepted');
  `;
  const result = spawnSync(
    process.execPath,
    [
      '--conditions=react-server',
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      script,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  const help = spawnSync(
    process.execPath,
    ['--import', 'tsx', 'scripts/reconcile-slate.ts', '--help'],
    { encoding: 'utf8' },
  );
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Dry run is the default/);
});

void test('runtime dependency wiring disables ESPN fetch-audit writes during operator preview', () => {
  const fixture = espnFixture();
  const script = `
    import assert from 'node:assert/strict';
    import { createSyncDependencies, syncSlate } from './lib/server/sync-service.ts';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://sync-unit.invalid';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'unit-test-key';
    process.env.SPORTS_DATA_PROVIDER = 'espn';
    const scoreboard = ${JSON.stringify(fixture.scoreboard)};
    const summary = ${JSON.stringify(fixture.summary)};
    let writes = 0;
    let reads = 0;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      if (request.method !== 'GET') { writes++; throw new Error('Unexpected write'); }
      reads++;
      if (url.origin === 'https://site.api.espn.com')
        return Response.json(url.pathname.endsWith('scoreboard') ? scoreboard : summary);
      assert.equal(url.origin, 'https://sync-unit.invalid');
      const table = url.pathname.replace('/rest/v1/', '');
      const rows = {
        slates: [{ id: '${slateId}', status: 'final', lock_at: new Date(Date.now() - 3600000).toISOString(), scoring_rules_id: 'rules', stats_version: 3 }],
        games: [{ id: '${gameId}', provider: 'espn', provider_id: '401772830', kickoff: '2026-09-07T19:00:00Z', home_team: 'ATL', away_team: 'TB', status: 'final', clock: 'Final', home_score: 7, away_score: 10 }],
        provider_teams: [{ external_id: '1', team_id: 'ATL' }, { external_id: '27', team_id: 'TB' }],
        provider_players: (url.searchParams.get('external_id') ?? '').includes(':dst') ? [] : [{ external_id: '3052587', player_id: '${playerId}' }],
        fantasy_scoring_rules: [{ rules: {} }],
        nfl_players: [{ id: '${playerId}', position: 'QB' }],
        weekly_player_salaries: [{ slate_id: '${slateId}', game_id: '${gameId}', player_id: '${playerId}' }],
        player_game_stats: [],
      }[table];
      assert.ok(rows, table);
      return Response.json(request.headers.get('accept')?.includes('vnd.pgrst.object+json') ? rows[0] : rows);
    };
    const result = await syncSlate('${slateId}', await createSyncDependencies(), { mode: 'reconcile', reason: 'Preview final correction', correctFinal: true });
    assert.equal(result.status, 'succeeded');
    assert.equal(result.dryRun, true);
    assert.equal(result.playersPlanned, 1);
    assert.equal(writes, 0);
    assert.ok(reads > 0);
  `;
  const result = spawnSync(
    process.execPath,
    [
      '--conditions=react-server',
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      script,
    ],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
});

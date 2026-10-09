import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { GameCenterReadError } from '../lib/server/game-center';
import {
  gameCenterReturnHref,
  isCanonicalId,
} from '../lib/features/game-center/game-center-navigation';

const gameId = '11111111-1111-4111-8111-111111111111';
const playerId = '22222222-2222-4222-8222-222222222222';
const leagueId = '33333333-3333-4333-8333-333333333333';

function evaluate(path: string, imports: Record<string, unknown>) {
  const component = {
    exports: {} as Record<string, (...args: unknown[]) => unknown>,
  };
  const compiled = ts.transpileModule(readFileSync(path, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  runInNewContext(compiled, {
    Error,
    exports: component.exports,
    module: component,
    require(name: string) {
      assert.ok(name in imports, `Unexpected dependency: ${name}`);
      return imports[name];
    },
  });
  return component.exports;
}

function endpoint(options: { authError?: Error; readError?: Error } = {}) {
  const calls: string[] = [];
  const userDb = {},
    adminDb = {};
  const response = {
    game: { scheduleGameId: gameId, status: 'final' },
    situation: null,
  };
  const exports = evaluate('app/api/games/[scheduleGameId]/route.ts', {
    '@/lib/supabase/server': {
      async requireUser() {
        calls.push('auth');
        if (options.authError) throw options.authError;
        return { db: userDb, user: { id: playerId } };
      },
      adminClient() {
        calls.push('admin');
        return adminDb;
      },
    },
    '@/lib/server/http': {
      json(value: unknown, status = 200) {
        return Response.json(value, {
          status,
          headers: { 'Cache-Control': 'no-store' },
        });
      },
    },
    '@/lib/server/game-center': {
      GameCenterReadError,
      async loadGameCenter(user: unknown, admin: unknown, id: string) {
        calls.push('read');
        assert.equal(user, userDb);
        assert.equal(admin, adminDb);
        if (options.readError) throw options.readError;
        assert.equal(id, gameId);
        return response;
      },
    },
    '@/lib/features/game-center/game-center-navigation': { isCanonicalId },
  });
  return {
    calls,
    response,
    get: (id = gameId) =>
      exports.GET(new Request(`https://podium.example/api/games/${id}`), {
        params: Promise.resolve({ scheduleGameId: id }),
      }) as Promise<Response>,
  };
}

void test('game endpoint authenticates before privileged reads and returns canonical no-store JSON', async () => {
  const f = endpoint();
  const response = await f.get();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), f.response);
  assert.deepEqual(f.calls, ['auth', 'admin', 'read']);
});

void test('game endpoint denies unsigned access before admin initialization or provider reads', async () => {
  const f = endpoint({ authError: new Error('Sign in to continue') });
  const response = await f.get();
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'Sign in to continue' });
  assert.deepEqual(f.calls, ['auth']);
});

void test('invalid game endpoint identity is rejected before privileged initialization', async () => {
  const f = endpoint();
  const response = await f.get('401772830');
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: 'Invalid NFL game identity.',
  });
  assert.deepEqual(f.calls, ['auth']);
});

void test('game endpoint preserves handled 404/503 and sanitizes unexpected auth/read failures', async () => {
  for (const status of [404, 503] as const) {
    const f = endpoint({
      readError: new GameCenterReadError('Game not found', status),
    });
    const response = await f.get();
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error: 'Game not found' });
  }
  for (const options of [
    { authError: new Error('PRIVATE token/key/configuration') },
    { readError: new Error('PRIVATE provider/database response') },
  ]) {
    const f = endpoint(options);
    const response = await f.get();
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      error: 'Unable to load this NFL game. Please try again.',
    });
    if ('authError' in options) assert.deepEqual(f.calls, ['auth']);
  }
});

function page(
  options: {
    authError?: Error;
    exists?: boolean;
    databaseError?: boolean;
  } = {},
) {
  const calls: unknown[] = [];
  const component = (props: unknown) => ({ type: 'game-center', props });
  const exports = evaluate('app/games/[scheduleGameId]/page.tsx', {
    'next/navigation': {
      notFound() {
        throw new Error('NOT_FOUND');
      },
      redirect(href: string) {
        calls.push(['redirect', href]);
        throw new Error('REDIRECT');
      },
    },
    'react/jsx-runtime': {
      jsx(type: unknown, props: unknown) {
        return { type, props };
      },
    },
    '@/components/game-center/game-center-client': {
      GameCenterClient: component,
    },
    '@/lib/supabase/server': {
      async requireUser() {
        calls.push('auth');
        if (options.authError) throw options.authError;
        const query = {
          select(columns: string) {
            calls.push(['select', columns]);
            return query;
          },
          eq(column: string, value: unknown) {
            calls.push(['eq', column, value]);
            return query;
          },
          async maybeSingle() {
            return {
              data: options.exists === false ? null : { id: gameId },
              error: options.databaseError
                ? { message: 'PRIVATE schema/provider' }
                : null,
            };
          },
        };
        return {
          db: {
            from(table: string) {
              calls.push(['from', table]);
              return query;
            },
          },
        };
      },
    },
    '@/lib/features/game-center/game-center-navigation': {
      isCanonicalId,
      gameCenterReturnHref,
    },
  });
  return {
    calls,
    render: (
      id = gameId,
      query: {
        player?: string;
        league?: string;
        mode?: string;
        slate?: string;
      } = {},
    ) =>
      exports.default({
        params: Promise.resolve({ scheduleGameId: id }),
        searchParams: Promise.resolve(query),
      }) as Promise<{ type: unknown; props: Record<string, unknown> }>,
  };
}

void test('durable game page requires canonical schedule identity and authenticated access', async () => {
  const invalid = page();
  await assert.rejects(invalid.render('401772830'), /NOT_FOUND/);
  assert.equal(invalid.calls.length, 0);
  const signedOut = page({ authError: new Error('Sign in to continue') });
  await assert.rejects(signedOut.render(), /REDIRECT/);
  assert.deepEqual(signedOut.calls, ['auth', ['redirect', '/auth']]);
  const missing = page({ exists: false });
  await assert.rejects(missing.render(), /NOT_FOUND/);
  const broken = page({ databaseError: true });
  await assert.rejects(
    broken.render(),
    (error: unknown) =>
      error instanceof Error &&
      error.message === 'Unable to look up this NFL game.',
  );
});

void test('game page preserves safe optional canonical player and league context only', async () => {
  const f = page();
  const output = await f.render(gameId, { player: playerId, league: leagueId });
  assert.deepEqual(JSON.parse(JSON.stringify(output.props)), {
    scheduleGameId: gameId,
    playerId,
    returnHref: `/leagues/${leagueId}?view=live`,
  });
  assert.deepEqual(f.calls, [
    'auth',
    ['from', 'nfl_schedule_games'],
    ['select', 'id'],
    ['eq', 'id', gameId],
  ]);
  const unsafe = await page().render(gameId, {
    player: 'PRIVATE provider ID',
    league: 'https://evil.example/',
  });
  assert.equal(unsafe.props.playerId, null);
  assert.equal(unsafe.props.returnHref, '/leagues');
  const slate = '44000000-0000-4000-8000-000000000004';
  const historical = await page().render(gameId, {
    league: leagueId,
    mode: 'finished',
    slate,
  });
  assert.equal(
    historical.props.returnHref,
    `/leagues/${leagueId}?view=live&mode=finished&slate=${slate}`,
  );
});

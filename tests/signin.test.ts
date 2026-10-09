import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { checkSigninResponse } from '../lib/client/signin-response';

// Evaluate the actual handler/helper with local substitutes. No Supabase calls,
// real environment variables, credentials, cookies or hosted writes are used.
function evaluate(
  path: string,
  dependencies: Record<string, unknown>,
  env = {},
) {
  const source = readFileSync(new URL(path, import.meta.url), 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const exports: Record<string, unknown> = {};
  const logs: unknown[][] = [];
  runInNewContext(output, {
    exports,
    require: (name: string) => {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
      return dependencies[name];
    },
    URL,
    process: { env },
    console: { error: (...args: unknown[]) => logs.push(args) },
  });
  return { exports, logs };
}

function route(userClient: (response: Response) => Promise<unknown>) {
  const result = evaluate('../app/api/auth/signin/route.ts', {
    '@/lib/supabase/server': { userClient },
    'next/server': {
      NextResponse: {
        json: (body: unknown, init?: ResponseInit) => Response.json(body, init),
      },
    },
  });
  return {
    post: result.exports.POST as (request: Request) => Promise<Response>,
    logs: result.logs,
  };
}
function request(
  body: unknown = {
    email: 'local@example.test',
    password: 'test-only-password',
  },
  origin = 'https://preview.example.test',
) {
  return new Request('https://preview.example.test/api/auth/signin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', origin },
    body: JSON.stringify(body),
  });
}

void test('success preserves the response carrying session cookies and password inputs', async () => {
  let cookieResponse: Response | undefined;
  const f = route(async (response) => {
    cookieResponse = response;
    response.headers.append('set-cookie', 'local-session=test; HttpOnly');
    return {
      auth: {
        signInWithPassword: async (input: unknown) => {
          assert.deepEqual(JSON.parse(JSON.stringify(input)), {
            email: 'local@example.test',
            password: 'test-only-password',
          });
          return { error: null };
        },
      },
    };
  });
  const response = await f.post(request());
  assert.equal(response, cookieResponse);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.ok(response.headers.get('set-cookie'));
  assert.equal(f.logs.length, 0);
});

void test('wrong credentials retain the handled 401 JSON contract', async () => {
  const f = route(async () => ({
    auth: {
      signInWithPassword: async () => ({
        error: { message: 'Invalid login credentials' },
      }),
    },
  }));
  const response = await f.post(request());
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {
    error: 'Invalid login credentials',
  });
});

for (const stage of ['initialization', 'password sign-in']) {
  void test(`${stage} exceptions return safe JSON without leaking internal details`, async () => {
    const fail = () => {
      throw new Error('PRIVATE provider/configuration detail');
    };
    const f = route(
      stage === 'initialization'
        ? async () => fail()
        : async () => ({ auth: { signInWithPassword: fail } }),
    );
    const response = await f.post(request());
    assert.equal(response.status, 500);
    assert.match(
      response.headers.get('content-type') ?? '',
      /application\/json/,
    );
    const body = await response.text();
    assert.match(body, /temporarily unavailable/);
    assert.doesNotMatch(
      body + JSON.stringify(f.logs),
      /PRIVATE|test-only-password|local@example/,
    );
    assert.match(JSON.stringify(f.logs), /hasSupabasePublishableKey/);
  });
}

void test('malformed/null JSON and wrong-origin requests remain handled before auth', async () => {
  const f = route(async () => {
    assert.fail('Authentication must not run');
  });
  for (const body of [null, [], {}, { email: 12, password: 'test' }]) {
    assert.equal((await f.post(request(body))).status, 400);
  }
  assert.equal(
    (await f.post(new Request(request().url, { method: 'POST', body: '{' })))
      .status,
    400,
  );
  assert.equal(
    (await f.post(request({}, 'https://other.example.test'))).status,
    403,
  );
});

void test('missing required auth variables reproduce the actual server-helper failure locally', async () => {
  for (const env of [
    {},
    { NEXT_PUBLIC_SUPABASE_URL: 'https://local.example.test' },
    { NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'test-only-key' },
  ]) {
    const helper = evaluate(
      '../lib/supabase/server.ts',
      {
        'server-only': {},
        '@supabase/ssr': {
          createServerClient: () =>
            assert.fail('Missing configuration must stop initialization'),
        },
        '@supabase/supabase-js': {},
        'next/headers': { cookies: async () => ({ getAll: () => [] }) },
      },
      env,
    );
    const userClient = helper.exports.userClient as () => Promise<unknown>;
    await assert.rejects(userClient(), /Supabase is not configured/);
    const response = await route(userClient).post(request());
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      error: 'Sign-in is temporarily unavailable. Please try again shortly.',
    });
  }
});

void test('client accepts acknowledged JSON success and preserves handled credential errors', async () => {
  await checkSigninResponse(Response.json({ ok: true }));
  await assert.rejects(
    checkSigninResponse(
      Response.json({ error: 'Invalid login credentials' }, { status: 401 }),
    ),
    /Invalid login credentials/,
  );
});

for (const [label, response] of [
  ['empty 500', new Response(null, { status: 500 })],
  [
    'HTML 500',
    new Response('<h1>Internal error</h1>', {
      status: 500,
      headers: { 'Content-Type': 'text/html' },
    }),
  ],
  [
    'empty JSON 500',
    new Response('', {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    }),
  ],
  [
    'malformed JSON 500',
    new Response('{', {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    }),
  ],
  ['204', new Response(null, { status: 204 })],
  [
    'unexpected content type',
    new Response('not-json', {
      status: 401,
      headers: { 'Content-Type': 'text/plain' },
    }),
  ],
  ['invalid JSON shape', Response.json(null, { status: 500 })],
  ['unacknowledged success', Response.json({})],
] as const) {
  void test(`client shows a useful fallback for ${label}`, async () => {
    await assert.rejects(
      checkSigninResponse(response),
      /Sign-in is temporarily unavailable|Unable to sign in/,
    );
  });
}

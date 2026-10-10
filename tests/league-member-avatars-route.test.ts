import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { z } from 'zod';
import { resolveLeagueLandingSlate } from '../lib/features/leagues/period-selection';
import {
  signMemberAvatars,
  MEMBER_AVATAR_TTL,
} from '../lib/server/member-avatars';

function harness(viewer: string) {
  const signed: string[][] = [];
  let privilegedReads = 0;
  const id = '00000000-0000-4000-8000-000000000001';
  const data: Record<string, unknown> = {
    leagues: { id, current_season: 2026 },
    league_members: [
      {
        user_id: 'a',
        role: 'member',
        profiles: { display_name: 'Alpha', avatar_url: 'a/avatar.png' },
      },
      {
        user_id: 'b',
        role: 'member',
        profiles: [{ display_name: 'Beta', avatar_url: 'b/avatar.webp' }],
      },
    ],
    weekly_results: [],
    slates: [
      {
        id: 'slate',
        week: 4,
        status: 'upcoming',
        lock_at: '2099-10-18T17:00:00Z',
      },
    ],
    lineups: [{ user_id: 'a', submitted_at: '2099-10-18T16:00:00Z' }],
  };
  const db = {
    from(table: string) {
      const chain = {
        select: () => chain,
        eq: (column: string, value: string) => {
          if (column === 'league_id') assert.equal(value, id);
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        single: async () => ({ data: data[table], error: null }),
        // oxlint-disable-next-line unicorn/no-thenable -- Match Supabase's intentional awaitable query builder.
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({ data: data[table], error: null }).then(resolve),
      };
      return chain;
    },
  };
  const admin = {
    from: (table: string) => {
      privilegedReads++;
      return db.from(table);
    },
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => {
          signed.push(paths);
          return {
            data: paths.map((path) => ({
              path,
              signedUrl: `https://storage.example/${path}`,
            })),
            error: null,
          };
        },
      }),
    },
  };
  const loaded = {
    exports: {} as { GET: (request: Request) => Promise<Response> },
  };
  runInNewContext(
    ts.transpileModule(
      readFileSync(
        new URL('../app/api/league/route.ts', import.meta.url),
        'utf8',
      ),
      {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
      },
    ).outputText,
    {
      module: loaded,
      exports: loaded.exports,
      URL,
      Date,
      require: (name: string) => {
        if (name === 'zod') return { z };
        if (name.endsWith('supabase/server'))
          return {
            requireUser: async () => ({ db, user: { id: viewer } }),
            adminClient: () => admin,
          };
        if (name.endsWith('server/member-avatars'))
          return { signMemberAvatars, MEMBER_AVATAR_TTL };
        if (name.endsWith('server/http'))
          return {
            json: (body: unknown) => Response.json(body),
            failure: () => Response.json({ error: 'Denied' }, { status: 403 }),
          };
        if (name.endsWith('period-selection'))
          return { resolveLeagueLandingSlate };
        throw Error(`Unexpected route dependency ${name}`);
      },
    },
  );
  return {
    request: () =>
      loaded.exports.GET(
        new Request(`https://podium.example/api/league?id=${id}`),
      ),
    signed,
    reads: () => privilegedReads,
  };
}

void test('authorized league response resolves both join shapes in one batch; no avatar data is stored', async () => {
  const h = harness('a');
  const response = await h.request();
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.deepEqual(h.signed, [['a/avatar.png', 'b/avatar.webp']]);
  assert.match(body.members[0].avatarSrc, /cacheNonce=/);
  assert.equal(body.members[1].profiles.display_name, 'Beta');
  assert.equal(body.members[0].profiles.avatar_url, 'a/avatar.png');
  assert.ok(body.avatarsExpireAt > Date.now());
  assert.equal(h.reads(), 1); // Existing league-level boolean submission read.
});

void test('nonmember cannot trigger privileged signing or submission reads', async () => {
  const h = harness('outsider');
  assert.equal((await h.request()).status, 403);
  assert.equal(h.signed.length, 0);
  assert.equal(h.reads(), 0);
});

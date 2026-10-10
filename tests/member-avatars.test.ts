import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import { signMemberAvatars } from '../lib/server/member-avatars';
import { avatarHarness } from './support/member-avatar-harness';

void test('one batch signs only canonical paths from the authorized league set; errors fall back', async () => {
  const calls: unknown[][] = [];
  const storage = {
    from(bucket: string) {
      assert.equal(bucket, 'avatars');
      return {
        async createSignedUrls(paths: string[], ttl: number) {
          calls.push([paths, ttl]);
          return {
            data: paths.map((path) => ({
              path,
              signedUrl: `https://storage.example/${path}?token=test`,
              error: path.startsWith('b/') ? 'missing' : null,
            })),
            error: null,
          };
        },
      };
    },
  } as unknown as SupabaseClient['storage'];
  const result = await signMemberAvatars(storage, [
    { user_id: 'a', profiles: { avatar_url: 'a/avatar.png' } },
    { user_id: 'a', profiles: { avatar_url: 'a/avatar.png' } },
    { user_id: 'b', profiles: { avatar_url: 'b/avatar.jpg' } },
    { user_id: 'c', profiles: { avatar_url: 'a/avatar.png' } },
    { user_id: 'd', profiles: { avatar_url: 'https://foreign/image.png' } },
    { user_id: 'e', profiles: null },
  ]);
  assert.deepEqual(calls, [[['a/avatar.png', 'b/avatar.jpg'], 3600]]);
  assert.equal(result.size, 1);
  assert.match(result.get('a/avatar.png')!, /cacheNonce=/);
  assert.equal(result.get('a/avatar.png'), result.get('a/avatar.png'));
  calls.length = 0;
  assert.equal((await signMemberAvatars(storage, [])).size, 0);
  assert.equal(calls.length, 0);
});

void test('signing failure does not block league rendering', async () => {
  const storage = {
    from: () => ({
      createSignedUrls: async () => {
        throw Error('unavailable');
      },
    }),
  } as unknown as SupabaseClient['storage'];
  assert.equal(
    (
      await signMemberAvatars(storage, [
        { user_id: 'a', profiles: { avatar_url: 'a/avatar.webp' } },
      ])
    ).size,
    0,
  );
});

void test('photo is decorative, cropped; missing/broken images fall back and a fresh URL retries', () => {
  const render = avatarHarness();
  const props = { name: 'Steve Halfen', src: 'https://storage.example/first' };
  const tree = render(props);
  assert.equal(tree.props['aria-hidden'], 'true');
  const photo = tree.props.children;
  assert.ok(typeof photo !== 'string');
  assert.equal(photo.type, 'img');
  assert.equal(photo.props.alt, '');
  photo.props.onError();
  assert.equal(render(props).props.children, 'SH');
  assert.equal(render({ ...props, src: null }).props.children, 'SH');
  const replacement = render({
    ...props,
    src: 'https://storage.example/second',
  }).props.children;
  assert.ok(typeof replacement !== 'string');
  assert.equal(replacement.type, 'img');
  assert.match(
    readFileSync(
      new URL('../components/league/member-avatar.module.css', import.meta.url),
      'utf8',
    ),
    /object-fit: cover/,
  );
});

void test('privileged signing follows explicit membership authorization and is reused by the shell', () => {
  const route = readFileSync(
    new URL('../app/api/league/route.ts', import.meta.url),
    'utf8',
  );
  assert.ok(
    route.indexOf('if (!leagueMembers.some') <
      route.indexOf('signMemberAvatars(adminClient'),
  );
  assert.match(route, /member.user_id === user.id/);
  const client = readFileSync(
    new URL('../components/connected-league.tsx', import.meta.url),
    'utf8',
  );
  assert.match(client, /avatarsExpireAt - Date.now\(\) - 300_000/);
  assert.doesNotMatch(
    readFileSync(
      new URL('../components/league/member-avatar.tsx', import.meta.url),
      'utf8',
    ),
    /fetch\(|createSignedUrl|browserClient/,
  );
});

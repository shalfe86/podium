import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveMotionStub } from './support/motion-stubs';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AVATAR_MAX_BYTES,
  loadProfileSettings,
  loadProfileAvatar,
  isOwnAvatarPath,
  saveProfileSettings,
  validateAvatar,
} from '../lib/features/profile/profile-settings';
import { testDatabase } from './helpers/database';

const userId = '11111111-1111-4111-8111-111111111111';
const otherId = '22222222-2222-4222-8222-222222222222';
const png = (size = 12) =>
  new File(
    [
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      new Uint8Array(Math.max(0, size - 8)),
    ],
    'photo.png',
    { type: 'image/png' },
  );

function client(
  options: {
    existing?: boolean;
    signedIn?: boolean;
    uploadError?: boolean;
    writeError?: boolean;
    signError?: boolean;
    uploadThrows?: boolean;
    storedPath?: string;
  } = {},
) {
  const calls: { operation: string; value?: unknown }[] = [];
  const existing = options.existing !== false;
  let changes: unknown;
  const result = () => ({
    data: options.writeError ? null : { id: userId },
    error: options.writeError ? { message: 'PRIVATE database detail' } : null,
  });
  const mutation = {
    eq: (column: string, value: string) => {
      calls.push({ operation: 'write scope', value: { column, value } });
      return mutation;
    },
    select: () => ({ single: async () => result() }),
  };
  const db = {
    auth: {
      getUser: async () => ({
        data: {
          user:
            options.signedIn === false
              ? null
              : {
                  id: userId,
                  email: 'member@example.test',
                  user_metadata: { display_name: 'Member' },
                },
        },
        error: null,
      }),
    },
    from: (table: string) => {
      assert.equal(table, 'profiles');
      return {
        select: () => ({
          eq: (column: string, value: string) => {
            assert.equal(column, 'id');
            assert.equal(value, userId);
            return {
              maybeSingle: async () => ({
                data: existing
                  ? {
                      id: userId,
                      display_name: 'League member',
                      avatar_url: options.storedPath,
                    }
                  : null,
                error: null,
              }),
            };
          },
        }),
        update: (value: unknown) => {
          changes = value;
          calls.push({ operation: 'update', value });
          return mutation;
        },
        insert: (value: unknown) => {
          changes = value;
          calls.push({ operation: 'insert', value });
          return mutation;
        },
      };
    },
    storage: {
      from: (bucket: string) => {
        assert.equal(bucket, 'avatars');
        return {
          upload: async (path: string, file: File, settings: unknown) => {
            calls.push({
              operation: 'upload',
              value: { path, file, settings },
            });
            if (options.uploadThrows) throw new Error('PRIVATE network detail');
            return {
              error: options.uploadError
                ? { message: 'PRIVATE storage detail' }
                : null,
            };
          },
          createSignedUrl: async (path: string, duration: number) => {
            calls.push({ operation: 'sign', value: { path, duration } });
            return {
              data: options.signError
                ? null
                : {
                    signedUrl:
                      'https://storage.example.test/authorized-photo?token=opaque',
                  },
              error: options.signError
                ? { message: 'PRIVATE signing detail' }
                : null,
            };
          },
        };
      },
    },
  };
  return { db: db as unknown as SupabaseClient, calls, changes: () => changes };
}

void test('avatars accept PNG/JPEG/WebP signatures and up to 3 MiB, rejecting spoofed/empty/oversized files', async () => {
  assert.equal(await validateAvatar(png(AVATAR_MAX_BYTES)), 'png');
  assert.equal(
    await validateAvatar(
      new File([new Uint8Array([255, 216, 255])], 'photo.jpeg', {
        type: 'image/jpeg',
      }),
    ),
    'jpg',
  );
  assert.equal(
    await validateAvatar(
      new File(['RIFF0000WEBP'], 'photo.webp', { type: 'image/webp' }),
    ),
    'webp',
  );
  for (const file of [
    png(AVATAR_MAX_BYTES + 1),
    new File([], 'empty.png', { type: 'image/png' }),
    new File(['not an image'], 'fake.png', { type: 'image/png' }),
    new File(['<svg/>'], 'photo.svg', { type: 'image/svg+xml' }),
  ])
    await assert.rejects(validateAvatar(file), /PNG, JPEG, or WebP/);
});

void test('upload uses own folder, then updates only granted profile fields and signs the persisted photo', async () => {
  const f = client();
  const file = png();
  const result = await saveProfileSettings(f.db, 'League member', file);
  assert.match(result.avatarPath ?? '', new RegExp(`^${userId}/avatar\\.png$`));
  assert.equal(new URL(result.avatarUrl!).pathname, '/authorized-photo');
  assert.equal(new URL(result.avatarUrl!).searchParams.get('token'), 'opaque');
  assert.ok(new URL(result.avatarUrl!).searchParams.get('cacheNonce'));
  assert.deepEqual(
    f.calls.map((call) => call.operation),
    ['upload', 'update', 'write scope', 'sign'],
  );
  const upload = f.calls[0].value as { file: File; settings: unknown };
  assert.equal(upload.file, file);
  assert.deepEqual(upload.settings, {
    contentType: 'image/png',
    cacheControl: '0',
    upsert: true,
  });
  const changes = f.changes() as Record<string, unknown>;
  assert.equal(changes.avatar_url, result.avatarPath);
  assert.equal(
    'id' in changes,
    false,
    'Existing profiles must not UPDATE the protected id column',
  );
});

void test('new profiles insert the authenticated id; a name-only save preserves the stored avatar', async () => {
  const fresh = client({ existing: false });
  await saveProfileSettings(fresh.db, 'New member', null);
  assert.equal((fresh.changes() as { id: string }).id, userId);
  assert.deepEqual(
    fresh.calls.map((call) => call.operation),
    ['insert'],
  );
  const existing = client({ storedPath: `${userId}/avatar.png` });
  await saveProfileSettings(existing.db, 'Updated name', null);
  assert.equal('avatar_url' in (existing.changes() as object), false);
  assert.equal(
    existing.calls.some((call) => call.operation === 'upload'),
    false,
  );
});

void test('upload failure does not persist; failed profile writes do not acknowledge/sign the pending photo', async () => {
  const upload = client({ uploadError: true });
  await assert.rejects(
    saveProfileSettings(upload.db, 'Member', png()),
    /Photo upload failed/,
  );
  assert.deepEqual(
    upload.calls.map((call) => call.operation),
    ['upload'],
  );
  const write = client({ writeError: true });
  await assert.rejects(
    saveProfileSettings(write.db, 'Member', png()),
    /changes are still here/,
  );
  assert.equal(
    write.calls.some((call) => call.operation === 'sign'),
    false,
  );
  const anonymous = client({ signedIn: false });
  await assert.rejects(
    saveProfileSettings(anonymous.db, 'Member', png()),
    /Sign in/,
  );
  assert.equal(anonymous.calls.length, 0);
});

void test('profile loading signs only an own-folder canonical reference', async () => {
  const own = client({ storedPath: `${userId}/avatar.png` });
  assert.equal(
    new URL((await loadProfileSettings(own.db)).avatar).pathname,
    '/authorized-photo',
  );
  const other = client({ storedPath: `${otherId}/avatar.png` });
  assert.equal((await loadProfileSettings(other.db)).avatar, '');
  assert.equal(other.calls.length, 0);
});

void test('replacement upserts a bounded own-format path and fresh reads bypass the prior image', async () => {
  const f = client({ storedPath: `${userId}/avatar.png` });
  const first = await saveProfileSettings(f.db, 'Member', png());
  const second = await saveProfileSettings(f.db, 'Member', png());
  assert.equal(first.avatarPath, `${userId}/avatar.png`);
  assert.equal(second.avatarPath, first.avatarPath);
  assert.notEqual(first.avatarUrl, second.avatarUrl);
  assert.equal(
    (f.changes() as { avatar_url: string }).avatar_url,
    first.avatarPath,
  );
  for (const call of f.calls.filter((c) => c.operation === 'sign'))
    assert.deepEqual(call.value, { path: first.avatarPath, duration: 3600 });
  assert.ok(!first.avatarPath!.includes('token='));
});

void test('all supported formats upload to authenticated canonical paths', async () => {
  const files = [
    png(),
    new File([new Uint8Array([255, 216, 255])], 'misleading.png', {
      type: 'image/jpeg',
    }),
    new File(['RIFF0000WEBP'], 'photo.webp', { type: 'image/webp' }),
  ];
  for (const [index, file] of files.entries()) {
    const f = client();
    const result = await saveProfileSettings(f.db, 'Member', file);
    assert.equal(
      result.avatarPath,
      `${userId}/avatar.${['png', 'jpg', 'webp'][index]}`,
    );
    assert.equal(
      (f.calls[0].value as { settings: { contentType: string } }).settings
        .contentType,
      file.type,
    );
  }
});

void test('invalid and oversized files never upload or update the profile', async () => {
  for (const file of [
    png(AVATAR_MAX_BYTES + 1),
    new File(['GIF89a'], 'avatar.png', { type: 'image/gif' }),
  ]) {
    const f = client();
    await assert.rejects(
      saveProfileSettings(f.db, 'Member', file),
      /PNG, JPEG, or WebP/,
    );
    assert.deepEqual(f.calls, []);
  }
});

void test('signing failure is explicit after a committed save and preserves loaded account details', async () => {
  const f = client({ signError: true, storedPath: `${userId}/avatar.png` });
  const saved = await saveProfileSettings(f.db, 'Member', png());
  assert.equal(saved.avatarPath, `${userId}/avatar.png`);
  assert.equal(saved.avatarUrl, null);
  assert.match(
    saved.avatarWarning,
    /Profile saved, but your photo could not be displayed/,
  );
  assert.doesNotMatch(saved.avatarWarning, /PRIVATE/);
  const loaded = await loadProfileSettings(f.db);
  assert.equal(loaded.name, 'League member');
  assert.equal(loaded.email, 'member@example.test');
  assert.equal(loaded.avatar, '');
  assert.match(loaded.avatarWarning, /could not be displayed/);
});

void test('storage exceptions surface a safe upload error without saving or signing', async () => {
  const f = client({ uploadThrows: true });
  await assert.rejects(
    saveProfileSettings(f.db, 'Member', png()),
    (error) =>
      error instanceof Error &&
      /Photo upload failed/.test(error.message) &&
      !/PRIVATE/.test(error.message),
  );
  assert.deepEqual(
    f.calls.map((c) => c.operation),
    ['upload'],
  );
});

void test('avatar reads reject URLs, query strings, traversals and cross-user references', async () => {
  const f = client();
  for (const path of [
    'https://storage.example.test/signed',
    `${userId}/../${otherId}/avatar.png`,
    `${userId}/avatar.png?token=expired`,
    `${otherId}/avatar.png`,
    `${userId}/avatar%2fother.png`,
  ]) {
    assert.equal(isOwnAvatarPath(userId, path), false);
    assert.equal(await loadProfileAvatar(f.db, userId, path), '');
  }
  assert.deepEqual(f.calls, []);
  assert.equal(isOwnAvatarPath(userId, `${userId}/avatar-old-id.png`), true);
});

void test('repository profile grants reproduce the prior upsert failure while own-profile updates work', async () => {
  const db = await testDatabase();
  try {
    await db.exec(`insert into auth.users values('${userId}'),('${otherId}');
      insert into public.profiles(id,display_name) values('${userId}','Member'),('${otherId}','Other');
      set role authenticated; select set_config('request.jwt.claim.sub','${userId}',false);`);
    await assert.rejects(
      db.query(
        `insert into public.profiles(id,display_name,avatar_url)
      values($1,'Updated',$2) on conflict(id) do update
      set id=excluded.id,display_name=excluded.display_name,avatar_url=excluded.avatar_url`,
        [userId, `${userId}/avatar.png`],
      ),
      /permission denied for table profiles/,
    );
    const updated = await db.query(
      `update public.profiles set display_name='Updated',avatar_url=$2
      where id=$1 returning id`,
      [userId, `${userId}/avatar.png`],
    );
    assert.equal(updated.rows.length, 1);
    const forbidden = await db.query(
      `update public.profiles set display_name='Wrong'
      where id=$1 returning id`,
      [otherId],
    );
    assert.equal(forbidden.rows.length, 0);
    await db.exec('reset role');
    await db.exec(`grant usage on schema storage to authenticated;
      grant select,insert,update on storage.objects to authenticated;
      insert into storage.objects(id,name,bucket_id) values('${otherId}','${otherId}/avatar.png','avatars');
      set role authenticated;`);
    await db.query(
      "insert into storage.objects(id,name,bucket_id) values($1,$2,'avatars')",
      [userId, `${userId}/avatar.png`],
    );
    await assert.rejects(
      db.query(
        "insert into storage.objects(id,name,bucket_id) values($1,$2,'avatars')",
        [userId, `${otherId}/forbidden.png`],
      ),
      /row-level security policy/,
    );
    assert.equal(
      (await db.query('select name from storage.objects')).rows.length,
      1,
      'Only the own-folder avatar is readable',
    );
    assert.equal(
      (
        await db.query(
          'update storage.objects set name=name where name=$1 returning name',
          [`${userId}/avatar.png`],
        )
      ).rows.length,
      1,
      'An authenticated owner can replace an existing own-folder object',
    );
    assert.equal(
      (
        await db.query(
          'update storage.objects set name=name where name=$1 returning name',
          [`${otherId}/avatar.png`],
        )
      ).rows.length,
      0,
      'An authenticated user cannot overwrite another user’s avatar',
    );
    await assert.rejects(
      db.query('update storage.objects set name=$1 where name=$2', [
        `${otherId}/forbidden.png`,
        `${userId}/avatar.png`,
      ]),
      /row-level security policy/,
    );
    await db.exec(
      "reset role; update storage.buckets set file_size_limit=2097152 where id='avatars';",
    );
    await db.exec(
      readFileSync(
        'supabase/migrations/20261008234434_avatar_upload_limit.sql',
        'utf8',
      ),
    );
    await db.exec(
      readFileSync(
        'supabase/migrations/20261025122102_increase_avatar_upload_limit_to_10mb.sql',
        'utf8',
      ),
    );
    const bucket = await db.query<{
      public: boolean;
      file_size_limit: number;
      allowed_mime_types: string[];
    }>(
      "select public,file_size_limit,allowed_mime_types from storage.buckets where id='avatars'",
    );
    assert.equal(Number(bucket.rows[0].file_size_limit), AVATAR_MAX_BYTES);
    assert.equal(bucket.rows[0].public, false);
    assert.deepEqual(bucket.rows[0].allowed_mime_types, [
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);
  } finally {
    await db.close();
  }
});

void test('login presentation removes demo guidance without changing the sign-in request', () => {
  const source = readFileSync('app/auth/page.tsx', 'utf8');
  assert.doesNotMatch(source, /href="\/demo"|Explore the demo|demo account/i);
  assert.match(source, /fetch\('\/api\/auth\/signin'/);
  assert.match(source, /await checkSigninResponse\(response\)/);
});

type Element = {
  type: string | ((props: Record<string, unknown>) => unknown);
  props: Record<string, unknown>;
};
const jsx = (type: Element['type'], props: Element['props']): Element => ({
  type,
  props,
});
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== 'object' || !('type' in value)) return [];
  const node = value as Element;
  if (typeof node.type === 'function') return elements(node.type(node.props));
  return [node, ...elements(node.props.children)];
}
function content(value: unknown): string {
  if (Array.isArray(value)) return value.map(content).join('');
  if (value == null || typeof value === 'boolean') return '';
  if (typeof value === 'string' || typeof value === 'number')
    return String(value);
  if (typeof value !== 'object' || !('type' in value)) return '';
  const node = value as Element;
  return content(
    typeof node.type === 'function'
      ? node.type(node.props)
      : node.props.children,
  );
}

function profilePage(fail = false) {
  const states: unknown[] = [],
    deps: unknown[][] = [];
  const calls: { name: string; file: File | null }[] = [];
  let stateIndex = 0,
    effectIndex = 0;
  let effects: (() => unknown)[] = [];
  const component = { exports: {} as { default: () => unknown } };
  const output = ts.transpileModule(
    readFileSync('app/profile/page.tsx', 'utf8'),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  ).outputText;
  runInNewContext(output, {
    Error,
    exports: component.exports,
    module: component,
    URL: {
      createObjectURL: () => 'blob:pending-photo',
      revokeObjectURL: () => undefined,
    },
    require: (name: string) => {
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
      if (name === 'react')
        return {
          Suspense: 'suspense',
          useState: (initial: unknown) => {
            const index = stateIndex++;
            if (!(index in states)) states[index] = initial;
            return [
              states[index],
              (value: unknown) => {
                states[index] = value;
              },
            ];
          },
          useEffect: (effect: () => unknown, nextDeps: unknown[]) => {
            const index = effectIndex++;
            if (
              !deps[index] ||
              nextDeps.some((value, i) => !Object.is(value, deps[index][i]))
            )
              effects.push(effect);
            deps[index] = nextDeps;
          },
        };
      if (name.endsWith('.module.css'))
        return {
          __esModule: true,
          default: new Proxy({}, { get: (_target, key) => String(key) }),
        };
      if (name === 'next/link') return { __esModule: true, default: 'a' };
      if (name === 'next/image') return { __esModule: true, default: 'img' };
      if (name === 'next/navigation')
        return {
          useSearchParams: () =>
            new URLSearchParams('league=11111111-1111-4111-8111-111111111111'),
        };
      if (name === 'lucide-react')
        return new Proxy(
          {},
          { get: () => (props: Element['props']) => jsx('svg', props) },
        );
      if (name === '@/lib/supabase/browser')
        return { browserClient: () => ({}) };
      if (name === '@/components/ui/page-header')
        return {
          PageHeader: (props: Element['props']) =>
            jsx('h1', { children: props.title }),
        };
      if (name === '@/components/ui/feedback-state')
        return {
          FeedbackState: (props: Element['props']) => jsx('output', props),
        };
      if (name === '@/lib/features/profile/profile-settings')
        return {
          AVATAR_ACCEPT: 'image/png,image/jpeg,image/webp',
          validateAvatar,
          loadProfileSettings: async () => ({
            name: 'League member',
            email: 'member@example.test',
            avatar: 'https://storage.example.test/saved-photo',
          }),
          saveProfileSettings: async (
            _db: unknown,
            displayName: string,
            file: File | null,
          ) => {
            calls.push({ name: displayName, file });
            if (fail)
              throw new Error(
                'Your profile could not be saved. Your changes are still here; please try again.',
              );
            return {
              avatarPath: `${userId}/avatar.png`,
              avatarUrl: 'https://storage.example.test/new-photo',
            };
          },
        };
      const motionStub = resolveMotionStub(name, jsx);
      if (motionStub !== undefined) return motionStub;
      throw new Error(`Unexpected Profile dependency: ${name}`);
    },
  });
  return {
    render: () => {
      stateIndex = effectIndex = 0;
      return component.exports.default();
    },
    flush: async () => {
      const queued = effects;
      effects = [];
      queued.forEach((effect) => effect());
      for (let i = 0; i < 8; i++) await Promise.resolve();
    },
    calls,
  };
}

void test('profile presents account/photo controls and retains selected photo plus name when saving fails', async () => {
  const f = profilePage(true);
  f.render();
  await f.flush();
  let tree = f.render();
  assert.match(content(tree), /Your profile/);
  assert.match(content(tree), /member@example.test/);
  assert.equal(
    elements(tree).find((node) => node.type === 'a')?.props.href,
    `/leagues/${userId}`,
  );
  const photoInput = elements(tree).find(
    (node) => node.props.name === 'avatar',
  )!;
  const file = png();
  await (photoInput.props.onChange as (event: unknown) => Promise<void>)({
    currentTarget: { files: [file] },
  });
  tree = f.render();
  await f.flush();
  tree = f.render();
  assert.match(content(tree), /Photo ready to save/);
  const form = elements(tree).find((node) => node.type === 'form')!;
  await (form.props.onSubmit as (event: unknown) => Promise<void>)({
    preventDefault() {},
    currentTarget: { elements: { namedItem: () => ({ value: 'photo.png' }) } },
  });
  tree = f.render();
  assert.equal(f.calls[0].file, file);
  assert.equal(f.calls[0].name, 'League member');
  assert.match(content(tree), /changes are still here/);
  assert.match(content(tree), /Unsaved photo/);
  assert.equal(
    elements(tree).find((node) => node.type === 'img')?.props.src,
    'blob:pending-photo',
  );
  assert.doesNotMatch(content(tree), /Profile saved\./);
});

void test('successful profile save replaces preview with accepted photo and clears the selected input', async () => {
  const f = profilePage();
  f.render();
  await f.flush();
  let tree = f.render();
  const photoInput = elements(tree).find(
    (node) => node.props.name === 'avatar',
  )!;
  await (photoInput.props.onChange as (event: unknown) => Promise<void>)({
    currentTarget: { files: [png()] },
  });
  tree = f.render();
  await f.flush();
  tree = f.render();
  const input = { value: 'photo.png' };
  await (
    elements(tree).find((node) => node.type === 'form')!.props.onSubmit as (
      event: unknown,
    ) => Promise<void>
  )({
    preventDefault() {},
    currentTarget: { elements: { namedItem: () => input } },
  });
  f.render();
  await f.flush();
  tree = f.render();
  assert.match(content(tree), /Profile saved\./);
  assert.doesNotMatch(content(tree), /Unsaved photo/);
  assert.equal(input.value, '');
  assert.equal(
    elements(tree).find((node) => node.type === 'img')?.props.src,
    'https://storage.example.test/new-photo',
  );
});

void test('an invalid replacement clears the pending photo and retains the saved avatar', async () => {
  const f = profilePage();
  f.render();
  await f.flush();
  let tree = f.render();
  const choose = elements(tree).find((n) => n.props.name === 'avatar')!.props
    .onChange as (event: unknown) => Promise<void>;
  await choose({ currentTarget: { files: [png()] } });
  tree = f.render();
  await f.flush();
  await choose({
    currentTarget: {
      files: [new File(['GIF89a'], 'invalid.png', { type: 'image/gif' })],
      value: 'invalid.png',
    },
  });
  tree = f.render();
  assert.match(content(tree), /Choose a PNG, JPEG, or WebP/);
  assert.doesNotMatch(content(tree), /Unsaved photo|Photo ready to save/);
  assert.equal(
    elements(tree).find((n) => n.type === 'img')!.props.src,
    'https://storage.example.test/saved-photo',
  );
});

void test('a saved image download failure exposes a read error and initials fallback', async () => {
  const f = profilePage();
  f.render();
  await f.flush();
  let tree = f.render();
  const image = elements(tree).find((n) => n.type === 'img')!;
  (image.props.onError as () => void)();
  tree = f.render();
  assert.match(content(tree), /Your photo could not be displayed/);
  assert.equal(
    elements(tree).some((n) => n.type === 'img'),
    false,
  );
  assert.match(content(tree), /LM/);
});

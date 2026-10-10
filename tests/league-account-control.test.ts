import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createLeagueAccountNavigation } from '../lib/features/leagues/league-navigation';
import { loadProfileAvatar } from '../lib/features/profile/profile-settings';
import type { SupabaseClient } from '@supabase/supabase-js';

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
function harness() {
  const state: unknown[] = [];
  let index = 0;
  let dependencies = '';
  let cleanup: (() => void) | undefined;
  const requests: {
    userId: string;
    path: string;
    resolve: (url: string) => void;
  }[] = [];
  const componentModule = {
    exports: {} as {
      LeagueAccountControl: (props: Record<string, unknown>) => Element;
    },
  };
  const source = readFileSync(
    new URL('../components/league/league-account-control.tsx', import.meta.url),
    'utf8',
  );
  runInNewContext(
    ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText,
    {
      module: componentModule,
      exports: componentModule.exports,
      require: (name: string) => {
        if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
        if (name === 'react')
          return {
            useState: (initial: unknown) => {
              const i = index++;
              if (!(i in state)) state[i] = initial;
              return [
                state[i],
                (value: unknown) => {
                  state[i] = value;
                },
              ];
            },
            useEffect: (effect: () => void | (() => void), deps: unknown[]) => {
              const next = JSON.stringify(deps);
              if (next !== dependencies) {
                cleanup?.();
                dependencies = next;
                cleanup = effect() || undefined;
              }
            },
          };
        if (name === 'next/image') return { __esModule: true, default: 'img' };
        if (name === 'lucide-react')
          return { X: (props: Record<string, unknown>) => jsx('svg', props) };
        if (name === '@/lib/supabase/browser')
          return { browserClient: () => ({}) };
        if (name === '@/lib/features/profile/profile-settings')
          return {
            loadProfileAvatar: (_db: unknown, userId: string, path: string) =>
              new Promise<string>((resolve) =>
                requests.push({ userId, path, resolve }),
              ),
          };
        if (name === '@/lib/features/leagues/league-navigation')
          return { createLeagueAccountNavigation };
        if (name === './league-navigation')
          return {
            LeagueNavigationDestination: (props: Record<string, unknown>) =>
              jsx('destination', props),
          };
        if (name === '@/components/ui/sheet')
          return Object.fromEntries(
            [
              'Sheet',
              'SheetTrigger',
              'SheetContent',
              'SheetTitle',
              'SheetDescription',
              'SheetClose',
            ].map((key) => [
              key,
              (props: Record<string, unknown>) => jsx(key, props),
            ]),
          );
        if (name.endsWith('.module.css'))
          return {
            __esModule: true,
            default: new Proxy({}, { get: (_t, key) => String(key) }),
          };
        throw new Error(name);
      },
    },
  );
  const render = (
    account: { userId: string; name: string; avatarPath: string | null; avatarSrc?: string | null } = {
      userId: 'viewer',
      name: 'Sunday Member',
      avatarPath: null as string | null,
      avatarSrc: undefined as string | null | undefined,
    },
  ) => {
    index = 0;
    return elements(
      componentModule.exports.LeagueAccountControl({
        leagueId: 'league',
        account,
        onSignOut: () => {},
      }),
    );
  };
  return { render, requests, cleanup: () => cleanup?.() };
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
void test('account presents initials and exactly profile, switch and sign-out, with descriptive controls', () => {
  const tree = harness().render();
  const trigger = tree.find((n) => n.type === 'SheetTrigger')!;
  assert.equal(
    trigger.props['aria-label'],
    'Open account menu for Sunday Member',
  );
  assert.equal((trigger.props.children as Element).props.children, 'SM');
  assert.deepEqual(
    tree
      .filter((n) => n.type === 'destination')
      .map((n) => (n.props.item as { id: string }).id),
    ['profile', 'switch', 'signout'],
  );
  assert.ok(tree.some((n) => n.props['aria-label'] === 'Close account menu'));
});
void test('own canonical photo appears after acceptance; a later account scope rejects the previous photo', async () => {
  const h = harness();
  const viewer = {
    userId: 'viewer',
    name: 'Sunday Member',
    avatarPath: 'viewer/avatar.png',
  };
  h.render(viewer);
  await flush();
  assert.equal(h.requests[0].path, viewer.avatarPath);
  h.requests[0].resolve('https://storage.example.test/signed/avatar');
  await flush();
  assert.equal(
    h.render(viewer).find((n) => n.type === 'img')?.props.src,
    'https://storage.example.test/signed/avatar',
  );
  assert.equal(
    h
      .render({ userId: 'other', name: 'Other Member', avatarPath: null })
      .some((n) => n.type === 'img'),
    false,
  );
  const late = harness();
  late.render(viewer);
  await flush();
  late.render({ userId: 'other', name: 'Other Member', avatarPath: null });
  late.requests[0].resolve('https://storage.example.test/stale');
  await flush();
  assert.equal(
    late
      .render({ userId: 'other', name: 'Other Member', avatarPath: null })
      .some((n) => n.type === 'img'),
    false,
  );
});
void test("missing or another user's path remains initials without signing an unauthorized avatar", async () => {
  const h = harness();
  h.render({
    userId: 'viewer',
    name: 'Sunday Member',
    avatarPath: 'other/avatar.png',
  });
  await flush();
  assert.equal(h.requests.length, 0);
  const calls: string[] = [];
  const db = {
    storage: {
      from: () => ({
        createSignedUrl: async (path: string) => {
          calls.push(path);
          return { data: { signedUrl: 'https://storage.example.test/signed' } };
        },
      }),
    },
  } as unknown as SupabaseClient;
  assert.equal(await loadProfileAvatar(db, 'viewer', 'other/avatar.png'), '');
  assert.equal(await loadProfileAvatar(db, 'viewer', null), '');
  assert.equal(
    new URL(await loadProfileAvatar(db, 'viewer', 'viewer/avatar.png'))
      .pathname,
    '/signed',
  );
  assert.deepEqual(calls, ['viewer/avatar.png']);
});

void test('an unreadable account image falls back to initials instead of a broken photo', async () => {
  const h = harness();
  const viewer = {
    userId: 'viewer',
    name: 'Sunday Member',
    avatarPath: 'viewer/avatar.png',
  };
  h.render(viewer);
  await flush();
  h.requests[0].resolve('https://storage.example.test/signed/avatar?v=new');
  await flush();
  const image = h.render(viewer).find((n) => n.type === 'img')!;
  (image.props.onError as () => void)();
  const next = h.render(viewer);
  assert.equal(
    next.some((n) => n.type === 'img'),
    false,
  );
  assert.equal(
    (next.find((n) => n.type === 'SheetTrigger')!.props.children as Element)
      .props.children,
    'SM',
  );
});

void test('league-batched account photo is reused without an independent signing request', async () => {
  const h = harness();
  const account = { userId: 'viewer', name: 'Sunday Member', avatarPath: 'viewer/avatar.png', avatarSrc: 'https://storage.example.test/batched' };
  assert.equal(h.render(account).find(n => n.type === 'img')?.props.src, account.avatarSrc);
  await flush();
  assert.equal(h.requests.length, 0);
  const image = h.render(account).find(n => n.type === 'img')!;
  (image.props.onError as () => void)();
  assert.equal(h.render(account).some(n => n.type === 'img'), false);
  assert.equal(h.render({ ...account, avatarSrc: 'https://storage.example.test/renewed' }).some(n => n.type === 'img'), true);
});

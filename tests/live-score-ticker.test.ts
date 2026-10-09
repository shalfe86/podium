import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
  toLiveScoreTicker,
  tickerVisible,
  tickerGameStatus,
  tickerGameLabel,
  changedTickerScores,
  type SlateScoreboard,
  type LiveScoreTickerGame,
} from '../lib/features/live-score-ticker/ticker-model';
import {
  gameCenterHref,
  gameCenterReturnHref,
} from '../lib/features/game-center/game-center-navigation';
import { loadContestGames } from '../lib/server/contest-query';
import type { GameSummary } from '../lib/contracts/contest';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ContestReadScope } from '../lib/contracts/contest-read-models';

const scope: ContestReadScope = {
  leagueId: '11111111-1111-4111-8111-111111111111',
  slateId: '22222222-2222-4222-8222-222222222222',
  userId: 'viewer',
};
const canonicalId = '33333333-3333-4333-8333-333333333333';
const game = (
  status: GameSummary['status'] = 'live',
): GameSummary & { scheduleGameId: string } => ({
  gameId: 'game',
  scheduleGameId: canonicalId,
  awayTeam: 'PHI',
  homeTeam: 'DAL',
  awayScore: 21,
  homeScore: 17,
  status,
  clock: 'Q3 8:14',
  kickoff: '2026-10-11T17:00:00Z',
});
const model = (games: LiveScoreTickerGame[] = [game()]) => ({
  scope,
  games,
  visible: tickerVisible(games),
});

void test('stable + live merge preserves canonical IDs, kickoff ordering and missing-score truth', () => {
  const context = { ...scope, season: 2026, week: 6 };
  const early = game();
  const late = { ...early, gameId: 'later', kickoff: '2026-10-11T20:25:00Z' };
  const result = toLiveScoreTicker(
    scope,
    { context, games: [late, early] },
    {
      context,
      games: [
        { ...late, status: 'final', clock: null, homeScore: 31 },
        { ...early, awayScore: Number.NaN },
      ],
    },
  );
  assert.deepEqual(
    result.games.map((item) => item.gameId),
    ['game', 'later'],
  );
  assert.equal(result.games[0].scheduleGameId, canonicalId);
  assert.equal(result.games[0].awayScore, null);
  assert.equal(result.games[1].homeScore, 31);
  assert.equal(result.visible, true);
  const missing = toLiveScoreTicker(
    scope,
    { context, games: [early, late] },
    { context, games: [early] },
  );
  assert.equal(missing.games[1].status, null);
  assert.equal(missing.games[1].homeScore, null);
  assert.equal(tickerGameStatus(missing.games[1]), 'Awaiting update');
});

for (const [label, statuses, visible] of [
  ['no games', [], false],
  ['all upcoming', ['upcoming', 'upcoming'], false],
  ['one live', ['live'], true],
  ['multiple live', ['live', 'live'], true],
  ['final + live', ['final', 'live'], true],
  ['halftime', ['halftime'], true],
  ['between started slate games', ['final', 'upcoming'], true],
  ['all final', ['final', 'final'], false],
] as const)
  void test(`ticker visibility: ${label}`, () =>
    assert.equal(
      tickerVisible(statuses.map((status) => game(status))),
      visible,
    ));

void test('historical selected resources cannot replace active slate; no active slate stays hidden', () => {
  const old = { ...scope, slateId: 'old' };
  const stable = {
    context: { ...old, season: 2026, week: 1 },
    games: [game('final')],
  };
  const live = { context: old, games: [game('final')] };
  const scoreboard: SlateScoreboard = {
    context: scope,
    games: [game()] as SlateScoreboard['games'],
  };
  assert.equal(toLiveScoreTicker(scope, stable, live).visible, false);
  assert.equal(
    toLiveScoreTicker(scope, stable, live, scoreboard).games[0].status,
    'live',
  );
  assert.equal(
    toLiveScoreTicker({ ...scope, slateId: '' }, stable, live, scoreboard)
      .visible,
    false,
  );
  assert.equal(
    toLiveScoreTicker({ ...scope, userId: 'other' }, stable, live, scoreboard)
      .visible,
    false,
  );
});

void test('status and labels use canonical clock verbatim and never invent quarter/score', () => {
  assert.equal(tickerGameStatus(game()), 'Q3 8:14');
  assert.equal(tickerGameStatus(game('halftime')), 'HALFTIME');
  assert.equal(tickerGameStatus(game('final')), 'FINAL');
  assert.equal(tickerGameStatus({ ...game(), clock: null }), 'LIVE');
  assert.match(tickerGameLabel(game()), /PHI 21, DAL 17, Live, Q3 8:14/);
  const context = { ...scope, season: 2026, week: 6 };
  const upcoming = toLiveScoreTicker(
    scope,
    { context, games: [game('upcoming')] },
    { context, games: [game('upcoming')] },
  );
  assert.equal(upcoming.games[0].homeScore, null);
});

void test('score emphasis suppresses first load/duplicate/scope change and accepts negative corrections', () => {
  const first = model();
  assert.equal(changedTickerScores(null, first).size, 0);
  assert.equal(changedTickerScores(first, first).size, 0);
  const update = model([{ ...game(), awayScore: 24, homeScore: 16 }]);
  assert.deepEqual([...changedTickerScores(first, update)].sort(), [
    'game:awayScore',
    'game:homeScore',
  ]);
  assert.equal(
    changedTickerScores(first, {
      ...update,
      scope: { ...scope, slateId: 'another' },
    }).size,
    0,
  );
  assert.equal(
    changedTickerScores(first, {
      ...update,
      scope: { ...scope, leagueId: 'another' },
    }).size,
    0,
  );
});

void test('game links use canonical game ID and whitelisted return destinations; no open redirects', () => {
  const href = gameCenterHref(game(), null, scope.leagueId, { view: 'lineup' });
  assert.equal(
    href,
    `/games/${canonicalId}?league=${scope.leagueId}&view=lineup`,
  );
  assert.equal(gameCenterHref({ scheduleGameId: 'espn-123' }), null);
  assert.equal(gameCenterHref({ scheduleGameId: null }), null);
  assert.equal(
    gameCenterReturnHref(scope.leagueId, undefined, undefined, 'overview'),
    `/leagues/${scope.leagueId}?view=overview`,
  );
  assert.equal(
    gameCenterReturnHref(
      scope.leagueId,
      undefined,
      undefined,
      'https://evil.test',
    ),
    `/leagues/${scope.leagueId}?view=live`,
  );
  assert.equal(gameCenterReturnHref('//evil.test'), '/leagues');
  assert.equal(
    gameCenterReturnHref(scope.leagueId, 'finished', scope.slateId, 'live'),
    `/leagues/${scope.leagueId}?view=live&mode=finished&slate=${scope.slateId}`,
  );
});

type Node = {
  type: string | ((props: Record<string, unknown>) => unknown);
  props: Record<string, unknown>;
};
function nodes(value: unknown): Node[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== 'object' || !('type' in value)) return [];
  const item = value as Node;
  if (typeof item.type === 'function') return nodes(item.type(item.props));
  return [item, ...nodes(item.props.children)];
}
function presentation() {
  const source = readFileSync(
    new URL('../components/league/live-score-ticker.tsx', import.meta.url),
    'utf8',
  );
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;
  const exports: Record<string, (...args: unknown[]) => unknown> = {};
  const effects: (() => void | (() => void))[] = [];
  const refs: { current: unknown }[] = [];
  let cursor = 0;
  let reduced = false;
  const classes = new Set<string>();
  const element = {
    dataset: { scoreKey: 'game:awayScore' },
    classList: {
      add: (key: string) => classes.add(key),
      remove: (key: string) => classes.delete(key),
    },
  };
  let expire: (() => void) | undefined;
  runInNewContext(output, {
    exports,
    setTimeout: (fn: () => void, delay: number) => {
      assert.equal(delay, 1600);
      expire = fn;
    },
    clearTimeout: () => {},
    window: { matchMedia: () => ({ matches: reduced }) },
    require: (id: string) => {
      if (id === 'react')
        return {
          useRef: (value: unknown) =>
            refs[cursor++] ?? (refs[cursor - 1] = { current: value }),
          useEffect: (fn: () => void) => effects.push(fn),
        };
      if (id === 'react/jsx-runtime')
        return {
          jsx: (type: Node['type'], props: Node['props']) => ({ type, props }),
          jsxs: (type: Node['type'], props: Node['props']) => ({ type, props }),
        };
      if (id === 'next/link')
        return { default: (props: Node['props']) => ({ type: 'a', props }) };
      if (id.includes('game-center-navigation')) return { gameCenterHref };
      if (id.includes('ticker-model'))
        return { changedTickerScores, tickerGameLabel, tickerGameStatus };
      if (id.endsWith('.css'))
        return { default: new Proxy({}, { get: (_, key) => String(key) }) };
      throw Error(id);
    },
  });
  return {
    classes,
    expire: () => expire?.(),
    render: (value = model(), reduce = false) => {
      cursor = 0;
      reduced = reduce;
      const tree = exports.LiveScoreTicker({
        model: value,
        returnView: 'overview',
      });
      if (refs[1]) refs[1].current = { querySelectorAll: () => [element] };
      effects.splice(0).forEach((fn) => fn());
      return tree;
    },
  };
}

void test('ticker presentation links each mapped game, keeps unknown IDs unlinked and is silent', () => {
  const f = presentation();
  const tree = f.render(
    model([
      game(),
      { ...game('final'), gameId: 'unknown', scheduleGameId: null },
      { ...game('halftime'), gameId: 'half' },
    ]),
  );
  assert.equal(nodes(tree).filter((item) => item.type === 'a').length, 2);
  assert.ok(
    nodes(tree)
      .filter((item) => item.type === 'a')
      .every((item) => item.props.prefetch === false),
    'ticker rendering must not prefetch Game Center routes',
  );
  assert.ok(
    nodes(tree).some(
      (item) =>
        item.type === 'nav' && item.props['aria-label'] === 'Live NFL scores',
    ),
  );
  assert.ok(
    nodes(tree).some(
      (item) =>
        item.type === 'a' &&
        String(item.props['aria-label']).includes('PHI 21, DAL 17'),
    ),
  );
  assert.equal(nodes(tree).filter((item) => item.props['aria-live']).length, 0);
  assert.equal(f.render(model([game('final')])), null);
});

void test('accepted score emphasis expires and reduced motion suppresses it', () => {
  const f = presentation();
  f.render();
  assert.equal(f.classes.size, 0);
  f.render(model([{ ...game(), awayScore: 28 }]));
  assert.ok(f.classes.has('changed'));
  f.expire();
  assert.equal(f.classes.size, 0);
  f.render(model([{ ...game(), awayScore: 31 }]), true);
  assert.equal(f.classes.size, 0);
});

void test('history scoreboard read authorizes membership and selects only compact public game fields', async () => {
  const calls: { table: string; fields?: string; filters: unknown[] }[] = [];
  const db = {
    from: (table: string) => {
      const call = { table, filters: [] as unknown[], fields: '' };
      calls.push(call);
      const query = {
        select: (fields: string) => {
          call.fields = fields;
          return query;
        },
        eq: (key: string, value: unknown) => {
          call.filters.push([key, value]);
          return query;
        },
        order: () => query,
        single: async () => ({ data: { role: 'member' }, error: null }),
        // Supabase query builders are thenables; the local mock exercises that API.
        // oxlint-disable-next-line unicorn/no-thenable
        then: (resolve: (value: unknown) => unknown) =>
          Promise.resolve({
            data: [
              {
                id: 'game',
                schedule_game_id: canonicalId,
                home_team: 'DAL',
                away_team: 'PHI',
                kickoff: game().kickoff,
                status: 'live',
                clock: 'Q3 8:14',
                home_score: 17,
                away_score: 21,
                scoring_audit: 'SECRET',
              },
            ],
            error: null,
          }).then(resolve),
      };
      return query;
    },
  } as unknown as SupabaseClient;
  const result = await loadContestGames(
    db,
    scope.leagueId,
    scope.slateId,
    scope.userId,
  );
  assert.deepEqual(
    calls.map((call) => call.table),
    ['league_members', 'games'],
  );
  assert.equal(
    calls[1].fields,
    'id,schedule_game_id,home_team,away_team,kickoff,status,clock,home_score,away_score',
  );
  assert.deepEqual(calls[1].filters, [['slate_id', scope.slateId]]);
  assert.equal(result.games[0].scheduleGameId, canonicalId);
  assert.ok(!JSON.stringify(result).includes('SECRET'));
  const denied = {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            single: async () => ({ data: null, error: { message: 'Denied' } }),
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
  await assert.rejects(
    loadContestGames(denied, scope.leagueId, scope.slateId, scope.userId),
    /Membership/,
  );
});

void test('ticker stickiness clears existing player-selection utilities and respects motion preferences', () => {
  const css = readFileSync(
    new URL(
      '../components/league/live-score-ticker.module.css',
      import.meta.url,
    ),
    'utf8',
  );
  const shell = readFileSync(
    new URL('../components/league/league-shell.module.css', import.meta.url),
    'utf8',
  );
  const select = readFileSync(
    new URL('../components/lineup/player-select.module.css', import.meta.url),
    'utf8',
  );
  assert.match(css, /position: sticky/);
  assert.match(css, /overflow-x: auto/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(shell, /content:has\(\[data-live-score-ticker\]\)/);
  assert.match(select, /top: var\(--podium-shell-sticky-offset, 0px\)/);
});

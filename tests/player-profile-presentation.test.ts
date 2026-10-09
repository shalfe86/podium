import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { Game, Player, Position } from '../lib/domain/types';
import type { PlayerProfileAction } from '../components/player-detail/player-detail-sheet';
import {
  playerGameLogColumns,
  playerGameLogStats,
  formatStoredFantasyPoints,
  type PlayerGameLogData,
} from '../lib/domain/player-game-log';
import {
  resolveAvailability,
  availabilityDisplayLabel,
} from '../lib/domain/availability';
import {
  currentSeasonFppg,
  kickoffLabel,
} from '../components/player-detail/player-profile-format';

type Element = { type: string | Component; props: Record<string, unknown> };
type Component = (props: Record<string, unknown>) => unknown;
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
function button(tree: unknown, label: string): Element {
  const found = elements(tree).find(
    (node) =>
      node.type === 'button' &&
      (node.props['aria-label'] === label || content(node) === label),
  );
  assert.ok(found, `Missing button: ${label}`);
  return found;
}
const player: Player = {
  id: 'player',
  name: 'Patrick Example',
  position: 'QB',
  team: 'KC',
  opponent: 'DEN',
  gameId: 'game',
  salary: 7200,
  average: 99,
  currentSeasonFppg: 21.25,
  opponentRank: 8,
  status: 'active',
  availabilityStatus: 'questionable',
  number: 15,
  available: true,
  stats: {},
  projectionConfidence: 0.87,
  projectionSummary: 'Existing projection commentary.',
};
const game: Game = {
  id: 'game',
  home: 'KC',
  away: 'DEN',
  kickoff: '2026-10-18T17:00:00Z',
  status: 'live',
  clock: '7:12',
  homeScore: 14,
  awayScore: 10,
};
const data: PlayerGameLogData = {
  seasonFantasyPoints: 44.15,
  rows: [
    {
      gameId: 'recent',
      week: 6,
      fantasyPoints: 21.35,
      salary: 7100,
      matchup: 'KC vs DEN',
      result: 'W 24–17',
      resultTone: 'win',
      stats: playerGameLogStats({
        passingYards: 310,
        passingTD: 2,
        interceptions: 0,
        rushingYards: 12,
        rushingTD: 0,
        receptions: 4,
        targets: 5,
        receivingYards: 40,
        receivingTD: 1,
        sacks: 3,
        defensiveInterceptions: 1,
        fumbleRecoveries: 0,
        pointsAllowed: 17,
        defensiveTD: 1,
      }),
    },
    {
      gameId: 'prior',
      week: 5,
      fantasyPoints: 22.8,
      salary: null,
      matchup: 'KC at LV',
      result: null,
      resultTone: null,
      stats: playerGameLogStats({ passingYards: 250 }),
    },
  ],
};

// Actual profile components, local state and JSX; effects are not mounted.
// The unchanged fetch lifecycle and Base UI primitive are reviewed separately.
function harness() {
  const state: unknown[] = [];
  let stateIndex = 0,
    closed = 0;
  const cache = new Map<string, Record<string, Component>>();
  function load(name: string): Record<string, Component> {
    const cached = cache.get(name);
    if (cached) return cached;
    const source = readFileSync(
      new URL(`../components/player-detail/${name}.tsx`, import.meta.url),
      'utf8',
    );
    const output = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText;
    const loaded = { exports: {} as Record<string, Component> };
    const require = (dependency: string): unknown => {
      if (dependency === 'react/jsx-runtime')
        return { jsx, jsxs: jsx, Fragment: 'fragment' };
      if (dependency === 'react')
        return {
          useState: (initial: unknown) => {
            const index = stateIndex++;
            if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
            return [
              state[index],
              (value: unknown) => {
                state[index] =
                  typeof value === 'function'
                    ? (value as (previous: unknown) => unknown)(state[index])
                    : value;
              },
            ];
          },
          useEffect: () => {},
          useRef: (initial: unknown = null) => ({ current: initial }),
        };
      if (dependency.endsWith('.module.css'))
        return {
          __esModule: true,
          default: new Proxy({}, { get: (_target, key) => String(key) }),
        };
      if (dependency === '@/lib/domain/availability')
        return { resolveAvailability, availabilityDisplayLabel };
      if (dependency === '@/lib/domain/player-game-log')
        return { playerGameLogColumns, formatStoredFantasyPoints };
      if (dependency === '@/components/ui/sheet')
        return {
          Sheet: (props: Element['props']) => jsx('sheet', props),
          SheetContent: (props: Element['props']) => jsx('dialog', props),
          SheetTitle: (props: Element['props']) => jsx('h2', props),
          SheetDescription: (props: Element['props']) => jsx('p', props),
        };
      if (dependency === './player-profile-format')
        return { currentSeasonFppg, kickoffLabel };
      if (dependency.startsWith('./')) return load(dependency.slice(2));
      throw new Error(`Unexpected profile dependency: ${dependency}`);
    };
    runInNewContext(output, {
      module: loaded,
      exports: loaded.exports,
      require,
      fetch: () => {
        throw new Error('Hosted access is forbidden in profile tests');
      },
    });
    cache.set(name, loaded.exports);
    return loaded.exports;
  }
  const render = (overrides: Record<string, unknown> = {}) => {
    stateIndex = 0;
    return load('player-detail-sheet').PlayerDetailSheet({
      player,
      game,
      season: 2026,
      demo: false,
      onClose: () => {
        closed++;
      },
      ...overrides,
    });
  };
  return { load, render, state, closed: () => closed };
}

void test('identity announces the same player, position/team, jersey, matchup, kickoff and availability', () => {
  const tree = harness().render();
  assert.equal(
    content(elements(tree).find((node) => node.type === 'h2')),
    'Patrick Example',
  );
  assert.ok(content(tree).includes('QB · KC · #15'));
  assert.ok(content(tree).includes('KC vs DEN'));
  assert.ok(content(tree).includes(kickoffLabel(game)));
  assert.ok(content(tree).includes('QUESTIONABLE'));
  assert.equal(
    content(elements(tree).find((node) => node.props.className === 'avatar')),
    'PE',
  );
  assert.ok(
    !content(harness().render({ player: { ...player, number: 0 } })).includes(
      '#0',
    ),
  );
});

void test('fantasy summary preserves exact salary, FPPG, OPRK and stored season total formatting', () => {
  const f = harness();
  f.render();
  f.state[1] = new Map([['2026:player', { data, acceptedAt: 0 }]]);
  const tree = f.render();
  const summary = elements(tree).find(
    (node) => node.props.className === 'summary',
  )!;
  assert.deepEqual(
    elements(summary)
      .filter((node) => node.type === 'dd')
      .map(content),
    ['$7,200', '21.3', '8', '44.15'],
  );
  assert.ok(
    !content(summary).includes('99'),
    'Do not substitute projections for FPPG',
  );
});

void test('missing metrics and kickoff retain the existing missing-value interpretation', () => {
  const f = harness();
  const tree = f.render({
    player: { ...player, currentSeasonFppg: null, opponentRank: null },
    game: undefined,
  });
  const summary = elements(tree).find(
    (node) => node.props.className === 'summary',
  )!;
  assert.deepEqual(
    elements(summary)
      .filter((node) => node.type === 'dd')
      .map(content),
    ['$7,200', '—', '—'],
  );
  assert.ok(content(tree).includes('Kickoff pending'));
  assert.equal(
    currentSeasonFppg({ ...player, currentSeasonFppg: Number.NaN }),
    '—',
  );
  assert.equal(
    kickoffLabel({ ...game, kickoff: 'invalid' }),
    'Kickoff pending',
  );
  assert.equal(formatStoredFantasyPoints(22.8), '22.8');
  assert.equal(formatStoredFantasyPoints(-1.25), '-1.25');
});

void test('Game Log remains the default and Overview retains current matchup, state and projection commentary', () => {
  const f = harness();
  const initial = f.render();
  assert.equal(button(initial, 'Game Log').props['aria-selected'], true);
  assert.ok(
    elements(initial).some((node) => node.props.id === 'profile-panel-log'),
  );
  (button(initial, 'Overview').props.onClick as () => void)();
  const overview = f.render();
  assert.equal(button(overview, 'Overview').props['aria-selected'], true);
  assert.ok(
    elements(overview).some(
      (node) => node.props.id === 'profile-panel-overview',
    ),
  );
  assert.ok(content(overview).includes('live · 7:12'));
  assert.ok(content(overview).includes('Projection confidence: 87%'));
  assert.ok(content(overview).includes(player.projectionSummary!));
  assert.ok(
    content(overview).includes(
      'FPPG uses completed current-season Podium fantasy results before this slate.',
    ),
  );
  (button(overview, 'Game Log').props.onClick as () => void)();
  assert.ok(
    elements(f.render()).some((node) => node.props.id === 'profile-panel-log'),
  );
});

void test('tabs retain arrow/Home/End selection, focus and tab-panel associations', () => {
  const f = harness();
  for (const [selected, key, expected] of [
    ['log', 'ArrowLeft', 'overview'],
    ['overview', 'ArrowRight', 'log'],
    ['log', 'Home', 'overview'],
    ['overview', 'End', 'log'],
  ] as const) {
    const selections: string[] = [],
      focused: string[] = [];
    let prevented = false;
    const tree = f
      .load('player-detail-tabs')
      .PlayerDetailTabs({
        selected,
        onSelect: (tab: string) => selections.push(tab),
      });
    for (const node of elements(tree).filter(
      (item) => item.props.role === 'tab',
    ))
      (node.props.ref as { current: unknown }).current = {
        focus: () => focused.push(String(node.props.id)),
      };
    const active = button(tree, selected === 'log' ? 'Game Log' : 'Overview');
    assert.equal(active.props.tabIndex, 0);
    assert.equal(active.props['aria-controls'], `profile-panel-${selected}`);
    (active.props.onKeyDown as (event: unknown) => void)({
      key,
      preventDefault: () => {
        prevented = true;
      },
    });
    assert.deepEqual(selections, [expected]);
    assert.deepEqual(focused, [`profile-tab-${expected}`]);
    assert.equal(prevented, true);
  }
});

void test('all position-aware game logs keep source order, stored points, salary, results and stats', () => {
  const f = harness();
  for (const position of ['QB', 'RB', 'WR', 'TE', 'DST'] satisfies Position[]) {
    const tree = f
      .load('player-game-log')
      .PlayerGameLog({
        position,
        data,
        loading: false,
        error: null,
        onRetry: () => {},
        demo: false,
      });
    const columns = playerGameLogColumns(position, data.rows);
    const head = elements(tree).find((node) => node.type === 'thead')!;
    assert.deepEqual(
      elements(head)
        .filter((node) => node.type === 'th')
        .map(content),
      [
        'WK',
        'FPTS',
        'SALARY',
        'MATCHUP',
        'RESULT',
        ...columns.map((column) => column.label),
      ],
    );
    const body = elements(tree).find((node) => node.type === 'tbody')!;
    const rows = elements(body).filter((node) => node.type === 'tr');
    assert.equal(rows.length, 2);
    data.rows.forEach((row, index) => {
      const cells = elements(rows[index]).filter(
        (node) => node.type === 'td' || node.type === 'th',
      );
      const values = cells.map((node) =>
        content(
          (node.props.children as unknown[]).filter(
            (child) =>
              !(
                child &&
                typeof child === 'object' &&
                'props' in child &&
                (child as Element).props.className === 'mobileLabel'
              ),
          ),
        ),
      );
      assert.deepEqual(values, [
        String(row.week),
        formatStoredFantasyPoints(row.fantasyPoints),
        row.salary === null ? '—' : `$${row.salary.toLocaleString()}`,
        row.matchup,
        row.result ?? '—',
        ...columns.map((column) => String(row.stats[column.key] ?? '—')),
      ]);
      assert.equal(cells[0].props.scope, 'row');
    });
    assert.equal(
      content(elements(tree).find((node) => node.type === 'caption')),
      'Completed games',
    );
  }
});

void test('optional historical stat columns remain qualified by the unchanged domain helper', () => {
  const f = harness();
  const sparse = { rows: [data.rows[1]], seasonFantasyPoints: 22.8 };
  const tree = f
    .load('player-game-log')
    .PlayerGameLog({
      position: 'QB',
      data: sparse,
      loading: false,
      error: null,
      onRetry: () => {},
      demo: false,
    });
  const head = elements(tree).find((node) => node.type === 'thead')!;
  assert.deepEqual(
    elements(head)
      .filter((node) => node.type === 'th')
      .map(content),
    ['WK', 'FPTS', 'SALARY', 'MATCHUP', 'RESULT', 'PASS YDS'],
  );
  assert.equal(
    elements(tree).filter((node) => node.type === 'table').length,
    1,
    'Mobile reflow uses the same dataset',
  );
});

void test('compact game rows retain one table and separate context, authoritative points and position stats', () => {
  const tree = harness().load('player-game-log').PlayerGameLog({
    position: 'QB',
    data,
    loading: false,
    error: null,
    onRetry: () => {},
    demo: false,
  });
  const body = elements(tree).find((node) => node.type === 'tbody')!;
  const row = elements(body).find((node) => node.type === 'tr')!;
  const cells = elements(row).filter(
    (node) => node.type === 'td' || node.type === 'th',
  );
  assert.deepEqual(cells.slice(0, 5).map((node) => node.props.className), [
    'logWeek',
    'fpts',
    'logSalary',
    'logMatchup',
    'logResult win',
  ]);
  assert.ok(cells.slice(5).every((node) => node.props.className === 'logStat'));
  assert.equal(cells.length, 5 + playerGameLogColumns('QB', data.rows).length);
  assert.equal(elements(tree).filter((node) => node.type === 'table').length, 1);
  assert.ok(content(cells[1]).includes('21.35'));
  assert.ok(content(cells[2]).includes('$7,100'));
});

void test('loading, error/retry, empty and demo game-log states retain existing messages and precedence', () => {
  const f = harness();
  const props = {
    position: 'QB',
    data: null,
    loading: false,
    error: null,
    demo: false,
    onRetry: () => {},
  };
  assert.ok(
    content(f.load('player-game-log').PlayerGameLog(props)).includes(
      'No completed games yet this season.',
    ),
  );
  assert.ok(
    content(
      f
        .load('player-game-log')
        .PlayerGameLog({ ...props, loading: true, error: 'old' }),
    ).includes('Loading game log…'),
  );
  assert.ok(
    content(
      f
        .load('player-game-log')
        .PlayerGameLog({ ...props, loading: true, demo: true }),
    ).includes('Game logs are unavailable in practice mode.'),
  );
  let retried = false;
  const error = f.load('player-game-log').PlayerGameLog({
    ...props,
    error: 'Try again.',
    onRetry: () => {
      retried = true;
    },
  });
  assert.ok(
    content(error).includes('Game Log could not be loaded. Try again.'),
  );
  (button(error, 'Retry').props.onClick as () => void)();
  assert.equal(retried, true);
  f.render();
  f.state[3] = 'Try again.';
  (button(f.render(), 'Retry').props.onClick as () => void)();
  assert.equal(
    f.state[4],
    1,
    'Sheet retry retains its existing attempt increment',
  );
});

void test('optional lineup action preserves label, callback, disable state and reason; read-only has no action', () => {
  const f = harness();
  assert.equal(
    elements(f.render()).filter((node) => node.props.className === 'footer')
      .length,
    0,
  );
  for (const label of ['Add Player', 'Remove Player']) {
    let called = false;
    const action: PlayerProfileAction = {
      label,
      disabled: false,
      onClick: () => {
        called = true;
      },
    };
    const enabled = button(f.render({ action }), `${label}: ${player.name}`);
    assert.equal(content(enabled), label);
    assert.equal(enabled.props.disabled, false);
    (enabled.props.onClick as () => void)();
    assert.equal(called, true);
    const disabled = f.render({
      action: { ...action, disabled: true, reason: 'Game started · locked' },
    });
    const control = button(disabled, `${label}: ${player.name}`);
    assert.equal(control.props.disabled, true);
    assert.equal(control.props.title, 'Game started · locked');
    assert.equal(control.props['aria-describedby'], 'profile-action-reason');
    assert.ok(content(disabled).includes('Game started · locked'));
  }
});

void test('display availability does not change action authority and missing selection preserves close behavior', () => {
  const f = harness();
  const action = { label: 'Add Player', disabled: false, onClick: () => {} };
  const out = f.render({
    player: { ...player, availabilityStatus: 'out' },
    action,
  });
  assert.ok(content(out).includes('OUT'));
  assert.equal(button(out, `Add Player: ${player.name}`).props.disabled, false);
  const open = f.render() as Element;
  assert.equal(open.props.open, true);
  (open.props.onOpenChange as (value: boolean) => void)(true);
  assert.equal(f.closed(), 0);
  (open.props.onOpenChange as (value: boolean) => void)(false);
  assert.equal(f.closed(), 1);
  const closed = f.render({ player: null }) as Element;
  assert.equal(closed.props.open, false);
  assert.equal(content(closed), '');
});

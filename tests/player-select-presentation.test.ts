import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { Game, Slot } from '../lib/domain/types';
import { resolveAvailability } from '../lib/domain/availability';
import {
  currentSeasonFppg,
  kickoffLabel,
  type LineupPlayer,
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
function change(node: Element, value: string) {
  (node.props.onChange as (event: { target: { value: string } }) => void)({
    target: { value },
  });
}
const names = (tree: unknown) =>
  elements(tree)
    .filter((node) => node.type === 'article')
    .map((node) => {
      const details = elements(node).find((item) =>
        String(item.props['aria-label']).startsWith('Details for '),
      )!;
      return String(details.props['aria-label']).slice('Details for '.length);
    });
const controls = (tree: unknown) =>
  elements(tree).filter((node) => node.type === 'select');
const search = (tree: unknown) =>
  elements(tree).find((node) => node.type === 'input')!;

const game: Game = {
  id: 'game',
  home: 'ATL',
  away: 'TB',
  kickoff: '2026-10-18T17:00:00Z',
  status: 'upcoming',
  clock: null,
  homeScore: 0,
  awayScore: 0,
};
const player = (
  name: string,
  position: LineupPlayer['position'] = 'QB',
  salary = 5000,
): LineupPlayer => ({
  id: name,
  name,
  position,
  salary,
  team: 'ATL',
  opponent: 'TB',
  gameId: 'game',
  status: 'active',
  available: true,
  number: 1,
  stats: {},
  average: 0,
  currentSeasonFppg: 12.75,
  opponentRank: 8,
});
const players = [
  player('Alpha', 'QB', 7000),
  {
    ...player('Beta', 'QB', 6000),
    team: 'TB',
    currentSeasonFppg: 20,
    opponentRank: 25,
  },
  {
    ...player('Gamma', 'QB', 4000),
    currentSeasonFppg: null,
    opponentRank: null,
  },
  player('Running back', 'RB'),
  player('Wide receiver', 'WR'),
  player('Tight end', 'TE'),
  player('Defense', 'DST'),
  { ...player('Practice flag'), availabilityPracticeSquad: true },
  { ...player('Practice raw'), availabilityRawStatus: 'Practice Squad' },
];

// Execute the real browser/row with local React state and effect scheduling.
// DOM calls are stubs: no browser, network, hosted data or production jobs.
function harness(pool = players) {
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const deps: unknown[][] = [];
  let stateIndex = 0,
    refIndex = 0,
    effectIndex = 0;
  let effects: (() => void)[] = [];
  const scrolls: string[] = [];
  const selected: string[] = [],
    profiles: string[] = [];
  let back = 0;
  const cache = new Map<string, Record<string, Component>>();
  function load(name: string): Record<string, Component> {
    const cached = cache.get(name);
    if (cached) return cached;
    const source = readFileSync(
      new URL(`../components/lineup/${name}.tsx`, import.meta.url),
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
            if (!(index in state)) state[index] = initial;
            return [
              state[index],
              (value: unknown) => {
                state[index] = value;
              },
            ];
          },
          useMemo: (compute: () => unknown) => compute(),
          useRef: (initial: unknown) => {
            const index = refIndex++;
            return refs[index] ?? (refs[index] = { current: initial });
          },
          useEffect: (effect: () => void, nextDeps: unknown[]) => {
            const index = effectIndex++;
            if (
              !deps[index] ||
              nextDeps.some((value, i) => !Object.is(value, deps[index][i]))
            )
              effects.push(effect);
            deps[index] = nextDeps;
          },
        };
      if (dependency.endsWith('.module.css'))
        return {
          __esModule: true,
          default: new Proxy({}, { get: (_target, key) => String(key) }),
        };
      if (dependency === 'lucide-react')
        return new Proxy(
          {},
          { get: () => (props: Element['props']) => jsx('svg', props) },
        );
      if (dependency === '@/lib/domain/availability')
        return { resolveAvailability };
      if (dependency === '@/components/player-detail/player-profile-format')
        return { currentSeasonFppg, kickoffLabel };
      if (dependency.startsWith('./')) return load(dependency.slice(2));
      throw new Error(`Unexpected Player Select dependency: ${dependency}`);
    };
    runInNewContext(output, {
      module: loaded,
      exports: loaded.exports,
      require,
      document: {
        getElementById: (id: string) =>
          id.startsWith('player-row-mobile-')
            ? {
                scrollIntoView: (options: unknown) => {
                  assert.deepEqual(JSON.parse(JSON.stringify(options)), {
                    behavior: 'smooth',
                    block: 'center',
                  });
                  scrolls.push(id);
                },
              }
            : null,
      },
      window: { getComputedStyle: () => ({ display: 'grid' }) },
    });
    cache.set(name, loaded.exports);
    return loaded.exports;
  }
  const render = (overrides: Record<string, unknown> = {}) => {
    stateIndex = refIndex = effectIndex = 0;
    effects = [];
    return load('player-browser').PlayerBrowser({
      players: pool,
      games: [game],
      season: 2026,
      salaryRemaining: 15000,
      averageSalary: 5000,
      rosterCount: 6,
      rosterSize: 9,
      ids: [],
      locked: false,
      busy: false,
      isPlayerLocked: () => false,
      reasonFor: () => '',
      onToggle: (p: LineupPlayer) => selected.push(p.id),
      onDetails: (p: LineupPlayer) => profiles.push(p.id),
      onBack: () => {
        back++;
      },
      ...overrides,
    });
  };
  return {
    render,
    load,
    flushEffects: () => effects.forEach((effect) => effect()),
    scrolls,
    selected,
    profiles,
    back: () => back,
  };
}

void test('selected slot is explicit, defaults to QB, and FLEX retains its exact eligible pool', () => {
  const f = harness();
  const tree = f.render();
  assert.ok(content(tree).includes('Select QB'));
  assert.equal(
    content(
      elements(tree).find(
        (node) => node.props['aria-label'] === 'Active player pool',
      ),
    ),
    'QBPlayer pool',
  );
  assert.deepEqual(names(tree), ['Alpha', 'Beta', 'Gamma']);
  assert.deepEqual(names(f.render({ initialPosition: 'FLEX' })), [
    'Running back',
    'Tight end',
    'Wide receiver',
  ]);
  assert.ok(
    content(f.render({ initialPosition: 'FLEX' })).includes('RB · WR · TE'),
  );
  for (const position of ['RB', 'WR', 'TE', 'DST'] satisfies Slot[])
    assert.equal(names(f.render({ initialPosition: position })).length, 1);
  assert.equal(
    elements(tree).filter((node) => node.props.role === 'tab').length,
    0,
    'Do not invent position-switching behavior',
  );
});

void test('budget keeps the exact remaining salary, average and filled-slot values', () => {
  const tree = harness().render();
  const values = elements(tree).find(
    (node) => node.props.className === 'budget',
  )!;
  assert.deepEqual(
    elements(values)
      .filter((node) => node.type === 'dd')
      .map(content),
    ['$15,000', '$5,000', '6 / 9'],
  );
  const negative = harness().render({ salaryRemaining: -1 });
  assert.ok(
    elements(negative).some(
      (node) =>
        node.props.className === 'overBudget' && content(node) === '$-1',
    ),
  );
});

void test('search retains case-insensitive trimmed name matching and the controlled value', () => {
  const f = harness();
  change(search(f.render()), '  bETA ');
  const tree = f.render();
  assert.equal(search(tree).props.value, '  bETA ');
  assert.deepEqual(names(tree), ['Beta']);
  assert.equal(
    content(
      elements(tree).find((node) => node.props.className === 'resultCount'),
    ),
    '1 player shown',
  );
  change(search(tree), 'ATL');
  assert.deepEqual(
    names(f.render()),
    [],
    'Search continues to match names only',
  );
});

void test('team filter retains position-scoped sorted options and resets only on position change', () => {
  const f = harness();
  f.render();
  f.flushEffects();
  const team = controls(f.render())[0];
  assert.deepEqual(
    elements(team)
      .filter((node) => node.type === 'option')
      .map((node) => node.props.value),
    ['ALL', 'ATL', 'TB'],
  );
  change(team, 'TB');
  assert.deepEqual(names(f.render()), ['Beta']);
  f.flushEffects();
  assert.deepEqual(names(f.render()), ['Beta']);
  f.render({ initialPosition: 'RB' });
  f.flushEffects();
  assert.equal(
    controls(f.render({ initialPosition: 'RB' }))[0].props.value,
    'ALL',
  );
});

void test('all six sort controls preserve order, name ties and unavailable metric placement', () => {
  const f = harness([
    ...players,
    {
      ...player('Aardvark', 'QB', 7000),
      average: 0,
    currentSeasonFppg: 12.75,
      opponentRank: 8,
    },
  ]);
  const sorts = controls(f.render())[1];
  assert.deepEqual(
    elements(sorts)
      .filter((node) => node.type === 'option')
      .map((node) => node.props.value),
    ['salary', 'salary-asc', 'fppg', 'fppg-asc', 'oprk', 'oprk-asc'],
  );
  const expectations = {
    salary: ['Aardvark', 'Alpha', 'Beta', 'Gamma'],
    'salary-asc': ['Gamma', 'Beta', 'Aardvark', 'Alpha'],
    fppg: ['Beta', 'Aardvark', 'Alpha', 'Gamma'],
    'fppg-asc': ['Aardvark', 'Alpha', 'Beta', 'Gamma'],
    oprk: ['Beta', 'Aardvark', 'Alpha', 'Gamma'],
    'oprk-asc': ['Aardvark', 'Alpha', 'Beta', 'Gamma'],
  };
  for (const [sort, expected] of Object.entries(expectations)) {
    change(controls(f.render())[1], sort);
    assert.equal(controls(f.render())[1].props.value, sort);
    assert.deepEqual(names(f.render()), expected);
  }
});

void test('no-results clear action resets name/team but preserves sort and back callback', () => {
  const f = harness();
  change(search(f.render()), 'missing');
  change(controls(f.render())[0], 'TB');
  change(controls(f.render())[1], 'salary-asc');
  const empty = f.render();
  assert.ok(content(empty).includes('No players found.'));
  (button(empty, 'Clear filters').props.onClick as () => void)();
  const cleared = f.render();
  assert.equal(search(cleared).props.value, '');
  assert.equal(controls(cleared)[0].props.value, 'ALL');
  assert.equal(controls(cleared)[1].props.value, 'salary-asc');
  assert.deepEqual(names(cleared), ['Gamma', 'Beta', 'Alpha']);
  (button(cleared, 'Back to lineup').props.onClick as () => void)();
  assert.equal(f.back(), 1);
});

void test('rows preserve salary, matchup, FPPG, OPRK, missing values and profile callbacks', () => {
  const f = harness();
  const tree = f.render();
  const alpha = elements(tree).find(
    (node) =>
      node.type === 'article' && node.props.id === 'player-row-mobile-Alpha',
  )!;
  assert.ok(content(alpha).includes('QB · ATL vs TB'));
  assert.deepEqual(
    elements(alpha)
      .filter((node) => node.type === 'dd')
      .map(content),
    ['$7,000', '12.8', '8'],
  );
  const gamma = elements(tree).find(
    (node) =>
      node.type === 'article' && node.props.id === 'player-row-mobile-Gamma',
  )!;
  assert.deepEqual(
    elements(gamma)
      .filter((node) => node.type === 'dd')
      .map(content),
    ['$4,000', '—', '—'],
  );
  (button(tree, 'Details for Alpha').props.onClick as () => void)();
  (button(tree, 'View details for Alpha').props.onClick as () => void)();
  assert.deepEqual(f.profiles, ['Alpha', 'Alpha']);
});

void test('compact player rows keep salary and FPPG together with OPRK beside the unchanged action', () => {
  const tree = harness().render();
  const row = elements(tree).find(
    (node) =>
      node.type === 'article' && node.props.id === 'player-row-mobile-Alpha',
  )!;
  const values = elements(row).find(
    (node) => node.props.className === 'values',
  )!;
  const actions = elements(row).find(
    (node) => node.props.className === 'actions',
  )!;
  assert.deepEqual(
    elements(values).filter((node) => node.type === 'dt').map(content),
    ['Salary', 'FPPG'],
  );
  assert.deepEqual(
    elements(values).filter((node) => node.type === 'dd').map(content),
    ['$7,000', '12.8'],
  );
  assert.equal(
    content(elements(actions).find((node) => node.type === 'dt')),
    'OPRK',
  );
  assert.equal(
    content(elements(actions).find((node) => node.type === 'dd')),
    '8',
  );
  assert.equal(button(actions, 'Add Alpha').props.disabled, false);
});

void test('Add/Remove callbacks and disable conditions retain selected, busy, lock and reason precedence', () => {
  const f = harness();
  for (const [overrides, label, disabled, pressed] of [
    [{}, 'Add Alpha', false, false],
    [{ ids: ['Alpha'] }, 'Remove Alpha', false, true],
    [{ busy: true }, 'Add Alpha', true, false],
    [{ locked: true }, 'Add Alpha', true, false],
    [{ isPlayerLocked: () => true }, 'Locked Alpha', true, false],
    [
      { reasonFor: () => 'Over remaining salary' },
      'Add Alpha: Over remaining salary',
      true,
      false,
    ],
    [
      { ids: ['Alpha'], reasonFor: () => 'Over remaining salary' },
      'Remove Alpha: Over remaining salary',
      false,
      true,
    ],
  ] as const) {
    const action = button(f.render(overrides), label);
    assert.equal(action.props.disabled, disabled);
    assert.equal(action.props['aria-pressed'], pressed);
    if (!disabled) (action.props.onClick as () => void)();
  }
  assert.deepEqual(f.selected, ['Alpha', 'Alpha', 'Alpha']);
  const reason = f.render({ reasonFor: () => 'Over remaining salary' });
  assert.ok(content(reason).includes('Over remaining salary'));
  assert.equal(
    button(reason, 'Add Alpha: Over remaining salary').props[
      'aria-describedby'
    ],
    'player-row-mobile-Alpha-status',
  );
});

void test('display availability stays separate from authoritative selection eligibility', () => {
  const f = harness([
    { ...player('Out display'), availabilityStatus: 'out' },
    { ...player('Questionable'), availabilityStatus: 'questionable' },
  ]);
  const tree = f.render();
  assert.ok(content(tree).includes('OUT'));
  assert.ok(content(tree).includes('QUESTIONABLE'));
  assert.equal(button(tree, 'Add Out display').props.disabled, false);
  const unavailable = harness([
    { ...player('Unavailable'), available: false },
  ]).render({ reasonFor: () => 'Unavailable for this slate' });
  assert.ok(content(unavailable).includes('Unavailable'));
  const outsidePool = harness([
    { ...player('Outside pool'), available: false, hideFromPicker: true },
  ]).render();
  assert.ok(!content(outsidePool).includes('Outside pool'));
  assert.equal(
    button(unavailable, 'Add Unavailable: Unavailable for this slate').props
      .disabled,
    true,
  );
});

void test('existing affordability auto-scroll still targets the same mobile row after roster changes', () => {
  const f = harness();
  f.render({ excessSalary: 1000 });
  f.flushEffects();
  assert.deepEqual(f.scrolls, []);
  f.render({ excessSalary: 1000, ids: ['elsewhere'] });
  f.flushEffects();
  assert.deepEqual(f.scrolls, ['player-row-mobile-Gamma']);
  change(
    controls(f.render({ excessSalary: 1000, ids: ['elsewhere'] }))[1],
    'fppg',
  );
  f.render({ excessSalary: 1000, ids: ['new-change'] });
  f.flushEffects();
  assert.deepEqual(
    f.scrolls,
    ['player-row-mobile-Gamma'],
    'Non-salary sort continues to suppress affordability scrolling',
  );
});

void test('new presentation has labeled controls, named articles, text states and decorative icons', () => {
  const tree = harness().render();
  const labels = elements(tree).filter((node) => node.type === 'label');
  assert.equal(labels.length, 3);
  assert.ok(content(labels[0]).includes('Search players'));
  assert.ok(content(labels[1]).includes('Team'));
  assert.ok(content(labels[2]).includes('Sort by'));
  assert.ok(
    elements(tree)
      .filter((node) => node.type === 'article')
      .every((node) => node.props['aria-label']),
  );
  assert.ok(
    elements(tree)
      .filter((node) => node.type === 'svg')
      .every((node) => node.props['aria-hidden'] === 'true'),
  );
  assert.ok(
    elements(tree)
      .filter((node) => node.type === 'button')
      .every((node) => node.props.type === 'button'),
  );
});

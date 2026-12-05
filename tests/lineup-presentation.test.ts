import { test } from 'node:test';
import { resolveMotionStub } from './support/motion-stubs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { Player } from '../lib/domain/types';
import type { LineupViewModel } from '../lib/features/lineup/lineup-view-model';
import { lineupPlayersForEditing } from '../lib/features/lineup/lineup-view-model';
import {
  insertPlayer,
  minimumCompletion,
} from '../lib/features/lineup/lineup-editing';
import {
  eligibleGame,
  fits,
  gameHasStarted,
  ROSTER,
  validateLineup,
} from '../lib/domain/scoring';
import { resolveAvailability } from '../lib/domain/availability';
import {
  currentSeasonFppg,
  kickoffLabel,
} from '../components/player-detail/player-profile-format';

const now = Date.parse('2026-10-18T15:00:00Z');
const fixture = (filled = false): LineupViewModel => ({
  context: {
    leagueName: 'Sunday Club',
    week: 7,
    season: 2026,
    phase: 'upcoming',
  },
  roster: {
    playerIds: ROSTER.map((_, index) => (filled ? `player-${index}` : '')),
    submitted: false,
  },
  games: [
    {
      id: 'game',
      home: 'ATL',
      away: 'TB',
      kickoff: '2026-10-18T17:00:00Z',
      status: 'upcoming',
      clock: null,
      homeScore: 0,
      awayScore: 0,
    },
  ],
  players: ROSTER.map((slot, index) => ({
    id: `player-${index}`,
    name: `Player ${index}`,
    position: slot === 'FLEX' ? 'RB' : slot,
    team: 'ATL',
    opponent: 'TB',
    opponentRank: 8,
    gameId: 'game',
    salary: 5000,
    expectedFantasyPoints: null,
    currentSeasonFppg: 12.75,
    projectionConfidence: null,
    projectionSummary: null,
    status: 'active',
    availabilityStatus: null,
    availabilityRawStatus: null,
    availabilityPracticeSquad: false,
    number: 0,
    available: true,
    stats: {},
  })),
});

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
function click(node: Element) {
  assert.notEqual(
    node.props.disabled,
    true,
    'Do not simulate interaction with a disabled control',
  );
  (node.props.onClick as () => void)();
}

// Execute actual presentation/Builder modules without a browser or network.
// Effects are intentionally not mounted; controller/time policies are covered by
// existing domain tests and the extraction parity review. State callbacks run unchanged.
function harness(
  model = fixture(),
  onSubmit: (ids: string[]) => Promise<void> = async () => {},
  at = now,
) {
  const state: unknown[] = [];
  const refs: { current: unknown }[] = [];
  let stateIndex = 0;
  let refIndex = 0;
  const cache = new Map<string, Record<string, Component>>();
  function useState<T>(
    initial: T | (() => T),
  ): [T, (value: T | ((previous: T) => T)) => void] {
    const index = stateIndex++;
    if (!(index in state))
      state[index] =
        typeof initial === 'function' ? (initial as () => T)() : initial;
    return [
      state[index] as T,
      (value) => {
        state[index] =
          typeof value === 'function'
            ? (value as (previous: T) => T)(state[index] as T)
            : value;
      },
    ];
  }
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
          useState,
          useMemo: (compute: () => unknown) => compute(),
          useEffect: () => {},
          useRef: (initial: unknown) => {
            const index = refIndex++;
            return refs[index] ?? (refs[index] = { current: initial });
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
      if (dependency === 'next/link') return { __esModule: true, default: 'a' };
      if (dependency === '@/lib/domain/scoring')
        return { eligibleGame, fits, gameHasStarted, ROSTER, validateLineup };
      if (dependency === '@/lib/domain/availability')
        return { resolveAvailability };
      if (dependency === '@/lib/features/lineup/lineup-editing')
        return { insertPlayer, minimumCompletion };
      if (dependency === '@/lib/features/lineup/lineup-view-model')
        return { lineupPlayersForEditing };
      if (dependency === '@/components/player-detail/player-profile-format')
        return { currentSeasonFppg, kickoffLabel };
      if (dependency === './player-browser')
        return {
          PlayerBrowser: (props: Element['props']) =>
            jsx('player-browser', props),
        };
      if (dependency === '@/components/player-detail/player-detail-sheet')
        return {
          PlayerDetailSheet: (props: Element['props']) =>
            jsx('player-detail', props),
        };
      if (dependency.startsWith('./')) return load(dependency.slice(2));
      const motionStub = resolveMotionStub(dependency, jsx);
      if (motionStub !== undefined) return motionStub;
      throw new Error(`Unexpected Lineup dependency: ${dependency}`);
    };
    class FixtureDate extends Date {
      static override now() {
        return at;
      }
    }
    runInNewContext(output, {
      module: loaded,
      exports: loaded.exports,
      require,
      Date: FixtureDate,
      Error,
      requestAnimationFrame: (callback: () => void) => callback(),
    });
    cache.set(name, loaded.exports);
    return loaded.exports;
  }
  const render = (overrides: Record<string, unknown> = {}) => {
    stateIndex = 0;
    refIndex = 0;
    return load('lineup-builder').Builder({
      model,
      onSubmit,
      busy: false,
      gameDayHref: '/leagues/league?view=live',
      ...overrides,
    });
  };
  return { render, load, state };
}

void test('budget presents the unchanged used/remaining/average figures, cap, and filled roster count', () => {
  const f = harness();
  const tree = f.load('budget-summary').BudgetSummary({
    used: 45000,
    remaining: 5000,
    averageSalary: 0,
    count: 9,
  });
  assert.ok(content(tree).includes('Salary cap $50,000'));
  const values = elements(tree)
    .filter((node) => node.type === 'dd')
    .map(content);
  assert.deepEqual(values, ['$5,000', '$45,000', '$0', '9 / 9']);
  assert.equal(elements(tree).filter((node) => node.type === 'dl').length, 1);
  const over = f
    .load('budget-summary')
    .BudgetSummary({ used: 50001, remaining: -1, averageSalary: 0, count: 9 });
  assert.ok(
    elements(over).some(
      (node) =>
        node.props.className === 'overBudget' && content(node) === '$-1',
    ),
  );
});

void test('the nine ordered slots stay explicit and empty slots enter the matching Player Select position', () => {
  const f = harness();
  const tree = f.render();
  const positions = elements(tree)
    .filter((node) => node.props.className === 'position')
    .map(content);
  assert.deepEqual(positions, [
    'QB',
    'RB',
    'RB',
    'WR',
    'WR',
    'WR',
    'TE',
    'FLEX',
    'DST',
  ]);
  assert.equal(elements(tree).filter((node) => node.type === 'ol').length, 1);
  assert.equal(elements(tree).filter((node) => node.type === 'li').length, 9);
  assert.equal(button(tree, 'Submit lineup').props.disabled, true);
  click(button(tree, 'Select wide receiver for WR slot 4'));
  const browser = elements(f.render()).find(
    (node) => node.type === 'player-browser',
  )!;
  assert.equal(browser.props.initialPosition, 'WR');
  assert.equal(browser.props.salaryRemaining, 50000);
  assert.equal(browser.props.averageSalary, Math.floor(50000 / 9));
  assert.equal(browser.props.rosterCount, 0);
  (browser.props.onBack as () => void)();
  assert.ok(content(f.render()).includes('Your starting nine'));
});

void test('filled rows keep player details, salary, existing FPPG, and FLEX player position', () => {
  const f = harness(fixture(true));
  const tree = f.render();
  assert.ok(content(tree).includes('FLEXRB'));
  assert.ok(content(tree).includes('ATL vs TB'));
  assert.ok(content(tree).includes('FPPG 12.8'));
  click(button(tree, 'Details for Player 7, FLEX slot 8'));
  const profile = elements(f.render()).find(
    (node) => node.type === 'player-detail',
  )!;
  assert.equal((profile.props.player as Player).id, 'player-7');
  assert.equal(
    profile.props.action,
    undefined,
    'roster details still do not offer a new inline add/replace action',
  );
});

void test('per-player locked rows remain readable and allow details without exposing remove/select actions', () => {
  const model = fixture(true);
  model.games.push({
    ...model.games[0],
    id: 'later',
    kickoff: '2026-10-18T20:05:00Z',
  });
  model.games[0].status = 'live';
  model.players = model.players.map((player, index) => ({
    ...player,
    gameId: index < 4 ? 'game' : 'later',
  }));
  const f = harness(model);
  const tree = f.render();
  assert.ok(content(tree).includes('4 locked · 5 editable'));
  assert.equal(
    elements(tree).filter((node) => node.props.className === 'lockLabel')
      .length,
    4,
  );
  assert.equal(
    elements(tree).filter((node) =>
      String(node.props['aria-label']).startsWith('Remove '),
    ).length,
    5,
  );
  const details = button(tree, 'Details for Player 0, QB slot 1');
  assert.equal(details.props.disabled, undefined);
  assert.equal(details.props['aria-describedby'], 'lineup-slot-0-lock');
  click(details);
  assert.equal(
    (
      elements(f.render()).find((node) => node.type === 'player-detail')!.props
        .player as Player
    ).id,
    'player-0',
  );
});

void test('fully locked empty slots have explicit lock text and no misleading edit affordance', () => {
  const model = fixture();
  model.context.phase = 'final';
  const f = harness(model);
  const tree = f.render();
  assert.equal(
    elements(tree).filter((node) => node.props.className === 'emptyAction')
      .length,
    0,
  );
  assert.equal(
    elements(tree).filter((node) => node.props.className === 'emptyLocked')
      .length,
    9,
  );
  assert.equal(button(tree, 'All locked').props.disabled, true);
  assert.ok(content(f.render({ demo: true })).includes('Use Practice lineup'));
});

void test('current availability and frozen eligibility remain separate display/validation facts', () => {
  const model = fixture(true);
  model.players[0].availabilityStatus = 'questionable';
  model.players[1].availabilityStatus = 'out';
  const f = harness(model);
  const tree = f.render();
  assert.ok(content(tree).includes('QUESTIONABLE'));
  assert.ok(content(tree).includes('OUT'));
  assert.equal(
    button(tree, 'Submit lineup').props.disabled,
    false,
    'display OUT alone must not override frozen eligibility',
  );
  model.players[1].available = false;
  const ineligible = f.render();
  assert.ok(content(ineligible).includes('Unavailable'));
  assert.equal(button(ineligible, 'Submit lineup').props.disabled, true);
});

void test('missing FPPG remains unavailable instead of using a projection fallback', () => {
  const model = fixture(true);
  model.players[0].currentSeasonFppg = null;
  const tree = harness(model).render();
  assert.ok(content(tree).includes('FPPG —'));
});

void test('over-cap validation remains visible and associated with the disabled submit control', () => {
  const model = fixture(true);
  model.players = model.players.map((player) => ({ ...player, salary: 6000 }));
  const tree = harness(model).render();
  assert.ok(content(tree).includes('$-4,000'));
  assert.ok(content(tree).includes('$54,000'));
  const feedback = elements(tree).find(
    (node) => node.props.id === 'lineup-feedback',
  );
  assert.ok(feedback);
  assert.ok(
    content(feedback).includes('Lineup exceeds the $50,000 salary cap.'),
  );
  const submit = button(tree, 'Submit lineup');
  assert.equal(submit.props.disabled, true);
  assert.equal(
    submit.props['aria-describedby'],
    'lineup-submit-hint lineup-feedback',
  );
});

void test('submission transitions preserve pending, submitted, editable, and dirty-after-submit states', async () => {
  let resolve!: () => void;
  let received: string[] = [];
  const pending = new Promise<void>((done) => {
    resolve = done;
  });
  const model = fixture(true);
  model.players.push({
    ...model.players[0],
    id: 'replacement',
    name: 'Replacement QB',
  });
  const f = harness(model, (ids) => {
    received = [...ids];
    return pending;
  });
  click(button(f.render(), 'Submit lineup'));
  assert.equal(button(f.render(), 'Submitting…').props.disabled, true);
  resolve();
  await pending;
  await new Promise<void>((done) => setImmediate(done));
  const submitted = f.render();
  assert.equal(button(submitted, 'Submitted').props.disabled, true);
  assert.ok(content(submitted).includes('Editable'));
  assert.ok(content(submitted).includes('Your entry is confirmed'));
  assert.equal(received.length, 9);
  click(button(submitted, 'Remove Player 0 from QB slot 1'));
  const dirty = f.render();
  assert.ok(content(dirty).includes('Changes not submitted'));
  assert.equal(
    button(dirty, 'Update lineup').props.disabled,
    true,
    'incomplete after removal',
  );
  click(button(dirty, 'Select quarterback for QB slot 1'));
  const browser = elements(f.render()).find(
    (node) => node.type === 'player-browser',
  )!;
  const replacement = (browser.props.players as Player[]).find(
    (player) => player.id === 'replacement',
  )!;
  (browser.props.onToggle as (player: Player) => void)(replacement);
  const updated = f.render();
  assert.ok(content(updated).includes('Changes not submitted'));
  assert.equal(button(updated, 'Update lineup').props.disabled, false);
});

void test('failed submission retains the full local draft, budget, persistent error, and retry action', async () => {
  const f = harness(fixture(true), async () => {
    throw new Error('Unable to save. Draft retained.');
  });
  click(button(f.render(), 'Submit lineup'));
  await new Promise<void>((done) => setImmediate(done));
  const failed = f.render();
  assert.equal(
    elements(failed).filter((node) => node.props.className === 'playerName')
      .length,
    9,
  );
  assert.ok(content(failed).includes('$45,000'));
  assert.ok(content(failed).includes('Unable to save. Draft retained.'));
  assert.ok(
    elements(failed).some(
      (node) =>
        node.props.id === 'lineup-feedback' && node.props.role === 'alert',
    ),
  );
  assert.equal(button(failed, 'Retry submit').props.disabled, false);
});

void test('empty-slot add and removal callbacks retain their existing draft placement and return path', () => {
  const f = harness();
  click(button(f.render(), 'Select RB, WR, or TE for FLEX slot 8'));
  const browser = elements(f.render()).find(
    (node) => node.type === 'player-browser',
  )!;
  assert.equal(browser.props.initialPosition, 'FLEX');
  const player = (browser.props.players as Player[])[7];
  (browser.props.onToggle as (player: Player) => void)(player);
  const filled = f.render();
  assert.ok(content(filled).includes('FLEXRB'));
  click(button(filled, 'Remove Player 7 from FLEX slot 8'));
  assert.ok(button(f.render(), 'Select RB, WR, or TE for FLEX slot 8'));
});

void test('submission presentation preserves existing action labels and disable conditions', () => {
  const f = harness();
  const base = {
    fullyLocked: false,
    busy: false,
    isSubmitting: false,
    errors: [],
    submissionState: 'not-submitted',
    submissionFailed: false,
    previouslySubmitted: false,
    rosterCount: 9,
    rosterSize: 9,
    salaryRemaining: 5000,
    onSubmit: () => {},
  };
  for (const [override, label, disabled] of [
    [{}, 'Submit lineup', false],
    [{ busy: true }, 'Submit lineup', true],
    [
      { submissionState: 'changes-not-submitted', previouslySubmitted: true },
      'Update lineup',
      false,
    ],
    [{ submissionFailed: true }, 'Retry submit', false],
    [{ isSubmitting: true }, 'Submitting…', true],
    [{ submissionState: 'submitted' }, 'Submitted', true],
    [{ fullyLocked: true }, 'All locked', true],
    [{ errors: ['Fill all nine roster positions.'] }, 'Submit lineup', true],
  ] as const) {
    const tree = f
      .load('lineup-submit-bar')
      .LineupSubmitBar({ ...base, ...override });
    assert.equal(button(tree, label).props.disabled, disabled);
  }
});

void test('demo and production use the same presentation; only the existing demo guidance differs', () => {
  const f = harness(fixture(true));
  assert.equal(content(f.render()), content(f.render({ demo: true })));
  const tree = f.render();
  assert.deepEqual(
    elements(tree)
      .filter((node) => node.type === 'h2')
      .map(content),
    ['Your entry', 'Your starting nine'],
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

void test('C/H: live slate with no saved lineup can select and submit nine future-game players', async () => {
  const model = fixture(true);
  model.context.phase = 'live';
  model.games[0].kickoff = '2026-10-18T20:25:00Z';
  model.games.push({ ...model.games[0], id: 'early', kickoff: '2026-10-18T17:00:00Z', status: 'live' });
  model.players.push({ ...model.players[0], id: 'early-player', gameId: 'early' });
  let received: string[] = [];
  const f = harness(model, async ids => { received = [...ids]; }, Date.parse('2026-10-18T17:01Z'));
  assert.equal(button(f.render(), 'Submit lineup').props.disabled, false);
  click(button(f.render(), 'Submit lineup'));
  await new Promise<void>(done => setImmediate(done));
  assert.deepEqual(received, model.roster.playerIds);
  const emptyModel = { ...model, roster: { submitted: false, playerIds: ROSTER.map(() => '') } };
  const empty = harness(emptyModel, async () => {}, Date.parse('2026-10-18T17:01Z'));
  click(button(empty.render(), 'Select quarterback for QB slot 1'));
  const browser = elements(empty.render()).find(node => node.type === 'player-browser')!;
  const reasonFor = browser.props.reasonFor as (player: Player) => string;
  assert.equal(reasonFor(lineupPlayersForEditing(model.players)[0]), '');
  assert.equal(reasonFor(lineupPlayersForEditing(model.players).at(-1)!), 'Game started · locked');
});

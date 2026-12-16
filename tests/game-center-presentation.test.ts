import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { GameCenterResponse } from '../lib/contracts/game-center';
import type { GameCenterProps } from '../components/game-center/game-center';
import * as positions from '../lib/features/game-center/field-position';
import { resolveMotionStub } from './support/motion-stubs';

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
const css = {
  __esModule: true,
  default: new Proxy({}, { get: (_target, key) => String(key) }),
};
function compile<T>(name: string, require: (dependency: string) => unknown): T {
  const loaded = { exports: {} as T };
  runInNewContext(
    ts.transpileModule(
      readFileSync(
        new URL(`../components/game-center/${name}.tsx`, import.meta.url),
        'utf8',
      ),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
        },
      },
    ).outputText,
    { module: loaded, exports: loaded.exports, require, Date },
  );
  return loaded.exports;
}
const field = compile<{
  FootballField: (props: Record<string, unknown>) => unknown;
}>('football-field', (dependency) => {
  if (dependency === 'react')
    return { useState: <T,>(initial: T) => [initial, () => {}] };
  if (dependency === 'react/jsx-runtime')
    return { jsx, jsxs: jsx, Fragment: 'fragment' };
  const motionStub = resolveMotionStub(dependency, jsx);
  if (motionStub !== undefined) return motionStub;
  if (dependency === '@/lib/features/game-center/field-position')
    return positions;
  if (dependency.endsWith('.module.css')) return css;
  throw new Error(`Unexpected field dependency: ${dependency}`);
});
const component = compile<{ GameCenter: (props: GameCenterProps) => unknown }>(
  'game-center',
  (dependency) => {
    if (dependency === 'react/jsx-runtime')
      return { jsx, jsxs: jsx, Fragment: 'fragment' };
    if (dependency === 'next/link') return { __esModule: true, default: 'a' };
    if (dependency === '@/lib/features/game-center/field-position')
      return positions;
    if (dependency === './football-field') return field;
    if (dependency.endsWith('.module.css')) return css;
    throw new Error(`Unexpected Game Center dependency: ${dependency}`);
  },
);

function fixture(): GameCenterResponse {
  return {
    game: {
      scheduleGameId: 'canonical-schedule-game',
      season: 2026,
      week: 4,
      kickoff: '2026-10-04T17:00:00Z',
      status: 'live',
      home: { teamId: 'DAL', name: 'Dallas Cowboys', abbreviation: 'DAL' },
      away: { teamId: 'PHI', name: 'Philadelphia Eagles', abbreviation: 'PHI' },
      homeScore: 14,
      awayScore: 17,
      period: 3,
      clock: '8:14',
      observedAt: '2026-10-04T19:02:00Z',
    },
    situation: {
      possessionTeamId: 'PHI',
      down: 3,
      distance: 4,
      goalToGo: false,
      redZone: false,
      position: { yardsFromHomeGoalLine: 34 },
    },
    currentDrive: {
      driveId: 'drive-2',
      scheduleGameId: 'canonical-schedule-game',
      teamId: 'PHI',
      description: null,
      result: null,
      startPeriod: 3,
      startClock: '12:00',
      startPosition: { yardsFromHomeGoalLine: 80 },
      endPeriod: null,
      endClock: null,
      endPosition: { yardsFromHomeGoalLine: 34 },
      yards: 46,
      plays: 7,
      elapsedTime: '3:46',
    },
    drives: [],
    recentPlays: [
      {
        playId: 'play-new',
        scheduleGameId: 'canonical-schedule-game',
        sequence: 12,
        period: 3,
        clock: '8:14',
        teamId: 'PHI',
        text: 'Verified newest play description.',
        down: 3,
        distance: 4,
        goalToGo: false,
        startPosition: null,
        endPosition: null,
        scoringPlay: false,
        homeScore: 14,
        awayScore: 17,
        observedAt: '2026-10-04T19:02:00Z',
      },
      {
        playId: 'play-score',
        scheduleGameId: 'canonical-schedule-game',
        sequence: 11,
        period: 2,
        clock: '0:14',
        teamId: 'DAL',
        text: 'Verified scoring description.',
        down: null,
        distance: null,
        goalToGo: null,
        startPosition: null,
        endPosition: null,
        scoringPlay: true,
        homeScore: 14,
        awayScore: 17,
        observedAt: '2026-10-04T18:10:00Z',
      },
    ],
    boxScore: {
      teams: [
        { teamId: 'PHI', totalYards: 285, firstDowns: 17, turnovers: 0 },
        { teamId: 'DAL', totalYards: null, firstDowns: 12, turnovers: 1 },
      ],
      players: [
        {
          playerId: 'public-player',
          name: 'Public Quarterback',
          teamId: 'PHI',
          position: 'QB',
          stats: {
            passingYards: 218,
            passingTD: 2,
            interceptions: 0,
            rushingYards: 29,
          },
        },
      ],
    },
    freshness: 'current',
  };
}
function render(model = fixture(), overrides: Partial<GameCenterProps> = {}) {
  return component.GameCenter({ model, ...overrides });
}
function section(tree: unknown, id: string) {
  const node = elements(tree).find(
    (item) => item.type === 'section' && item.props['aria-labelledby'] === id,
  );
  assert.ok(node, `Missing section: ${id}`);
  return node;
}

void test('live game header and field use authoritative scores, period, clock and situation', () => {
  const tree = render();
  assert.match(content(tree), /Philadelphia Eagles at Dallas Cowboys/);
  assert.match(content(tree), /Q3 · 8:14/);
  assert.ok(
    elements(tree).some(
      (node) => node.props['aria-label'] === 'Philadelphia Eagles score: 17',
    ),
  );
  const fieldTree = section(tree, 'field-situation-title');
  assert.match(content(fieldTree), /PHI ball/);
  assert.match(content(fieldTree), /3rd & 4/);
  assert.match(
    content(fieldTree),
    /Philadelphia Eagles ball at Dallas Cowboys 34/,
  );
  const marker = elements(fieldTree).find(
    (node) => node.props.className === 'ballMarker',
  );
  assert.equal(marker?.props.transform, 'translate(440 190)');
  assert.equal(
    elements(fieldTree).find((node) => node.type === 'svg')?.props[
      'aria-hidden'
    ],
    'true',
  );
});

void test('pregame, halftime and final never present persisted situation or drive as actively live', () => {
  for (const status of ['upcoming', 'halftime', 'final'] as const) {
    const model = fixture();
    model.game.status = status;
    const tree = render(model);
    const fieldTree = section(tree, 'field-situation-title');
    assert.ok(
      !elements(fieldTree).some(
        (node) => node.props.className === 'ballMarker',
      ),
    );
    assert.doesNotMatch(content(fieldTree), /PHI ball|3rd & 4/);
    assert.doesNotMatch(
      content(section(tree, 'current-drive-title')),
      /7 plays · 46 yards/,
    );
    if (status === 'upcoming')
      assert.match(content(fieldTree), /Kickoff ahead/);
    if (status === 'halftime') assert.match(content(fieldTree), /Halftime/);
    if (status === 'final') assert.match(content(fieldTree), /Final/);
  }
});

void test('missing situation renders a field without inventing ball placement or possession', () => {
  const model = fixture();
  model.situation = null;
  const fieldTree = section(render(model), 'field-situation-title');
  assert.ok(
    !elements(fieldTree).some((node) => node.props.className === 'ballMarker'),
  );
  assert.match(content(fieldTree), /Field position unavailable/);
  assert.doesNotMatch(content(fieldTree), /PHI ball/);
});

void test('schematic possession direction is explicit and unknown possession is never inferred', () => {
  const model = fixture();
  model.situation!.possessionTeamId = 'DAL';
  const homeField = section(render(model), 'field-situation-title');
  const homeArrow = elements(homeField).find(
    (node) => node.props.className === 'directionArrow',
  );
  assert.equal(homeArrow?.props.d, 'M36 -7 L46 0 L36 7');
  model.situation!.possessionTeamId = 'PHI';
  const awayArrow = elements(
    section(render(model), 'field-situation-title'),
  ).find((node) => node.props.className === 'directionArrow');
  assert.equal(awayArrow?.props.d, 'M-36 -7 L-46 0 L-36 7');
  model.situation!.possessionTeamId = null;
  const unknown = section(render(model), 'field-situation-title');
  assert.ok(
    !elements(unknown).some(
      (node) => node.props.className === 'directionArrow',
    ),
  );
  assert.match(content(unknown), /Ball at Dallas Cowboys 34/);
  assert.doesNotMatch(content(unknown), /DAL ball|PHI ball/);
});

void test('current drive shows only supplied authoritative facts', () => {
  const tree = section(render(), 'current-drive-title');
  assert.match(content(tree), /PHI drive/);
  assert.match(content(tree), /7 plays · 46 yards · 3:46/);
  const model = fixture();
  model.currentDrive!.plays = null;
  model.currentDrive!.yards = null;
  model.currentDrive!.elapsedTime = null;
  assert.doesNotMatch(
    content(section(render(model), 'current-drive-title')),
    /plays|yards|3:46/,
  );
});

void test('recent tracker retains canonical newest-first order, scoring labels and supplied clock/down information', () => {
  const playsTree = section(render(), 'recent-plays-title');
  const rows = elements(playsTree).filter((node) => node.type === 'li');
  assert.match(content(rows[0]), /Q3 · 8:14.*3rd & 4.*Verified newest/);
  assert.match(
    content(rows[1]),
    /Scoring play.*Verified scoring.*PHI 17 · DAL 14/,
  );
  assert.doesNotMatch(
    content(playsTree),
    /fantasy impact|\+1\.8|possession inferred/i,
  );
});

void test('tracker bounds presentation to twenty-five plays without altering records', () => {
  const model = fixture();
  const play = model.recentPlays[0];
  model.recentPlays = Array.from({ length: 30 }, (_, index) => ({
    ...play,
    playId: `play-${index}`,
  }));
  const before = JSON.stringify(model);
  const rows = elements(section(render(model), 'recent-plays-title')).filter(
    (node) => node.type === 'li',
  );
  assert.equal(rows.length, 25);
  assert.equal(JSON.stringify(model), before);
});

void test('box score preserves normalized stat values and highlights only a matching public canonical player', () => {
  const tree = section(
    render(fixture(), { playerId: 'public-player' }),
    'game-box-score-title',
  );
  assert.match(content(tree), /Passing.*Public Quarterback.*218.*2.*0/);
  assert.match(content(tree), /Rushing.*Public Quarterback.*29/);
  assert.ok(
    elements(tree).some((node) => node.props.className === 'selectedPlayer'),
  );
  assert.match(content(tree), /Selected player/);
  const unknown = section(
    render(fixture(), { playerId: 'unknown-player' }),
    'game-box-score-title',
  );
  assert.ok(
    !elements(unknown).some(
      (node) => node.props.className === 'selectedPlayer',
    ),
  );
  assert.ok(
    elements(tree)
      .filter((node) => node.type === 'th')
      .every((node) => ['row', 'col'].includes(String(node.props.scope))),
  );
});

void test('empty public box score and play history show useful unavailable states without fake metrics', () => {
  const model = fixture();
  model.recentPlays = [];
  model.boxScore = { teams: [], players: [] };
  const text = content(render(model));
  assert.match(text, /No verified play history/);
  assert.match(text, /Box-score statistics are not available/);
  assert.doesNotMatch(text, /Passing|Receiving|0 yards/);
});

void test('refresh failure retains score and field while offering the upstream retry action', () => {
  let retries = 0;
  const tree = render(fixture(), {
    refreshing: false,
    error: 'Waiting for a game update.',
    onRetry: () => {
      retries += 1;
    },
  });
  assert.match(content(tree), /Q3 · 8:14/);
  assert.match(content(section(tree, 'field-situation-title')), /3rd & 4/);
  const retry = elements(tree).find(
    (node) => node.type === 'button' && content(node) === 'Try again',
  );
  assert.ok(retry);
  (retry.props.onClick as () => void)();
  assert.equal(retries, 1);
  assert.ok(elements(tree).some((node) => node.props.role === 'alert'));
});

void test('stored and unavailable state feedback is visible when there is no error string', () => {
  const model = fixture();
  model.freshness = 'stored';
  assert.match(
    content(component.GameCenter({ model, error: '' })),
    /latest saved game update/,
  );
  model.freshness = 'unavailable';
  assert.match(
    content(component.GameCenter({ model, error: '' })),
    /not available yet/,
  );
});

void test('field animation respects reduced motion and game values are not continuously announced', () => {
  const cssSource = readFileSync(
    new URL(
      '../components/game-center/game-center.module.css',
      import.meta.url,
    ),
    'utf8',
  );
  assert.match(cssSource, /prefers-reduced-motion: reduce/);
  assert.match(cssSource, /\.ballMarker\s*\{\s*transition: none/);
  assert.ok(!elements(render()).some((node) => 'aria-live' in node.props));
  assert.ok(
    elements(render()).some(
      (node) => node.type === 'a' && node.props.href === '/leagues',
    ),
  );
});

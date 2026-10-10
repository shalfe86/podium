import { renderMemberAvatar } from './support/member-avatar-harness';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { ContestResult } from '../lib/contracts/contest';
import type { WeekResultsProps } from '../components/league/week-results';

type Element = { type: string; props: Record<string, unknown> };
const jsx = (type: string, props: Element['props']): Element => ({
  type,
  props,
});
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== 'object' || !('type' in value)) return [];
  const node = value as Element;
  if (typeof node.type === 'function') return elements((node.type as (props: Element['props']) => unknown)(node.props));
  return [node, ...elements(node.props.children)];
}
function content(value: unknown): string {
  if (Array.isArray(value)) return value.map(content).join('');
  if (value == null || typeof value === 'boolean') return '';
  if (typeof value === 'string' || typeof value === 'number')
    return String(value);
  if (typeof value !== 'object' || !('type' in value)) return '';
  const node = value as Element;
  if (node.props['aria-hidden'] === 'true') return '';
  return content(typeof node.type === 'function' ? (node.type as (props: Element['props']) => unknown)(node.props) : node.props.children);
}

const source = readFileSync(
  new URL('../components/league/week-results.tsx', import.meta.url),
  'utf8',
);
const output = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
  },
}).outputText;
const loaded = {
  exports: {} as { WeekResults: (props: WeekResultsProps) => Element },
};
runInNewContext(output, {
  module: loaded,
  exports: loaded.exports,
  require: (dependency: string) => {
    if (dependency.endsWith('member-avatar')) return { MemberAvatar: renderMemberAvatar };
    if (dependency === 'react/jsx-runtime')
      return { jsx, jsxs: jsx, Fragment: 'fragment' };
    if (dependency.endsWith('.module.css'))
      return {
        __esModule: true,
        default: new Proxy({}, { get: (_target, key) => String(key) }),
      };
    throw new Error(
      `Unexpected historical presentation dependency: ${dependency}`,
    );
  },
});

const results: ContestResult[] = [
  {
    userId: 'beta',
    slateId: 'week-four',
    fantasyScore: '141.00',
    finish: 1,
    leaguePoints: 4,
    provisional: false,
    tied: true,
  },
  {
    userId: 'alpha',
    slateId: 'week-four',
    fantasyScore: 141,
    finish: 1,
    leaguePoints: 4,
    provisional: false,
    tied: true,
  },
  {
    userId: 'viewer',
    slateId: 'week-four',
    fantasyScore: '112.68',
    finish: 3,
    leaguePoints: 2,
    provisional: false,
    tied: false,
  },
];
function render(overrides: Partial<WeekResultsProps> = {}) {
  const calls: string[] = [];
  const tree = loaded.exports.WeekResults({
    week: 4,
    slateId: 'week-four',
    viewerId: 'viewer',
    members: [
      { userId: 'alpha', name: 'Alpha' },
      { userId: 'beta', name: 'Beta' },
      { userId: 'viewer', name: 'Viewer' },
    ],
    results,
    loaded: true,
    onBack: () => calls.push('history'),
    onCompare: (userId) => calls.push(`compare:${userId}`),
    ...overrides,
  });
  return { tree, calls };
}
function rankingRows(tree: Element) {
  const body = elements(tree).find((node) => node.type === 'tbody');
  return body ? elements(body).filter((node) => node.type === 'tr') : [];
}
function summaryValues(tree: Element) {
  const summary = elements(tree).find((node) => node.type === 'dl');
  return elements(summary)
    .filter((node) => node.type === 'dd')
    .map(content);
}
function button(tree: Element, label: string) {
  const found = elements(tree).find(
    (node) =>
      node.type === 'button' &&
      (node.props['aria-label'] === label || content(node) === label),
  );
  assert.ok(found, `Missing result action: ${label}`);
  return found;
}

void test('historical leaderboard preserves canonical order, ties, stored scores and point allocation', () => {
  const { tree } = render();
  assert.deepEqual(
    rankingRows(tree).map((row) =>
      elements(row)
        .filter((node) => node.type === 'td' || node.type === 'th')
        .map(content),
    ),
    [
      ['#1Tie', 'BetaCompare ›', '141.00', '4'],
      ['#1Tie', 'AlphaCompare ›', '141.00', '4'],
      ['#3', 'ViewerYou', '112.68', '2'],
    ],
  );
  assert.equal(
    content(elements(tree).find((node) => node.type === 'h2')),
    'Week 4 Results',
  );
  assert.equal(
    content(elements(tree).find((node) => node.type === 'caption')),
    'Week 4 final leaderboard',
  );
  assert.deepEqual(
    elements(tree)
      .filter((node) => node.type === 'th' && node.props.scope === 'col')
      .map(content),
    ['Rank', 'Member', 'FPTS', 'PP'],
  );
  assert.equal(rankingRows(tree)[2].props['data-viewer'], 'true');
  assert.ok(
    rankingRows(tree).every((row) =>
      elements(row).some(
        (node) => node.type === 'th' && node.props.scope === 'row',
      ),
    ),
  );
});

void test('other slates and provisional rows never enter selected final results or participant count', () => {
  const { tree } = render({
    results: [
      { ...results[0], userId: 'previous', slateId: 'week-three' },
      results[0],
      { ...results[1], userId: 'pending', provisional: true },
      results[1],
      results[2],
    ],
  });
  assert.equal(rankingRows(tree).length, 3);
  assert.deepEqual(summaryValues(tree), ['#3', '112.68', '2', '3']);
  assert.deepEqual(
    rankingRows(tree).map((row) => content(row)),
    [
      '#1TieBetaCompare ›141.004',
      '#1TieAlphaCompare ›141.004',
      '#3ViewerYou112.682',
    ],
  );
});

void test('viewer summary retains the authoritative tied finish and scores', () => {
  const { tree } = render({ viewerId: 'beta' });
  assert.deepEqual(summaryValues(tree), ['#1 · Tie', '141.00', '4', '3']);
  assert.equal(rankingRows(tree)[0].props['data-viewer'], 'true');
  assert.equal(rankingRows(tree)[2].props['data-viewer'], undefined);
});

void test('missing viewer result is distinct from a zero score and does not hide final league rows', () => {
  const { tree } = render({ viewerId: 'not-entered' });
  assert.deepEqual(summaryValues(tree), ['Did not enter', '—', '—', '3']);
  assert.equal(rankingRows(tree).length, 3);
  assert.ok(rankingRows(tree).every((row) => !row.props['data-viewer']));
  const zero = render({
    results: [{ ...results[2], fantasyScore: 0, leaguePoints: 0 }],
  }).tree;
  assert.deepEqual(summaryValues(zero), ['#3', '0.00', '0', '1']);
});

void test('loading and empty finalized weeks retain distinct messages without synthetic scores', () => {
  const loading = render({ loaded: false }).tree;
  assert.ok(content(loading).includes('Loading Week 4 results…'));
  assert.ok(elements(loading).some((node) => node.type === 'output'));
  assert.equal(rankingRows(loading).length, 0);
  assert.equal(summaryValues(loading).length, 0);
  const empty = render({ results: [] }).tree;
  assert.ok(
    content(empty).includes(
      'No finalized results are available for this week.',
    ),
  );
  assert.deepEqual(summaryValues(empty), ['Did not enter', '—', '—', '0']);
  assert.equal(rankingRows(empty).length, 0);
});

void test('Back returns through the history callback and comparison passes member identity only', () => {
  const { tree, calls } = render();
  (button(tree, '← Back to weekly history').props.onClick as () => void)();
  (
    button(tree, 'Compare Week 4 lineups with Beta').props.onClick as () => void
  )();
  (button(tree, 'View your Week 4 lineup').props.onClick as () => void)();
  assert.deepEqual(calls, ['history', 'compare:beta', 'compare:viewer']);
  assert.ok(
    elements(tree)
      .filter((node) => node.type === 'button')
      .every((node) => node.props.type === 'button'),
  );
  assert.equal(elements(tree).filter((node) => node.type === 'a').length, 0);
});

void test('former member results remain available without guessing player ownership', () => {
  const { tree, calls } = render({ members: [] });
  assert.equal(rankingRows(tree).length, 3);
  assert.ok(content(tree).includes('Former member'));
  (
    button(tree, 'Compare Week 4 lineups with Former member').props
      .onClick as () => void
  )();
  assert.deepEqual(calls, ['compare:beta']);
});

void test('finished leaderboard reuses photos, keeps final results and never shows submission readiness', () => {
  const { tree } = render({ members: [{ userId: 'beta', name: 'Beta', avatarSrc: 'https://storage.example/beta' }] });
  assert.ok(elements(tree).some(node => node.type === 'img' && node.props.src === 'https://storage.example/beta'));
  assert.equal(content(tree).includes('Not submitted'), false);
  assert.equal(content(tree).includes('✓ Submitted'), false);
  assert.equal(rankingRows(tree).length, 3);
});

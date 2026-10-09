import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { leagueDestinationHref } from '../lib/features/leagues/league-navigation';

type Element = { type: string; props: Record<string, unknown> };
const jsx = (type: string, props: Element['props']): Element => ({
  type,
  props,
});
function nodes(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (!value || typeof value !== 'object' || !('type' in value)) return [];
  const node = value as Element;
  return [node, ...nodes(node.props.children)];
}
const source = ts.createSourceFile(
  'connected.tsx',
  readFileSync(
    new URL('../components/connected-league.tsx', import.meta.url),
    'utf8',
  ),
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const expressions = new Map<string, ts.Expression>();
function visit(node: ts.Node) {
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
    node.left.getText(source) === 'gameDay && finishedWeeks'
  )
    expressions.set('finished', node.right);
  if (
    ts.isJsxElement(node) &&
    node.openingElement.tagName.getText(source) === 'select' &&
    node.getText(source).includes('finishedWeeks')
  )
    expressions.set('selector', node);
  ts.forEachChild(node, visit);
}
visit(source);
const names = [
  'finishedSelection',
  'data',
  'contestResponse',
  'setMember',
  'finishedWeeks',
  'completedWeeks',
  'slate',
  'busy',
  'router',
  'navigateLeagueQuery',
  'leagueId',
  'setSlate',
];
function renderExpression(name: string, context: Record<string, unknown>) {
  const expression = expressions.get(name)!;
  assert.ok(expression, name);
  const componentModule = {
    exports: {} as { render: (context: Record<string, unknown>) => Element },
  };
  runInNewContext(
    ts.transpileModule(
      `export const render=context=>{const {${names.join(',')}}=context;return ${ts.createPrinter().printNode(ts.EmitHint.Expression, expression, source)};};`,
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.ReactJSX,
        },
      },
    ).outputText,
    {
      module: componentModule,
      exports: componentModule.exports,
      require: () => ({ jsx, jsxs: jsx }),
      WeekResults: 'week-results',
      FeedbackState: 'feedback',
      leagueDestinationHref,
    },
  );
  return componentModule.exports.render(context);
}
void test('Finished Weeks reuses canonical selected final results, guards loaded identity, and keeps authorized comparison', () => {
  const results = [
    {
      userId: 'viewer',
      slateId: 'old',
      finish: 3,
      fantasyScore: '112.68',
      leaguePoints: 2,
      provisional: false,
    },
  ];
  const calls: string[] = [];
  const context = {
    finishedSelection: { id: 'old', week: 4 },
    data: {
      userId: 'viewer',
      members: [{ user_id: 'viewer', profiles: { display_name: 'Viewer' } }],
    },
    contestResponse: { context: { slateId: 'old' }, results },
    setMember: (id: string) => calls.push(id),
  };
  const detail = renderExpression('finished', context);
  assert.equal(detail.type, 'week-results');
  assert.equal(detail.props.week, 4);
  assert.equal(detail.props.slateId, 'old');
  assert.equal(detail.props.results, results);
  assert.equal(detail.props.loaded, true);
  assert.equal(detail.props.onBack, undefined);
  (detail.props.onCompare as (id: string) => void)('viewer');
  assert.deepEqual(calls, ['viewer']);
  assert.equal(
    renderExpression('finished', {
      ...context,
      contestResponse: { context: { slateId: 'other' }, results: [] },
    }).props.loaded,
    false,
  );
  assert.equal(
    renderExpression('finished', { ...context, finishedSelection: null }).type,
    'feedback',
  );
  assert.ok(!JSON.stringify(detail).includes('playerId'));
});
void test('finished selector preserves completed ordering, stays in Game Day, and Current Week retains its existing local choice', () => {
  const pushed: string[] = [];
  const selected: string[] = [];
  const weeks = [
    { id: 'old', week: 4, status: 'final' },
    { id: 'older', week: 3, status: 'final' },
  ];
  const context = {
    finishedWeeks: true,
    completedWeeks: weeks,
    data: { slates: [{ id: 'next', week: 5, status: 'upcoming' }, ...weeks] },
    slate: 'old',
    busy: false,
    leagueId: 'league',
    router: { push: (href: string) => pushed.push(href) },
    navigateLeagueQuery: (href: string) => pushed.push(href),
    setSlate: (id: string) => selected.push(id),
  };
  const finished = renderExpression('selector', context);
  assert.deepEqual(
    nodes(finished)
      .filter((n) => n.type === 'option')
      .map((n) => n.props.value),
    ['old', 'older'],
  );
  (finished.props.onChange as (e: { target: { value: string } }) => void)({
    target: { value: 'older' },
  });
  assert.deepEqual(pushed, [
    '/leagues/league?view=live&mode=finished&slate=older',
  ]);
  assert.equal(selected.length, 0);
  const current = renderExpression('selector', {
    ...context,
    finishedWeeks: false,
  });
  (current.props.onChange as (e: { target: { value: string } }) => void)({
    target: { value: 'next' },
  });
  assert.deepEqual(selected, ['next']);
});
void test('mode selector uses labeled pressed buttons with explicit current/finished callbacks', () => {
  const componentModule = {
    exports: {} as {
      GameDayModeSelector: (props: Record<string, unknown>) => Element;
    },
  };
  runInNewContext(
    ts.transpileModule(
      readFileSync(
        new URL(
          '../components/game-day/game-day-mode-selector.tsx',
          import.meta.url,
        ),
        'utf8',
      ),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.ReactJSX,
        },
      },
    ).outputText,
    {
      module: componentModule,
      exports: componentModule.exports,
      require: (name: string) =>
        name === 'react/jsx-runtime'
          ? { jsx, jsxs: jsx }
          : { __esModule: true, default: { modeSelector: 'modes' } },
    },
  );
  const changed: string[] = [];
  for (const mode of ['current', 'finished']) {
    const tree = componentModule.exports.GameDayModeSelector({
      mode,
      onChange: (next: string) => changed.push(next),
    });
    assert.equal(tree.props['aria-label'], 'Game Day view');
    const buttons = nodes(tree).filter((n) => n.type === 'button');
    assert.equal(
      buttons[mode === 'current' ? 0 : 1].props['aria-pressed'],
      true,
    );
    assert.equal(
      buttons[mode === 'current' ? 1 : 0].props['aria-pressed'],
      false,
    );
    buttons.forEach((button) => (button.props.onClick as () => void)());
  }
  assert.deepEqual(changed, ['current', 'finished', 'current', 'finished']);
});

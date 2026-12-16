import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { resolveFinalizedHistorySlates } from '../lib/features/leagues/period-selection';
import { renderMemberAvatar } from './support/member-avatar-harness';

// Execute the actual destination JSX and its existing handlers, isolated from
// ConnectedLeague's transport. No copied projection or hosted mutation runs.
type Element = { type: string; props: Record<string, unknown> };
const jsx = (type: string, props: Element['props']): Element => ({
  type,
  props,
});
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
const printer = ts.createPrinter();
const branches = new Map<string, ts.Expression>();
const dialogs = ['comparison', 'statistics', 'best'];
let dialogIndex = 0;
function visit(node: ts.Node) {
  if (
    ts.isJsxElement(node) &&
    node.openingElement.tagName.getText(source) === 'Dialog'
  ) {
    branches.set(dialogs[dialogIndex++], node);
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  ) {
    const view = /^tab === '(standings|history|members)'$/.exec(
      node.left.getText(source),
    )?.[1];
    if (view) branches.set(view, node.right);
  }
  ts.forEachChild(node, visit);
}
visit(source);
const names = [
  'data',
  'seasonStandings',
  'completedWeeks',
  'slate',
  'busy',
  'commissioner',
  'currentWeekSubmissions',
  'leagueId',
  'phase',
  'contest',
  'settingsName',
  'pct',
  'cap',
  'historyDetailId',
  'setHistoryDetailId',
  'contestResponse',
  'invite',
  'inviteCopied',
  'adjustMember',
  'adjustDelta',
  'adjustReason',
  'setSlate',
  'setMember',
  'setTab',
  'mutation',
  'setSettingsName',
  'setPct',
  'setCap',
  'setInvite',
  'setInviteCopied',
  'setAdjustMember',
  'setAdjustDelta',
  'setAdjustReason',
  'member',
  'active',
  'selectedLineup',
  'comparingOpponent',
  'finishedWeeks',
  'ownLineup',
  'ownScore',
  'ownProfile',
  'account',
  'selectedScore',
  'ROSTER',
  'livePlayer',
  'postgamePlayer',
  'statPlayer',
  'statStatus',
  'visibleStatFields',
  'playerStatLabels',
  'finalPoints',
  'bestOpen',
  'allGamesFinal',
  'bestLineup',
  'ownPostgameTotals',
  'bestPostgameTotals',
  'setStatPlayerId',
  'setBestOpen',
];
const renderers = new Map<
  string,
  (context: Record<string, unknown>) => Element
>();
for (const [view, expression] of branches) {
  const text = `export function render(context) { const { ${names.join(',')} } = context; return ${printer.printNode(ts.EmitHint.Expression, expression, source)}; }`;
  const componentModule = {
    exports: {} as { render: (context: Record<string, unknown>) => Element },
  };
  runInNewContext(
    ts.transpileModule(text, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText,
    {
      module: componentModule,
      exports: componentModule.exports,
      require: () => ({ jsx, jsxs: jsx, Fragment: 'fragment' }),
      destinationStyles: new Proxy({}, { get: (_target, key) => String(key) }),
      dialogStyles: new Proxy({}, { get: (_target, key) => String(key) }),
      WeekResults: 'week-results',
      LeaguePodium: 'league-podium',
      MemberAvatar: renderMemberAvatar,
      Dialog: 'dialog',
      DialogContent: 'popup',
      DialogTitle: 'h2',
      DialogDescription: 'p',
      window: { confirm: () => true },
    },
  );
  renderers.set(view, componentModule.exports.render);
}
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
  if (typeof value !== 'object') return '';
  if (!('props' in value)) return '';
  const node = value as Element;
  return content(typeof node.type === 'function' ? (node.type as (props: Element['props']) => unknown)(node.props) : node.props.children);
}
const members = [
  { user_id: 'viewer', role: 'member', profiles: { display_name: 'Viewer' } },
  {
    user_id: 'leader',
    role: 'commissioner',
    profiles: { display_name: 'Leader' },
  },
  { user_id: 'tied', role: 'member', profiles: { display_name: 'Another' } },
];
const results = [
  {
    user_id: 'viewer',
    slate_id: 'old',
    provisional: false,
    finish: 2,
    league_points: 3,
    fantasy_score: '90.25',
  },
  {
    user_id: 'leader',
    slate_id: 'old',
    provisional: false,
    finish: 1,
    league_points: 5,
    fantasy_score: '100',
  },
  {
    user_id: 'tied',
    slate_id: 'old',
    provisional: false,
    finish: 1,
    league_points: 5,
    fantasy_score: '100',
  },
  {
    user_id: 'viewer',
    slate_id: 'new',
    provisional: true,
    finish: 1,
    league_points: 100,
    fantasy_score: '900',
  },
];
const weeks = resolveFinalizedHistorySlates([
  { id: 'old', week: 1, status: 'final' },
  { id: 'future', week: 3, status: 'open' },
  { id: 'new', week: 2, status: 'final' },
]);
function render(view: string, overrides: Record<string, unknown> = {}) {
  const renderer = renderers.get(view);
  assert.ok(renderer);
  return renderer({
    data: {
      userId: 'viewer',
      members,
      results,
      league: {
        name: 'League',
        current_season: 2026,
        scoring_percentage: 0.5,
        maximum_scoring_positions: 3,
      },
    },
    seasonStandings: [],
    completedWeeks: weeks,
    slate: 'old',
    leagueId: 'league',
    phase: 'live',
    busy: false,
    commissioner: false,
    currentWeekSubmissions: new Set(['viewer']),
    contest: { results },
    settingsName: null,
    pct: null,
    cap: null,
    historyDetailId: null,
    contestResponse: null,
    invite: null,
    inviteCopied: false,
    adjustMember: '',
    adjustDelta: '0',
    adjustReason: '',
    member: 'viewer',
    active: { week: 4 },
    selectedLineup: null,
    comparingOpponent: false,
    finishedWeeks: false,
    ownLineup: null,
    ownScore: 0,
    ownProfile: null,
    account: null,
    selectedScore: 0,
    ROSTER: ['QB'],
    statPlayer: null,
    statStatus: 'upcoming',
    visibleStatFields: [],
    playerStatLabels: {},
    finalPoints: () => 0,
    bestOpen: false,
    allGamesFinal: false,
    bestLineup: null,
    ownPostgameTotals: { points: 0, salary: 0 },
    bestPostgameTotals: { points: 0, salary: 0 },
    ...overrides,
  });
}
function action(tree: Element, label: string) {
  const button = elements(tree).find(
    (node) => node.type === 'button' && content(node) === label,
  );
  assert.ok(button, label);
  return button;
}

void test('Scoped league dialogs preserve titles, safe empty content and return actions', () => {
  for (const [view, title, label, setter] of [
    ['comparison', 'My live roster', 'Back to leaderboard', 'setMember'],
    ['statistics', 'Player statistics', 'Back to matchup', 'setStatPlayerId'],
    ['best', 'Best Lineup · Week 4', 'Back to Game Day', 'setBestOpen'],
  ]) {
    const calls: unknown[] = [];
    const tree = render(view, {
      [setter]: (value: unknown) => calls.push(value),
    });
    assert.equal(
      elements(tree).find((node) => node.type === 'popup')?.props.className,
      'dialog',
    );
    assert.ok(content(tree).includes(title));
    const button = action(tree, label);
    assert.equal(button.props.className, 'returnAction');
    (button.props.onClick as () => void)();
    assert.deepEqual(calls, [view === 'best' ? false : null]);
  }
});

void test('Raw statistics and Best Lineup retain stored values and existing final-game guard', () => {
  const tree = render('statistics', {
    statPlayer: {
      name: 'Quarterback',
      position: 'QB',
      team: 'ARI',
      fantasy_points: 17.88,
      stats: { passing_yards: 247 },
    },
    statStatus: 'final',
    finalPoints: () => 17.88,
    visibleStatFields: ['passing_yards'],
    playerStatLabels: { passing_yards: 'Passing yards' },
  });
  assert.ok(content(tree).includes('Passing yards247'));
  assert.ok(content(tree).includes('17.9 pts'));
  assert.equal(
    render('best', { bestOpen: true, allGamesFinal: true }).props.open,
    true,
  );
  assert.equal(
    render('best', { bestOpen: true, allGamesFinal: false }).props.open,
    false,
  );
  const unavailable = render('comparison', {
    comparingOpponent: true,
    livePlayer: () => {
      throw new Error('Unavailable lineup must not be joined');
    },
  });
  assert.ok(content(unavailable).includes('No submitted lineup is available'));
});

void test('Standings retains finalized aggregation, ordering, stable ties and viewer highlighting', () => {
  const tree = render('standings');
  const rows = elements(tree)
    .filter((node) => node.type === 'tr')
    .slice(1);
  assert.deepEqual(
    rows.map((row) =>
      elements(row)
        .filter((node) => node.type === 'td' || node.type === 'th')
        .map(content),
    ),
    [
      [
        '#1',
        'LLeader100.00 FP · 1 weeks · 1 wins · 1 finishes',
        '5',
        '1',
        '1',
        '1',
        '100.00',
      ],
      [
        '#2',
        'AAnother100.00 FP · 1 weeks · 1 wins · 1 finishes',
        '5',
        '1',
        '1',
        '1',
        '100.00',
      ],
      [
        '#3',
        'VViewerYou90.25 FP · 1 weeks · 0 wins · 1 finishes',
        '3',
        '0',
        '1',
        '1',
        '90.25',
      ],
    ],
  );
  assert.equal(rows[2].props.className, 'viewerRow');
  assert.ok(
    elements(rows[2]).some(
      (node) => node.type === 'th' && node.props.scope === 'row',
    ),
  );
});

void test('History retains finalized week ordering, exact result values and selected historical navigation', () => {
  const calls: unknown[] = [];
  const tree = render('history', {
    setSlate: (id: string) => calls.push(id),
    setMember: (id: unknown) => calls.push(id),
    setTab: () => {
      throw new Error('Results must not redirect to Game Day');
    },
    setHistoryDetailId: (id: string) => calls.push(id),
  });
  const rows = elements(tree)
    .filter((node) => node.type === 'tr')
    .slice(1);
  assert.ok(content(rows[0]).startsWith('Week 2'));
  assert.ok(
    elements(rows[0]).some(
      (node) => node.props['aria-label'] === 'Did not enter',
    ),
  );
  assert.equal(rows[1].props.className, 'selectedWeek');
  assert.deepEqual(
    elements(rows[1])
      .filter((node) => node.type === 'td')
      .map(content),
    ['Week 1 ›', '#2', '90.25 FP', '+3 PP', '3 participants'],
  );
  const button = action(tree, 'Week 1 ›');
  assert.equal(button.props['aria-current'], 'true');
  (button.props.onClick as () => void)();
  assert.deepEqual(calls, ['old', null, 'old']);
  assert.equal(
    action(render('history', { busy: true }), 'Week 1 ›').props.disabled,
    true,
  );
  assert.ok(
    content(render('history', { completedWeeks: [] })).includes(
      'Your season history will build here.',
    ),
  );
});

void test('Members preserves roles and submission state without exposing commissioner actions', () => {
  const tree = render('members');
  assert.ok(content(tree).includes('ViewerYouMemberSubmitted'));
  assert.ok(content(tree).includes('LeaderCommissionerNot Submitted'));
  assert.equal(content(tree).includes('Commissioner tools'), false);
  assert.equal(
    elements(tree).some((node) => node.type === 'button'),
    false,
  );
});

void test('Commissioner controls retain self-removal guard, confirmation action and existing settings payload', () => {
  const calls: unknown[] = [];
  const tree = render('members', {
    commissioner: true,
    mutation: (...args: unknown[]) =>
      calls.push(JSON.parse(JSON.stringify(args))),
  });
  const remove = elements(tree).filter(
    (node) => node.type === 'button' && content(node) === 'Remove',
  );
  assert.deepEqual(
    remove.map((node) => node.props['aria-label']),
    ['Remove Leader', 'Remove Another'],
  );
  (remove[0].props.onClick as () => void)();
  assert.deepEqual(calls[0], [
    '/api/league',
    { leagueId: 'league', memberId: 'leader' },
    'DELETE',
  ]);
  const form = elements(tree).find((node) => node.type === 'form')!;
  (form.props.onSubmit as (event: { preventDefault: () => void }) => void)({
    preventDefault() {},
  });
  assert.deepEqual(calls[1], [
    '/api/league',
    { leagueId: 'league', name: 'League', percentage: 0.5, maximum: 3 },
    'PATCH',
  ]);
  assert.equal(action(tree, 'Recalculate final results').props.disabled, true);
  assert.equal(content(tree).includes('Exceptional score correction'), false);
  const final = render('members', { commissioner: true, phase: 'final' });
  assert.ok(content(final).includes('Exceptional score correction'));
  assert.equal(
    action(final, 'Apply correction and recalculate').props.disabled,
    true,
  );
  assert.equal(
    action(
      render('members', { commissioner: true, busy: true }),
      'Save settings',
    ).props.disabled,
    true,
  );
});

void test('Results drill-in keeps selected final week and Back inside the history destination', () => {
  const calls: unknown[] = [];
  const tree = render('history', {
    historyDetailId: 'old',
    active: { week: 1, status: 'final' },
    contestResponse: {
      results: [
        {
          userId: 'viewer',
          slateId: 'old',
          finish: 2,
          fantasyScore: 90.25,
          leaguePoints: 3,
          provisional: false,
          tied: false,
        },
      ],
    },
    setHistoryDetailId: (id: unknown) => calls.push(id),
    setMember: (id: unknown) => calls.push(id),
    setTab: () => {
      throw new Error('No route transition is allowed from weekly detail');
    },
  });
  const detail = elements(tree).find((node) => node.type === 'week-results');
  assert.ok(detail);
  assert.equal(detail.props.week, 1);
  assert.equal(detail.props.slateId, 'old');
  assert.equal(detail.props.loaded, true);
  (detail.props.onBack as () => void)();
  (detail.props.onCompare as (id: string) => void)('leader');
  assert.deepEqual(calls, [null, 'leader']);
  assert.ok(
    content(render('history', { historyDetailId: 'another' })).includes(
      'Weekly history',
    ),
  );
});

void test('Finished Weeks comparison uses final context without changing authorized roster access', () => {
  const tree = render('comparison', { finishedWeeks: true });
  assert.ok(content(tree).includes('My final roster'));
  assert.ok(content(tree).includes('Final fantasy points'));
  assert.equal(content(tree).includes('Live fantasy points'), false);
  const opponent = render('comparison', {
    finishedWeeks: true,
    comparingOpponent: true,
    selectedLineup: { name: 'Member', playerIds: [] },
  });
  assert.ok(content(opponent).includes('Final matchup · Member'));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { LeagueOverviewProps } from '../components/league/league-overview';
import type { ContestResponse } from '../lib/contracts/contest';
import type { LineupViewModel } from '../lib/features/lineup/lineup-view-model';
import { toLineupViewModel } from '../lib/features/lineup/contest-lineup-mapper';
import { summarizeOverviewEntry } from '../lib/features/leagues/overview-entry';
import {
  resolveLeagueView,
  isGameDayDestination,
} from '../lib/features/leagues/league-navigation';

const kickoff = '2026-09-13T17:00:00Z';
const before = Date.parse('2026-09-13T16:00:00Z');
const after = Date.parse('2026-09-13T18:00:00Z');
const game: LeagueOverviewProps['games'][number] = {
  gameId: 'early',
  homeTeam: 'ATL',
  awayTeam: 'TB',
  kickoff,
  status: 'upcoming',
  clock: null,
  homeScore: 0,
  awayScore: 0,
};
const later = { ...game, gameId: 'later', kickoff: '2026-09-13T20:05:00Z' };
const contest: ContestResponse = {
  context: {
    leagueId: 'league',
    slateId: 'slate',
    userId: 'viewer',
    season: 2026,
    week: 1,
  },
  players: [game, later].map((item, index) => ({
    playerId: `own-player-${index}`,
    name: `Player ${index}`,
    position: 'RB',
    team: 'ATL',
    gameId: item.gameId,
    salary: 6000,
    active: true,
    injuryStatus: null,
    jerseyNumber: null,
    currentAvailability: null,
    currentSeasonFppg: null,
    expectedFantasyPoints: null,
    opponentRank: null,
    projectionConfidence: null,
    projectionSummary: null,
  })),
  games: [game, later],
  lineups: [
    {
      lineupId: 'mine',
      userId: 'viewer',
      submittedAt: kickoff,
      lockedAt: null,
      slots: [0, 1].map((slot) => ({
        slot,
        visibility: 'visible',
        playerId: `own-player-${slot}`,
      })),
    },
    {
      lineupId: 'opponent-private-lineup',
      userId: 'opponent',
      submittedAt: kickoff,
      lockedAt: null,
      slots: [{ slot: 0, visibility: 'hidden' }],
    },
  ],
  results: [
    {
      userId: 'viewer',
      slateId: 'slate',
      finish: 2,
      fantasyScore: '125.60',
      leaguePoints: 3,
      provisional: true,
      tied: true,
    },
  ],
  scores: null,
  events: null,
  distribution: null,
  availability: null,
};
const model = toLineupViewModel(contest, {
  leagueName: 'League',
  season: 2026,
  week: 1,
  phase: 'live',
});
const props: LeagueOverviewProps = {
  season: 2026,
  week: 1,
  phase: 'upcoming',
  memberCount: 5,
  participantCount: null,
  viewerId: 'viewer',
  entry: summarizeOverviewEntry(model, 12000, undefined, before),
  standings: [
    { id: 'leader', name: 'First', rank: 1, points: 8 },
    { id: 'second', name: 'Second', rank: 2, points: 5 },
    { id: 'third', name: 'Third', rank: 3, points: 3 },
    { id: 'fourth', name: 'Fourth', rank: 4, points: 2 },
    { id: 'viewer', name: 'Viewer', rank: 5, points: 1 },
  ],
  games: [game, later],
  onNavigate: () => {},
};

// Execute the real presentation component with a tiny JSX runtime and CSS stub.
// No browser, networking, React effects or provider access is involved.
type Element = { type: string | Component; props: Record<string, unknown> };
type Component = (props: Record<string, unknown>) => unknown;
function jsx(type: Element['type'], properties: Element['props']): Element {
  return { type, props: properties };
}
const source = readFileSync(
  new URL('../components/league/league-overview.tsx', import.meta.url),
  'utf8',
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    jsx: ts.JsxEmit.ReactJSX,
  },
}).outputText;
const componentModule = {
  exports: {} as { LeagueOverview: (input: LeagueOverviewProps) => Element },
};
runInNewContext(compiled, {
  module: componentModule,
  exports: componentModule.exports,
  require: (name: string) => {
    if (name === 'react/jsx-runtime')
      return { jsx, jsxs: jsx, Fragment: 'fragment' };
    if (name.endsWith('.module.css'))
      return {
        __esModule: true,
        default: new Proxy({}, { get: (_target, key) => String(key) }),
      };
    throw new Error(`Unexpected Overview dependency: ${name}`);
  },
});
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== 'object' || !('type' in value)) return [];
  const element = value as Element;
  if (typeof element.type === 'function')
    return elements(element.type(element.props));
  return [element, ...elements(element.props.children)];
}
function content(value: unknown): string {
  if (Array.isArray(value)) return value.map(content).join('');
  if (value == null || typeof value === 'boolean') return '';
  if (typeof value === 'string' || typeof value === 'number')
    return String(value);
  if (typeof value !== 'object' || !('type' in value)) return '';
  const element = value as Element;
  return content(
    typeof element.type === 'function'
      ? element.type(element.props)
      : element.props.children,
  );
}
function render(overrides: Partial<LeagueOverviewProps> = {}) {
  return componentModule.exports.LeagueOverview({ ...props, ...overrides });
}
function click(tree: Element, label: string) {
  const button = elements(tree).find(
    (node) => node.type === 'button' && content(node).trim() === label,
  );
  assert.ok(button, `Missing action: ${label}`);
  (button.props.onClick as () => void)();
}

void test('saved entry summary uses existing salaries, per-player kickoff rules, and result values', () => {
  const summary = summarizeOverviewEntry(
    model,
    12345,
    contest.results![0],
    after,
  )!;
  assert.deepEqual(summary, {
    submitted: true,
    filledSlots: 2,
    rosterSize: 9,
    salary: 12345,
    lockedPlayers: 1,
    editability: 'partial',
    result: { rank: 2, score: 125.6, points: 3, provisional: true, tied: true },
  });
  assert.equal(
    summarizeOverviewEntry(model, 12000, undefined, before)?.editability,
    'editable',
  );
  assert.equal(
    summarizeOverviewEntry(
      model,
      12000,
      undefined,
      Date.parse('2026-09-13T21:00:00Z'),
    )?.editability,
    'locked',
  );
  const final: LineupViewModel = {
    ...model,
    context: { ...model.context, phase: 'final' },
  };
  assert.equal(
    summarizeOverviewEntry(final, 12000, undefined, before)?.editability,
    'locked',
  );
});

void test('live/invalid game facts retain the canonical gameHasStarted interpretation; missing facts are not declared editable', () => {
  for (const updated of [
    { ...model.games[0], status: 'live' as const },
    { ...model.games[0], kickoff: 'invalid' },
  ]) {
    const input = { ...model, games: [updated, model.games[1]] };
    assert.equal(
      summarizeOverviewEntry(input, 12000, undefined, before)?.lockedPlayers,
      1,
    );
  }
  assert.equal(
    summarizeOverviewEntry({ ...model, games: [] }, 12000, undefined, before)
      ?.editability,
    null,
  );
  assert.equal(summarizeOverviewEntry(null, 0, undefined, before), null);
});

void test('Overview projects only the saved owner entry; opponent slots never enter the presentation summary', () => {
  const changed: ContestResponse = {
    ...contest,
    lineups: [
      contest.lineups![0],
      {
        ...contest.lineups![1],
        slots: [
          { slot: 0, visibility: 'visible', playerId: 'opponent-revealed-id' },
        ],
      },
    ],
  };
  const changedModel = toLineupViewModel(changed, model.context);
  const original = summarizeOverviewEntry(
    model,
    12000,
    contest.results![0],
    after,
  );
  assert.deepEqual(
    summarizeOverviewEntry(changedModel, 12000, contest.results![0], after),
    original,
  );
  const serialized = JSON.stringify(original);
  assert.equal(serialized.includes('player-'), false);
  assert.equal(serialized.includes('lineup'), false);
  assert.equal(serialized.includes('opponent'), false);
  const output = content(render({ entry: original }));
  assert.equal(output.includes('opponent-revealed-id'), false);
  assert.equal(output.includes('opponent-private-lineup'), false);
});

void test('upcoming submitted and unsubmitted states remain distinct from contest state and editing', () => {
  const submitted = content(render());
  assert.ok(submitted.includes('Submitted'));
  assert.ok(submitted.includes('Prepare your entry'));
  assert.ok(submitted.includes('Editable'));
  assert.ok(submitted.includes('2 / 9 filled'));
  assert.ok(submitted.includes('$12,000'));
  assert.ok(submitted.includes('Edit lineup'));
  const unsubmitted = content(
    render({
      entry: { ...props.entry!, submitted: false, filledSlots: 0, salary: 0 },
    }),
  );
  assert.ok(unsubmitted.includes('Not submitted'));
  assert.ok(unsubmitted.includes('Build lineup'));
});

void test('live entry shows authoritative weekly result separately from season position', () => {
  const output = content(
    render({
      phase: 'live',
      participantCount: 4,
      entry: summarizeOverviewEntry(model, 12000, contest.results![0], after),
    }),
  );
  for (const expected of [
    'Contest underway',
    '4 participants',
    'Week rank#2',
    'Tied',
    'Fantasy points125.60',
    'Podium Points3',
    'Provisional result',
    'Partially locked · 1 player',
    'Your season position: #5 · 1 Podium Points',
    'Open Game Day',
  ]) {
    assert.ok(output.includes(expected), expected);
  }
});

void test('final entry labels final results and full locking without relabeling entry submission', () => {
  const entry = summarizeOverviewEntry(
    { ...model, context: { ...model.context, phase: 'final' } },
    12000,
    { ...contest.results![0], provisional: false },
    before,
  );
  const output = content(render({ phase: 'final', entry }));
  for (const expected of [
    'Contest complete',
    'Submitted',
    'Finalized result',
    'Fully locked',
    'View results',
    'View lineup',
  ]) {
    assert.ok(output.includes(expected), expected);
  }
  assert.equal(output.includes('Edit lineup'), false);
});

void test('standings preview preserves supplied ranking, includes own row outside the top three, and never duplicates it', () => {
  const tree = render();
  const rows = elements(tree)
    .filter((node) => node.type === 'tr')
    .slice(1);
  assert.deepEqual(
    rows.map((row) => content(row)),
    ['#1First8', '#2Second5', '#3Third3', '#5ViewerYou1'],
  );
  assert.ok(rows[3].props.className === 'viewerRow');
  const topViewer = elements(render({ viewerId: 'second' }))
    .filter((node) => node.type === 'tr')
    .slice(1);
  assert.equal(topViewer.length, 3);
  assert.equal(
    topViewer.filter((row) => content(row).includes('SecondYou')).length,
    1,
  );
  const reordered = [
    { id: 'viewer', name: 'Already ranked', rank: 8, points: 1 },
    props.standings[0],
  ];
  const preserved = elements(render({ standings: reordered }))
    .filter((node) => node.type === 'tr')
    .slice(1);
  assert.ok(content(preserved[0]).startsWith('#8Already ranked'));
});

void test('NFL summary renders kickoff in Eastern time and only existing live scores/status/clock', () => {
  const output = content(
    render({
      games: [
        game,
        {
          ...later,
          status: 'live',
          clock: 'Q2 04:12',
          awayScore: 10,
          homeScore: 7,
        },
        { ...game, gameId: 'half', status: 'halftime' },
        { ...game, gameId: 'final', status: 'final' },
      ],
    }),
  );
  for (const expected of [
    'TB at ATL',
    '1:00 PM ET',
    '10 – 7',
    'Live · Q2 04:12',
    'Halftime',
    'Final',
  ]) {
    assert.ok(output.includes(expected), expected);
  }
  assert.equal(
    content(render({ games: [{ ...game, kickoff: 'invalid' }] })).includes(
      'Kickoff unavailable',
    ),
    true,
  );
  assert.equal(content(render({ games: [game] })).includes('0 – 0'), false);
});

void test('quick actions preserve the existing lineup/live/standings/history/members destinations', () => {
  const selections: string[] = [];
  const onNavigate: LeagueOverviewProps['onNavigate'] = (view) =>
    selections.push(view);
  const upcoming = render({ onNavigate });
  for (const label of [
    'Edit lineup',
    'View Game Day',
    'Full standings',
    'Results & history →',
    'League members →',
  ])
    click(upcoming, label);
  const live = render({ phase: 'live', onNavigate });
  click(live, 'Open Game Day');
  click(live, 'View lineup');
  const final = render({ phase: 'final', onNavigate });
  click(final, 'View results');
  click(final, 'View lineup');
  assert.deepEqual(selections, [
    'lineup',
    'live',
    'standings',
    'history',
    'members',
    'live',
    'lineup',
    'history',
    'lineup',
  ]);
});

void test('initial/missing slate states do not misrepresent an unknown saved entry as unsubmitted', () => {
  const loading = content(render({ entry: null }));
  assert.ok(loading.includes('Awaiting contest data'));
  assert.equal(loading.includes('Not submitted'), false);
  const empty = content(
    render({ week: null, entry: null, games: [], standings: [] }),
  );
  assert.ok(empty.includes('Waiting for the next published slate'));
  assert.ok(empty.includes('Matchups will appear when a slate is published.'));
  assert.equal(empty.includes('Week 1'), false);
});

void test('Overview uses semantic sections, table headings, meaningful actions and no commissioner controls', () => {
  const tree = elements(render());
  assert.deepEqual(tree.filter((node) => node.type === 'h2').map(content), [
    'My entry',
    'Season standings',
    'NFL matchups',
    'Around the league',
  ]);
  assert.equal(
    tree.some((node) => node.type === 'h1'),
    false,
    'PageHeader belongs to LeagueShell',
  );
  assert.ok(
    tree
      .filter((node) => node.type === 'section')
      .every((node) => typeof node.props['aria-labelledby'] === 'string'),
  );
  assert.ok(
    tree
      .filter((node) => node.type === 'th')
      .every((node) => ['row', 'col'].includes(String(node.props.scope))),
  );
  assert.ok(
    tree
      .filter((node) => node.type === 'button')
      .every((node) => node.props.type === 'button' && content(node).trim()),
  );
  assert.ok(tree.some((node) => node.type === 'ul'));
  assert.ok(tree.some((node) => node.type === 'dl'));
  for (const forbidden of [
    'Commissioner tools',
    'League Settings',
    'Stat changes',
    'Weekly leaderboard',
  ]) {
    assert.equal(content(render()).includes(forbidden), false);
  }
});

void test('Overview and Game Day have independent composition; historical Game Day keeps the live view mapping', () => {
  const connected = readFileSync(
    new URL('../components/connected-league.tsx', import.meta.url),
    'utf8',
  );
  const overviewBranch = connected
    .split("{tab === 'overview' && (")[1]
    .split('{gameDay && gameDayModel && (')[0];
  assert.ok(overviewBranch.includes('<LeagueOverview'));
  assert.equal(overviewBranch.includes('scoring_audit'), false);
  assert.equal(overviewBranch.includes('lineups='), false);
  assert.ok(overviewBranch.includes('result.userId === data.userId'));
  const gameDayBranch = connected
    .split('{gameDay && gameDayModel && (')[1]
    .split("{tab === 'standings' && (")[0];
  assert.ok(gameDayBranch.includes('<GameDay'));
  assert.ok(gameDayBranch.includes('live={liveResource.data}'));
  assert.equal(gameDayBranch.includes('<LeagueOverview'), false);
  assert.equal(isGameDayDestination(resolveLeagueView('overview')), false);
  assert.equal(isGameDayDestination(resolveLeagueView('live')), true);
  assert.ok(
    connected.includes("setTab('live');"),
    'historical selection still goes to Game Day',
  );
});

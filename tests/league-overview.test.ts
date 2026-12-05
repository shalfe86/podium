import { renderMemberAvatar } from './support/member-avatar-harness';
import { resolveMotionStub } from './support/motion-stubs';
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
    { id: 'leader', name: 'First', rank: 1, points: 8, fantasyPoints: 444.48 },
    { id: 'second', name: 'Second', rank: 2, points: 5, fantasyPoints: 300.11 },
    { id: 'third', name: 'Third', rank: 3, points: 3, fantasyPoints: 252.13 },
    { id: 'fourth', name: 'Fourth', rank: 4, points: 2, fantasyPoints: 210.12 },
    { id: 'viewer', name: 'Viewer', rank: 5, points: 1, fantasyPoints: 180.47 },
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
let expandedState: boolean | undefined;
const componentModule = {
  exports: {} as { LeagueOverview: (input: LeagueOverviewProps) => Element },
};
const podiumModule = { exports: {} };
runInNewContext(
  ts.transpileModule(
    readFileSync(
      new URL('../components/league/league-podium.tsx', import.meta.url),
      'utf8',
    ),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  ).outputText,
  {
    module: podiumModule,
    exports: podiumModule.exports,
    require: (name: string) => {
      if (name === 'react')
        return { useState: <T,>(initial: T) => [initial, () => {}] };
      if (name === './member-avatar') return { MemberAvatar: renderMemberAvatar };
      if (name === 'react/jsx-runtime')
        return { jsx, jsxs: jsx, Fragment: 'fragment' };
      const motionStub = resolveMotionStub(name, jsx);
      if (motionStub !== undefined) return motionStub;
      if (name === 'lucide-react')
        return { Crown: (input: Element['props']) => jsx('svg', input) };
      if (name.endsWith('.module.css'))
        return {
          __esModule: true,
          default: new Proxy({}, { get: (_target, key) => String(key) }),
        };
      throw new Error(`Unexpected podium dependency: ${name}`);
    },
  },
);
runInNewContext(compiled, {
  module: componentModule,
  exports: componentModule.exports,
  require: (name: string) => {
    if (name === 'react')
      return {
        useState: (initial: boolean) => {
          expandedState ??= initial;
          return [
            expandedState,
            (next: (value: boolean) => boolean) => {
              expandedState = next(expandedState!);
            },
          ];
        },
      };
    if (name === 'react/jsx-runtime')
      return { jsx, jsxs: jsx, Fragment: 'fragment' };
    if (name.endsWith('.module.css'))
      return {
        __esModule: true,
        default: new Proxy({}, { get: (_target, key) => String(key) }),
      };
    if (name === './member-avatar') return { MemberAvatar: renderMemberAvatar };
    if (name === './league-podium') return podiumModule.exports;
    const motionStub = resolveMotionStub(name, jsx);
    if (motionStub !== undefined) return motionStub;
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
function render(
  overrides: Partial<LeagueOverviewProps> = {},
  retainState = false,
) {
  if (!retainState) expandedState = undefined;
  return componentModule.exports.LeagueOverview({ ...props, ...overrides });
}
function click(tree: Element, label: string) {
  const button = elements(tree).find(
    (node) => node.type === 'button' && content(node).trim() === label,
  );
  assert.ok(button, `Missing action: ${label}`);
  (button.props.onClick as () => void)();
}

void test('podium, chasing pack and expanded standings reuse accepted member photos without enlarging geometry', () => {
  const standings = Array.from({ length: 9 }, (_, index) => ({
    id: `member-${index}`, name: `Member ${index}`, rank: index + 1,
    points: 10 - index, fantasyPoints: 125.5, avatarSrc: index === 2 ? null : `https://storage.example/${index}`,
  }));
  const initial = render({ standings });
  const images = elements(initial).filter(node => node.type === 'img');
  assert.equal(images.length, 5);
  assert.equal(images.filter(node => String(node.props.src).endsWith('/2')).length, 0);
  click(initial, 'Show all standings');
  const expanded = render({ standings }, true);
  assert.equal(elements(expanded).filter(node => node.type === 'img').length, 8);
  assert.ok(content(expanded).includes('125.50 FP'));
});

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
    'Your season position: #5 · 1 PP',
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
    ['#4FFourth210.12 FP2', '#5VViewerYou180.47 FP1'],
  );
  assert.ok(rows[1].props.className === 'viewerRow');
  const topViewer = elements(render({ viewerId: 'second' }))
    .filter((node) => node.type === 'tr')
    .slice(1);
  assert.equal(topViewer.length, 2);
  assert.equal(
    topViewer.filter((row) => content(row).includes('SecondYou')).length,
    0,
  );
  const reordered = [
    {
      id: 'viewer',
      name: 'Already ranked',
      rank: 8,
      points: 1,
      fantasyPoints: 180.47,
    },
    props.standings[0],
  ];
  const preserved = elements(render({ standings: reordered }))
    .filter((node) => node.type === 'tr')
    .slice(1);
  assert.ok(content(preserved[0]).startsWith('#8ARAlready ranked'));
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

void test('same-day upcoming matchups share a date heading while differing dates keep row context', () => {
  const sameDay = elements(render({ games: [game, later] }));
  const schedule = sameDay.find(
    (node) => node.props['aria-labelledby'] === 'overview-games-title',
  )!;
  assert.ok(content(schedule).includes('Week 1 schedule · Sun, Sep 13'));
  const rows = elements(schedule).filter((node) => node.type === 'li');
  assert.deepEqual(rows.map(content), [
    'TB at ATL1:00 PM ET',
    'TB at ATL4:05 PM ET',
  ]);
  const nextDay = { ...later, kickoff: '2026-09-14T20:05:00Z' };
  const varied = elements(render({ games: [game, nextDay] })).find(
    (node) => node.props['aria-labelledby'] === 'overview-games-title',
  )!;
  assert.ok(content(varied).includes('Sun, Sep 13'));
  assert.ok(content(varied).includes('Mon, Sep 14'));
  assert.equal(content(varied).includes('Week 1 schedule · Sun'), false);
  const mixed = content(
    render({
      games: [game, { ...later, status: 'live' }],
    }),
  );
  assert.equal(mixed.includes('Week 1 schedule · Sun'), false);
  assert.ok(mixed.includes('Sun, Sep 13'));
});

void test('compact entry retains saved roster, salary and editability without redundant build guidance', () => {
  const output = content(
    render({
      entry: { ...props.entry!, submitted: false, filledSlots: 0, salary: 0 },
    }),
  );
  for (const expected of [
    'Not submitted',
    '0 / 9 filled',
    '$0 / $50K',
    'Editable',
    'Build lineup',
  ]) {
    assert.ok(output.includes(expected), expected);
  }
  assert.equal(output.includes('Choose your starting nine'), false);
  assert.equal(output.includes('Review your lineup before kickoff'), false);
});

void test('quick actions preserve the existing lineup/live/standings/history/members destinations', () => {
  const selections: string[] = [];
  const onNavigate: LeagueOverviewProps['onNavigate'] = (view) =>
    selections.push(view);
  const upcoming = render({ onNavigate });
  for (const label of [
    'Edit lineup',
    'View Game Day',
    'Finished weeks →',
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
    'Current Podium',
    'The chasing pack',
    'My entry',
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
    .split('{gameDay && !finishedWeeks && gameDayModel && (')[0];
  assert.ok(overviewBranch.includes('<LeagueOverview'));
  assert.equal(overviewBranch.includes('scoring_audit'), false);
  assert.equal(overviewBranch.includes('lineups='), false);
  assert.ok(overviewBranch.includes('result.userId === data.userId'));
  const gameDayBranch = connected
    .split('{gameDay && !finishedWeeks && gameDayModel && (')[1]
    .split("{tab === 'standings' && (")[0];
  assert.ok(gameDayBranch.includes('<GameDay'));
  assert.ok(gameDayBranch.includes('live={liveResource.data}'));
  assert.equal(gameDayBranch.includes('<LeagueOverview'), false);
  assert.equal(isGameDayDestination(resolveLeagueView('overview')), false);
  assert.equal(isGameDayDestination(resolveLeagueView('live')), true);
  assert.ok(
    connected.includes('setHistoryDetailId(week.id);'),
    'Results drill-in keeps its selected historical week inside Results',
  );
});

void test('Overview leads with the original 2/1/3 podium and keeps viewer context beside it', () => {
  const tree = elements(render({ viewerId: 'second' }));
  const places = tree.filter(
    (node) =>
      node.type === 'li' && String(node.props.className).startsWith('place '),
  );
  assert.deepEqual(
    places.map((node) => node.props.className),
    ['place place2', 'place place1', 'place place3'],
  );
  assert.deepEqual(places.map(content), [
    '2nd placeSSecondYou5 League Pts300.1 FPTS',
    '1st placeFFirst8 League Pts444.5 FPTS',
    '3rd placeTThird3 League Pts252.1 FPTS',
  ]);
  assert.equal(places[0].props['data-viewer'], 'true');
  assert.equal(places[1].props['data-viewer'], undefined);
  assert.ok(
    tree.findIndex(
      (node) => node.props['aria-label'] === 'Season podium leaders',
    ) <
      tree.findIndex(
        (node) => node.props['aria-labelledby'] === 'overview-entry-title',
      ),
  );
  assert.ok(content(render()).includes('Your season position: #5 · 1 PP'));
  assert.ok(
    tree
      .filter((node) => node.type === 'svg')
      .every((node) => node.props['aria-hidden'] === 'true'),
  );
});

void test('podium preserves authoritative rank assignments with equal points and sparse entries', () => {
  const tied = props.standings
    .slice(0, 3)
    .map((row) => ({ ...row, points: 5, fantasyPoints: 300.11 }));
  const placeNames = (input: LeagueOverviewProps['standings']) =>
    elements(render({ standings: input }))
      .filter(
        (node) =>
          node.type === 'li' &&
          String(node.props.className).startsWith('place '),
      )
      .map(content);
  assert.deepEqual(placeNames([tied[2], tied[0], tied[1]]), [
    '2nd placeSSecond5 League Pts300.1 FPTS',
    '1st placeFFirst5 League Pts300.1 FPTS',
    '3rd placeTThird5 League Pts300.1 FPTS',
  ]);
  assert.deepEqual(placeNames([tied[0]]), [
    '1st placeFFirst5 League Pts300.1 FPTS',
  ]);
  assert.deepEqual(placeNames([tied[0], tied[1]]), [
    '2nd placeSSecond5 League Pts300.1 FPTS',
    '1st placeFFirst5 League Pts300.1 FPTS',
  ]);
  const empty = content(render({ standings: [] }));
  assert.ok(
    empty.includes('Season standings will appear here as league members join.'),
  );
  assert.equal(empty.includes('All ranked members are shown'), false);
});

void test('chasing pack defaults to exactly the next three and expands/collapses remaining authoritative rows inline', () => {
  const rows = [
    ...props.standings,
    ...[6, 7, 8, 9].map((rank) => ({
      id: `member-${rank}`,
      name: `Member ${rank}`,
      rank,
      points: 0,
      fantasyPoints: 123.45,
    })),
  ];
  const input = { standings: rows, viewerId: 'member-9' };
  const getRows = (tree: Element) =>
    elements(tree)
      .filter((node) => node.type === 'tr')
      .slice(1);
  const initial = render(input);
  assert.deepEqual(
    getRows(initial).map((row) => content(row).slice(0, 2)),
    ['#4', '#5', '#6'],
  );
  assert.ok(content(initial).includes('Your season position: #9'));
  const toggle = elements(initial).find(
    (node) => node.props['aria-controls'] === 'overview-standings-rows',
  )!;
  assert.equal(toggle.props['aria-expanded'], false);
  click(initial, 'Show all standings');
  const expanded = render(input, true);
  assert.equal(getRows(expanded).length, 6);
  assert.ok(getRows(expanded).at(-1)?.props.className === 'viewerRow');
  assert.equal(
    elements(expanded).find((node) => node.props['aria-controls'])?.props[
      'aria-expanded'
    ],
    true,
  );
  click(expanded, 'Show fewer');
  assert.equal(getRows(render(input, true)).length, 3);
  assert.equal(
    getRows(render({ ...input, initiallyExpanded: true })).length,
    6,
  );
});

void test('live contest without a submitted entry retains Build lineup access for future players', () => {
  const selections: string[] = [];
  const tree = render({ phase: 'live', entry: { ...props.entry!, submitted: false, filledSlots: 0, salary: 0, editability: 'editable' }, onNavigate: view => selections.push(view) });
  click(tree, 'Build lineup');
  assert.deepEqual(selections, ['lineup']);
});

import { showPregameSubmissionStatus } from '../lib/features/game-day/pregame-status';
import { renderMemberAvatar } from './support/member-avatar-harness';
import { test } from 'node:test';
import { resolveMotionStub } from './support/motion-stubs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type {
  ContestLiveState,
  ContestReadScope,
} from '../lib/contracts/contest-read-models';
import type { GameDayProps } from '../components/game-day/game-day';
import type { GameDayViewModel } from '../lib/features/game-day/game-day-view-model';
import { gameDayScore } from '../lib/features/game-day/game-day-view-model';
import { gameCenterHref } from '../lib/features/game-center/game-center-navigation';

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
  const node = elements(tree).find(
    (item) =>
      item.type === 'button' &&
      (item.props['aria-label'] === label || content(item) === label),
  );
  assert.ok(node, `Missing button: ${label}`);
  return node;
}
function section(tree: unknown, id: string): Element {
  const node = elements(tree).find(
    (item) => item.type === 'section' && item.props['aria-labelledby'] === id,
  );
  assert.ok(node, `Missing labelled section: ${id}`);
  return node;
}
function fixture(): GameDayViewModel {
  const game = {
    gameId: 'game',
    homeTeam: 'ATL',
    awayTeam: 'TB',
    kickoff: '2026-10-18T17:00:00Z',
    status: 'live' as const,
    clock: '8:14',
    homeScore: 17,
    awayScore: 14,
  };
  const viewer = {
    userId: 'viewer',
    slateId: 'selected-slate',
    name: 'Current viewer',
    viewer: true,
    fantasyScore: '12.75',
    finish: 2,
    leaguePoints: 8,
    provisional: true,
    tied: true,
  };
  return {
    context: {
      leagueId: 'league',
      slateId: 'selected-slate',
      season: 2026,
      week: 7,
      status: 'live',
      firstKickoff: game.kickoff,
    },
    phase: 'live',
    historical: false,
    viewerId: 'viewer',
    viewerName: 'Current viewer',
    viewerResult: viewer,
    submitted: true,
    players: [
      {
        slot: 1,
        label: 'QB',
        visibility: 'visible',
        playerId: 'quarterback',
        name: 'Public Quarterback',
        position: 'QB',
        team: 'ATL',
        game,
        fantasyScore: 12.75,
        statistics: [{ label: 'Pass yds', value: 200 }],
      },
      { slot: 2, label: 'RB', visibility: 'empty' },
      { slot: 3, label: 'RB', visibility: 'hidden' },
    ],
    games: [game],
    leaderboard: [
      {
        ...viewer,
        userId: 'opponent',
        name: 'Other member',
        viewer: false,
        fantasyScore: '19.25',
        finish: 1,
        tied: false,
        leaguePoints: 10,
      },
      viewer,
    ],
    remainingStandings: [],
    members: [
      { userId: 'viewer', name: 'Current viewer' },
      { userId: 'opponent', name: 'Other member' },
    ],
    memberCount: 2,
    distribution: {
      participantCount: 2,
      scoringPositions: 2,
      scoringPercentage: '50',
      maximumScoringPositions: 4,
    },
    recentActivity: [
      {
        id: 1,
        name: 'Public Quarterback',
        delta: 2.5,
        createdAt: '2026-10-18T18:00:00Z',
      },
    ],
    allGamesFinal: false,
  };
}

// Execute the real destination JSX with a local delta stub. No React effects,
// browser, transport subscription, hosted fetch or production job is mounted.
function harness(
  deltas = {
    players: {} as Record<string, number>,
    viewer: null as number | null,
  },
) {
  const source = readFileSync(
    new URL('../components/game-day/game-day.tsx', import.meta.url),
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
    exports: {} as { GameDay: (props: GameDayProps) => unknown },
  };
  const scopes: ContestReadScope[] = [];
  const snapshots: (ContestLiveState | null)[] = [];
  const calls: string[] = [];
  const require = (dependency: string): unknown => {
    if (dependency === 'next/link') return { __esModule: true, default: (props: Element['props']) => jsx('a', props) };
    if (dependency === '@/lib/features/game-center/game-center-navigation') return { gameCenterHref };
    if (dependency.endsWith('member-avatar')) return { MemberAvatar: renderMemberAvatar };
    if (dependency === 'react/jsx-runtime')
      return { jsx, jsxs: jsx, Fragment: 'fragment' };
    const motionStub = resolveMotionStub(dependency, jsx);
    if (motionStub !== undefined) return motionStub;
    if (dependency.endsWith('.module.css'))
      return {
        __esModule: true,
        default: new Proxy({}, { get: (_target, key) => String(key) }),
};
    if (dependency === '@/lib/features/game-day/game-day-view-model')
      return { gameDayScore };
    if (dependency === './use-pregame-status') return { usePregameStatus: (model: GameDayViewModel) => showPregameSubmissionStatus(model, Date.parse('2026-10-18T16:00:00Z')) };
    if (dependency === './use-fantasy-deltas')
      return {
        useFantasyDeltas: (
          scope: ContestReadScope,
          live: ContestLiveState | null,
        ) => {
          scopes.push(scope);
          snapshots.push(live);
          return deltas;
        },
      };
    throw new Error(`Unexpected Game Day dependency: ${dependency}`);
  };
  runInNewContext(output, {
    module: loaded,
    exports: loaded.exports,
    require,
    Date,
    fetch: () => {
      throw new Error('Game Day presentation must not fetch');
    },
  });
  const render = (overrides: Partial<GameDayProps> = {}) =>
    loaded.exports.GameDay({
      model: fixture(),
      live: null,
      connection: 'Connected',
      refreshing: false,
      onLineup: () => calls.push('lineup'),
      onResults: () => calls.push('history'),
      onStandings: () => calls.push('standings'),
      onMember: (id) => calls.push(`member:${id}`),
      onPlayer: (id) => calls.push(`player:${id}`),
      onBestLineup: () => calls.push('best-lineup'),
      ...overrides,
    });
  return { render, calls, scopes, snapshots };
}

void test('viewer scoreboard puts authoritative fantasy score, finish, tie, Podium Points and entry state first', () => {
  const tree = harness().render();
  const scoreboard = section(tree, 'game-day-score-title');
  assert.deepEqual(
    elements(scoreboard)
      .filter((node) => node.type === 'dd')
      .map(content),
    ['12.75', '#2Tied', '8'],
  );
  assert.ok(content(scoreboard).includes('Lineup submitted'));
  assert.ok(content(scoreboard).includes('2 participants'));
  assert.ok(content(scoreboard).includes('Provisional result'));
  assert.equal(
    elements(tree).find((node) => node.type === 'section'),
    scoreboard,
  );
});

void test('upcoming context shows kickoff and member readiness without a lineup-building action or fabricated scores', () => {
  const model = fixture();
  model.phase = 'upcoming';
  model.context.status = 'upcoming';
  model.viewerResult = null;
  model.submitted = false;
  model.distribution = null;
  model.leaderboard = [];
  model.games = model.games.map((game) => ({
    ...game,
    status: 'upcoming',
    clock: null,
  }));
  model.players = model.players.map((row) =>
    row.visibility === 'visible'
      ? { ...row, game: model.games[0], fantasyScore: null, statistics: [] }
      : row,
  );
  const tree = harness().render({ model });
  assert.ok(content(tree).includes('Upcoming'));
  assert.ok(content(tree).includes('No lineup submitted'));
  assert.equal(content(tree).includes('Submit your starting nine'), false);
  assert.ok(content(tree).includes('2 members'));
  assert.equal(
    elements(tree).some(
      (node) => node.type === 'button' && content(node) === 'Build Lineup',
    ),
    false,
  );
  const games = section(tree, 'nfl-scoreboard-title');
  assert.deepEqual(
    elements(games)
      .filter((node) => node.type === 'dd')
      .map(content),
    ['—', '—'],
  );
  assert.ok(content(games).includes('ET'));
  assert.equal(
    elements(tree).some(
      (node) =>
        node.props['aria-label'] ===
        "View Public Quarterback's game statistics",
    ),
    false,
  );
  assert.ok(
    content(section(tree, 'live-leaderboard-title')).includes(
      'Other member',
    ),
  );
  assert.equal(
    elements(section(tree, 'live-leaderboard-title'))
      .filter((node) => node.type === 'td')
      .every((node) => content(node) === 'Unavailable'),
    true,
  );
});

void test('live roster makes player, slot, matchup, supplied clock, locked context and stored score readable', () => {
  const tree = harness().render();
  const lineup = section(tree, 'live-lineup-title');
  assert.ok(content(lineup).includes('QB'));
  assert.ok(content(lineup).includes('Public Quarterback'));
  assert.ok(content(lineup).includes('QB · ATL · TB @ ATL'));
  assert.ok(content(lineup).includes('Live · 8:14 · Locked'));
  assert.ok(content(lineup).includes('Pass yds200'));
  assert.ok(
    elements(lineup).some(
      (node) =>
        node.props['aria-label'] === 'Public Quarterback: 12.75 fantasy points',
    ),
  );
});

void test('empty and opaque rows have no profile action, inferred score or identifying detail', () => {
  const tree = harness().render();
  const lineup = section(tree, 'live-lineup-title');
  assert.ok(content(lineup).includes('No player selected'));
  assert.ok(content(lineup).includes('Player not visible'));
  assert.ok(content(lineup).includes('Identity remains hidden'));
  const hidden = elements(lineup).find(
    (node) =>
      node.type === 'li' && content(node).includes('Identity remains hidden'),
  )!;
  assert.equal(
    elements(hidden).some((node) => node.type === 'button'),
    false,
  );
  assert.equal(content(hidden).includes('FPTS'), false);
  assert.equal(JSON.stringify(hidden).includes('playerId'), false);
});

void test('final historical presentation stays distinct from live and keeps Results and Best Lineup actions', () => {
  const model = fixture();
  model.phase = 'final';
  model.historical = true;
  model.context.status = 'final';
  model.context.week = 4;
  model.allGamesFinal = true;
  model.viewerResult = { ...model.viewerResult!, provisional: false };
  model.games = model.games.map((game) => ({
    ...game,
    status: 'final',
    clock: null,
  }));
  const f = harness();
  const tree = f.render({ model });
  assert.ok(content(tree).includes('Historical contest · Week 4'));
  assert.ok(content(tree).includes('Final fantasy score'));
  assert.ok(content(tree).includes('Final rank'));
  assert.ok(content(tree).includes('Final leaderboard'));
  assert.ok(content(tree).includes('Final result'));
  (button(tree, 'Finished Weeks').props.onClick as () => void)();
  (button(tree, 'Best Lineup').props.onClick as () => void)();
  assert.deepEqual(f.calls, ['history', 'best-lineup']);
});

void test('lineup, season standings, member comparison and player statistics keep their explicit callback targets', () => {
  const f = harness();
  const tree = f.render();
  for (const label of [
    'View Lineup',
    'Season Standings',
    'Compare lineups with Other member',
    "View Public Quarterback's game statistics",
  ])
    (button(tree, label).props.onClick as () => void)();
  assert.deepEqual(f.calls, [
    'lineup',
    'standings',
    'member:opponent',
    'player:quarterback',
  ]);
  (
    button(tree, 'View live roster matchup with Other member').props
      .onClick as () => void
  )();
  assert.equal(f.calls.at(-1), 'member:opponent');
});

void test('leaderboard uses labelled table headers, preserves rows and highlights the viewer semantically', () => {
  const tree = harness().render();
  const board = section(tree, 'live-leaderboard-title');
  assert.equal(
    content(elements(board).find((node) => node.type === 'caption')),
    'Weekly fantasy leaderboard',
  );
  assert.deepEqual(
    elements(board)
      .filter((node) => node.type === 'th' && node.props.scope === 'col')
      .map(content),
    ['Rank', 'Member', 'FPTS', 'PP'],
  );
  assert.deepEqual(
    elements(board)
      .filter((node) => node.type === 'td')
      .map(content),
    ['#1', '19.25', '10Provisional', '#2Tie', '12.75', '8Provisional'],
  );
  assert.ok(
    content(
      elements(board).find((node) => node.props.className === 'viewerRow'),
    ).includes('You'),
  );
});

void test('the full league appears above the own lineup and NFL scoreboard with obvious comparison actions', () => {
  const model = fixture();
  model.leaderboard = Array.from({ length: 9 }, (_, index) => ({
    ...model.leaderboard[0],
    userId: `member-${index}`,
    name: `Member ${index}`,
    finish: index + 1,
  }));
  model.members = [];
  const f = harness();
  const tree = f.render({ model });
  const sections = elements(tree)
    .filter((node) => node.type === 'section')
    .map((node) => node.props['aria-labelledby']);
  assert.deepEqual(sections, [
    'game-day-score-title',
    'live-leaderboard-title',
    'live-lineup-title',
    'nfl-scoreboard-title',
  ]);
  const board = section(tree, 'live-leaderboard-title');
  assert.equal(
    elements(board).filter(
      (node) => node.type === 'th' && node.props.scope === 'row',
    ).length,
    9,
  );
  assert.equal(
    elements(board).some((node) => node.type === 'details'),
    false,
  );
  (button(tree, 'Compare lineups with Member 8').props.onClick as () => void)();
  assert.deepEqual(f.calls, ['member:member-8']);
});

void test('NFL scoreboard uses supplied teams, home/away scores and clock without guessing quarter or tracker data', () => {
  const tree = harness().render();
  const games = section(tree, 'nfl-scoreboard-title');
  assert.ok(content(games).includes('Live · 8:14'));
  assert.ok(
    elements(games).some((node) => node.props['aria-label'] === 'TB at ATL'),
  );
  assert.deepEqual(
    elements(games)
      .filter((node) => node.type === 'dd')
      .map(content),
    ['14', '17'],
  );
  assert.ok(
    elements(games).some((node) => node.props['aria-label'] === 'TB score'),
  );
  assert.ok(
    elements(games).some((node) => node.props['aria-label'] === 'ATL score'),
  );
  for (const unavailable of [
    'Q3',
    'Possession',
    'Down',
    'Distance',
    'Drive',
    'Red zone',
  ])
    assert.equal(content(games).includes(unavailable), false);
  const model = fixture();
  model.games[0].status = 'halftime';
  assert.ok(
    content(
      section(harness().render({ model }), 'nfl-scoreboard-title'),
    ).includes('Halftime'),
  );
});

void test('persisted activity remains unrendered while signed changes appear only as transient deltas', () => {
  const model = fixture();
  model.recentActivity[0].delta = -1.25;
  const tree = harness({
    players: { quarterback: -1.25 },
    viewer: null,
  }).render({ model });
  assert.equal(
    elements(tree).some(
      (node) => node.props['aria-labelledby'] === 'fantasy-activity-title',
    ),
    false,
  );
  assert.equal(
    elements(tree).some((node) => node.type === 'time'),
    false,
  );
  assert.ok(content(tree).includes('−1.25'));
  assert.equal(content(tree).includes('Recent fantasy activity'), false);
});

void test('transient deltas are visually signed and aria-hidden while authoritative scores remain unchanged', () => {
  const f = harness({ players: { quarterback: -1.25 }, viewer: 3.5 });
  const tree = f.render();
  const deltas = elements(tree).filter((node) =>
    String(node.props.className).startsWith('delta '),
  );
  assert.deepEqual(deltas.map(content), ['+3.50', '−1.25']);
  assert.ok(deltas.every((node) => node.props['aria-hidden'] === 'true'));
  assert.ok(
    elements(tree).some(
      (node) =>
        node.props['aria-label'] === 'Public Quarterback: 12.75 fantasy points',
    ),
  );
  assert.equal(
    elements(tree).some((node) => node.props['aria-live']),
    false,
  );
  assert.deepEqual(JSON.parse(JSON.stringify(f.scopes[0])), {
    leagueId: 'league',
    slateId: 'selected-slate',
    userId: 'viewer',
  });
  assert.equal(f.snapshots[0], null);
});

void test('connection states and live refresh use existing controller values without another transport lifecycle', () => {
  for (const connection of [
    'Offline · showing last update',
    'Reconnecting…',
    'Connecting',
  ])
    assert.ok(content(harness().render({ connection })).includes(connection));
  assert.ok(
    content(harness().render({ refreshing: true })).includes(
      'Updating scores…',
    ),
  );
  assert.equal(
    content(harness().render()).includes('Live updates connected'),
    false,
  );
  const source = readFileSync(
    new URL('../components/game-day/game-day.tsx', import.meta.url),
    'utf8',
  );
  for (const transport of [
    'fetch(',
    'setInterval(',
    'browserClient(',
    '.channel(',
  ])
    assert.equal(source.includes(transport), false);
});

void test('empty resource feedback preserves missing results, games and activity without alternate calculations', () => {
  const model = fixture();
  model.viewerResult = null;
  model.games = [];
  model.leaderboard = [];
  model.members = [];
  model.recentActivity = [];
  const tree = harness().render({ model });
  assert.deepEqual(
    elements(section(tree, 'game-day-score-title'))
      .filter((node) => node.type === 'dd')
      .map(content),
    ['—', '—', '—'],
  );
  assert.ok(
    content(tree).includes('No results have been recorded for this week yet.'),
  );
  assert.ok(
    content(tree).includes('No NFL games are available for this slate yet.'),
  );
  assert.equal(content(tree).includes('Recent fantasy activity'), false);
});

void test('reduced-motion disables delta animation and ConnectedLeague keeps dedicated Game Day plus historical selection', () => {
  const css = readFileSync(
    new URL('../components/game-day/game-day.module.css', import.meta.url),
    'utf8',
  );
  assert.match(
    css,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.delta\s*\{\s*animation:\s*none;/,
  );
  const source = readFileSync(
    new URL('../components/connected-league.tsx', import.meta.url),
    'utf8',
  );
  assert.match(source, /<GameDay\s+model=\{gameDayModel\}/);
  assert.match(source, /live=\{liveResource\.data\}/);
  assert.match(
    source,
    /setSlate\(week\.id\);\s*setMember\(null\);\s*setHistoryDetailId\(week\.id\);/,
  );
  assert.match(source, /tab === 'overview'[^]*?<LeagueOverview/);
});

void test('visible player game context links by schedule identity without replacing player statistics', () => {
  const f = harness();
  const model = fixture();
  model.games[0].scheduleGameId = '11000000-0000-4000-8000-000000000001';
  const tree = f.render({ model });
  const links = elements(tree).filter(item => item.type === 'a');
  const gameLink = links.find(item => String(item.props['aria-label']).startsWith('View NFL game:'));
  assert.ok(gameLink);
  assert.equal(gameLink.props.href, '/games/11000000-0000-4000-8000-000000000001');
  assert.equal(links.filter(item => String(item.props.href).startsWith('/games/')).length, 1);
  const stats = button(tree, "View Public Quarterback's game statistics");
  (stats.props.onClick as () => void)();
  assert.ok(f.calls.includes('player:quarterback'));
});

void test('current live ticker removes redundant NFL section while preserving viewer game links and final fallback', () => {
  const f = harness();
  const tree = f.render({ showNflScoreboard: false });
  assert.equal(elements(tree).filter(item => item.props['aria-labelledby'] === 'nfl-scoreboard-title').length, 0);
  assert.ok(section(tree, 'live-lineup-title'));
  assert.ok(section(f.render({ showNflScoreboard: true }), 'nfl-scoreboard-title'));
});

void test('pregame member rows show batched avatars and boolean readiness, without a wall of score placeholders', () => {
  const model = fixture();
  model.phase = 'upcoming';
  model.context.status = 'upcoming';
  model.games[0].status = 'upcoming';
  model.members[0].submitted = true;
  model.members[0].avatarSrc = 'https://storage.example/viewer';
  model.members[1].submitted = false;
  const f = harness();
  const tree = f.render({ model });
  const league = section(tree, 'live-leaderboard-title');
  assert.ok(content(league).includes('✓ Submitted'));
  assert.ok(content(league).includes('Not submitted'));
  assert.equal(content(league).includes('FPTS'), false);
  assert.ok(elements(league).some(node => node.type === 'img' && node.props.src === model.members[0].avatarSrc));
  (button(tree, 'Other member, lineup not submitted, compare lineups').props.onClick as () => void)();
  assert.ok(f.calls.includes('member:opponent'));
  model.phase = 'live';
  model.leaderboard[0].avatarSrc = 'https://storage.example/opponent';
  const live = section(f.render({ model }), 'live-leaderboard-title');
  assert.equal(content(live).includes('Not submitted'), false);
  assert.ok(content(live).includes('FPTS'));
  assert.ok(elements(live).some(node => node.type === 'img' && node.props.src === model.leaderboard[0].avatarSrc));
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
  gameCenterHref,
  gameCenterReturnHref,
  isCanonicalId,
} from '../lib/features/game-center/game-center-navigation';

const gameId = '11000000-0000-4000-8000-000000000001';
const playerId = '22000000-0000-4000-8000-000000000002';
const leagueId = '33000000-0000-4000-8000-000000000003';

void test('game route uses only canonical schedule identity and validated optional context', () => {
  assert.equal(
    gameCenterHref({ scheduleGameId: gameId }, playerId, leagueId),
    `/games/${gameId}?player=${playerId}&league=${leagueId}`,
  );
  assert.equal(gameCenterHref({ scheduleGameId: '401772830' }), null);
  assert.equal(gameCenterHref({ scheduleGameId: null }), null);
  assert.equal(
    gameCenterHref(
      { scheduleGameId: gameId },
      'hidden',
      'https://other.example',
    ),
    `/games/${gameId}`,
  );
  assert.equal(isCanonicalId('../401772830'), false);
  assert.equal(gameCenterReturnHref('//other.example'), '/leagues');
  assert.equal(
    gameCenterReturnHref(leagueId),
    `/leagues/${leagueId}?view=live`,
  );
  const slateId = '44000000-0000-4000-8000-000000000004';
  assert.equal(
    gameCenterHref({ scheduleGameId: gameId }, playerId, leagueId, {
      finished: true,
      slateId,
    }),
    `/games/${gameId}?player=${playerId}&league=${leagueId}&mode=finished&slate=${slateId}`,
  );
  assert.equal(
    gameCenterReturnHref(leagueId, 'finished', slateId),
    `/leagues/${leagueId}?view=live&mode=finished&slate=${slateId}`,
  );
  assert.equal(
    gameCenterReturnHref(leagueId, 'finished', '../unsafe'),
    `/leagues/${leagueId}?view=live`,
  );
});

// Execute the actual comparison renderer, so hidden branches cannot inspect pool data.
void test('comparison reveals a game link only after existing hidden/upcoming guards', () => {
  const source = readFileSync(
    new URL('../components/connected-league.tsx', import.meta.url),
    'utf8',
  );
  const ast = ts.createSourceFile(
    'connected-league.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  let declaration: ts.VariableDeclaration | undefined;
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText(ast) === 'livePlayer'
    )
      declaration = node;
    ts.forEachChild(node, visit);
  };
  visit(ast);
  assert.ok(declaration?.initializer);
  const jsx = (type: unknown, props: Record<string, unknown>) => ({
    type,
    props,
  });
  const render = (hidden: boolean, status: string, finished = false, own = false, score?: number) => {
    const environment = {
      exports: {},
      require: () => ({ jsx, jsxs: jsx }),
      players: hidden
        ? {
            find: () => {
              throw new Error('Hidden slot inspected pool');
            },
          }
        : [{ id: playerId, name: 'Visible Player With A Very Long Full Name', gameId: 'contest-game' }],
      games: [{ id: 'contest-game', status, homeTeam: 'ATL', awayTeam: 'TB' }],
      contestResponse: {
        games: [
          {
            gameId: 'contest-game',
            scheduleGameId: gameId,
            homeTeam: 'ATL',
            awayTeam: 'TB',
          },
        ],
      },
      adapted: { playerScores: score == null ? {} : { [playerId]: score } },
      finishedWeeks: finished,
      slate: '44000000-0000-4000-8000-000000000004',
      leagueId,
      gameCenterHref,
      setStatPlayerId: () => {},
      Link: 'a',
      dialogStyles: { gameLink: 'game-link', playerScoreLine: 'score-line' },
    };
    const output = ts.transpileModule(
      `const render = ${declaration!.initializer!.getText(ast)}; render;`,
      {
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
        },
        fileName: 'comparison.tsx',
      },
    ).outputText;
    return (
      runInNewContext(output, environment) as (
        id: string,
        own: boolean,
      ) => unknown
    )(hidden ? 'hidden' : playerId, own);
  };
  assert.equal(JSON.stringify(render(true, 'live')).includes('/games/'), false);
  assert.equal(
    JSON.stringify(render(false, 'upcoming')).includes('/games/'),
    false,
  );
  assert.ok(
    JSON.stringify(render(false, 'live')).includes(
      `/games/${gameId}?player=${playerId}`,
    ),
  );
  assert.ok(
    JSON.stringify(render(false, 'final', true)).includes(
      'mode=finished&slate=44000000-0000-4000-8000-000000000004',
    ),
  );
  const upcoming = JSON.stringify(render(false, 'upcoming', false, true));
  assert.ok(upcoming.includes('Not started'));
  assert.ok(upcoming.includes(`/games/${gameId}`));
  const live = JSON.stringify(render(false, 'live', false, true, 17));
  assert.ok(live.includes('17.0 pts'));
  assert.ok(live.includes('LIVE'));
  assert.ok(live.includes('score-line'));
  assert.ok(live.includes('Visible Player With A Very Long Full Name'));
  assert.ok(live.includes('"title":"Visible Player With A Very Long Full Name"'));
  assert.ok(JSON.stringify(render(false, 'live')).includes('0.0 pts'));
  assert.ok(JSON.stringify(render(false, 'final')).includes('FINAL'));
  assert.match(source, /onClick=\{\(\) => setStatPlayerId\(player.id\)\}/);
  assert.match(source, /onOpenChange=\{\(open\) => !open && setMember\(null\)\}/);
  assert.match(source, /onClick=\{\(\) => setMember\(null\)\}[^]*?Back to leaderboard/);
});

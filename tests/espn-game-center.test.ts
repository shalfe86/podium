import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { GameCenterIdentity } from '../lib/contracts/game-center';
import { normalizeEspnGameCenter } from '../lib/providers/espn-game-center';

function fixture(name: string) {
  return JSON.parse(
    readFileSync(
      new URL(`./fixtures/game-center/${name}.json`, import.meta.url),
      'utf8',
    ),
  );
}
const observedAt = '2026-10-09T12:00:00.000Z';
const identity: GameCenterIdentity = {
  scheduleGameId: '11111111-1111-4111-8111-111111111111',
  season: 2025,
  week: 1,
  kickoff: '2025-09-07T17:00:00.000Z',
  status: 'live',
  externalId: '401772830',
  externalHomeTeamId: '1',
  externalAwayTeamId: '27',
  home: { teamId: 'ATL', abbreviation: 'ATL', name: 'Atlanta Falcons' },
  away: { teamId: 'TB', abbreviation: 'TB', name: 'Tampa Bay Buccaneers' },
};
function finalInput() {
  return {
    identity,
    summary: fixture('espn-final-summary'),
    observedAt,
    playerIds: new Map([['3052587', 'baker-canonical']]),
    playerPositions: new Map([['baker-canonical', 'QB' as const]]),
  };
}
// Deterministic live variant: these are verified core/status and play-end field
// shapes, not an archived actual live snapshot. The real source samples are final.
function liveInput() {
  const input = finalInput();
  const lastPlay = fixture('espn-core-pass');
  input.summary.header.competitions[0].status = {
    type: {
      state: 'in',
      name: 'STATUS_IN_PROGRESS',
      shortDetail: '14:54 - 1st',
    },
  };
  const activeDrive = { ...input.summary.drives.previous[0] };
  delete activeDrive.result;
  delete activeDrive.displayResult;
  delete activeDrive.end;
  input.summary.drives.current = activeDrive;
  const ref = `http://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/${identity.externalId}/competitions/${identity.externalId}`;
  return {
    ...input,
    status: {
      $ref: `${ref}/status`,
      period: 1,
      displayClock: '14:54',
      type: {
        state: 'in',
        name: 'STATUS_IN_PROGRESS',
        shortDetail: '14:54 - 1st',
      },
    },
    situation: {
      $ref: `${ref}/situation`,
      lastPlay: { $ref: `${ref}/plays/${lastPlay.id}` },
      down: 1,
      distance: 10,
      yardLine: 46,
      isRedZone: false,
    },
    lastPlay,
  };
}

void test('captured interception end identifies the new possessing team rather than the passing team', () => {
  const summary = fixture('espn-final-second-game');
  const lastPlay = fixture('espn-turnover-play');
  assert.equal(lastPlay.start.team.id, '6');
  assert.equal(lastPlay.end.team.id, '27');
  const id = {
    ...identity,
    externalId: '401872980',
    externalHomeTeamId: '6',
    home: { teamId: 'DAL', abbreviation: 'DAL', name: 'Dallas Cowboys' },
  };
  // Constructed active snapshot around a captured structured turnover. It is
  // not a captured live situation; the agreement gate is exercised explicitly.
  const status = {
    period: 3,
    displayClock: '10:43',
    type: { state: 'in', name: 'STATUS_IN_PROGRESS' },
  };
  summary.header.competitions[0].status = status;
  const ref =
    'http://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/401872980/competitions/401872980';
  const result = normalizeEspnGameCenter({
    identity: id,
    summary,
    status,
    lastPlay,
    situation: {
      $ref: `${ref}/situation`,
      lastPlay: { $ref: `${ref}/plays/${lastPlay.id}` },
      down: 1,
      distance: 10,
      yardLine: 75,
    },
    observedAt,
  });
  assert.equal(result.situation?.possessionTeamId, 'TB');
  assert.deepEqual(result.situation?.position, { yardsFromHomeGoalLine: 75 });
});

void test('real final summary preserves canonical identity, exact scores and cumulative player stat normalization', () => {
  const result = normalizeEspnGameCenter(finalInput());
  assert.equal(result.game.scheduleGameId, identity.scheduleGameId);
  assert.equal(result.game.status, 'final');
  assert.equal(result.game.homeScore, 20);
  assert.equal(result.game.awayScore, 23);
  assert.equal(result.game.period, null);
  assert.equal(result.game.clock, null);
  assert.equal(result.situation, null);
  assert.equal(result.currentDrive, null);
  const baker = result.boxScore.players.find(
    (row) => row.playerId === 'baker-canonical',
  )!;
  assert.equal(baker.position, 'QB');
  assert.equal(baker.stats.passingYards, 167);
  assert.equal(baker.stats.passingTD, 3);
  assert.equal(baker.stats.rushingYards, 39);
  assert.deepEqual(
    result.boxScore.teams.find((row) => row.teamId === 'TB'),
    { teamId: 'TB', totalYards: 260, firstDowns: 16, turnovers: 0 },
  );
});

void test('real upcoming summary has no fake zero score, game stats or current situation', () => {
  const id = {
    ...identity,
    externalId: '401872981',
    externalHomeTeamId: '30',
    externalAwayTeamId: '21',
    status: 'upcoming' as const,
    home: { teamId: 'JAX', abbreviation: 'JAX', name: 'Jacksonville Jaguars' },
    away: { teamId: 'PHI', abbreviation: 'PHI', name: 'Philadelphia Eagles' },
  };
  const result = normalizeEspnGameCenter({
    identity: id,
    summary: fixture('espn-upcoming-summary'),
    observedAt,
  });
  assert.equal(result.game.status, 'upcoming');
  assert.equal(result.game.homeScore, null);
  assert.equal(result.game.awayScore, null);
  assert.equal(result.game.period, null);
  assert.equal(result.game.clock, null);
  assert.deepEqual(result.boxScore, { teams: [], players: [] });
  assert.deepEqual(result.recentPlays, []);
  assert.equal(result.situation, null);
});

void test('real core status supplies period and display clock without parsing label text', () => {
  const input = finalInput();
  const summary = fixture('espn-final-second-game');
  const id = {
    ...identity,
    externalId: '401872980',
    externalHomeTeamId: '6',
    home: { teamId: 'DAL', abbreviation: 'DAL', name: 'Dallas Cowboys' },
  };
  const result = normalizeEspnGameCenter({
    ...input,
    identity: id,
    summary,
    status: fixture('espn-core-status'),
    situation: fixture('espn-core-situation'),
    lastPlay: fixture('espn-core-play'),
  });
  assert.equal(result.game.period, 4);
  assert.equal(result.game.clock, '0:00');
  assert.equal(result.game.status, 'final');
  assert.equal(result.situation, null);
});

void test('same-event live situation must agree with exact structured last-play end before accepting possession', () => {
  const result = normalizeEspnGameCenter(liveInput());
  assert.deepEqual(result.situation, {
    possessionTeamId: 'ATL',
    down: 1,
    distance: 10,
    position: { yardsFromHomeGoalLine: 46 },
    goalToGo: false,
    redZone: false,
  });
  assert.equal(result.game.period, 1);
  assert.equal(result.game.clock, '14:54');
});

void test('core current-drive reference must match known drive, not the latest completed drive', () => {
  const input = liveInput();
  assert.equal(
    normalizeEspnGameCenter(input).currentDrive?.driveId,
    '4017728301',
  );
  input.lastPlay.drive.$ref = input.lastPlay.drive.$ref.replace(
    '4017728301?',
    '999999?',
  );
  assert.equal(normalizeEspnGameCenter(input).currentDrive, null);
  delete input.lastPlay.drive;
  assert.equal(normalizeEspnGameCenter(input).currentDrive, null);
});

void test('completed or other-team current wrapper cannot become the current drive', () => {
  const input = liveInput();
  delete input.summary.drives.current;
  assert.equal(normalizeEspnGameCenter(input).currentDrive, null);
  input.summary.drives.current = { ...input.summary.drives.previous[0] };
  assert.equal(normalizeEspnGameCenter(input).currentDrive, null);
  const live = liveInput();
  live.summary.drives.current.team = { id: '27' };
  assert.equal(normalizeEspnGameCenter(live).currentDrive, null);
});

void test('mismatched or invalid current situation fails closed', () => {
  for (const correction of [
    { down: 0 },
    { down: -1 },
    { down: 5 },
    { distance: 11 },
    { yardLine: 101 },
    { yardLine: 47 },
  ]) {
    const input = liveInput();
    Object.assign(input.situation, correction);
    assert.equal(normalizeEspnGameCenter(input).situation, null);
  }
  const input = liveInput();
  input.lastPlay.end.team.$ref = input.lastPlay.end.team.$ref.replace(
    '/teams/1?',
    '/teams/999?',
  );
  assert.equal(normalizeEspnGameCenter(input).situation, null);
});

void test('halftime and final suppress stale possession, down, position and current drive', () => {
  for (const type of [
    { state: 'in', description: 'Halftime' },
    { state: 'post', completed: true, description: 'Final' },
  ]) {
    const input = liveInput();
    Object.assign(input.status, { type });
    if (type.state === 'post')
      input.summary.header.competitions[0].status = { type };
    const result = normalizeEspnGameCenter(input);
    assert.equal(result.situation, null);
    assert.equal(result.currentDrive, null);
  }
});

void test('final core with nonfinal summary is rejected instead of labeling older scores final', () => {
  const input = liveInput();
  Object.assign(input.status, {
    type: { state: 'post', completed: true, name: 'STATUS_FINAL' },
  });
  assert.throws(
    () => normalizeEspnGameCenter(input),
    /final status requires a final summary/,
  );
});

void test('final summary cannot reopen against a stale live core status', () => {
  const input = liveInput();
  input.summary.header.competitions[0].status =
    fixture('espn-final-summary').header.competitions[0].status;
  const result = normalizeEspnGameCenter(input);
  assert.equal(result.game.status, 'final');
  assert.equal(result.game.period, null);
  assert.equal(result.game.clock, null);
  assert.equal(result.situation, null);
  assert.equal(result.currentDrive, null);
});

void test('halftime summary suppresses an inconsistent live core situation', () => {
  const input = liveInput();
  input.summary.header.competitions[0].status = {
    type: { state: 'in', name: 'STATUS_HALFTIME', description: 'Halftime' },
  };
  const result = normalizeEspnGameCenter(input);
  assert.equal(result.game.status, 'halftime');
  assert.equal(result.game.period, null);
  assert.equal(result.game.clock, null);
  assert.equal(result.situation, null);
  assert.equal(result.currentDrive, null);
});

void test('upcoming summary does not authorize possession from a mismatched live core read', () => {
  const input = liveInput();
  input.summary.header.competitions[0].status = {
    type: { state: 'pre', name: 'STATUS_SCHEDULED' },
  };
  assert.equal(normalizeEspnGameCenter(input).situation, null);
  assert.equal(normalizeEspnGameCenter(input).currentDrive, null);
});

void test('live first-half and second-half deterministic variants preserve supplied period/clock', () => {
  for (const [period, displayClock] of [
    [1, '14:54'],
    [3, '08:14'],
  ] as const) {
    const input = liveInput();
    Object.assign(input.status, { period, displayClock });
    assert.equal(normalizeEspnGameCenter(input).game.period, period);
    assert.equal(normalizeEspnGameCenter(input).game.clock, displayClock);
  }
});

void test('verified home-origin position remains fixed for home and away drives', () => {
  const result = normalizeEspnGameCenter(finalInput());
  assert.deepEqual(
    result.drives.find((d) => d.driveId === '4017728301')?.startPosition,
    { yardsFromHomeGoalLine: 35 },
  );
  const summary = fixture('espn-final-second-game');
  const input = {
    ...finalInput(),
    summary,
    identity: { ...identity, externalId: '401872980', externalHomeTeamId: '6' },
  };
  const second = normalizeEspnGameCenter(input);
  assert.deepEqual(
    second.drives.find((d) => d.driveId === '4018729801')?.startPosition,
    { yardsFromHomeGoalLine: 30 },
  );
  assert.deepEqual(
    second.drives.find((d) => d.driveId === '4018729802')?.startPosition,
    { yardsFromHomeGoalLine: 73 },
  );
});

void test('drives retain chronological start period and clock ordering after corrections', () => {
  const input = finalInput();
  input.summary.drives.previous.reverse();
  const drives = normalizeEspnGameCenter(input).drives;
  const seconds = (value: string) =>
    Number(value.split(':')[0]) * 60 + Number(value.split(':')[1]);
  for (let i = 1; i < drives.length; i++) {
    assert.ok(drives[i].startPeriod! >= drives[i - 1].startPeriod!);
    if (drives[i].startPeriod === drives[i - 1].startPeriod)
      assert.ok(
        seconds(drives[i].startClock!) <= seconds(drives[i - 1].startClock!),
      );
  }
});

void test('goal-to-go uses structured down-distance label, never English play narration', () => {
  const result = normalizeEspnGameCenter(finalInput());
  const goal = result.recentPlays.find((p) => p.playId === '4017728302567');
  assert.equal(goal?.goalToGo, true);
  const input = liveInput();
  input.lastPlay.text = 'First and goal touchdown';
  delete input.lastPlay.end.shortDownDistanceText;
  assert.equal(normalizeEspnGameCenter(input).situation?.goalToGo, null);
});

void test('stable play IDs correct in place, dedupe and order newest-first by supplied sequence', () => {
  const input = finalInput();
  const drives = input.summary.drives.previous;
  const play = {
    ...drives[0].plays[1],
    text: 'Corrected authoritative description',
    homeScore: 6,
  };
  drives.push({ ...drives[0], id: 'additional-drive', plays: [play] });
  const result = normalizeEspnGameCenter(input);
  assert.equal(
    result.recentPlays.filter((p) => p.playId === play.id).length,
    1,
  );
  const corrected = result.recentPlays.find((p) => p.playId === play.id);
  // The bounded tracker may omit an older corrected play; use an isolated slice.
  input.summary.drives.previous = [drives[0], drives.at(-1)];
  const isolated = normalizeEspnGameCenter(input);
  assert.equal(
    isolated.recentPlays.find((p) => p.playId === play.id)?.text,
    'Corrected authoritative description',
  );
  assert.equal(
    isolated.recentPlays.find((p) => p.playId === play.id)?.homeScore,
    6,
  );
  for (let i = 1; i < result.recentPlays.length; i++)
    assert.ok(
      result.recentPlays[i - 1].sequence! >= result.recentPlays[i].sequence!,
    );
  assert.ok(result.recentPlays.length <= 25);
  assert.ok(corrected || result.recentPlays.length === 25);
});

void test('scoring plays preserve supplied score and missing play fields remain nullable', () => {
  const input = finalInput();
  input.summary.drives.previous = [
    {
      id: 'drive',
      plays: [
        { id: 'missing', text: 'Available description' },
        {
          id: 'score',
          sequenceNumber: '200',
          text: 'Scoring description',
          scoringPlay: true,
          homeScore: '7',
          awayScore: '0',
        },
      ],
    },
  ];
  const result = normalizeEspnGameCenter(input);
  assert.equal(result.recentPlays[0].scoringPlay, true);
  assert.equal(result.recentPlays[0].homeScore, 7);
  const missing = result.recentPlays[1];
  assert.equal(missing.period, null);
  assert.equal(missing.clock, null);
  assert.equal(missing.teamId, null);
  assert.equal(missing.startPosition, null);
  assert.equal(missing.sequence, null);
});

void test('rejects previous game/team and mismatched source resources', () => {
  const input = finalInput();
  assert.throws(
    () =>
      normalizeEspnGameCenter({
        ...input,
        identity: { ...identity, externalId: '999' },
      }),
    /identity mismatch/,
  );
  assert.throws(
    () =>
      normalizeEspnGameCenter({
        ...input,
        identity: { ...identity, externalHomeTeamId: '999' },
      }),
    /team identity mismatch/,
  );
  for (const key of ['status', 'situation', 'lastPlay'] as const) {
    const live = liveInput();
    live[key].$ref = live[key].$ref.replace('401772830', '999');
    assert.throws(() => normalizeEspnGameCenter(live), /identity mismatch/);
  }
});

void test('public read model omits provider payloads, participant references, league data and computed fantasy impact', () => {
  const result = normalizeEspnGameCenter(liveInput());
  const json = JSON.stringify(result);
  assert.doesNotMatch(
    json,
    /\$ref|participants|providerUpdatedAt|scoring_audit|lineup|fantasyImpact|fantasy_points|sports\.core/,
  );
  assert.equal(
    result.boxScore.players.find((p) => p.playerId === 'baker-canonical')?.stats
      .passingTD,
    3,
  );
});

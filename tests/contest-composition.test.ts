import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ContestContext, ContestResponse } from '../lib/contracts/contest';
import {
  mapContestAvailability, mapContestLive, mapContestResponse, mapContestStable,
  type CurrentAvailabilityRecord, type EnrichedContestPlayer,
} from '../lib/server/contest-mapper';
import { canComposeContestResponse, composeContestResponse, matchesContestScope } from '../lib/features/contest/compose-contest';

const context: ContestContext = {
  leagueId: 'league-one', slateId: 'slate-two', userId: 'viewer', season: 2026, week: 2,
};
const snapshot: CurrentAvailabilityRecord = {
  status: 'out', injury_status: 'Knee', captured_at: '2026-09-13T15:00:00Z', practice_squad: false,
};

function fixture() {
  const player: EnrichedContestPlayer = {
    player_id: 'player-one', game_id: 'game-one', salary: 6500,
    expected_fantasy_points: '18.30',
    nfl_players: {
      name: 'Receiver', position: 'WR', team_id: 'ATL',
      injury_status: null, jersey_number: 8, active: true,
    },
    games: {
      id: 'game-one', home_team: 'ATL', away_team: 'TB', kickoff: '2026-09-13T17:00:00Z',
      status: 'live', clock: 'Q2 04:12', home_score: 7, away_score: 10,
    },
    current_season_fppg: 12.25, opponent_rank: 13,
    projection_confidence: 0.8, projection_summary: 'Expected opportunity',
    current_availability: snapshot,
  };
  const input = {
    context,
    players: [player],
    visibleLineups: [{
      id: 'opponent-lineup', user_id: 'opponent', submitted_at: '2026-09-13T16:00:00Z',
      locked_at: null,
      lineup_players: [{ slot: 0, player_id: 'hidden' }, { slot: 1, player_id: 'revealed-player' }],
    }],
    results: [{
      user_id: 'opponent', slate_id: 'slate-two', fantasy_score: '14.20',
      finish: 1, league_points: 3, provisional: true, tied: false,
    }],
    distribution: {
      participant_count: 5, scoring_positions: 3, scoring_percentage: '0.60', maximum_scoring_positions: 10,
    },
    scores: [{
      player_id: 'player-one', fantasy_points: '14.20', stats: { receptions: 4, receivingYards: 102 },
      games: { slate_id: 'slate-two' },
    }],
    events: [{
      id: 1, player_id: 'player-one', delta: -2.2, stats_before: { receivingYards: 124 },
      stats_after: { receivingYards: 102 }, created_at: '2026-09-13T18:00:00Z',
    }],
    availability: [{
      player_id: 'player-one', game_id: 'game-one', availability_status: 'active',
      available_for_game: true, catalog_snapshot_at: '2026-09-13T13:00:00Z', locked_at: null,
    }],
  };
  const stable = mapContestStable(input);
  const live = mapContestLive({ ...input, games: input.players });
  const availability = mapContestAvailability(context, new Map([['player-one', snapshot]]));
  return { input, stable, live, availability };
}

// Independent expected output of the pre-split mapper, including numeric strings and hidden slots.
const expected: ContestResponse = {
  context,
  players: [{
    playerId: 'player-one', gameId: 'game-one', salary: 6500, name: 'Receiver', position: 'WR',
    team: 'ATL', injuryStatus: null, jerseyNumber: 8, active: true,
    expectedFantasyPoints: '18.30', currentSeasonFppg: 12.25, opponentRank: 13,
    projectionConfidence: 0.8, projectionSummary: 'Expected opportunity',
    currentAvailability: {
      status: 'out', injuryStatus: 'Knee', capturedAt: '2026-09-13T15:00:00Z', practiceSquad: false,
    },
  }],
  games: [{
    gameId: 'game-one', homeTeam: 'ATL', awayTeam: 'TB', kickoff: '2026-09-13T17:00:00Z',
    status: 'live', clock: 'Q2 04:12', homeScore: 7, awayScore: 10,
  }],
  lineups: [{
    lineupId: 'opponent-lineup', userId: 'opponent', submittedAt: '2026-09-13T16:00:00Z', lockedAt: null,
    slots: [{ slot: 0, visibility: 'hidden' }, { slot: 1, visibility: 'visible', playerId: 'revealed-player' }],
  }],
  results: [{
    userId: 'opponent', slateId: 'slate-two', fantasyScore: '14.20', finish: 1,
    leaguePoints: 3, provisional: true, tied: false,
  }],
  distribution: { participantCount: 5, scoringPositions: 3, scoringPercentage: '0.60', maximumScoringPositions: 10 },
  scores: [{ playerId: 'player-one', slateId: 'slate-two', fantasyPoints: '14.20', stats: { receptions: 4, receivingYards: 102 } }],
  events: [{ id: 1, playerId: 'player-one', delta: -2.2, statsBefore: { receivingYards: 124 }, statsAfter: { receivingYards: 102 }, createdAt: '2026-09-13T18:00:00Z' }],
  availability: [{ playerId: 'player-one', gameId: 'game-one', status: 'active', availableForGame: true, catalogSnapshotAt: '2026-09-13T13:00:00Z', lockedAt: null }],
};

void test('stable mapper excludes sports updates and current display availability', () => {
  const { stable } = fixture();
  assert.deepEqual(Object.keys(stable).sort(), ['context', 'eligibility', 'games', 'players']);
  assert.deepEqual(Object.keys(stable.games[0]).sort(), ['awayTeam', 'gameId', 'homeTeam', 'kickoff']);
  assert.equal(Object.hasOwn(stable.players[0], 'currentAvailability'), false);
  assert.equal(Object.hasOwn(stable.players[0], 'stats'), false);
  assert.equal(stable.players[0].currentSeasonFppg, 12.25);
  assert.equal(stable.players[0].opponentRank, 13);
  assert.equal(stable.players[0].salary, 6500);
});

void test('live mapper excludes player metadata, metrics, salary, eligibility, and matchup facts', () => {
  const { live } = fixture();
  assert.deepEqual(Object.keys(live).sort(), ['context', 'distribution', 'events', 'games', 'lineups', 'results', 'scores']);
  assert.deepEqual(Object.keys(live.context).sort(), ['leagueId', 'slateId', 'userId']);
  assert.deepEqual(Object.keys(live.games[0]).sort(), ['awayScore', 'clock', 'gameId', 'homeScore', 'status']);
  assert.equal(Object.hasOwn(live, 'players'), false);
  assert.equal(Object.hasOwn(live, 'eligibility'), false);
});

void test('initial split composition equals the independent pre-split canonical fixture', () => {
  const { input, stable, live, availability } = fixture();
  assert.deepEqual(composeContestResponse(stable, live, availability), expected);
  assert.deepEqual(mapContestResponse(input), expected);
  assert.deepEqual(JSON.parse(JSON.stringify(composeContestResponse(stable, live, availability))), expected);
});

void test('canonical schedule-game identity belongs to stable framing, not live or hidden slots', () => {
  const { input, live, availability } = fixture();
  input.players[0].games.schedule_game_id = '11000000-0000-4000-8000-000000000001';
  const stable = mapContestStable(input);
  const output = composeContestResponse(stable, live, availability);
  assert.equal(output.games[0].scheduleGameId, input.players[0].games.schedule_game_id);
  assert.equal(Object.hasOwn(live.games[0], 'scheduleGameId'), false);
  assert.deepEqual(output.lineups![0].slots[0], { slot: 0, visibility: 'hidden' });
});

void test('split composition never adds identity to a hidden opponent slot', () => {
  const { stable, live, availability } = fixture();
  const output = composeContestResponse(stable, live, availability);
  const slot = output.lineups![0].slots[0];
  assert.deepEqual(slot, { slot: 0, visibility: 'hidden' });
  for (const key of ['playerId', 'gameId', 'salary', 'name']) assert.equal(Object.hasOwn(slot, key), false);
  assert.deepEqual(output.lineups![0].slots[1], { slot: 1, visibility: 'visible', playerId: 'revealed-player' });
  assert.equal(Object.hasOwn(output, 'scoring_audit'), false);
});

void test('display observations remain separate from frozen eligibility and are absent as null', () => {
  const { stable, live, availability } = fixture();
  const output = composeContestResponse(stable, live, availability);
  assert.equal(output.players[0].currentAvailability?.status, 'out');
  assert.equal(output.availability![0].status, 'active');
  assert.equal(output.availability![0].availableForGame, true);
  const withoutObservation = composeContestResponse(stable, live, { context, players: [] });
  assert.equal(withoutObservation.players[0].currentAvailability, null);
  assert.deepEqual(withoutObservation.availability, stable.eligibility);
});

void test('composition rejects different league, slate, or viewer scopes', () => {
  const { stable, live, availability } = fixture();
  for (const mismatch of [{ leagueId: 'other' }, { slateId: 'other' }, { userId: 'other' }]) {
    assert.equal(canComposeContestResponse(stable, { ...live, context: { ...live.context, ...mismatch } }, availability), false);
    assert.throws(() => composeContestResponse(stable, { ...live, context: { ...live.context, ...mismatch } }, availability), /scopes do not match/);
    assert.throws(() => composeContestResponse(stable, live, { ...availability, context: { ...context, ...mismatch } }), /scopes do not match/);
  }
  assert.equal(matchesContestScope(context, { leagueId: context.leagueId, slateId: context.slateId }), true);
  assert.equal(matchesContestScope(context, { ...context, userId: 'other' }), false);
  assert.equal(matchesContestScope(context, { ...context, slateId: 'historical' }), false);
});

void test('composition refuses to invent game status when a stable game is missing from live data', () => {
  const { stable, live, availability } = fixture();
  assert.equal(canComposeContestResponse(stable, live, availability), true);
  assert.equal(canComposeContestResponse(stable, { ...live, games: [] }, availability), false);
  assert.throws(() => composeContestResponse(stable, { ...live, games: [] }, availability), /live game state is incomplete/);
});

void test('nullable period metadata does not replace league/slate/viewer acceptance identity', () => {
  const { stable, live, availability } = fixture();
  const observations = { ...availability, context: { ...context, season: null, week: null } };
  assert.equal(canComposeContestResponse(stable, live, observations), true);
  assert.deepEqual(composeContestResponse(stable, live, observations).context, stable.context);
});

void test('mappers retain first-seen game order and last-row facts without mutating inputs', () => {
  const { input } = fixture();
  const originalPlayer = input.players[0];
  const gameTwo = { ...originalPlayer, player_id: 'player-two', game_id: 'game-two', games: { ...originalPlayer.games, id: 'game-two' } };
  const correction = { ...originalPlayer, games: { ...originalPlayer.games, home_team: 'CORRECTION', home_score: 14 } };
  const players = [originalPlayer, gameTwo, correction];
  const before = structuredClone(players);
  const stable = mapContestStable({ ...input, players });
  const live = mapContestLive({ ...input, games: players });
  assert.deepEqual(stable.games.map(game => game.gameId), ['game-one', 'game-two']);
  assert.equal(stable.games[0].homeTeam, 'CORRECTION');
  assert.equal(live.games[0].homeScore, 14);
  assert.deepEqual(players, before);
});

void test('null collections and unresolved metadata survive split composition', () => {
  const { input } = fixture();
  const empty = {
    ...input, context: { ...context, season: null, week: null }, players: [],
    visibleLineups: null, results: null, distribution: null, scores: null, events: null, availability: null,
  };
  assert.deepEqual(mapContestResponse(empty), {
    context: empty.context, players: [], games: [], lineups: null, results: null,
    distribution: null, scores: null, events: null, availability: null,
  });
});

void test('live-only updates compose with the same stable facts and observations', () => {
  const { stable, live, availability } = fixture();
  const before = structuredClone(stable);
  const output = composeContestResponse(stable, {
    ...live, games: [{ ...live.games[0], homeScore: 14, clock: 'Q3 12:00' }],
    scores: [{ ...live.scores![0], fantasyPoints: '17.20' }],
  }, availability);
  assert.equal(output.games[0].homeScore, 14);
  assert.equal(output.games[0].clock, 'Q3 12:00');
  assert.equal(output.scores![0].fantasyPoints, '17.20');
  assert.deepEqual(stable, before);
  assert.deepEqual(output.players, expected.players);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ContestResponse } from '../lib/contracts/contest';
import { toLineupViewModel } from '../lib/features/lineup/contest-lineup-mapper';
import { lineupPlayersForEditing } from '../lib/features/lineup/lineup-view-model';
import { toDemoLineupViewModel } from '../lib/demo/lineup-adapter';
import { seedDemo } from '../lib/demo/seed';
import { toLegacyContest } from '../lib/adapters/legacy-contest';
import { ROSTER } from '../lib/domain/scoring';

const context = { leagueName: 'Sunday Club', week: 7, season: 2026, phase: 'upcoming' as const };
function fixture(): ContestResponse {
  return {
    context: { leagueId: 'league', slateId: 'slate', userId: 'owner', season: 2026, week: 7 },
    players: [{
      playerId: 'receiver', name: 'Receiver', position: 'WR', team: 'ATL',
      injuryStatus: null, jerseyNumber: null, active: true, gameId: 'game', salary: 6700,
      expectedFantasyPoints: '19.5', currentSeasonFppg: 12.75, opponentRank: 8,
      projectionConfidence: 0.8, projectionSummary: 'Existing summary',
      currentAvailability: {
        status: 'out', injuryStatus: 'Out', practiceSquad: false, capturedAt: '2026-10-05T12:00:00Z',
      },
    }],
    games: [{
      gameId: 'game', homeTeam: 'ATL', awayTeam: 'TB', kickoff: '2026-10-18T17:00:00Z',
      status: 'upcoming', clock: null, homeScore: 0, awayScore: 0,
    }],
    lineups: [{
      lineupId: 'own-lineup', userId: 'owner', submittedAt: '2026-10-05T12:00:00Z', lockedAt: null,
      slots: [{ slot: 2, visibility: 'visible', playerId: 'receiver' },
        { slot: 0, visibility: 'visible', playerId: 'quarterback' }],
    }, {
      lineupId: 'opponent-lineup', userId: 'opponent', submittedAt: '2026-10-05T12:00:00Z', lockedAt: null,
      slots: [{ slot: 0, visibility: 'hidden' }, { slot: 1, visibility: 'visible', playerId: 'revealed-opponent-pick' }],
    }],
    availability: [{
      playerId: 'receiver', gameId: 'game', status: 'active', availableForGame: true,
      catalogSnapshotAt: '2026-10-04T12:00:00Z', lockedAt: null,
    }],
    scores: [{ playerId: 'receiver', slateId: 'slate', fantasyPoints: '4.5', stats: { receptions: 2 } }],
    results: null, events: null, distribution: null,
  };
}

void test('Lineup projects current player/game values with parity to the previous production assembly', () => {
  const contest = fixture();
  const legacy = toLegacyContest(contest);
  const p = legacy.pool[0];
  const eligibility = legacy.availability?.find(item => item.player_id === p.player_id);
  const model = toLineupViewModel(contest, context);
  assert.deepEqual(lineupPlayersForEditing(model.players), [{
    id: p.player_id, name: p.nfl_players.name, position: p.nfl_players.position,
    team: p.nfl_players.team_id,
    opponent: p.games.home_team === p.nfl_players.team_id ? p.games.away_team : p.games.home_team,
    opponentRank: p.opponent_rank, gameId: p.game_id, salary: p.salary,
    average: p.expected_fantasy_points == null ? Number.NaN : Number(p.expected_fantasy_points),
    currentSeasonFppg: p.current_season_fppg == null ? null : Number(p.current_season_fppg),
    projectionConfidence: p.projection_confidence, projectionSummary: p.projection_summary,
    status: p.current_availability?.status ?? eligibility?.availability_status ?? 'active',
    availabilityStatus: p.current_availability?.status ?? null,
    availabilityRawStatus: p.current_availability?.injury_status ?? null,
    availabilityPracticeSquad: p.current_availability?.practice_squad ?? false,
    number: p.nfl_players.jersey_number ?? 0,
    available: p.nfl_players.active && (eligibility?.available_for_game ?? true),
    stats: legacy.stats!.find(score => score.player_id === p.player_id)?.stats ?? {},
  }]);
  assert.deepEqual(model.games, [{
    id: 'game', home: 'ATL', away: 'TB', kickoff: '2026-10-18T17:00:00Z',
    status: 'upcoming', clock: null, homeScore: 0, awayScore: 0,
  }]);
  assert.deepEqual(model.context, context);
  assert.deepEqual(JSON.parse(JSON.stringify(model)), model);
});

void test('saved roster keeps the previous slot sort/order and excludes every opponent lineup', () => {
  const contest = fixture();
  const before = JSON.stringify(contest);
  const model = toLineupViewModel(contest, context);
  assert.deepEqual(model.roster, { playerIds: ['quarterback', 'receiver'], submitted: true });
  const serialized = JSON.stringify(model);
  for (const privateValue of ['own-lineup', 'opponent-lineup', 'revealed-opponent-pick', 'submittedAt', 'lockedAt']) {
    assert.equal(serialized.includes(privateValue), false);
  }
  assert.equal(JSON.stringify(contest), before);
});

void test('an absent owner lineup uses nine empty baseline slots, not opponent picks', () => {
  const contest = fixture();
  contest.lineups = contest.lineups!.filter(lineup => lineup.userId !== 'owner');
  assert.deepEqual(toLineupViewModel(contest, context).roster, {
    playerIds: ROSTER.map(() => ''), submitted: false,
  });
  contest.lineups = null;
  assert.equal(toLineupViewModel(contest, context).roster.submitted, false);
});

void test('unexpected hidden owner slot stays an opaque sentinel; no identity is reconstructed', () => {
  const contest = fixture();
  contest.lineups![0].slots = [{ slot: 0, visibility: 'hidden' }];
  assert.deepEqual(toLineupViewModel(contest, context).roster.playerIds, ['hidden']);
});

void test('latest display availability and frozen eligibility retain their distinct existing meanings', () => {
  const contest = fixture();
  let player = toLineupViewModel(contest, context).players[0];
  assert.equal(player.status, 'out');
  assert.equal(player.availabilityStatus, 'out');
  assert.equal(player.available, true);
  contest.players[0].currentAvailability = null;
  contest.availability![0].status = 'inactive';
  contest.availability![0].availableForGame = false;
  player = toLineupViewModel(contest, context).players[0];
  assert.equal(player.status, 'inactive');
  assert.equal(player.availabilityStatus, null);
  assert.equal(player.available, false);
  contest.availability = null;
  assert.equal(toLineupViewModel(contest, context).players[0].available, true);
  contest.players[0].active = false;
  assert.equal(toLineupViewModel(contest, context).players[0].available, false);
});

void test('missing metrics remain nullable in serializable facts and retain old widget interpretation', () => {
  const contest = fixture();
  contest.players[0].expectedFantasyPoints = null;
  contest.players[0].currentSeasonFppg = null;
  contest.players[0].opponentRank = null;
  contest.scores = [];
  const model = toLineupViewModel(contest, context);
  assert.deepEqual(JSON.parse(JSON.stringify(model)), model);
  assert.equal(model.players[0].expectedFantasyPoints, null);
  const player = lineupPlayersForEditing(model.players)[0];
  assert.equal(Number.isNaN(player.average), true);
  assert.equal(player.currentSeasonFppg, null);
  assert.equal(player.opponentRank, null);
  assert.deepEqual(player.stats, {});
});

void test('demo adapts its persisted practice roster and preserves all existing Builder player/game inputs', () => {
  const state = seedDemo();
  const before = JSON.stringify(state);
  const model = toDemoLineupViewModel(state, 2025);
  assert.deepEqual(model.context, { leagueName: state.leagueName, week: state.week, season: 2025, phase: state.phase });
  assert.deepEqual(model.roster, { playerIds: state.draft, submitted: state.saved });
  assert.deepEqual(lineupPlayersForEditing(model.players), state.players);
  assert.deepEqual(model.games, state.games);
  assert.equal(JSON.stringify(state), before);
  assert.deepEqual(JSON.parse(JSON.stringify(model)), model);
  model.roster.playerIds.push('local-change');
  assert.equal(JSON.stringify(state), before);
});

void test('Cloudflare availability changes eligibility until a saved slot starts', () => {
  const contest = fixture();
  contest.games[0].kickoff = new Date(Date.now() + 60_000).toISOString();
  contest.players[0].currentAvailability!.availableForGame = false;
  assert.equal(toLineupViewModel(contest, context).players[0].available, false);
  assert.equal(toLineupViewModel(contest, context).players[0].hideFromPicker, true);
  contest.players[0].currentAvailability!.availableForGame = true;
  contest.availability![0].availableForGame = false;
  assert.equal(toLineupViewModel(contest, context).players[0].available, true);
  contest.players[0].currentAvailability!.availableForGame = false;
  contest.games[0].status = 'live';
  assert.equal(toLineupViewModel(contest, context).players[0].available, true);
});

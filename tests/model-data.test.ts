import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mapHistoricalInputs,
  numberOrNull,
  type CatalogPlayer,
  type ScheduleRow,
} from '../lib/server/model-data';
import { publicPricingDetail } from '../lib/server/contest-query';

void test('model number parsing distinguishes absent, zero, boolean and nonfinite inputs', () => {
  for (const value of [null, undefined, '', false, true, 'bad', Infinity])
    assert.equal(numberOrNull(value), null);
  assert.equal(numberOrNull(0), 0);
  assert.equal(numberOrNull('1.5'), 1.5);
});

void test('model history uses position at game time and flags duplicate kickoff dates across weeks', () => {
  const players: CatalogPlayer[] = [
    {
      id: 'p',
      name: 'Player',
      position: 'WR',
      team_id: 'C',
      provider: 'espn',
      provider_id: 'p',
      active: true,
      jersey_number: null,
      injury_status: null,
    },
  ];
  const game: ScheduleRow = {
    id: 'g1',
    season: 2025,
    week: 1,
    season_type: 'regular',
    kickoff: '2025-09-01T17:00:00Z',
    home_team: 'A',
    away_team: 'B',
    status: 'final',
    provider: 'workbook',
    provider_id: null,
  };
  const games = [game, { ...game, id: 'g2', week: 2 }];
  const row = {
    schedule_game_id: 'g1',
    player_id: 'p',
    season: 2025,
    week: 1,
    team_id: 'A',
    opponent_team_id: 'B',
    stats: { game_played: true, targets: 0, fumbles_lost: null },
    fantasy_points: 0,
    source_row: { Position: 'TE' },
    created_at: '2026-09-07T00:00:00Z',
    provider_updated_at: null,
  };
  const mapped = mapHistoricalInputs(players, games, [row], []);
  assert.equal(mapped.history[0].position, 'TE');
  assert.equal(mapped.history[0].teamId, 'A');
  assert.equal(mapped.history[0].targets, 0);
  assert.equal(mapped.history[0].kickoffVerified, false);
  assert.equal(mapped.history[0].scoreQuality, 'missing_fumbles_lost');
  assert.equal(
    mapHistoricalInputs(players, [game], [row], []).history[0].kickoffVerified,
    true,
  );
  assert.equal(
    mapHistoricalInputs(players, games, [{ ...row, week: 3 }], []).history
      .length,
    0,
  );
});

void test('public projection detail exposes only bounded confidence and concise explanation', () => {
  assert.deepEqual(
    publicPricingDetail({
      projection_confidence: 0.7,
      projection_summary: 'Favorable matchup',
      provider_key: 'secret',
      source_rows: [1],
    }),
    {
      projection_confidence: 0.7,
      projection_summary: 'Favorable matchup',
      opponent_rank: null,
    },
  );
  assert.deepEqual(
    publicPricingDetail({
      projection_confidence: Infinity,
      projection_summary: { bad: true },
    }),
    { projection_confidence: null, projection_summary: null, opponent_rank: null },
  );
  assert.equal(
    publicPricingDetail({ projection_summary: 'x'.repeat(300) })
      .projection_summary?.length,
    180,
  );
});

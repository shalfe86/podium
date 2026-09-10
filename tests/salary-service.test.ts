import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Position } from '../lib/domain/types';
import { PROJECTION_MODEL_VERSION } from '../lib/domain/projection';
import { SALARY_V2_PROVISIONAL_REFERENCE_CONFIG } from '../lib/domain/salary-v2';
import {
  prepareSalarySlate,
  publishSalarySlate,
  selectLatestPreviousSalaries,
  type SalarySnapshot,
} from '../lib/server/salary-service';

const now = '2026-09-08T14:00:00Z';
function fixture(): SalarySnapshot {
  const run = {
    id: 'run',
    season: 2026,
    week: 1,
    status: 'published',
    model_version: PROJECTION_MODEL_VERSION,
    source_cutoff: '2026-09-08T12:00:00Z',
    diagnostics: { validation_passed: false },
    metadata: { validation_input_hash: 'a'.repeat(64) },
  };
  const game = {
    id: 'game',
    season: 2026,
    week: 1,
    season_type: 'regular',
    kickoff: '2026-09-13T17:00:00Z',
    home_team: 'WAS',
    away_team: 'PHI',
    status: 'upcoming',
    provider: 'espn',
    provider_id: 'event',
  };
  const positions: Position[] = ['QB', 'RB', 'WR', 'TE', 'DST'];
  const players = positions.flatMap((position, p) =>
    Array.from({ length: 10 }, (_, i) => ({
      id: `p-${p}-${i}`,
      name: `Player ${p} ${i}`,
      position,
      team_id: 'WAS',
      provider: 'espn',
      provider_id: `${p}-${i}`,
      active: true,
      injury_status: null,
      jersey_number: null,
    })),
  );
  return {
    run,
    games: [game],
    players,
    teams: [
      { id: 'WAS', name: 'Washington', abbreviation: 'WAS' },
      { id: 'PHI', name: 'Philadelphia', abbreviation: 'PHI' },
    ],
    projections: players.map((p, i) => ({
      id: i + 1,
      player_id: p.id,
      projection_run_id: run.id,
      season: run.season,
      week: run.week,
      provider_id: 'podium-model',
      model_version: run.model_version,
      projected_fantasy_points: 2 + (i % 10) * 2,
      confidence: '.800',
      metadata: {
        schedule_game_id: game.id,
        position: p.position,
        team_id: p.team_id,
        opponent_team_id: 'PHI',
        kickoff: game.kickoff,
        eligible: true,
        requires_review: false,
        fallback: null,
        components: { availabilityStatus: 'active', opportunityRatioRaw: 1.4 },
      },
    })),
    availability: players.map((p) => ({
      player_id: p.id,
      status: 'active',
      available_for_game: true,
      captured_at: run.source_cutoff,
      provider_updated_at: null,
    })),
    previous: [],
    existingSlateId: null,
  };
}

void test('salary service resolves immutable projection/player/game lineage and emits only explicit public summaries', async () => {
  const snapshot = fixture(),
    copy = structuredClone(snapshot);
  const prepared = await prepareSalarySlate(
    snapshot,
    { config: SALARY_V2_PROVISIONAL_REFERENCE_CONFIG },
    now,
  );
  assert.equal(prepared.catalog.salaries.length, 50);
  assert.equal(prepared.catalog.salaries[0].projection_id, 1);
  assert.equal(prepared.catalog.salaries[0].expected_fantasy_points, 2);
  assert.equal(
    prepared.catalog.salaries[0].pricing_detail.projection_confidence,
    0.8,
  );
  assert.equal(prepared.catalog.salaries[0].pricing_detail.team_id, 'WAS');
  assert.equal(prepared.catalog.pricing.gates_passed, false);
  assert.equal(prepared.inputHash.length, 64);
  assert.deepEqual(snapshot, copy);
});

void test('salary service rejects unpublished, wrong-model, future and empty projection runs', async () => {
  for (const change of [
    { status: 'draft' },
    { model_version: 'external' },
    { source_cutoff: '2027-01-01T00:00:00Z' },
  ]) {
    const snapshot = fixture();
    Object.assign(snapshot.run, change);
    await assert.rejects(
      prepareSalarySlate(snapshot, {}, now),
      /published V2 run/,
    );
  }
  const empty = fixture();
  empty.projections = [];
  await assert.rejects(prepareSalarySlate(empty, {}, now), /no projections/);
});

void test('salary service fails closed on changed roster identity, game identity, kickoff and canonical opponent', async () => {
  const mutations = [
    (s: SalarySnapshot) => {
      s.players[0].team_id = 'PHI';
    },
    (s: SalarySnapshot) => {
      s.players[0].position = 'TE';
    },
    (s: SalarySnapshot) => {
      s.projections[0].metadata.schedule_game_id = 'other';
    },
    (s: SalarySnapshot) => {
      s.projections[0].metadata.opponent_team_id = 'WAS';
    },
    (s: SalarySnapshot) => {
      s.projections[0].week = 2;
    },
    (s: SalarySnapshot) => {
      s.projections[0].projection_run_id = 'other';
    },
    (s: SalarySnapshot) => {
      s.projections[0].metadata.kickoff = '2026-09-13T20:25:00Z';
    },
  ];
  for (const mutate of mutations) {
    const snapshot = fixture();
    mutate(snapshot);
    await assert.rejects(
      prepareSalarySlate(snapshot, {}, now),
      /identity\/schedule changed/,
    );
  }
});

void test('latest valid availability wins, changes require a new projection run and future snapshots never authorize availability', async () => {
  const snapshot = fixture();
  snapshot.availability.push({
    ...snapshot.availability[0],
    status: 'out',
    available_for_game: false,
    captured_at: '2026-09-08T13:00:00Z',
  });
  await assert.rejects(
    prepareSalarySlate(snapshot, {}, now),
    /Availability is missing or changed/,
  );
  snapshot.availability.at(-1)!.captured_at = '2026-09-09T13:00:00Z';
  await prepareSalarySlate(snapshot, {}, now);
  snapshot.availability = [];
  await assert.rejects(
    prepareSalarySlate(snapshot, {}, now),
    /Availability is missing or changed/,
  );
});

void test('week 1 ignores prior salary; later weeks retain snapshot movement and raw opportunity exceptions', async () => {
  const snapshot = fixture();
  snapshot.previous = [
    {
      player_id: snapshot.players[0].id,
      salary: 5_000,
      team_id: 'PHI',
      position: 'QB',
      availability_status: 'out',
    },
  ];
  assert.equal(
    (await prepareSalarySlate(snapshot, {}, now)).pricing.players[0]
      .previousSalary,
    null,
  );
  snapshot.run.week = 2;
  snapshot.games[0].week = 2;
  snapshot.projections.forEach((p) => {
    p.week = 2;
  });
  const player = (await prepareSalarySlate(snapshot, {}, now)).pricing
    .players[0];
  assert.equal(player.previousSalary, 5_000);
  assert.deepEqual(player.movement.exceptionReasons, [
    'opportunity_increase',
    'team_changed',
    'returned_from_excluded_status',
  ]);
});

void test('previous salary selection survives byes and uses each player latest same-season appearance', () => {
  const previous = selectLatestPreviousSalaries(
    [
      { id: 'week-3', week: 3 },
      { id: 'week-2', week: 2 },
      { id: 'week-1', week: 1 },
    ],
    [
      {
        slate_id: 'week-1',
        player_id: 'bye-player',
        salary: 5_100,
        pricing_detail: { team_id: 'A', position: 'RB' },
      },
      {
        slate_id: 'week-3',
        player_id: 'weekly-player',
        salary: 6_300,
        pricing_detail: { team_id: 'B', position: 'WR' },
      },
      {
        slate_id: 'week-2',
        player_id: 'weekly-player',
        salary: 5_900,
        pricing_detail: { team_id: 'B', position: 'WR' },
      },
    ],
    [
      {
        slate_id: 'week-1',
        player_id: 'bye-player',
        availability_status: 'active',
      },
      {
        slate_id: 'week-3',
        player_id: 'weekly-player',
        availability_status: 'questionable',
      },
    ],
  );
  assert.deepEqual(previous, [
    {
      player_id: 'bye-player',
      salary: 5_100,
      team_id: 'A',
      position: 'RB',
      availability_status: 'active',
    },
    {
      player_id: 'weekly-player',
      salary: 6_300,
      team_id: 'B',
      position: 'WR',
      availability_status: 'questionable',
    },
  ]);
});

void test('salary publication rejects failed evidence before making any database call', async () => {
  const prepared = await prepareSalarySlate(fixture(), {}, now);
  const db = new Proxy(
    {},
    {
      get() {
        assert.fail(
          'Must not access the database for failed publication gates',
        );
      },
    },
  ) as SupabaseClient;
  await assert.rejects(publishSalarySlate(db, prepared), /publication gates/);
});

void test('salary service blocks locked/non-ESPN/canceled schedules and incomplete team mappings', async () => {
  const snapshot = fixture();
  await assert.rejects(
    prepareSalarySlate(snapshot, {}, '2026-09-13T17:00:00Z'),
    /before lock/,
  );
  snapshot.games[0].provider = 'workbook';
  await assert.rejects(prepareSalarySlate(snapshot, {}, now), /ESPN/);
  snapshot.games[0].provider = 'espn';
  snapshot.games[0].status = 'canceled';
  await assert.rejects(prepareSalarySlate(snapshot, {}, now), /ESPN/);
  snapshot.games[0].status = 'upcoming';
  snapshot.teams = [];
  await assert.rejects(prepareSalarySlate(snapshot, {}, now), /team metadata/);
});

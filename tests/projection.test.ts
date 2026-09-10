import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProjectionContext, deriveMatchup, externalProjectionConsensus, generateProjectionPool,
  predictPlayerProjection, projectionQuantile, projectionTimestamp,
} from '../lib/domain/projection';
import type { ExternalProjectionRow, Position, ProjectionHistoryRow, ProjectionPlayer, ProjectionPoolInput } from '../lib/domain/projection-types';

const date = (season: number, week: number, hour = 18) => new Date(Date.UTC(season, 8, 1 + week * 7, hour)).toISOString();
function player(overrides: Partial<ProjectionPlayer> = {}): ProjectionPlayer {
  return { playerId: 'player', teamId: 'A', opponentTeamId: 'B', gameId: 'target', position: 'RB', season: 2026, week: 10,
    kickoff: date(2026, 10), availabilityStatus: 'active', availabilityAvailableAt: date(2026, 10, 12), ...overrides };
}
function history(week: number, points: number | null, overrides: Partial<ProjectionHistoryRow> = {}): ProjectionHistoryRow {
  return { playerId: 'player', teamId: 'A', opponentTeamId: 'B', gameId: `game-${week}`, position: 'RB', season: 2026, week,
    kickoff: date(2026, week), availableAt: date(2026, week, 23), completedAt: date(2026, week, 22), gamePlayed: true,
    fantasyPoints: points, rushingAttempts: 10, targets: 2, snapCount: 45, scoreQuality: 'complete', ...overrides };
}
function external(value: number | null, overrides: Partial<ExternalProjectionRow> = {}): ExternalProjectionRow {
  return { playerId: 'player', providerId: 'provider', season: 2026, week: 10, projectionType: 'weekly',
    projectedFantasyPoints: value, availableAt: date(2026, 10, 12), ...overrides };
}
function input(overrides: Partial<ProjectionPoolInput> = {}): ProjectionPoolInput {
  return { season: 2026, week: 10, sourceCutoff: date(2026, 10, 16), players: [player()], history: [], externalProjections: [], ...overrides };
}
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} != ${expected}`);

void test('population quantiles are interpolated and reject missing/nonfinite values', () => {
  assert.equal(projectionQuantile([0, 10, 20, NaN], 0.25), 5);
  assert.equal(projectionQuantile([], 0.5), null);
  assert.equal(projectionTimestamp('2026-09-07'), null);
  assert.equal(projectionTimestamp('2026-09-07T00:00:00'), null);
  assert.throws(() => buildProjectionContext(input({ sourceCutoff: '2026-09-07' })), /timezone/);
});

void test('strict as-of history excludes future games, future revisions, missing timestamps and unplayed games', () => {
  const rows = [history(1, 10), history(2, 100, { availableAt: date(2026, 11) }),
    history(3, 100, { sourceUpdatedAt: date(2026, 11) }), history(4, 100, { availableAt: null }),
    history(5, 100, { gamePlayed: false }), history(10, 100), history(6, 100, { completedAt: date(2026, 11) })];
  const context = buildProjectionContext(input({ history: rows }));
  assert.equal(context.history.length, 1);
  assert.equal(context.population.RB.median, 10);
  assert.equal(predictPlayerProjection(player(), context).components.currentMean, 10);
});

void test('event-time mode reconstructs only history timing and never future provider forecasts', () => {
  const data = input({ timingMode: 'event_time_assumption', history: [history(1, 12, { availableAt: date(2027, 1) })],
    externalProjections: [external(50, { availableAt: date(2026, 11) })] });
  const result = generateProjectionPool(data);
  assert.equal(result.diagnostics.historyRowsUsed, 1);
  assert.equal(result.projections[0].components.externalConsensus, null);
  assert.equal(result.diagnostics.publishable, false);
  assert.ok(result.diagnostics.issues.some((row) => row.code === 'history_availability_reconstructed'));
  const recent = history(9, 30, { kickoff: date(2026, 10, 10), completedAt: null });
  assert.equal(buildProjectionContext(input({ timingMode: 'event_time_assumption', history: [recent] })).history.length, 0);
});

void test('provider consensus converts expected games, allows true zero, rejects outliers and takes one vote per provider', () => {
  const context = buildProjectionContext(input({ externalProjections: [
    external(320, { providerId: 'season', projectionType: 'season', week: null, expectedGames: 16 }),
    external(170, { providerId: 'default', projectionType: 'season', week: null }),
    external(0, { providerId: 'zero' }), external(90, { providerId: 'outlier' }),
    external(null, { providerId: 'missing' }), external(170, { providerId: 'badGames', projectionType: 'season', week: null, expectedGames: 0 }),
    external(50, { providerId: 'season', availableAt: date(2026, 11) }),
    external(17, { providerId: 'season', availableAt: date(2026, 10, 13) }),
  ] }));
  const result = externalProjectionConsensus(player(), context);
  assert.equal(result.consensus, 10);
  assert.equal(result.providerCount, 3);
  assert.ok(result.diagnostics.some((row) => row.code === 'provider_outlier_rejected'));
  const dst = buildProjectionContext(input({ externalProjections: [external(31)] }));
  assert.equal(externalProjectionConsensus(player({ position: 'DST' }), dst).consensus, null);
});

void test('wrong week, season, game, and future source revision cannot enter provider consensus', () => {
  const context = buildProjectionContext(input({ externalProjections: [external(10), external(50, { week: 9 }),
    external(50, { season: 2025 }), external(50, { gameId: 'other' }),
    external(50, { sourceUpdatedAt: date(2026, 11) }), external(50, { availableAt: null })] }));
  assert.equal(externalProjectionConsensus(player(), context).consensus, 10);
});

void test('current sample bands use exact base weights; unavailable components renormalize', () => {
  for (const [n, expected] of [[2, [0.65, 0.15, 0.20]], [3, [0.50, 0.30, 0.20]], [8, [0.35, 0.50, 0.15]]] as const) {
    const rows = Array.from({ length: n }, (_, i) => history(i + 1, 10));
    rows.push(...Array.from({ length: 8 }, (_, i) => history(i + 1, 20, { season: 2025, gameId: `prior-${i}`, kickoff: date(2025, i + 1), availableAt: date(2025, i + 1, 23), completedAt: date(2025, i + 1, 22) })));
    const result = generateProjectionPool(input({ history: rows, externalProjections: [external(30)] })).projections[0];
    close(result.components.baseWeights.external, expected[0]); close(result.components.baseWeights.current, expected[1]); close(result.components.baseWeights.prior, expected[2]);
    if (n < 3) close(result.components.currentShrunk!, (n * result.components.currentMean! + 4 * result.components.population.median!) / (n + 4));
  }
  const result = generateProjectionPool(input({ history: [history(1, 10), history(2, 20), history(3, 30)] })).projections[0];
  assert.deepEqual(result.components.baseWeights, { external: 0, current: 1, prior: 0 });
  assert.ok(result.confidence <= 0.50);
});

void test('winsorization is derived from all available position peers, not one player or future outcomes', () => {
  const rows = [history(1, 100), history(2, 10), history(3, 0, { playerId: 'peer' })];
  const context = buildProjectionContext(input({ history: rows }));
  close(context.population.RB.p98!, 96.4);
  close(predictPlayerProjection(player(), context).components.currentMean!, (96.4 + 10) / 2);
  const future = history(11, 1e9, { playerId: 'future' });
  assert.deepEqual(buildProjectionContext(input({ history: [...rows, future] })).population, context.population);
});

void test('recent EWMA uses game-age weights, bounded impact, and avoids repeating an only-recent baseline', () => {
  const rows = [history(1, 5), history(2, 10), history(3, 20), history(4, 30), history(5, 40)];
  const result = generateProjectionPool(input({ history: rows, externalProjections: [external(20)] })).projections[0];
  close(result.components.recentEwma!, result.components.population.p98! * 0.4 + 30 * 0.3 + 20 * 0.2 + 10 * 0.1);
  close(result.components.recentMultiplier, 1.03);
  const onlyRecent = generateProjectionPool(input({ history: rows.slice(-3) })).projections[0];
  assert.equal(onlyRecent.components.recentMultiplier, 1);
  const disabled = generateProjectionPool(input({ history: rows, factors: { recent: false }, externalProjections: [external(20)] })).projections[0];
  assert.equal(disabled.components.recentMultiplier, 1);
});

void test('opportunity exposes raw salary-exception ratio even when the projection ratio is clamped', () => {
  const rows = Array.from({ length: 8 }, (_, i) => history(i + 1, 15, { rushingAttempts: i < 4 ? 1 : 30, targets: 0 }));
  const result = generateProjectionPool(input({ history: rows })).projections[0];
  assert.ok(result.components.opportunityRatioRaw! > 1.30);
  assert.equal(result.components.opportunityRatio, 1.25);
  close(result.components.opportunityMultiplier, 1.06);
  const qbRows = rows.map((row) => ({ ...row, position: 'QB' as const }));
  close(generateProjectionPool(input({ players: [player({ position: 'QB' })], history: qbRows })).projections[0].components.opportunityMultiplier, 1.02);
});

void test('opportunity requires comparable fields and at least three recent games; missing does not become zero', () => {
  const rows = [history(1, 10), history(2, 10), history(3, 10, { targets: null }), history(4, 10, { targets: undefined })];
  const result = generateProjectionPool(input({ history: rows })).projections[0];
  assert.equal(result.components.opportunityGames, 2);
  assert.equal(result.components.opportunityRatioRaw, null);
  assert.equal(result.components.opportunityMultiplier, 1);
  for (const position of ['WR', 'TE'] as const) {
    const result = generateProjectionPool(input({ players: [player({ position })], history: rows.map((row) => ({ ...row, position, targets: 7, rushingAttempts: null })) })).projections[0];
    assert.equal(result.components.baselineOpportunity, 7);
  }
});

void test('DvP aggregates historical position snapshots and opponent identity, with shrunk season-normalized rates', () => {
  const rows: ProjectionHistoryRow[] = [];
  for (const season of [2025, 2026]) for (let week = 1; week <= 4; week++) for (const [defense, points] of [['B', 20], ['C', 10]] as const)
    rows.push(history(week, points, { season, playerId: `${season}-${week}-${defense}`, position: 'WR', opponentTeamId: defense,
      gameId: `${season}-${week}-${defense}`, kickoff: date(season, week), availableAt: date(season, week, 23), completedAt: date(season, week, 22) }));
  const target = player({ position: 'WR', teamId: 'NEW_TEAM' });
  const context = buildProjectionContext(input({ players: [target], history: rows }));
  const result = deriveMatchup(target, context);
  const prior = (4 * 20 + 8 * 15) / 12;
  const current = (4 * 20 + 6 * 15) / 10;
  close(result.raw!, (0.5 * prior + 0.5 * current) / 15);
  assert.equal(result.games, 8);
  assert.ok(result.multiplier >= 0.9475 && result.multiplier <= 1.0525);
  const te = deriveMatchup(player({ position: 'TE' }), context);
  assert.equal(te.raw, null);
  assert.equal(te.multiplier, 1);
});

void test('DST uses opposing DST historical points and applies no opportunity modifier', () => {
  const rows = [history(1, -2, { position: 'DST' }), history(2, 6, { position: 'DST' }), history(3, 12, { position: 'DST' })];
  const result = generateProjectionPool(input({ players: [player({ position: 'DST' })], history: rows })).projections[0];
  assert.equal(result.components.opportunityMultiplier, 1);
  assert.equal(result.components.matchupGames, 3);
  assert.ok(result.projectedFp! >= 0 && result.projectedFp! <= 28);
  const partial = buildProjectionContext(input({ history: rows.map((row) => ({ ...row, scoreQuality: 'partial_dst' as const })) }));
  assert.equal(partial.history.length, 0);
});

void test('each unavailable status excludes rows, while active/questionable/unknown use specified injury adjustments', () => {
  for (const availabilityStatus of ['out', 'inactive', 'injured_reserve', 'suspended', 'doubtful'] as const) {
    const result = generateProjectionPool(input({ players: [player({ availabilityStatus })], externalProjections: [external(20)] })).projections[0];
    assert.equal(result.eligible, false); assert.equal(result.projectedFp, null);
  }
  for (const [availabilityStatus, multiplier] of [['active', 1], ['questionable', 0.97], ['unknown', 0.98]] as const) {
    const result = generateProjectionPool(input({ players: [player({ availabilityStatus })], externalProjections: [external(20)] })).projections[0];
    assert.equal(result.eligible, true); close(result.components.injuryMultiplier, multiplier); close(result.projectedFp!, 20 * multiplier);
  }
  const futureStatus = generateProjectionPool(input({ players: [player({ availabilityStatus: 'out', availabilityAvailableAt: date(2026, 11), availableForGame: false })], externalProjections: [external(20)] })).projections[0];
  assert.equal(futureStatus.eligible, true); assert.equal(futureStatus.components.availabilityStatus, 'unknown');
  const unavailable = generateProjectionPool(input({ players: [player({ availableForGame: false })] })).projections[0];
  assert.equal(unavailable.eligible, false);
});

void test('no source uses position P25 from eligible active sourced peers and requires review', () => {
  const players = [player({ playerId: 'new' }), ...[0, 1, 2, 3].map((i) => player({ playerId: `peer-${i}` })),
    player({ playerId: 'excluded', availabilityStatus: 'out' }), player({ playerId: 'questionable', availabilityStatus: 'questionable' })];
  const sources = [10, 20, 30, 40].map((value, i) => external(value, { playerId: `peer-${i}` }));
  sources.push(external(0, { playerId: 'excluded' }), external(0, { playerId: 'questionable' }));
  const result = generateProjectionPool(input({ players, externalProjections: sources }));
  assert.equal(result.projections[0].projectedFp, 17.5);
  assert.equal(result.projections[0].fallback, 'no_source_replacement');
  assert.equal(result.projections[0].requiresReview, true);
  assert.ok(result.projections[0].confidence <= 0.20);
  assert.equal(result.diagnostics.publishable, false);
  const noPeer = generateProjectionPool(input()).projections[0];
  assert.equal(noPeer.projectedFp, null); assert.equal(noPeer.fallback, 'no_source_no_replacement');
});

void test('rookie external shrinks ten percent toward population median without recent or opportunity effects', () => {
  const result = generateProjectionPool(input({ history: [history(1, 10, { playerId: 'peer' }), history(2, 30, { playerId: 'peer' })], externalProjections: [external(20)] })).projections[0];
  assert.equal(result.fallback, 'rookie_external');
  assert.equal(result.components.baseProjection, 20);
  assert.equal(result.components.recentMultiplier, 1); assert.equal(result.components.opportunityMultiplier, 1);
  assert.ok(result.confidence <= 0.55);
});

void test('team/position changes retain history but halve prior weight and lower confidence', () => {
  const rows = Array.from({ length: 8 }, (_, i) => history(i + 1, 15, { season: 2025, gameId: `prior-${i}`, kickoff: date(2025, i + 1), availableAt: date(2025, i + 1, 23), completedAt: date(2025, i + 1, 22) }));
  const normal = generateProjectionPool(input({ history: rows, externalProjections: [external(20)] })).projections[0];
  const changed = generateProjectionPool(input({ players: [player({ teamId: 'C', position: 'WR' })], history: rows, externalProjections: [external(20)] })).projections[0];
  assert.equal(changed.components.priorGames, 8);
  close(changed.components.baseWeights.prior / changed.components.baseWeights.external, 0.10 / 0.65);
  assert.equal(changed.components.teamChanged, true); assert.equal(changed.components.positionChanged, true);
  assert.ok(changed.confidence <= normal.confidence - 0.10);
  assert.equal(changed.components.opportunityGames, 0);
});

void test('confidence is explanatory and snaps are not treated as an opportunity share', () => {
  const rows = Array.from({ length: 8 }, (_, i) => history(i + 1, 15));
  const normal = generateProjectionPool(input({ history: rows, externalProjections: [external(20)] })).projections[0];
  const noSnaps = generateProjectionPool(input({ history: rows.map((row) => ({ ...row, snapCount: null })), externalProjections: [external(20)] })).projections[0];
  assert.equal(normal.projectedFp, noSnaps.projectedFp);
  const inconsistent = generateProjectionPool(input({ history: rows.map((row) => ({ ...row, snapCount: 0 })), externalProjections: [external(20)] })).projections[0];
  assert.equal(normal.projectedFp, inconsistent.projectedFp);
  assert.ok(inconsistent.confidence < normal.confidence);
});

void test('output caps respect position hard bounds; negative historical points never force a positive floor', () => {
  for (const [position, cap] of Object.entries({ QB: 45, RB: 42, WR: 42, TE: 35, DST: 28 })) {
    const value = position === 'DST' ? 30 : 60;
    const result = generateProjectionPool(input({ players: [player({ position: position as Position })], externalProjections: [external(value)] })).projections[0];
    assert.equal(result.projectedFp, cap);
  }
  assert.equal(generateProjectionPool(input({ history: [history(1, -10)] })).projections[0].projectedFp, 0);
  assert.equal(generateProjectionPool(input({ externalProjections: [external(0)] })).projections[0].projectedFp, 0);
});

void test('pure inputs are unmodified; repeated/reordered history and provider rows produce identical projections', () => {
  const data = input({ history: [history(1, 10), history(2, 20)], externalProjections: [external(20), external(15, { providerId: 'second' })] });
  const original = JSON.stringify(data);
  const result = generateProjectionPool(data);
  assert.equal(JSON.stringify(data), original);
  assert.deepEqual(generateProjectionPool({ ...data, history: [...data.history].reverse(), externalProjections: [...data.externalProjections].reverse() }).projections, result.projections);
  const duplicated = generateProjectionPool({ ...data, history: [...data.history, data.history[0]] });
  assert.equal(duplicated.projections[0].projectedFp, result.projections[0].projectedFp);
  assert.equal(duplicated.diagnostics.historyRowsUsed, 2);
});

void test('invalid target identity and duplicate slate players cannot be publishable', () => {
  assert.equal(generateProjectionPool(input({ players: [player({ teamId: '' })] })).projections[0].eligible, false);
  assert.equal(generateProjectionPool(input({ players: [player({ week: 9 })] })).projections[0].eligible, false);
  assert.throws(() => generateProjectionPool(input({ players: [player(), player()] })), /Duplicate/);
});

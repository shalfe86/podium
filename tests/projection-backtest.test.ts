import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateProjectionMetrics,
  runProjectionBacktest,
} from '../lib/domain/projection-backtest';
import { backtestInputFromHistory } from '../scripts/backtest-projections';
import { generateProjectionPool } from '../lib/domain/projection';
import {
  prepareProjectionRun,
  contentHash,
  persistProjectionRun,
} from '../lib/server/projection-service';
import type {
  ProjectionHistoryRow,
  ProjectionPoolInput,
} from '../lib/domain/projection-types';
import type { SupabaseClient } from '@supabase/supabase-js';

const history: ProjectionHistoryRow[] = Array.from({ length: 12 }, (_, i) => ({
  playerId: 'p',
  teamId: 'A',
  opponentTeamId: 'B',
  gameId: `g${i}`,
  position: 'QB',
  season: 2025,
  week: i + 1,
  kickoff: new Date(Date.UTC(2025, 8, 7 + i * 7, 17)).toISOString(),
  availableAt: '2026-09-07T00:00:00Z',
  gamePlayed: true,
  fantasyPoints: 10 + i,
  scoreQuality: 'complete',
}));

void test('backtest metrics preserve zero and raw actuals, compute bias and correlations with tied ranks', () => {
  const metrics = calculateProjectionMetrics([
    { predicted: 0, actual: 0 },
    { predicted: 10, actual: 12 },
    { predicted: 20, actual: 18 },
    { predicted: null, actual: 30 },
  ]);
  assert.equal(metrics.count, 3);
  assert.equal(metrics.mae, 4 / 3);
  assert.equal(metrics.meanBias, 0);
  assert.equal(metrics.rmse, Math.sqrt(8 / 3));
  assert.ok(metrics.pearson! > 0.98);
  assert.equal(metrics.spearman, 1);
  assert.equal(
    calculateProjectionMetrics([
      { predicted: 1, actual: 1 },
      { predicted: 1, actual: 2 },
    ]).pearson,
    null,
  );
  assert.equal(
    calculateProjectionMetrics([{ predicted: NaN, actual: 1 }]).mae,
    null,
  );
});

void test('retrospective backtest reports timestamp limitations and cannot pass production validation', () => {
  const strict = runProjectionBacktest(
    backtestInputFromHistory({ history }, { season: 2025, holdoutWeeks: 4 }),
  );
  assert.equal(strict.evaluation.all.metrics.count, 0);
  assert.equal(strict.validation.validationPassed, false);
  const retrospective = runProjectionBacktest(
    backtestInputFromHistory(
      { history },
      { season: 2025, holdoutWeeks: 4, timingMode: 'event_time_assumption' },
    ),
  );
  assert.equal(retrospective.split.developmentWeeks.length, 8);
  assert.equal(retrospective.split.holdoutWeeks.length, 4);
  assert.ok(retrospective.evaluation.holdout.metrics.count > 0);
  assert.equal(
    retrospective.evaluation.holdout.baselines.external.status,
    'unavailable',
  );
  assert.equal(retrospective.validation.status, 'insufficient_evidence');
  assert.ok(
    retrospective.validation.reasons.some((r) =>
      r.includes('observed participants'),
    ),
  );
  for (let i = 0; i < retrospective.folds.length; i++)
    assert.ok(retrospective.folds[i].historyRowsUsed <= i);
});

void test('placeholder schedule dates are excluded and wrong-week dates cannot leak future labels', () => {
  const data = backtestInputFromHistory(
    {
      history: [
        ...history,
        {
          ...history[0],
          playerId: 'bad',
          gameId: 'bad',
          week: 18,
          kickoffVerified: false,
        },
      ],
    },
    { season: 2025, timingMode: 'event_time_assumption' },
  );
  assert.equal(data.folds.length, 12);
  assert.ok(
    data.evidence?.limitations?.some((r) =>
      r.includes('1 target rows lack reliable'),
    ),
  );
  const target = {
    playerId: 'p',
    teamId: 'A',
    opponentTeamId: 'B',
    gameId: 'next',
    position: 'QB' as const,
    season: 2025,
    week: 2,
    kickoff: history[1].kickoff,
    availabilityStatus: 'active' as const,
    availabilityAvailableAt: history[1].kickoff,
  };
  const result = generateProjectionPool({
    season: 2025,
    week: 2,
    sourceCutoff: history[1].kickoff,
    players: [target],
    externalProjections: [],
    history: [
      history[0],
      { ...history[0], gameId: 'future', week: 18, fantasyPoints: 60 },
    ],
    timingMode: 'event_time_assumption',
  });
  assert.equal(result.diagnostics.historyRowsUsed, 1);
  assert.ok(
    result.diagnostics.issues.some((i) => i.code === 'history_week_cutoff'),
  );
});

void test('partial DST labels and future external projections remain unusable in retrospective evaluation', () => {
  const input = backtestInputFromHistory(
    {
      history: history.map((r) => ({
        ...r,
        position: 'DST',
        scoreQuality: 'partial_dst',
      })),
      externalProjections: [
        {
          playerId: 'p',
          providerId: 'future',
          season: 2025,
          week: null,
          projectionType: 'season',
          projectedFantasyPoints: 170,
          availableAt: '2026-09-07T00:00:00Z',
        },
      ],
    },
    { season: 2025, timingMode: 'event_time_assumption', holdoutWeeks: 4 },
  );
  const result = runProjectionBacktest(input);
  assert.equal(result.evaluation.all.metrics.count, 0);
  assert.equal(result.validation.validationPassed, false);
});

void test('stable model hashes ignore object key ordering and failed coverage cannot write a run', async () => {
  assert.equal(
    await contentHash({ b: 2, a: { d: 4, c: 3 } }),
    await contentHash({ a: { c: 3, d: 4 }, b: 2 }),
  );
  const input: ProjectionPoolInput = {
    season: 2026,
    week: 1,
    sourceCutoff: '2026-09-08T00:00:00Z',
    players: [],
    history: [],
    externalProjections: [],
  };
  const prepared = await prepareProjectionRun(input);
  assert.equal(prepared.persistable, false);
  assert.equal(prepared.run.diagnostics.validation_passed, false);
  let calls = 0;
  const fake = {
    rpc: () => {
      calls++;
      throw new Error('must not call');
    },
  } as unknown as SupabaseClient;
  await assert.rejects(persistProjectionRun(fake, prepared), /coverage/);
  assert.equal(calls, 0);
});

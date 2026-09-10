import {
  buildProjectionContext,
  generateProjectionPool,
  PROJECTION_MODEL_VERSION,
  PROJECTION_PARAMETERS,
  projectionQuantile,
  projectionTimestamp,
} from './projection';
import type {
  ExternalProjectionRow,
  PlayerProjection,
  Position,
  ProjectionFactors,
  ProjectionHistoryRow,
  ProjectionPlayer,
  ProjectionTimingMode,
} from './projection-types';

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const average = (values: readonly number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;

export interface BacktestActual {
  playerId: string;
  gameId: string;
  fantasyPoints: number | null;
  gamePlayed: boolean;
  scoreQuality?: ProjectionHistoryRow['scoreQuality'];
}

export interface ProjectionBacktestFold {
  season: number;
  week: number;
  sourceCutoff: string;
  /** Pregame roster snapshots should include nonparticipants, not just players in the final box score. */
  players: readonly ProjectionPlayer[];
  actuals: readonly BacktestActual[];
}

export interface ProjectionBacktestInput {
  history: readonly ProjectionHistoryRow[];
  externalProjections: readonly ExternalProjectionRow[];
  folds: readonly ProjectionBacktestFold[];
  timingMode?: ProjectionTimingMode;
  factors?: ProjectionFactors;
  /** Final chronological weeks, never random rows. Default: final 25%, at least one week. */
  holdoutWeeks?: number;
  evidence?: {
    identityMapping: 'canonical' | 'offline' | 'unknown';
    candidateUniverse:
      | 'pregame_snapshots'
      | 'observed_participants'
      | 'unknown';
    parameterSelection: 'predeclared' | 'development_only' | 'unspecified';
    limitations?: readonly string[];
  };
}

export interface ProjectionMetricPair {
  predicted: number | null;
  actual: number | null;
}
export interface CalibrationBin {
  decile: number;
  count: number;
  meanPredicted: number;
  meanActual: number;
  meanBias: number;
}
export interface ProjectionMetrics {
  count: number;
  eligibleCount: number;
  coverage: number | null;
  mae: number | null;
  rmse: number | null;
  meanBias: number | null;
  pearson: number | null;
  spearman: number | null;
  decileCalibration: CalibrationBin[];
}

function pearson(x: readonly number[], y: readonly number[]): number | null {
  if (x.length < 2 || x.length !== y.length) return null;
  const xMean = average(x)!;
  const yMean = average(y)!;
  let covariance = 0;
  let xVariance = 0;
  let yVariance = 0;
  for (let i = 0; i < x.length; i++) {
    covariance += (x[i] - xMean) * (y[i] - yMean);
    xVariance += (x[i] - xMean) ** 2;
    yVariance += (y[i] - yMean) ** 2;
  }
  return xVariance > 0 && yVariance > 0
    ? Math.max(-1, Math.min(1, covariance / Math.sqrt(xVariance * yVariance)))
    : null;
}

/** Average ranks for ties; correlation is undefined for constant vectors. */
function ranks(values: readonly number[]): number[] {
  const ordered = values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => a.value - b.value);
  const output = Array.from({ length: values.length }, () => 0);
  for (let i = 0; i < ordered.length;) {
    let end = i + 1;
    while (end < ordered.length && ordered[end].value === ordered[i].value)
      end++;
    for (let j = i; j < end; j++) output[ordered[j].index] = (i + 1 + end) / 2;
    i = end;
  }
  return output;
}

export function calculateProjectionMetrics(
  pairs: readonly ProjectionMetricPair[],
  eligibleCount?: number,
): ProjectionMetrics {
  const valid = pairs.filter(
    (row): row is { predicted: number; actual: number } =>
      finite(row.predicted) && finite(row.actual),
  );
  const denominator =
    eligibleCount ?? pairs.filter((row) => finite(row.actual)).length;
  const predicted = valid.map((row) => row.predicted);
  const actual = valid.map((row) => row.actual);
  const error = valid.map((row) => row.predicted - row.actual);
  const thresholds = Array.from({ length: 9 }, (_, i) =>
    projectionQuantile(predicted, (i + 1) / 10),
  );
  const bins = new Map<number, typeof valid>();
  for (const row of valid) {
    const first = thresholds.findIndex(
      (threshold) => threshold !== null && row.predicted <= threshold,
    );
    const decile = first < 0 ? 10 : first + 1;
    const group = bins.get(decile) ?? [];
    group.push(row);
    bins.set(decile, group);
  }
  return {
    count: valid.length,
    eligibleCount: denominator,
    coverage: denominator > 0 ? valid.length / denominator : null,
    mae: average(error.map(Math.abs)),
    rmse: error.length
      ? Math.sqrt(average(error.map((value) => value * value))!)
      : null,
    meanBias: average(error),
    pearson: pearson(predicted, actual),
    spearman: pearson(ranks(predicted), ranks(actual)),
    decileCalibration: [...bins.entries()]
      .sort(([a], [b]) => a - b)
      .map(([decile, rows]) => ({
        decile,
        count: rows.length,
        meanPredicted: average(rows.map((row) => row.predicted))!,
        meanActual: average(rows.map((row) => row.actual))!,
        meanBias: average(rows.map((row) => row.predicted - row.actual))!,
      })),
  };
}

export type BacktestBaseline = 'external' | 'ppg' | 'v1';
export type BacktestAblation =
  | 'withoutRecent'
  | 'withoutOpportunity'
  | 'withoutMatchup';
export interface ProjectionBacktestObservation {
  season: number;
  week: number;
  sourceCutoff: string;
  split: 'development' | 'holdout';
  playerId: string;
  gameId: string;
  position: Position;
  actual: number | null;
  labelIssue: string | null;
  projectedFp: number | null;
  confidence: number;
  eligible: boolean;
  fallback: PlayerProjection['fallback'];
  weeksPlayed: number;
  projectedTier: string;
  confidenceTier: string;
  weeksPlayedTier: string;
  baselines: Record<BacktestBaseline, number | null>;
  ablations: Record<BacktestAblation, number | null>;
}

export interface BacktestEvaluation {
  metrics: ProjectionMetrics;
  targetPlayers: number;
  eligiblePlayers: number;
  usableLabels: number;
  labelCoverage: number | null;
  byPosition: Record<string, ProjectionMetrics>;
  byProjectedTier: Record<string, ProjectionMetrics>;
  byConfidenceTier: Record<string, ProjectionMetrics>;
  byWeeksPlayed: Record<string, ProjectionMetrics>;
  baselines: Record<
    BacktestBaseline,
    {
      status: 'available' | 'unavailable';
      reason: string | null;
      metrics: ProjectionMetrics;
      pairedModel: ProjectionMetrics;
    }
  >;
  ablations: Record<
    BacktestAblation,
    {
      metrics: ProjectionMetrics;
      pairedModel: ProjectionMetrics;
      maeImprovement: number | null;
    }
  >;
}

export const BACKTEST_VALIDATION_POLICY = {
  minimumDevelopmentWeeks: 4,
  minimumHoldoutWeeks: 4,
  minimumHoldoutLabels: 100,
  minimumPositionLabels: 20,
  minimumPredictionCoverage: 0.8,
  minimumBaselineCoverage: 0.8,
  maximumPositionMaeRegression: 0.03,
} as const;

export interface ProjectionBacktestReport {
  format: 'podium-projection-backtest-v1';
  modelVersion: string;
  parameters: Record<string, unknown>;
  timingMode: ProjectionTimingMode;
  evidence: ProjectionBacktestInput['evidence'];
  split: {
    developmentWeeks: string[];
    holdoutWeeks: string[];
    holdoutStart: string | null;
  };
  evaluation: {
    all: BacktestEvaluation;
    development: BacktestEvaluation;
    holdout: BacktestEvaluation;
  };
  folds: {
    season: number;
    week: number;
    sourceCutoff: string;
    split: 'development' | 'holdout';
    historyRowsUsed: number;
    metrics: ProjectionMetrics;
  }[];
  observations: ProjectionBacktestObservation[];
  diagnostics: { code: string; count: number }[];
  validation: {
    validationPassed: boolean;
    status: 'passed' | 'failed' | 'insufficient_evidence';
    reasons: string[];
    modelVersion: string;
    timingMode: ProjectionTimingMode;
    policy: typeof BACKTEST_VALIDATION_POLICY;
    bestBaseline: BacktestBaseline | null;
    commonBaselineCount: number;
  };
}

const BASELINES: BacktestBaseline[] = ['external', 'ppg', 'v1'];
const ABLATIONS: BacktestAblation[] = [
  'withoutRecent',
  'withoutOpportunity',
  'withoutMatchup',
];
const metricRows = (
  rows: readonly ProjectionBacktestObservation[],
  select: (row: ProjectionBacktestObservation) => number | null,
) =>
  rows
    .filter((row) => row.eligible)
    .map((row) => ({ predicted: select(row), actual: row.actual }));

function evaluate(
  rows: readonly ProjectionBacktestObservation[],
): BacktestEvaluation {
  const eligible = rows.filter((row) => row.eligible);
  const labels = eligible.filter((row) => row.actual !== null);
  const grouped = (
    field: 'position' | 'projectedTier' | 'confidenceTier' | 'weeksPlayedTier',
  ) =>
    Object.fromEntries(
      [...new Set(eligible.map((row) => row[field]))].sort().map((group) => [
        group,
        calculateProjectionMetrics(
          metricRows(
            eligible.filter((row) => row[field] === group),
            (row) => row.projectedFp,
          ),
        ),
      ]),
    );
  const baselines = Object.fromEntries(
    BASELINES.map((baseline) => {
      const paired = labels.filter(
        (row) => row.projectedFp !== null && row.baselines[baseline] !== null,
      );
      const metrics = calculateProjectionMetrics(
        metricRows(eligible, (row) => row.baselines[baseline]),
      );
      return [
        baseline,
        {
          status: metrics.count ? 'available' : 'unavailable',
          reason: metrics.count
            ? null
            : baseline === 'ppg'
              ? 'No earlier finite historical fantasy points.'
              : 'No eligible timestamped provider history. V1 history-only fallback is already represented by PPG.',
          metrics,
          pairedModel: calculateProjectionMetrics(
            metricRows(paired, (row) => row.projectedFp),
          ),
        },
      ];
    }),
  ) as BacktestEvaluation['baselines'];
  const ablations = Object.fromEntries(
    ABLATIONS.map((ablation) => {
      const paired = labels.filter(
        (row) => row.projectedFp !== null && row.ablations[ablation] !== null,
      );
      const metrics = calculateProjectionMetrics(
        metricRows(paired, (row) => row.ablations[ablation]),
      );
      const pairedModel = calculateProjectionMetrics(
        metricRows(paired, (row) => row.projectedFp),
      );
      return [
        ablation,
        {
          metrics,
          pairedModel,
          maeImprovement:
            metrics.mae !== null && pairedModel.mae !== null
              ? metrics.mae - pairedModel.mae
              : null,
        },
      ];
    }),
  ) as BacktestEvaluation['ablations'];
  return {
    metrics: calculateProjectionMetrics(
      metricRows(eligible, (row) => row.projectedFp),
    ),
    targetPlayers: rows.length,
    eligiblePlayers: eligible.length,
    usableLabels: labels.length,
    labelCoverage: eligible.length ? labels.length / eligible.length : null,
    byPosition: grouped('position'),
    byProjectedTier: grouped('projectedTier'),
    byConfidenceTier: grouped('confidenceTier'),
    byWeeksPlayed: grouped('weeksPlayedTier'),
    baselines,
    ablations,
  };
}

/** Pure rolling-origin evaluation. Parameters/factors remain fixed across development and final holdout. */
export function runProjectionBacktest(
  input: ProjectionBacktestInput,
): ProjectionBacktestReport {
  const folds = [...input.folds].sort(
    (a, b) =>
      (projectionTimestamp(a.sourceCutoff) ?? Infinity) -
      (projectionTimestamp(b.sourceCutoff) ?? Infinity),
  );
  const weekKeys = new Set<string>();
  let priorLastKickoff = -Infinity;
  let previousSeasonWeek = -Infinity;
  for (const fold of folds) {
    const cutoff = projectionTimestamp(fold.sourceCutoff);
    const weekKey = `${fold.season}-${fold.week}`;
    if (
      cutoff === null ||
      !Number.isInteger(fold.season) ||
      !Number.isInteger(fold.week) ||
      fold.week < 1 ||
      fold.week > 22
    )
      throw new Error(
        'Every fold needs a valid season/week and timestamped sourceCutoff',
      );
    if (weekKeys.has(weekKey))
      throw new Error(`Duplicate backtest week: ${weekKey}`);
    if (fold.season * 100 + fold.week <= previousSeasonWeek)
      throw new Error('Season/week order disagrees with chronological cutoffs');
    if (cutoff <= priorLastKickoff)
      throw new Error(
        'Backtest weekly folds overlap; holdout labels must follow all development kickoffs',
      );
    for (const player of fold.players) {
      const kickoff = projectionTimestamp(player.kickoff);
      if (
        kickoff === null ||
        kickoff < cutoff ||
        player.season !== fold.season ||
        player.week !== fold.week
      )
        throw new Error(
          `Invalid fold target or post-kickoff cutoff: ${player.playerId}`,
        );
      priorLastKickoff = Math.max(priorLastKickoff, kickoff);
    }
    previousSeasonWeek = fold.season * 100 + fold.week;
    weekKeys.add(weekKey);
  }
  const holdoutWeeks =
    input.holdoutWeeks ?? Math.max(1, Math.ceil(folds.length * 0.25));
  if (
    !Number.isInteger(holdoutWeeks) ||
    holdoutWeeks < 1 ||
    (folds.length > 0 && holdoutWeeks > folds.length)
  )
    throw new Error(
      'holdoutWeeks must be a positive integer no greater than the number of folds',
    );
  const holdoutIndex = Math.max(0, folds.length - holdoutWeeks);
  const observations: ProjectionBacktestObservation[] = [];
  const foldReports: ProjectionBacktestReport['folds'] = [];
  const diagnosticCounts = new Map<string, number>();
  const count = (code: string, amount = 1) =>
    diagnosticCounts.set(code, (diagnosticCounts.get(code) ?? 0) + amount);
  for (let index = 0; index < folds.length; index++) {
    const fold = folds[index];
    const split = index < holdoutIndex ? 'development' : 'holdout';
    const poolInput = {
      ...fold,
      history: input.history,
      externalProjections: input.externalProjections,
      timingMode: input.timingMode,
      factors: input.factors,
    };
    const context = buildProjectionContext(poolInput);
    const pool = generateProjectionPool(poolInput);
    const ablationPools = Object.fromEntries(
      ABLATIONS.map((ablation) => {
        const disabled =
          ablation === 'withoutRecent'
            ? 'recent'
            : ablation === 'withoutOpportunity'
              ? 'opportunity'
              : 'matchup';
        return [
          ablation,
          new Map(
            generateProjectionPool({
              ...poolInput,
              factors: { ...input.factors, [disabled]: false },
            }).projections.map((row) => [row.playerId, row.projectedFp]),
          ),
        ];
      }),
    ) as Record<BacktestAblation, Map<string, number | null>>;
    for (const entry of pool.diagnostics.issues) count(entry.code, entry.count);
    const actuals = new Map<string, BacktestActual>();
    for (const actual of fold.actuals) {
      const actualKey = JSON.stringify([actual.playerId, actual.gameId]);
      if (actuals.has(actualKey))
        throw new Error(`Duplicate actual: ${actualKey}`);
      actuals.set(actualKey, actual);
    }
    const foldObservations: ProjectionBacktestObservation[] = [];
    for (const row of pool.projections) {
      const observed = actuals.get(JSON.stringify([row.playerId, row.gameId]));
      let labelIssue: string | null = null;
      if (!observed) labelIssue = 'missing_label';
      else if (!observed.gamePlayed) labelIssue = 'unplayed_label';
      else if (!finite(observed.fantasyPoints))
        labelIssue = 'missing_label_points';
      else if (observed.scoreQuality === 'partial_dst')
        labelIssue = 'partial_dst_label';
      // Incomplete offensive labels may be explored but cannot validate the contest scoring model.
      if (observed?.scoreQuality !== 'complete')
        count('unverified_or_incomplete_label_scoring');
      if (labelIssue) count(labelIssue);
      const actual = labelIssue ? null : observed!.fantasyPoints;
      const history = context.historyByPlayer.get(row.playerId) ?? [];
      const historyPoints = history
        .map((game) => game.fantasyPoints)
        .filter(finite);
      const ppg = average(historyPoints);
      const external = row.components.externalConsensus;
      const v1 =
        external === null
          ? null
          : ppg === null
            ? external
            : 0.75 * external + 0.25 * ppg;
      const weeksPlayed = row.components.currentGames;
      const observation: ProjectionBacktestObservation = {
        season: fold.season,
        week: fold.week,
        sourceCutoff: fold.sourceCutoff,
        split,
        playerId: row.playerId,
        gameId: row.gameId,
        position: row.position,
        actual,
        labelIssue,
        projectedFp: row.projectedFp,
        confidence: row.confidence,
        eligible: row.eligible,
        fallback: row.fallback,
        weeksPlayed,
        projectedTier:
          row.projectedFp === null
            ? 'unavailable'
            : row.projectedFp < 5
              ? 'under_5'
              : row.projectedFp < 10
                ? '5_to_10'
                : row.projectedFp < 20
                  ? '10_to_20'
                  : '20_plus',
        confidenceTier:
          row.confidence < 0.3
            ? 'low'
            : row.confidence < 0.6
              ? 'medium'
              : 'high',
        weeksPlayedTier:
          weeksPlayed < 3 ? '0_to_2' : weeksPlayed < 8 ? '3_to_7' : '8_plus',
        baselines: { external, ppg, v1 },
        ablations: {
          withoutRecent: ablationPools.withoutRecent.get(row.playerId) ?? null,
          withoutOpportunity:
            ablationPools.withoutOpportunity.get(row.playerId) ?? null,
          withoutMatchup:
            ablationPools.withoutMatchup.get(row.playerId) ?? null,
        },
      };
      observations.push(observation);
      foldObservations.push(observation);
    }
    foldReports.push({
      season: fold.season,
      week: fold.week,
      sourceCutoff: fold.sourceCutoff,
      split,
      historyRowsUsed: context.history.length,
      metrics: calculateProjectionMetrics(
        metricRows(foldObservations, (row) => row.projectedFp),
      ),
    });
  }
  const development = observations.filter((row) => row.split === 'development');
  const holdout = observations.filter((row) => row.split === 'holdout');
  const evaluation = {
    all: evaluate(observations),
    development: evaluate(development),
    holdout: evaluate(holdout),
  };
  const insufficient: string[] = [];
  const failures: string[] = [];
  const policy = BACKTEST_VALIDATION_POLICY;
  const timingMode = input.timingMode ?? 'strict';
  if (timingMode !== 'strict')
    insufficient.push(
      'Historical availability was reconstructed; this is an exploratory event-time backtest.',
    );
  if (input.evidence?.identityMapping !== 'canonical')
    insufficient.push('Canonical identities were not verified.');
  if (input.evidence?.candidateUniverse !== 'pregame_snapshots')
    insufficient.push(
      'Pregame candidate/availability snapshots are unavailable; observed participants introduce selection bias.',
    );
  if (!input.evidence || input.evidence.parameterSelection === 'unspecified')
    insufficient.push(
      'Model parameters were not declared before the final holdout.',
    );
  if (input.evidence?.limitations?.length)
    insufficient.push(...input.evidence.limitations);
  if (diagnosticCounts.has('unverified_or_incomplete_label_scoring'))
    insufficient.push(
      'Some labels have incomplete or unverified contest scoring.',
    );
  if (diagnosticCounts.has('incomplete_history_scoring'))
    insufficient.push('Historical features contain incomplete scoring.');
  if (
    holdoutIndex < policy.minimumDevelopmentWeeks ||
    folds.length - holdoutIndex < policy.minimumHoldoutWeeks
  )
    insufficient.push(
      'At least four development and four final holdout weeks are required.',
    );
  if (evaluation.holdout.metrics.count < policy.minimumHoldoutLabels)
    insufficient.push('Fewer than 100 scored holdout predictions.');
  if (
    (evaluation.holdout.metrics.coverage ?? 0) <
      policy.minimumPredictionCoverage ||
    (evaluation.holdout.labelCoverage ?? 0) < policy.minimumPredictionCoverage
  )
    insufficient.push('Holdout prediction or label coverage is below 80%.');
  for (const baseline of BASELINES) {
    if (
      (evaluation.holdout.baselines[baseline].metrics.coverage ?? 0) <
      policy.minimumBaselineCoverage
    )
      insufficient.push(
        `The ${baseline} baseline lacks 80% holdout coverage; unavailable provider history is not synthesized.`,
      );
  }
  const common = holdout.filter(
    (row) =>
      row.eligible &&
      row.actual !== null &&
      row.projectedFp !== null &&
      BASELINES.every((baseline) => row.baselines[baseline] !== null),
  );
  if (
    common.length < policy.minimumHoldoutLabels ||
    common.length / Math.max(1, evaluation.holdout.usableLabels) <
      policy.minimumBaselineCoverage
  )
    insufficient.push(
      'Too few common holdout observations for a fair comparison of all baselines.',
    );
  const ranked = BASELINES.map((baseline) => ({
    baseline,
    metrics: calculateProjectionMetrics(
      metricRows(common, (row) => row.baselines[baseline]),
    ),
  }))
    .filter((entry) => entry.metrics.mae !== null)
    .sort((a, b) => a.metrics.mae! - b.metrics.mae!);
  const bestBaseline = ranked[0]?.baseline ?? null;
  const commonModel = calculateProjectionMetrics(
    metricRows(common, (row) => row.projectedFp),
  );
  if (bestBaseline && !(commonModel.mae! < ranked[0].metrics.mae!))
    failures.push(
      'V2 does not beat the best simple baseline MAE on the common holdout cohort.',
    );
  for (const position of ['QB', 'RB', 'WR', 'TE', 'DST'] as const) {
    const rows = common.filter((row) => row.position === position);
    if (rows.length < policy.minimumPositionLabels) {
      insufficient.push(`Fewer than 20 comparable ${position} holdout labels.`);
      continue;
    }
    const modelMae = calculateProjectionMetrics(
      metricRows(rows, (row) => row.projectedFp),
    ).mae!;
    const baselineMae = calculateProjectionMetrics(
      metricRows(rows, (row) => row.baselines[bestBaseline!]),
    ).mae!;
    if (modelMae > baselineMae * (1 + policy.maximumPositionMaeRegression))
      failures.push(
        `${position} MAE worsens by more than 3% versus the best overall baseline.`,
      );
  }
  for (const [factor, ablation] of [
    ['opportunity', 'withoutOpportunity'],
    ['matchup', 'withoutMatchup'],
  ] as const) {
    if (
      input.factors?.[factor] !== false &&
      !(
        (evaluation.holdout.ablations[ablation].maeImprovement ?? -Infinity) > 0
      )
    )
      failures.push(
        `The ${factor} factor does not improve holdout MAE; disable it or obtain independent supporting evidence.`,
      );
  }
  const reasons = [...new Set([...insufficient, ...failures])];
  return {
    format: 'podium-projection-backtest-v1',
    modelVersion: PROJECTION_MODEL_VERSION,
    parameters: {
      ...PROJECTION_PARAMETERS,
      factors: {
        recent: input.factors?.recent !== false,
        opportunity: input.factors?.opportunity !== false,
        matchup: input.factors?.matchup !== false,
      },
    },
    timingMode,
    evidence: input.evidence,
    split: {
      developmentWeeks: folds
        .slice(0, holdoutIndex)
        .map((fold) => `${fold.season}-${fold.week}`),
      holdoutWeeks: folds
        .slice(holdoutIndex)
        .map((fold) => `${fold.season}-${fold.week}`),
      holdoutStart: folds[holdoutIndex]?.sourceCutoff ?? null,
    },
    evaluation,
    folds: foldReports,
    observations,
    diagnostics: [...diagnosticCounts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([code, count]) => ({ code, count })),
    validation: {
      validationPassed: reasons.length === 0,
      status: insufficient.length
        ? 'insufficient_evidence'
        : failures.length
          ? 'failed'
          : 'passed',
      reasons,
      modelVersion: PROJECTION_MODEL_VERSION,
      timingMode,
      policy,
      bestBaseline,
      commonBaselineCount: common.length,
    },
  };
}

/** Service-friendly gate summary; persistence must also match this report to its parameter/input lineage. */
export function projectionBacktestGate(report: ProjectionBacktestReport) {
  return {
    validation_passed: report.validation.validationPassed,
    model_version: report.modelVersion,
    status: report.validation.status,
    reasons: [...report.validation.reasons],
    timing_mode: report.timingMode,
    parameters: report.parameters,
    holdout_start: report.split.holdoutStart,
    holdout_weeks: [...report.split.holdoutWeeks],
    holdout_count: report.evaluation.holdout.metrics.count,
  };
}

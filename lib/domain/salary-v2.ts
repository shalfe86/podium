import type { Position } from './projection-types';
import {
  analyzeLineups,
  highestProjectedLineup,
  type LineupAnalysis,
} from './lineup-optimizer';

export const SALARY_V2_MODEL_VERSION = 'podium_salary_v2';
export const SALARY_V2_BANDS: Readonly<
  Record<Position, Readonly<{ minimum: number; maximum: number }>>
> = Object.freeze({
  QB: Object.freeze({ minimum: 4_000, maximum: 8_500 }),
  RB: Object.freeze({ minimum: 3_000, maximum: 9_500 }),
  WR: Object.freeze({ minimum: 3_000, maximum: 9_500 }),
  TE: Object.freeze({ minimum: 2_500, maximum: 7_500 }),
  DST: Object.freeze({ minimum: 2_000, maximum: 5_000 }),
});

/** Structural counterexample, not a claim that every observed slate is saturated. */
export function diagnoseSalaryModelEconomics() {
  const base: Position[] = ['QB', 'RB', 'RB', 'WR', 'WR', 'WR', 'TE', 'DST'];
  return (['RB', 'WR', 'TE'] as const).map((flexPosition) => {
    const roster = [...base, flexPosition];
    const floorCost = roster.reduce(
      (sum, p) => sum + SALARY_V2_BANDS[p].minimum,
      0,
    );
    const saturatedCost = roster.reduce(
      (sum, p) => sum + SALARY_V2_BANDS[p].maximum,
      0,
    );
    const costAtMinimumAlpha = floorCost + 0.9 * (saturatedCost - floorCost);
    const roundedCostAtMinimumAlpha = roster.reduce((sum, p) => {
      const { minimum, maximum } = SALARY_V2_BANDS[p];
      return (
        sum + Math.round((minimum + 0.9 * (maximum - minimum)) / 100) * 100
      );
    }, 0);
    return {
      flexPosition,
      floorCost,
      saturatedCost,
      costAtMinimumAlpha,
      roundedCostAtMinimumAlpha,
      alphaForTarget: (58_000 - floorCost) / (saturatedCost - floorCost),
      upperCostGateReachable: roundedCostAtMinimumAlpha <= 62_000,
    };
  });
}

const POSITIONS: readonly Position[] = ['QB', 'RB', 'WR', 'TE', 'DST'];
const TARGET = 58_000;
const MIN_ALPHA = 0.9;
const MAX_ALPHA = 1.1;
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));

export interface SalaryCandidate {
  playerId: string;
  position: Position;
  projectedFp: number | null;
  projectionId: number;
  eligible: boolean;
  requiresReview: boolean;
  confidence?: number | null;
  previousSalary?: number | null;
  /** The UNCLAMPED ratio from PlayerProjection.components.opportunityRatioRaw. */
  opportunityRatioRaw?: number | null;
  teamChanged?: boolean;
  positionChanged?: boolean;
  returnedFromExcludedStatus?: boolean;
  gameId?: string;
  /** False for no-source replacement projections, even after operator review. */
  sourced?: boolean;
}

export interface SalaryProjectionAnchors {
  low: number;
  high: number;
}

export interface SalaryModelConfig {
  version: string;
  pricingMode: 'spec_position_maximum' | 'reference_maximum';
  referenceMaximums: Readonly<Record<Position, number>>;
  fallbackProjectionAnchors: Readonly<
    Record<Position, Readonly<SalaryProjectionAnchors>>
  >;
  validation: Readonly<{
    status: 'provisional' | 'validated';
    reportId: string | null;
    notes: string;
  }>;
}

// Explicit engineering starting values only. No historical backtest has fitted
// these anchors. Small/flat slates must report their use and cannot publish with
// either built-in provisional configuration.
const PROVISIONAL_FALLBACK_ANCHORS = Object.freeze({
  QB: Object.freeze({ low: 8, high: 28 }),
  RB: Object.freeze({ low: 2, high: 22 }),
  WR: Object.freeze({ low: 2, high: 22 }),
  TE: Object.freeze({ low: 1, high: 16 }),
  DST: Object.freeze({ low: 2, high: 10 }),
});

export const SALARY_V2_SPEC_CONFIG: Readonly<SalaryModelConfig> = Object.freeze(
  {
    version: 'podium_salary_v2_spec_provisional_1',
    pricingMode: 'spec_position_maximum',
    referenceMaximums: Object.freeze({
      QB: 8_500,
      RB: 9_500,
      WR: 9_500,
      TE: 7_500,
      DST: 5_000,
    }),
    fallbackProjectionAnchors: PROVISIONAL_FALLBACK_ANCHORS,
    validation: Object.freeze({
      status: 'provisional',
      reportId: null,
      notes:
        'Literal specification; fallback anchors are engineering defaults, not backtest estimates.',
    }),
  },
);

const REFERENCE_SCALE = (TARGET - 26_500) / (78_000 - 26_500);
export const SALARY_V2_PROVISIONAL_REFERENCE_CONFIG: Readonly<SalaryModelConfig> =
  Object.freeze({
    version: 'podium_salary_v2_reference_provisional_1',
    pricingMode: 'reference_maximum',
    referenceMaximums: Object.freeze(
      Object.fromEntries(
        POSITIONS.map((position) => {
          const band = SALARY_V2_BANDS[position];
          return [
            position,
            band.minimum + REFERENCE_SCALE * (band.maximum - band.minimum),
          ];
        }),
      ) as Record<Position, number>,
    ),
    fallbackProjectionAnchors: PROVISIONAL_FALLBACK_ANCHORS,
    validation: Object.freeze({
      status: 'provisional',
      reportId: null,
      notes:
        'Common above-minimum scale 63/103 gives a saturated RB/WR FLEX roster $58,000 before rounding. Mathematically derived; NOT empirically calibrated.',
    }),
  });

export interface SalaryPublicationContext {
  /** Evidence supplied by the parent; this pure module never queries storage. */
  projectionValidationPassed: boolean;
  projectionValidationReportId: string;
  selectedPublishedProjectionRunId: string;
  /** Only rows from the selected published run, resolved against the canonical slate. */
  publishedProjections: readonly {
    projectionId: number;
    playerId: string;
    gameId: string;
  }[];
}

export interface SalaryPricingOptions {
  config?: Readonly<SalaryModelConfig>;
  publicationContext?: SalaryPublicationContext;
  /** The spec permits only minimum-frequency waivers, with a persisted reason. */
  minimumFrequencyWaivers?: Partial<Record<Position, string>>;
}

export type SalaryMovementReason =
  | 'opportunity_decrease'
  | 'opportunity_increase'
  | 'team_changed'
  | 'position_changed'
  | 'returned_from_excluded_status';

export interface SalaryMovement {
  previousSalary: number | null;
  cap: number | null;
  exceptionReasons: SalaryMovementReason[];
  minimumAllowed: number;
  maximumAllowed: number;
  change: number | null;
  roundingConstrained: boolean;
  withinCap: boolean;
}

export interface SalaryPlayer extends SalaryCandidate {
  projectedFp: number;
  salary: number;
  selectable: boolean;
  rawSalary: number;
  smoothedSalary: number;
  calibratedSalary: number;
  movement: SalaryMovement;
  anchorSource: 'slate_percentiles' | 'configured_fallback';
  projectionAnchors: SalaryProjectionAnchors;
  referenceMaximum: number;
}

export interface SalaryPositionDistribution {
  count: number;
  sourcedCount: number;
  reviewCount: number;
  anchorSource: SalaryPlayer['anchorSource'];
  projectionAnchors: SalaryProjectionAnchors;
  fallbackReason:
    | 'fewer_than_ten_sourced'
    | 'projection_spread_below_two'
    | null;
  minimum: number | null;
  maximum: number | null;
  p10: number | null;
  p50: number | null;
  p90: number | null;
  spread: number | null;
  minimumFrequency: number | null;
  maximumFrequency: number | null;
  topDecileMedianSalary: number | null;
  topDecileToMedianRatio: number | null;
  projectionSalaryRankCorrelation: number | null;
  medianConfidence: number | null;
  medianAbsoluteMovement: number | null;
  p95AbsoluteMovement: number | null;
}

export interface SalaryPublicationGate {
  code: string;
  position?: Position;
  passed: boolean;
  detail: string;
  actual?: number | null;
  minimum?: number;
  maximum?: number;
  waiverReason?: string;
}

export interface SalaryIssue {
  code: string;
  playerId?: string;
  position?: Position;
  detail: string;
}

export interface SalaryPoolResult {
  modelVersion: typeof SALARY_V2_MODEL_VERSION;
  configVersion: string;
  parameters: {
    config: SalaryModelConfig;
    salaryBands: typeof SALARY_V2_BANDS;
    targetLineupCost: number;
    alphaBounds: readonly [number, number];
    salaryIncrement: number;
    selectedPublishedProjectionRunId: string | null;
    projectionValidationReportId: string | null;
    minimumFrequencyWaivers: Partial<Record<Position, string>>;
  };
  players: SalaryPlayer[];
  distributions: Record<Position, SalaryPositionDistribution>;
  diagnostics: {
    inputCount: number;
    pricedCount: number;
    selectableCount: number;
    excluded: { playerId: string; reason: string }[];
    issues: SalaryIssue[];
    calibration: {
      alpha: number;
      analyticAlphaBeforeFinalConstraints: number | null;
      topLineupCostBeforeCalibration: number | null;
      reachableCostRange: readonly [number, number] | null;
      targetWithinReachableRange: boolean;
      finalTopLineupCost: number | null;
      targetError: number | null;
      bounded: boolean;
    };
    structuralEconomics: ReturnType<typeof diagnoseSalaryModelEconomics>;
  };
  publicationGates: SalaryPublicationGate[];
  publishable: boolean;
  lineups: LineupAnalysis;
}

/** Linear interpolation (R/NumPy type 7), including for even-sized medians. */
function percentile(
  values: readonly number[],
  probability: number,
): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * probability;
  const low = Math.floor(index);
  return sorted[low] + (sorted[Math.ceil(index)] - sorted[low]) * (index - low);
}

function rankCorrelation(players: readonly SalaryPlayer[]): number | null {
  if (players.length < 2) return null;
  const ranks = (values: number[]) => {
    const sorted = values
      .map((value, index) => ({ value, index }))
      .sort((a, b) => a.value - b.value);
    const result = Array<number>(values.length);
    for (let start = 0; start < sorted.length;) {
      let end = start + 1;
      while (end < sorted.length && sorted[end].value === sorted[start].value)
        end++;
      for (let i = start; i < end; i++)
        result[sorted[i].index] = (start + end - 1) / 2;
      start = end;
    }
    return result;
  };
  const x = ranks(players.map((p) => p.projectedFp));
  const y = ranks(players.map((p) => p.salary));
  const mean = (players.length - 1) / 2;
  let covariance = 0,
    xVariance = 0,
    yVariance = 0;
  for (let i = 0; i < players.length; i++) {
    covariance += (x[i] - mean) * (y[i] - mean);
    xVariance += (x[i] - mean) ** 2;
    yVariance += (y[i] - mean) ** 2;
  }
  return xVariance && yVariance
    ? clamp(covariance / Math.sqrt(xVariance * yVariance), -1, 1)
    : null;
}

function validateConfig(config: Readonly<SalaryModelConfig>) {
  if (
    !config.version.trim() ||
    !['spec_position_maximum', 'reference_maximum'].includes(config.pricingMode)
  )
    throw new Error(
      'Salary configuration requires a version and recognized pricing mode',
    );
  if (
    !['provisional', 'validated'].includes(config.validation.status) ||
    (config.validation.status === 'validated' &&
      !config.validation.reportId?.trim())
  )
    throw new Error(
      'Validated salary configuration requires a validation report ID',
    );
  for (const position of POSITIONS) {
    const { minimum, maximum } = SALARY_V2_BANDS[position];
    const reference = config.referenceMaximums[position];
    const anchors = config.fallbackProjectionAnchors[position];
    if (
      !Number.isFinite(reference) ||
      reference <= minimum ||
      reference > maximum ||
      (config.pricingMode === 'spec_position_maximum' &&
        reference !== maximum) ||
      !Number.isFinite(anchors.low) ||
      !Number.isFinite(anchors.high) ||
      anchors.low < 0 ||
      anchors.high - anchors.low < 2
    )
      throw new Error(`Invalid salary configuration for ${position}`);
  }
  // A modified configuration must not be persisted under a built-in version.
  for (const builtin of [
    SALARY_V2_SPEC_CONFIG,
    SALARY_V2_PROVISIONAL_REFERENCE_CONFIG,
  ]) {
    if (config.version !== builtin.version) continue;
    if (
      config.pricingMode !== builtin.pricingMode ||
      config.validation.status !== 'provisional' ||
      config.validation.reportId !== null ||
      POSITIONS.some(
        (position) =>
          config.referenceMaximums[position] !==
            builtin.referenceMaximums[position] ||
          config.fallbackProjectionAnchors[position].low !==
            builtin.fallbackProjectionAnchors[position].low ||
          config.fallbackProjectionAnchors[position].high !==
            builtin.fallbackProjectionAnchors[position].high,
      )
    )
      throw new Error(
        'Changed salary parameters or validation require a new configuration version',
      );
  }
}

function movementFor(candidate: SalaryCandidate): SalaryMovement {
  const band = SALARY_V2_BANDS[candidate.position];
  const previous = candidate.previousSalary ?? null;
  const exceptionReasons: SalaryMovementReason[] = [];
  if (previous !== null) {
    if (
      candidate.opportunityRatioRaw != null &&
      candidate.opportunityRatioRaw < 0.7
    )
      exceptionReasons.push('opportunity_decrease');
    if (
      candidate.opportunityRatioRaw != null &&
      candidate.opportunityRatioRaw > 1.3
    )
      exceptionReasons.push('opportunity_increase');
    if (candidate.teamChanged) exceptionReasons.push('team_changed');
    if (candidate.positionChanged) exceptionReasons.push('position_changed');
    if (candidate.returnedFromExcludedStatus)
      exceptionReasons.push('returned_from_excluded_status');
  }
  const cap =
    previous === null
      ? null
      : exceptionReasons.length
        ? 2_500
        : Math.min(1_500, previous * 0.2);
  return {
    previousSalary: previous,
    cap,
    exceptionReasons,
    // Intersect the permitted movement interval with the band AND $100 grid.
    minimumAllowed:
      Math.ceil(
        Math.max(
          band.minimum,
          previous === null ? band.minimum : previous - cap!,
        ) / 100,
      ) * 100,
    maximumAllowed:
      Math.floor(
        Math.min(
          band.maximum,
          previous === null ? band.maximum : previous + cap!,
        ) / 100,
      ) * 100,
    change: null,
    roundingConstrained: false,
    withinCap: true,
  };
}

function atAlpha(player: SalaryPlayer, alpha: number): SalaryPlayer {
  const band = SALARY_V2_BANDS[player.position];
  const calibratedSalary = clamp(
    band.minimum + alpha * (player.smoothedSalary - band.minimum),
    band.minimum,
    band.maximum,
  );
  const nearestHundred = Math.round(calibratedSalary / 100) * 100;
  const salary = clamp(
    nearestHundred,
    player.movement.minimumAllowed,
    player.movement.maximumAllowed,
  );
  const previous = player.movement.previousSalary;
  return {
    ...player,
    calibratedSalary,
    salary,
    movement: {
      ...player.movement,
      change: previous === null ? null : salary - previous,
      roundingConstrained: salary !== nearestHundred,
      withinCap:
        previous === null ||
        Math.abs(salary - previous) <= player.movement.cap!,
    },
  };
}

function calibrate(players: readonly SalaryPlayer[]) {
  const top = highestProjectedLineup(
    players.map((p) => ({ ...p, salary: Math.round(p.smoothedSalary) })),
  );
  if (!top)
    return {
      players: players.map((p) => atAlpha(p, 1)),
      diagnostics: {
        alpha: 1,
        analyticAlphaBeforeFinalConstraints: null,
        topLineupCostBeforeCalibration: null,
        reachableCostRange: null,
        targetWithinReachableRange: false,
        finalTopLineupCost: null,
        targetError: null,
        bounded: false,
      } satisfies SalaryPoolResult['diagnostics']['calibration'],
    };
  const selected = new Set(top.playerIds);
  const topPlayers = players.filter((p) => selected.has(p.playerId));
  const floor = topPlayers.reduce(
    (sum, p) => sum + SALARY_V2_BANDS[p.position].minimum,
    0,
  );
  const before = topPlayers.reduce((sum, p) => sum + p.smoothedSalary, 0);
  const analytic = before > floor ? (TARGET - floor) / (before - floor) : null;
  const evaluate = (alpha: number) => {
    const priced = players.map((p) => atAlpha(p, alpha));
    return {
      alpha,
      players: priced,
      cost: highestProjectedLineup(priced)!.totalSalary,
    };
  };
  const lowEnd = evaluate(MIN_ALPHA),
    highEnd = evaluate(MAX_ALPHA);
  let best = evaluate(clamp(analytic ?? 1, MIN_ALPHA, MAX_ALPHA));
  const consider = (value: ReturnType<typeof evaluate>) => {
    const distance = Math.abs(value.cost - TARGET),
      bestDistance = Math.abs(best.cost - TARGET);
    if (
      distance < bestDistance ||
      (distance === bestDistance &&
        Math.abs(value.alpha - 1) < Math.abs(best.alpha - 1))
    )
      best = value;
  };
  const targetInRange = lowEnd.cost <= TARGET && highEnd.cost >= TARGET;
  if (TARGET < lowEnd.cost) best = lowEnd;
  else if (TARGET > highEnd.cost) best = highEnd;
  else {
    consider(lowEnd);
    consider(highEnd);
    consider(evaluate(1));
  }
  // Evaluate the actual rounded, movement-constrained roster at each step. Its
  // cost is monotone in alpha, including when tied top projections swap players.
  let low = MIN_ALPHA,
    high = MAX_ALPHA;
  for (let step = 0; targetInRange && step < 48; step++) {
    const midpoint = (low + high) / 2;
    const value = evaluate(midpoint);
    consider(value);
    if (value.cost < TARGET) low = midpoint;
    else high = midpoint;
  }
  return {
    players: best.players,
    diagnostics: {
      alpha: best.alpha,
      analyticAlphaBeforeFinalConstraints: analytic,
      topLineupCostBeforeCalibration: before,
      reachableCostRange: [lowEnd.cost, highEnd.cost] as const,
      targetWithinReachableRange: targetInRange,
      finalTopLineupCost: best.cost,
      targetError: best.cost - TARGET,
      bounded: best.alpha === MIN_ALPHA || best.alpha === MAX_ALPHA,
    },
  };
}

/**
 * Pure salary V2. No persistence, V1 imports, clock, randomness, or live cutover.
 * Invalid/unavailable candidates are excluded with reasons. Review rows retain
 * a price for inspection but are never selectable or used in lineup economics.
 * Source-less reviewed rows must explicitly set sourced:false. The parent owns
 * canonical schedule checks and supplies published projection validation/lineage.
 */
export function priceSalaryPool(
  candidates: readonly SalaryCandidate[],
  options: SalaryPricingOptions = {},
): SalaryPoolResult {
  const config = options.config ?? SALARY_V2_SPEC_CONFIG;
  validateConfig(config);
  const issues: SalaryIssue[] = [];
  const excluded: SalaryPoolResult['diagnostics']['excluded'] = [];
  const idCounts = new Map<string, number>(),
    projectionCounts = new Map<number, number>();
  for (const candidate of candidates) {
    idCounts.set(
      candidate.playerId,
      (idCounts.get(candidate.playerId) ?? 0) + 1,
    );
    projectionCounts.set(
      candidate.projectionId,
      (projectionCounts.get(candidate.projectionId) ?? 0) + 1,
    );
  }
  let invalidCount = 0,
    movementConflictCount = 0;
  const valid: (SalaryCandidate & { projectedFp: number })[] = [];
  for (const candidate of candidates) {
    let reason: string | null = null;
    if (!candidate.playerId?.trim() || idCounts.get(candidate.playerId)! > 1)
      reason = 'duplicate_or_empty_player_id';
    else if (
      !Number.isSafeInteger(candidate.projectionId) ||
      candidate.projectionId <= 0 ||
      projectionCounts.get(candidate.projectionId)! > 1
    )
      reason = 'invalid_or_duplicate_projection_id';
    else if (!POSITIONS.includes(candidate.position))
      reason = 'invalid_position';
    else if (
      typeof candidate.eligible !== 'boolean' ||
      typeof candidate.requiresReview !== 'boolean'
    )
      reason = 'invalid_eligibility';
    else if (!candidate.eligible) {
      excluded.push({ playerId: candidate.playerId, reason: 'unavailable' });
      continue;
    } else if (
      candidate.projectedFp === null ||
      !Number.isFinite(candidate.projectedFp) ||
      candidate.projectedFp < 0
    )
      reason = 'invalid_projection';
    else if (
      candidate.previousSalary != null &&
      (!Number.isFinite(candidate.previousSalary) ||
        candidate.previousSalary <= 0)
    )
      reason = 'invalid_previous_salary';
    else if (
      candidate.confidence != null &&
      (!Number.isFinite(candidate.confidence) ||
        candidate.confidence < 0 ||
        candidate.confidence > 1)
    )
      reason = 'invalid_confidence';
    else if (
      candidate.opportunityRatioRaw != null &&
      (!Number.isFinite(candidate.opportunityRatioRaw) ||
        candidate.opportunityRatioRaw < 0)
    )
      reason = 'invalid_opportunity_ratio';
    if (reason) {
      invalidCount++;
      excluded.push({ playerId: candidate.playerId, reason });
      issues.push({
        code: reason,
        playerId: candidate.playerId,
        detail:
          'Excluded invalid candidate; publication requires input review.',
      });
      continue;
    }
    const movement = movementFor(candidate);
    if (movement.minimumAllowed > movement.maximumAllowed) {
      movementConflictCount++;
      excluded.push({
        playerId: candidate.playerId,
        reason: 'movement_band_conflict',
      });
      issues.push({
        code: 'movement_band_conflict',
        playerId: candidate.playerId,
        detail:
          'No $100 salary satisfies both the position band and movement limit.',
      });
      continue;
    }
    valid.push({ ...candidate, projectedFp: candidate.projectedFp! });
  }
  valid.sort((a, b) =>
    a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0,
  );
  const anchors = {} as Record<
    Position,
    {
      source: SalaryPlayer['anchorSource'];
      values: SalaryProjectionAnchors;
      sourcedCount: number;
      reason: SalaryPositionDistribution['fallbackReason'];
    }
  >;
  for (const position of POSITIONS) {
    const sourced = valid.filter(
      (p) =>
        p.position === position && !p.requiresReview && p.sourced !== false,
    );
    const low = percentile(
      sourced.map((p) => p.projectedFp),
      0.1,
    );
    const high = percentile(
      sourced.map((p) => p.projectedFp),
      0.9,
    );
    const reason =
      sourced.length < 10
        ? 'fewer_than_ten_sourced'
        : high! - low! < 2
          ? 'projection_spread_below_two'
          : null;
    anchors[position] = {
      source: reason ? 'configured_fallback' : 'slate_percentiles',
      values: reason
        ? { ...config.fallbackProjectionAnchors[position] }
        : { low: low!, high: high! },
      sourcedCount: sourced.length,
      reason,
    };
    if (reason)
      issues.push({
        code: 'fallback_projection_anchors',
        position,
        detail: `${reason}; configured anchors from ${config.version} (${config.validation.status}).`,
      });
  }
  const initial: SalaryPlayer[] = valid.map((candidate) => {
    const band = SALARY_V2_BANDS[candidate.position];
    const anchor = anchors[candidate.position];
    const q = clamp(
      (candidate.projectedFp - anchor.values.low) /
        (anchor.values.high - anchor.values.low),
      0,
      1,
    );
    const referenceMaximum = config.referenceMaximums[candidate.position];
    const rawSalary =
      band.minimum +
      (referenceMaximum - band.minimum) * (0.2 * q + 0.8 * q ** 1.35);
    const movement = movementFor(candidate);
    const previous = candidate.previousSalary ?? null;
    const blend =
      previous === null ? rawSalary : 0.75 * rawSalary + 0.25 * previous;
    const smoothedSalary = clamp(
      blend,
      Math.max(
        band.minimum,
        previous === null ? band.minimum : previous - movement.cap!,
      ),
      Math.min(
        band.maximum,
        previous === null ? band.maximum : previous + movement.cap!,
      ),
    );
    return {
      ...candidate,
      rawSalary,
      smoothedSalary,
      calibratedSalary: smoothedSalary,
      salary: Math.round(smoothedSalary / 100) * 100,
      selectable: !candidate.requiresReview,
      movement,
      anchorSource: anchor.source,
      projectionAnchors: { ...anchor.values },
      referenceMaximum,
    };
  });
  const calibrated = calibrate(initial);
  const players = calibrated.players;
  const selectable = players.filter((p) => p.selectable);
  const lineups = analyzeLineups(selectable);
  const distributions = {} as Record<Position, SalaryPositionDistribution>;
  const publicationGates: SalaryPublicationGate[] = [];
  const gate = (
    code: string,
    passed: boolean,
    detail: string,
    extra: Partial<SalaryPublicationGate> = {},
  ) => publicationGates.push({ code, passed, detail, ...extra });
  for (const position of POSITIONS) {
    const group = selectable.filter((p) => p.position === position);
    const salaries = group.map((p) => p.salary);
    const p10 = percentile(salaries, 0.1),
      p50 = percentile(salaries, 0.5),
      p90 = percentile(salaries, 0.9);
    const topProjection = percentile(
      group.map((p) => p.projectedFp),
      0.9,
    );
    const topMedian = percentile(
      group.filter((p) => p.projectedFp >= topProjection!).map((p) => p.salary),
      0.5,
    );
    const band = SALARY_V2_BANDS[position];
    const minimumFrequency = group.length
      ? group.filter((p) => p.salary === band.minimum).length / group.length
      : null;
    const movement = group.flatMap((p) =>
      p.movement.change === null ? [] : [Math.abs(p.movement.change)],
    );
    distributions[position] = {
      count: group.length,
      sourcedCount: anchors[position].sourcedCount,
      reviewCount: players.filter(
        (p) => p.position === position && p.requiresReview,
      ).length,
      anchorSource: anchors[position].source,
      projectionAnchors: { ...anchors[position].values },
      fallbackReason: anchors[position].reason,
      minimum: group.length ? Math.min(...salaries) : null,
      maximum: group.length ? Math.max(...salaries) : null,
      p10,
      p50,
      p90,
      spread: p10 === null || p90 === null ? null : p90 - p10,
      minimumFrequency,
      maximumFrequency: group.length
        ? group.filter((p) => p.salary === band.maximum).length / group.length
        : null,
      topDecileMedianSalary: topMedian,
      topDecileToMedianRatio:
        topMedian === null || p50 === null ? null : topMedian / p50,
      projectionSalaryRankCorrelation: rankCorrelation(group),
      medianConfidence: percentile(
        group.flatMap((p) => (p.confidence == null ? [] : [p.confidence])),
        0.5,
      ),
      medianAbsoluteMovement: percentile(movement, 0.5),
      p95AbsoluteMovement: percentile(movement, 0.95),
    };
    const maximumFrequency = position === 'DST' ? 0.25 : 0.15;
    const waiverReason = options.minimumFrequencyWaivers?.[position]?.trim();
    gate(
      'minimum_salary_frequency',
      group.length > 0 &&
        (minimumFrequency! <= maximumFrequency || !!waiverReason),
      'Minimum-price share of selectable players.',
      {
        position,
        actual: minimumFrequency,
        maximum: maximumFrequency,
        ...(waiverReason ? { waiverReason } : {}),
      },
    );
    gate(
      'top_decile_separation',
      topMedian !== null && p50 !== null && topMedian >= 1.4 * p50,
      'Median salary among the projection top decile must be at least 1.4 times the position median; projection ties are included.',
      {
        position,
        actual: distributions[position].topDecileToMedianRatio,
        minimum: 1.4,
      },
    );
  }
  const context = options.publicationContext;
  gate(
    'projection_validation',
    context?.projectionValidationPassed === true &&
      !!context.projectionValidationReportId?.trim(),
    'Projection validation must pass with a persisted report before V2 publication.',
  );
  const lineage = new Map<number, { playerId: string; gameId: string }>();
  let validLineage = !!context?.selectedPublishedProjectionRunId?.trim();
  for (const row of context?.publishedProjections ?? []) {
    if (
      !Number.isSafeInteger(row.projectionId) ||
      row.projectionId <= 0 ||
      !row.playerId?.trim() ||
      !row.gameId?.trim() ||
      lineage.has(row.projectionId)
    )
      validLineage = false;
    lineage.set(row.projectionId, row);
  }
  gate(
    'published_projection_lineage',
    validLineage &&
      players.length > 0 &&
      players.every((p) => {
        const row = lineage.get(p.projectionId);
        return (
          !!row &&
          row.playerId === p.playerId &&
          !!p.gameId &&
          row.gameId === p.gameId
        );
      }),
    'Every salary must match its player/game projection row in the selected published run; the caller certifies canonical slate membership.',
  );
  gate(
    'salary_configuration_validated',
    config.validation.status === 'validated' &&
      !!config.validation.reportId?.trim(),
    'Provisional reference maxima/fallback anchors require out-of-sample salary validation and a new configuration version.',
  );
  gate(
    'valid_inputs',
    invalidCount === 0,
    'Invalid or duplicate candidate identities/projections must be resolved.',
    { actual: invalidCount, maximum: 0 },
  );
  gate(
    'roster_available',
    lineups.cheapest !== null,
    'Nine unique players must fill QB/RB/RB/WR/WR/WR/TE/FLEX/DST.',
  );
  gate(
    'cheapest_lineup_cost',
    lineups.cheapest !== null && lineups.cheapest.totalSalary <= 44_000,
    'Cheapest valid lineup must cost at most $44,000.',
    { actual: lineups.cheapest?.totalSalary ?? null, maximum: 44_000 },
  );
  gate(
    'top_lineup_cost',
    lineups.highestProjected !== null &&
      lineups.highestProjected.totalSalary >= 54_000 &&
      lineups.highestProjected.totalSalary <= 62_000,
    'Highest-projected unconstrained lineup must cost $54,000–$62,000; alpha stays within 0.90–1.10.',
    {
      actual: lineups.highestProjected?.totalSalary ?? null,
      minimum: 54_000,
      maximum: 62_000,
    },
  );
  gate(
    'budget_feasible',
    lineups.bestUnderCap !== null,
    'A valid lineup must exist at or below $50,000.',
  );
  gate(
    'movement_caps',
    movementConflictCount === 0 && players.every((p) => p.movement.withinCap),
    'All final rounded salaries must obey the ordinary or documented exception movement cap.',
  );
  gate(
    'eligible_selectable',
    selectable.every((p) => p.eligible),
    'No unavailable player may be selectable.',
  );
  gate(
    'review_resolved',
    players.every((p) => !p.requiresReview),
    'Review-required rows must be reviewed or excluded before publication.',
  );
  if (
    calibrated.diagnostics.reachableCostRange &&
    !calibrated.diagnostics.targetWithinReachableRange
  )
    issues.push({
      code: 'calibration_target_unreachable',
      detail: `Rounded top-lineup range within alpha bounds is ${calibrated.diagnostics.reachableCostRange.join('–')}; target is ${TARGET}.`,
    });
  if (config.validation.status === 'provisional')
    issues.push({
      code: 'provisional_salary_configuration',
      detail: config.validation.notes,
    });
  return {
    modelVersion: SALARY_V2_MODEL_VERSION,
    configVersion: config.version,
    parameters: {
      config: {
        ...config,
        referenceMaximums: { ...config.referenceMaximums },
        validation: { ...config.validation },
        fallbackProjectionAnchors: Object.fromEntries(
          POSITIONS.map((p) => [p, { ...config.fallbackProjectionAnchors[p] }]),
        ) as Record<Position, SalaryProjectionAnchors>,
      },
      salaryBands: SALARY_V2_BANDS,
      targetLineupCost: TARGET,
      alphaBounds: [MIN_ALPHA, MAX_ALPHA],
      salaryIncrement: 100,
      selectedPublishedProjectionRunId:
        context?.selectedPublishedProjectionRunId ?? null,
      projectionValidationReportId:
        context?.projectionValidationReportId ?? null,
      minimumFrequencyWaivers: { ...options.minimumFrequencyWaivers },
    },
    players,
    distributions,
    diagnostics: {
      inputCount: candidates.length,
      pricedCount: players.length,
      selectableCount: selectable.length,
      excluded,
      issues,
      calibration: calibrated.diagnostics,
      structuralEconomics: diagnoseSalaryModelEconomics(),
    },
    publicationGates,
    publishable: publicationGates.every((g) => g.passed),
    lineups,
  };
}

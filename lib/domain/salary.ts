import type { Position } from './types';

export const SALARY_MODEL_VERSION = 'podium_fantasy_production_v1';

const salaryBands: Record<
  Position,
  { minimum: number; maximum: number; dollarsPerPoint: number }
> = {
  QB: { minimum: 4000, maximum: 8500, dollarsPerPoint: 180 },
  RB: { minimum: 3000, maximum: 9500, dollarsPerPoint: 220 },
  WR: { minimum: 3000, maximum: 9500, dollarsPerPoint: 220 },
  TE: { minimum: 2500, maximum: 7500, dollarsPerPoint: 220 },
  DST: { minimum: 2000, maximum: 5000, dollarsPerPoint: 240 },
};

const salaryCurves: Record<Position, readonly { points: number; salary: number }[]> = {
  QB: [
    { points: 12, salary: 4000 },
    { points: 15, salary: 5000 },
    { points: 19, salary: 6200 },
    { points: 22, salary: 7000 },
    { points: 25, salary: 7800 },
    { points: 30, salary: 8500 },
  ],
  RB: [
    { points: 4, salary: 3000 },
    { points: 8, salary: 4200 },
    { points: 10, salary: 4800 },
    { points: 14, salary: 6000 },
    { points: 17, salary: 7000 },
    { points: 20, salary: 7800 },
    { points: 24, salary: 8800 },
    { points: 28, salary: 9500 },
  ],
  WR: [
    { points: 5, salary: 3000 },
    { points: 8, salary: 4200 },
    { points: 12, salary: 5600 },
    { points: 15, salary: 6800 },
    { points: 18, salary: 8200 },
    { points: 21, salary: 9000 },
    { points: 26, salary: 9500 },
  ],
  TE: [
    { points: 3, salary: 2500 },
    { points: 6, salary: 3500 },
    { points: 11, salary: 5000 },
    { points: 16, salary: 6500 },
    { points: 22, salary: 7500 },
  ],
  DST: [
    { points: 2, salary: 2000 },
    { points: 4, salary: 2500 },
    { points: 8, salary: 3500 },
    { points: 12, salary: 4300 },
    { points: 16, salary: 5000 },
  ],
};

export function median(values: number[]) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function expectedPoints(
  projectionPpg: number | null,
  historicalPpg: number | null,
) {
  if (projectionPpg !== null && historicalPpg !== null)
    return projectionPpg * 0.75 + historicalPpg * 0.25;
  return projectionPpg ?? historicalPpg;
}

export type V1ExpectedPointsInput = {
  baseProjection: number | null;
  previousSeasonAverage: number | null;
  previousSeasonConfidence?: number;
  currentSeasonAverage: number | null;
  mostRecentGame?: number | null;
  recentLast2Average?: number | null;
  recentLast3Average?: number | null;
  recentLast4Average: number | null;
  consistencyScore?: number | null;
  gamesPlayed: number;
  targetWeek?: number;
  position?: Position;
  matchupMultiplier?: number;
  roleMultiplier?: number;
};

/**
 * Active V1 weekly blend. Early current-season samples influence the result
 * without allowing one game to replace the preseason baseline outright.
 */
export function expectedPointsV1(input: V1ExpectedPointsInput) {
  const games = Math.max(0, Math.floor(input.gamesPlayed));
  const week = Math.max(1, Math.floor(input.targetWeek ?? 2));
  const defense = input.position === 'DST';
  const reference =
    input.previousSeasonAverage !== null && input.previousSeasonAverage > 0
      ? input.previousSeasonAverage
      : input.baseProjection;
  const lower = defense ? 0.65 : 0.5;
  const upper = defense ? 1.35 : 1.5;
  const stabilize = (value: number | null | undefined) =>
    value === null || value === undefined || reference === null
      ? value ?? null
      : Math.min(reference * upper, Math.max(reference * lower, value));
  const current = stabilize(input.currentSeasonAverage);
  const last1 = stabilize(input.mostRecentGame);
  const last2 = stabilize(input.recentLast2Average);
  const last3 = stabilize(input.recentLast3Average);
  const last4 = stabilize(input.recentLast4Average);
  const form =
    games <= 0
      ? null
      : games === 1
        ? last1 ?? current
        : games === 2
          ? weighted([[current, 0.45], [last2, 0.55]])
          : games === 3
            ? weighted([[current, 0.35], [last2, 0.25], [last3, 0.4]])
            : weighted([[current, 0.3], [last2, 0.2], [last3, 0.2], [last4, 0.3]]);
  const weights = defense
    ? week <= 2
      ? { prior: 0.6, form: 0.15, base: 0.25 }
      : week === 3
        ? { prior: 0.5, form: 0.25, base: 0.25 }
        : week === 4
          ? { prior: 0.4, form: 0.4, base: 0.2 }
          : week <= 6
            ? { prior: 0.3, form: 0.5, base: 0.2 }
            : { prior: 0.2, form: 0.6, base: 0.2 }
    : week <= 2
      ? { prior: 0.45, form: 0.25, base: 0.3 }
      : week === 3
        ? { prior: 0.4, form: 0.35, base: 0.25 }
        : week === 4
          ? { prior: 0.35, form: 0.45, base: 0.2 }
          : week <= 6
            ? { prior: 0.25, form: 0.6, base: 0.15 }
            : week <= 8
              ? { prior: 0.15, form: 0.7, base: 0.15 }
              : { prior: 0.1, form: 0.8, base: 0.1 };
  const confidence = Math.min(1, Math.max(0, input.previousSeasonConfidence ?? 1));
  const components = [
    [input.baseProjection, weights.base],
    [form, weights.form],
    [input.previousSeasonAverage, weights.prior * confidence],
  ] as const;
  const totalWeight = components.reduce(
    (total, [value, weight]) => total + (value === null ? 0 : weight),
    0,
  );
  if (!totalWeight) return null;
  const blended =
    components.reduce(
      (total, [value, weight]) => total + (value ?? 0) * weight,
      0,
    ) / totalWeight;
  const matchup = Math.min(
    1.12,
    Math.max(0.88, input.matchupMultiplier ?? 1),
  );
  const rawRole = Math.min(1.15, Math.max(0, input.roleMultiplier ?? 1));
  const role = input.position === 'QB' && rawRole < 0.5
    ? rawRole
    : 1 + (rawRole - 1) * 0.5;
  const consistency = Math.min(1, Math.max(0, input.consistencyScore ?? 0.5));
  const consistencyMultiplier = 0.97 + consistency * 0.06;
  return Math.max(0, blended * matchup * role * consistencyMultiplier);
}

export type SalaryFantasyValueInput = {
  position: Position;
  targetWeek: number;
  previousSeasonPpg: number | null;
  previousSeasonConfidence: number;
  earlierCurrentSeasonPpg: number | null;
  recentFantasyPoints: readonly number[];
  opponentPositionFpAllowed: number | null;
  fallbackProjection: number | null;
  roleMultiplier: number;
};

/** Fantasy-production value used only for salary pricing. */
export function salaryFantasyValue(input: SalaryFantasyValueInput) {
  const targetWeights =
    input.targetWeek <= 2
      ? { historical: 0.6, earlier: 0, recent: 0.25, opponent: 0.15 }
      : input.targetWeek === 3
        ? { historical: 0.45, earlier: 0, recent: 0.4, opponent: 0.15 }
        : input.targetWeek === 4
          ? { historical: 0.35, earlier: 0, recent: 0.5, opponent: 0.15 }
          : { historical: 0.25, earlier: 0.1, recent: 0.5, opponent: 0.15 };
  const validRecent = input.recentFantasyPoints.filter(
    (value) => Number.isFinite(value) && value >= 0,
  );
  const outlierReference =
    validValue(input.previousSeasonPpg) ??
    validValue(input.fallbackProjection) ??
    median(validRecent);
  const outlierCeiling =
    outlierReference === null
      ? null
      : input.position === 'DST'
        ? Math.max(outlierReference * 1.5, outlierReference + 6)
        : Math.max(outlierReference * 1.75, outlierReference + 10);
  const stabilizedRecent = validRecent.map((value) =>
    outlierCeiling === null ? value : Math.min(value, outlierCeiling),
  );
  const recentPpg = stabilizedRecent.length
    ? stabilizedRecent.reduce((total, value) => total + value, 0) /
      stabilizedRecent.length
    : null;
  const previousSeasonPpg = validValue(input.previousSeasonPpg);
  const earlierCurrentSeasonPpg = validValue(input.earlierCurrentSeasonPpg);
  const opponentPositionFpAllowed = validValue(
    input.opponentPositionFpAllowed,
  );
  const confidence = Math.min(
    1,
    Math.max(0, input.previousSeasonConfidence),
  );
  const historicalWeight =
    previousSeasonPpg === null ? 0 : targetWeights.historical * confidence;
  const earlierWeight =
    earlierCurrentSeasonPpg === null ? 0 : targetWeights.earlier;
  const recentWeight = recentPpg === null ? 0 : targetWeights.recent;
  const opponentWeight =
    opponentPositionFpAllowed === null ? 0 : targetWeights.opponent;
  const hasProduction =
    previousSeasonPpg !== null ||
    earlierCurrentSeasonPpg !== null ||
    recentPpg !== null;
  const fallback = validValue(input.fallbackProjection);
  const fallbackWeight =
    !hasProduction && fallback !== null ? targetWeights.historical : 0;
  const totalWeight =
    historicalWeight +
    earlierWeight +
    recentWeight +
    opponentWeight +
    fallbackWeight;
  if (!totalWeight) return null;
  const weightedValue =
    ((previousSeasonPpg ?? 0) * historicalWeight +
      (earlierCurrentSeasonPpg ?? 0) * earlierWeight +
      (recentPpg ?? 0) * recentWeight +
      (opponentPositionFpAllowed ?? 0) * opponentWeight +
      (fallback ?? 0) * fallbackWeight) /
    totalWeight;
  const rawRole = Math.min(1.15, Math.max(0, input.roleMultiplier));
  const roleAdjustment =
    input.position === 'QB' && rawRole < 0.5
      ? rawRole
      : 1 + (rawRole - 1) * 0.5;
  return {
    value: Math.max(0, weightedValue * roleAdjustment),
    recentPpg,
    recentGameCount: stabilizedRecent.length,
    roleAdjustment,
    fallbackUsed: fallbackWeight > 0,
    weights: {
      historical: historicalWeight / totalWeight,
      earlier: earlierWeight / totalWeight,
      recent: recentWeight / totalWeight,
      opponent: opponentWeight / totalWeight,
      fallback: fallbackWeight / totalWeight,
    },
  };
}

function validValue(value: number | null | undefined) {
  return value !== null &&
    value !== undefined &&
    Number.isFinite(value) &&
    value >= 0
    ? value
    : null;
}

function weighted(values: readonly (readonly [number | null, number])[]) {
  const totalWeight = values.reduce(
    (sum, [value, weight]) => sum + (value === null ? 0 : weight),
    0,
  );
  if (!totalWeight) return null;
  return values.reduce(
    (sum, [value, weight]) => sum + (value ?? 0) * weight,
    0,
  ) / totalWeight;
}

export function salaryFor(position: Position, points: number) {
  if (!Number.isFinite(points) || points < 0)
    throw new Error('Expected fantasy points must be a non-negative number');
  const band = salaryBands[position];
  const unrounded = band.minimum + points * band.dollarsPerPoint;
  return Math.min(
    band.maximum,
    Math.max(band.minimum, Math.round(unrounded / 100) * 100),
  );
}

export function salaryForPercentile(
  position: Position,
  points: number,
  peerPoints: readonly number[],
) {
  if (!Number.isFinite(points) || points < 0)
    throw new Error('Expected fantasy points must be a non-negative number');
  const band = salaryBands[position];
  const values = peerPoints.filter(Number.isFinite).sort((a, b) => a - b);
  const curve = salaryCurves[position];
  const floor = curve[0].points;
  const ceiling = curve[curve.length - 1].points;
  const normalizedProjection = Math.min(
    1,
    Math.max(0, (points - floor) / (ceiling - floor)),
  );
  const lower = values.filter((value) => value < points).length;
  const equal = values.filter((value) => value === points).length;
  const percentile = values.length
    ? (lower + Math.max(1, equal) / 2) / values.length
    : 0.5;
  const baseCurveSalary = interpolateSalary(curve, points);
  const percentileAdjustment =
    (percentile - 0.5) * 0.15 * (band.maximum - band.minimum);
  const salary = Math.min(
    band.maximum,
    Math.max(
      band.minimum,
      Math.round((baseCurveSalary + percentileAdjustment) / 100) * 100,
    ),
  );
  const salaryScore =
    (salary - band.minimum) / (band.maximum - band.minimum);
  return {
    salary,
    positionProjectionMin: floor,
    positionProjectionMax: ceiling,
    normalizedProjectionScore: normalizedProjection,
    positionalPercentile: percentile,
    finalSalaryScore: salaryScore,
    baseCurveSalary,
    percentileAdjustment,
  };
}

function interpolateSalary(
  curve: readonly { points: number; salary: number }[],
  points: number,
) {
  if (points <= curve[0].points) return curve[0].salary;
  const last = curve[curve.length - 1];
  if (points >= last.points) return last.salary;
  for (let index = 1; index < curve.length; index += 1) {
    const upper = curve[index];
    const lower = curve[index - 1];
    if (points <= upper.points) {
      const progress = (points - lower.points) / (upper.points - lower.points);
      return lower.salary + progress * (upper.salary - lower.salary);
    }
  }
  return last.salary;
}

export function projectionPerGame(input: {
  projectionType: string;
  projectedFantasyPoints: number | null;
  projectedPpg: number | null;
}) {
  const total = Number(input.projectedFantasyPoints);
  if (Number.isFinite(total) && total > 0)
    return input.projectionType === 'weekly' ? total : total / 17;
  const ppg = Number(input.projectedPpg);
  if (Number.isFinite(ppg) && ppg > 0) {
    if (ppg > 60) {
      return input.projectionType === 'season' ? ppg / 17 : null;
    }
    return ppg;
  }
  return null;
}

export function canonicalTeamId(teamId: string) {
  return teamId === 'WSH' ? 'WAS' : teamId;
}

export function playerIdentity(teamId: string, position: Position, rawName: string) {
  let name = rawName
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

  if (name === 'marquise brown') name = 'hollywood brown';

  name = name
    .replace(/\b(jr\.?|sr\.?|ii|iii|iv|v)\b/g, '')
    .replace(/[^a-z0-9]/g, '');

  return `${canonicalTeamId(teamId)}|${position}|${name}`;
}

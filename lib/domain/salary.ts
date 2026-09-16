import type { Position } from './types';

export const SALARY_MODEL_VERSION = 'podium_projection_v1';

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
  recentLast4Average: number | null;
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
  const form =
    input.currentSeasonAverage !== null && input.recentLast4Average !== null
      ? input.currentSeasonAverage * 0.4 + input.recentLast4Average * 0.6
      : input.currentSeasonAverage ??
        input.recentLast4Average;
  const week = Math.max(1, Math.floor(input.targetWeek ?? 2));
  const priorWeight =
    week <= 2
      ? 0.45
      : week === 3
        ? 0.4
        : week === 4
          ? 0.35
          : week <= 6
            ? 0.27
            : week <= 8
              ? 0.18
              : 0.1;
  const formWeight =
    games <= 0
      ? 0
      : week <= 2
        ? 0.25
        : week === 3
          ? 0.3
          : week === 4
            ? 0.35
            : week <= 6
              ? 0.45
              : week <= 8
                ? 0.57
                : 0.7;
  const defense = input.position === 'DST';
  const adjustedFormWeight = defense ? Math.min(formWeight, 0.15) : formWeight;
  const confidence = Math.min(1, Math.max(0, input.previousSeasonConfidence ?? 1));
  const effectivePriorWeight = priorWeight * confidence;
  const weights = {
    prior: effectivePriorWeight,
    form: adjustedFormWeight,
    base: Math.max(0, 1 - effectivePriorWeight - adjustedFormWeight),
  };
  const components = [
    [input.baseProjection, weights.base],
    [form, weights.form],
    [input.previousSeasonAverage, weights.prior],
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
    1.15,
    Math.max(0.85, input.matchupMultiplier ?? 1),
  );
  const role = Math.min(1.1, Math.max(0, input.roleMultiplier ?? 1));
  return Math.max(0, blended * matchup * role);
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

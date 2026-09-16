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
  currentSeasonAverage: number | null;
  recentLast4Average: number | null;
  gamesPlayed: number;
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
        input.recentLast4Average ??
        input.previousSeasonAverage;
  const weights =
    games <= 0
      ? { base: 0.75, form: 0.25, matchup: 0 }
      : games === 1
        ? { base: 0.6, form: 0.25, matchup: 0.15 }
        : games === 2
          ? { base: 0.5, form: 0.35, matchup: 0.15 }
          : games === 3
            ? { base: 0.4, form: 0.45, matchup: 0.15 }
            : { base: 0.33, form: 0.52, matchup: 0.15 };
  const components = [
    [input.baseProjection, weights.base],
    [form, weights.form],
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

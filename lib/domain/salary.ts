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

import type { Position } from './types';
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

import type { Position } from './types';

export type PlayerGameLogStat =
  | 'passYards' | 'passTd' | 'interceptions' | 'rushYards' | 'rushTd'
  | 'receptions' | 'targets' | 'recYards' | 'recTd'
  | 'sacks' | 'defensiveInterceptions' | 'fumbleRecoveries'
  | 'pointsAllowed' | 'dstTd';

export type PlayerGameLogRow = {
  gameId: string;
  week: number;
  fantasyPoints: number;
  salary: number | null;
  matchup: string;
  result: string | null;
  resultTone: 'win' | 'loss' | 'tie' | null;
  stats: Record<PlayerGameLogStat, number | null>;
};

export type PlayerGameLogData = {
  rows: PlayerGameLogRow[];
  seasonFantasyPoints: number | null;
};

/** Preserve the stored hundredths when present, without implying extra precision. */
export function formatStoredFantasyPoints(value: number) {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
  }).format(value);
}

type StatColumn = { key: PlayerGameLogStat; label: string };

const columns: Record<Position, readonly StatColumn[]> = {
  QB: [
    { key: 'passYards', label: 'PASS YDS' },
    { key: 'passTd', label: 'PASS TD' },
    { key: 'interceptions', label: 'INT' },
    { key: 'rushYards', label: 'RUSH YDS' },
    { key: 'rushTd', label: 'RUSH TD' },
  ],
  RB: [
    { key: 'rushYards', label: 'RUSH YDS' },
    { key: 'rushTd', label: 'RUSH TD' },
    { key: 'receptions', label: 'REC' },
    { key: 'recYards', label: 'REC YDS' },
    { key: 'recTd', label: 'REC TD' },
  ],
  WR: [
    { key: 'receptions', label: 'REC' },
    { key: 'targets', label: 'TARGETS' },
    { key: 'recYards', label: 'REC YDS' },
    { key: 'recTd', label: 'REC TD' },
  ],
  TE: [
    { key: 'receptions', label: 'REC' },
    { key: 'targets', label: 'TARGETS' },
    { key: 'recYards', label: 'REC YDS' },
    { key: 'recTd', label: 'REC TD' },
  ],
  DST: [
    { key: 'sacks', label: 'SACKS' },
    { key: 'defensiveInterceptions', label: 'INT' },
    { key: 'fumbleRecoveries', label: 'FUM REC' },
    { key: 'pointsAllowed', label: 'PTS ALLOWED' },
    { key: 'dstTd', label: 'DST TD' },
  ],
};

const aliases: Record<Exclude<PlayerGameLogStat, 'dstTd'>, readonly string[]> = {
  passYards: ['passingYards', 'passing_yards', 'Passing Yards'],
  passTd: ['passingTD', 'passing_touchdowns', 'Passing TD'],
  interceptions: ['interceptions', 'Interceptions'],
  rushYards: ['rushingYards', 'rushing_yards', 'Rushing Yards'],
  rushTd: ['rushingTD', 'rushing_touchdowns', 'Rushing TD'],
  receptions: ['receptions', 'Receptions'],
  targets: ['targets', 'Targets'],
  recYards: ['receivingYards', 'receiving_yards', 'Receiving Yards'],
  recTd: ['receivingTD', 'receiving_touchdowns', 'Receiving TD'],
  sacks: ['sacks', 'Sacks'],
  defensiveInterceptions: ['defensiveInterceptions', 'defensive_interceptions', 'Interceptions'],
  fumbleRecoveries: ['fumbleRecoveries', 'fumble_recoveries', 'Fumble Recoveries'],
  pointsAllowed: ['pointsAllowed', 'points_allowed', 'Points Allowed'],
};

function numberFrom(stats: Record<string, unknown>, keys: readonly string[]) {
  for (const key of keys) {
    const value = stats[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' &&
      Number.isFinite(Number(value))) return Number(value);
  }
  return null;
}

/** Display-only extraction from the historical stat JSON; never recalculates FPTS. */
export function playerGameLogStats(stats: Record<string, unknown>) {
  const values = {} as Record<PlayerGameLogStat, number | null>;
  for (const [key, keys] of Object.entries(aliases) as [Exclude<PlayerGameLogStat, 'dstTd'>, readonly string[]][])
    values[key] = numberFrom(stats, keys);
  const defensiveTd = numberFrom(stats, ['defensiveTD', 'defensive_touchdowns', 'Defensive TD']);
  const returnTd = numberFrom(stats, ['returnTD', 'return_touchdowns', 'Kick/Punt Return TD']);
  values.dstTd = defensiveTd === null && returnTd === null
    ? null : (defensiveTd ?? 0) + (returnTd ?? 0);
  return values;
}

export function playerGameLogColumns(position: Position, rows: readonly PlayerGameLogRow[]) {
  return columns[position].filter((column) =>
    rows.some((row) => row.stats[column.key] !== null));
}

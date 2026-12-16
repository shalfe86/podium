import type {
  Stats,
  RankedResult,
  Entry,
  Player,
  Slot,
  Game,
  LeagueSettings,
} from './types';
export const DEFAULT_RULES = {
  passingYards: 0.04,
  passingTD: 4,
  interceptions: -1,
  rushingYards: 0.1,
  rushingTD: 6,
  receivingYards: 0.1,
  receptions: 1,
  receivingTD: 6,
  fumblesLost: -1,
  twoPointConversions: 2,
  returnTD: 6,
  sacks: 1,
  defensiveInterceptions: 2,
  fumbleRecoveries: 2,
  defensiveTD: 6,
  safeties: 2,
  blockedKicks: 2,
  passingBonus: 3,
  rushingBonus: 3,
  receivingBonus: 3,
  passingBonusThreshold: 300,
  rushingBonusThreshold: 100,
  receivingBonusThreshold: 100,
  dst0: 10,
  dst6: 7,
  dst13: 4,
  dst20: 1,
  dst27: 0,
  dst34: -1,
  dst35: -4,
};
export function fantasyScore(
  stats: Stats,
  dst = false,
  rules = DEFAULT_RULES,
): number {
  let score = 0;
  for (const [key, value] of Object.entries(stats)) {
    if (
      !Number.isFinite(value) ||
      (value < 0 &&
        !['passingYards', 'rushingYards', 'receivingYards'].includes(key))
    )
      throw new Error('Invalid statistics');
    if (key in rules) score += value * rules[key as keyof typeof rules];
  }
  if ((stats.passingYards ?? 0) >= rules.passingBonusThreshold)
    score += rules.passingBonus;
  if ((stats.rushingYards ?? 0) >= rules.rushingBonusThreshold)
    score += rules.rushingBonus;
  if ((stats.receivingYards ?? 0) >= rules.receivingBonusThreshold)
    score += rules.receivingBonus;
  if (dst && stats.pointsAllowed !== undefined) {
    const pa = stats.pointsAllowed ?? 0;
    score +=
      pa === 0
        ? rules.dst0
        : pa <= 6
          ? rules.dst6
          : pa <= 13
            ? rules.dst13
            : pa <= 20
              ? rules.dst20
              : pa <= 27
                ? rules.dst27
                : pa <= 34
                  ? rules.dst34
                  : rules.dst35;
  }
  return Math.round((score + Number.EPSILON) * 100) / 100;
}
export function scoringPositions(
  participants: number,
  percentage = 0.6,
  maximum = 10,
) {
  if (
    !Number.isInteger(participants) ||
    participants < 0 ||
    !Number.isFinite(percentage) ||
    percentage < 0 ||
    percentage > 1 ||
    !Number.isInteger(maximum) ||
    maximum < 1
  )
    throw new Error('Invalid league scoring configuration');
  return Math.min(participants, maximum, Math.max(3, Math.round(participants * percentage)));
}
export function leaguePointEngine(
  participantCount: number,
  scoringPercentage = 0.6,
  maximumScoringPositions = 10,
  orderedResults: { id: string; score: number }[],
): RankedResult[] {
  if (
    orderedResults.length !== participantCount ||
    new Set(orderedResults.map((r) => r.id)).size !== participantCount
  )
    throw new Error('Participant mismatch');
  if (
    orderedResults.some(
      (r, i) =>
        !Number.isFinite(r.score) ||
        (i > 0 && r.score > orderedResults[i - 1].score),
    )
  )
    throw new Error('Results must be ordered');
  const positions = scoringPositions(
    participantCount,
    scoringPercentage,
    maximumScoringPositions,
  );
  return orderedResults.map((r, i) => ({
    ...r,
    rank: i + 1,
    points: Math.max(0, positions - i),
    tied: orderedResults.some((other, j) => j !== i && other.score === r.score),
  }));
}
export const ROSTER: Slot[] = [
  'QB',
  'RB',
  'RB',
  'WR',
  'WR',
  'WR',
  'TE',
  'FLEX',
  'DST',
];
export const fits = (slot: Slot, position: string) =>
  slot === position ||
  (slot === 'FLEX' && ['RB', 'WR', 'TE'].includes(position));
export function validateLineup(
  ids: string[],
  players: Player[],
  games: Game[],
  cap = 50000,
) {
  const errors: string[] = [];
  if (ids.length !== 9 || ids.some((id) => !id))
    errors.push('Fill all nine roster positions.');
  const present = ids.filter(Boolean);
  if (new Set(present).size !== present.length)
    errors.push('A player may only appear once.');
  let salary = 0;
  ids.forEach((id, i) => {
    if (!id) return;
    const p = players.find((p) => p.id === id);
    if (!p) {
      errors.push('Unknown player.');
      return;
    }
    salary += p.salary;
    if (p.available === false)
      errors.push(`${p.name} is not available for this slate.`);
    if (!fits(ROSTER[i], p.position)) errors.push('Invalid roster position.');
    if (!games.some((g) => g.id === p.gameId && eligibleGame(g.kickoff)))
      errors.push('Player is outside the Sunday afternoon slate.');
  });
  if (salary > cap) errors.push('Lineup exceeds the $50,000 salary cap.');
  return { valid: errors.length === 0, errors, salary };
}
export function eligibleGame(kickoff: string) {
  const date = new Date(kickoff);
  if (!Number.isFinite(+date)) return false;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return (
    part('weekday') === 'Sun' &&
    ['13:00', '16:05', '16:25'].includes(`${part('hour')}:${part('minute')}`)
  );
}

export function gameHasStarted(
  game: Pick<Game, 'kickoff' | 'status'>,
  now = Date.now(),
) {
  const kickoff = Date.parse(game.kickoff);
  return (
    game.status !== 'upcoming' ||
    !Number.isFinite(kickoff) ||
    kickoff <= now
  );
}
export function participants(
  entries: Entry[],
  players: Player[],
  games: Game[],
) {
  return entries.filter(
    (e) =>
      e.locked &&
      e.submittedAt &&
      validateLineup(e.playerIds, players, games).valid,
  );
}
export function rankEntries(
  entries: Entry[],
  players: Player[],
  settings: LeagueSettings,
) {
  const ordered = entries
    .map((e) => ({
      id: e.id,
      score:
        Math.round(
          e.playerIds.reduce((sum, id) => {
            const p = players.find((p) => p.id === id);
            return sum + (p ? fantasyScore(p.stats, p.position === 'DST') : 0);
          }, 0) * 100,
        ) / 100,
      submitted: e.submittedAt ?? '',
    }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        (settings.tiePolicy === 'earliest_submission'
          ? a.submitted.localeCompare(b.submitted)
          : 0) ||
        a.id.localeCompare(b.id),
    );
  return leaguePointEngine(
    ordered.length,
    settings.percentage,
    settings.maximum,
    ordered,
  );
}

export const sprintPositions = [...new Set(ROSTER.filter((slot) => slot !== "FLEX"))];
const finalWeek = 18;
export const perfectLineupPoints = 2;

export function sprintRules({ season, week }: { season: number; week: number }) {
  if (season !== 2026 || week < 15 || week > finalWeek) return null;
  return { week, multiplier: week === finalWeek ? 3 : 2, weeksAfter: finalWeek - week,
    positions: sprintPositions, maxBonus: sprintPositions.length * 2 + perfectLineupPoints };
}

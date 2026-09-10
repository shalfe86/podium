import type { Position, Slot } from './types';

export interface LineupCandidate {
  playerId: string;
  position: Position;
  projectedFp: number;
  /** Whole dollars; the optimizer does not round salaries or projections. */
  salary: number;
  eligible?: boolean;
  requiresReview?: boolean;
  selectable?: boolean;
}

export interface OptimizedLineup {
  /** Always QB/RB/RB/WR/WR/WR/TE/FLEX/DST, with nine distinct player IDs. */
  slots: { slot: Slot; player: LineupCandidate }[];
  playerIds: string[];
  totalSalary: number;
  totalProjectedFp: number;
}

export interface LineupAnalysis {
  cheapest: OptimizedLineup | null;
  highestProjected: OptimizedLineup | null;
  bestUnderCap: OptimizedLineup | null;
  salaryCap: number;
}

const POSITIONS: readonly Position[] = ['QB', 'RB', 'WR', 'TE', 'DST'];
const REQUIRED: Record<Position, number> = {
  QB: 1,
  RB: 2,
  WR: 3,
  TE: 1,
  DST: 1,
};
const isFlex = (position: Position) =>
  position === 'RB' || position === 'WR' || position === 'TE';
const byId = (a: LineupCandidate, b: LineupCandidate) =>
  a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0;
const byProjection = (a: LineupCandidate, b: LineupCandidate) =>
  b.projectedFp - a.projectedFp || a.salary - b.salary || byId(a, b);
const bySalary = (a: LineupCandidate, b: LineupCandidate) =>
  a.salary - b.salary || b.projectedFp - a.projectedFp || byId(a, b);

function prepare(candidates: readonly LineupCandidate[]) {
  const ids = new Set<string>();
  for (const player of candidates) {
    if (!player.playerId || ids.has(player.playerId))
      throw new Error(`Duplicate or empty player ID: ${player.playerId}`);
    ids.add(player.playerId);
    if (
      !POSITIONS.includes(player.position) ||
      !Number.isFinite(player.projectedFp) ||
      player.projectedFp < 0 ||
      !Number.isSafeInteger(player.salary) ||
      player.salary < 0
    )
      throw new Error(`Invalid lineup candidate: ${player.playerId}`);
  }
  return candidates
    .filter(
      (player) =>
        player.eligible !== false &&
        !player.requiresReview &&
        player.selectable !== false,
    )
    .sort(byId);
}

function assemble(players: readonly LineupCandidate[]): OptimizedLineup {
  const slots: OptimizedLineup['slots'] = [];
  const extras: LineupCandidate[] = [];
  for (const position of POSITIONS) {
    const group = players
      .filter((p) => p.position === position)
      .sort(byProjection);
    if (group.length < REQUIRED[position]) throw new Error('Incomplete lineup');
    group.forEach((player, index) => {
      if (index < REQUIRED[position]) slots.push({ slot: position, player });
      else extras.push(player);
    });
  }
  if (
    players.length !== 9 ||
    extras.length !== 1 ||
    !isFlex(extras[0].position)
  )
    throw new Error('Invalid FLEX allocation');
  slots.splice(7, 0, { slot: 'FLEX', player: extras[0] });
  return {
    slots,
    playerIds: slots.map(({ player }) => player.playerId),
    totalSalary: slots.reduce((sum, { player }) => sum + player.salary, 0),
    totalProjectedFp: slots.reduce(
      (sum, { player }) => sum + player.projectedFp,
      0,
    ),
  };
}

function unconstrained(
  pool: readonly LineupCandidate[],
  compare: (a: LineupCandidate, b: LineupCandidate) => number,
): OptimizedLineup | null {
  const selected: LineupCandidate[] = [];
  const flex: LineupCandidate[] = [];
  for (const position of POSITIONS) {
    const group = pool.filter((p) => p.position === position).sort(compare);
    if (group.length < REQUIRED[position]) return null;
    selected.push(...group.slice(0, REQUIRED[position]));
    if (isFlex(position)) flex.push(...group.slice(REQUIRED[position]));
  }
  flex.sort(compare);
  return flex.length ? assemble([...selected, flex[0]]) : null;
}

export function cheapestLineup(candidates: readonly LineupCandidate[]) {
  return unconstrained(prepare(candidates), bySalary);
}

export function highestProjectedLineup(candidates: readonly LineupCandidate[]) {
  return unconstrained(prepare(candidates), byProjection);
}

interface Path {
  score: number;
  player: LineupCandidate | null;
  previous: Path | null;
}
type Frontier = Map<number, Path>;

/** A cheaper state with at least the same projection dominates an expensive one. */
function pareto(frontier: Frontier): Frontier {
  let best = -Infinity;
  const result: Frontier = new Map();
  for (const [cost, path] of [...frontier].sort((a, b) => a[0] - b[0])) {
    if (path.score > best) {
      result.set(cost, path);
      best = path.score;
    }
  }
  return result;
}

function positionFrontiers(
  pool: readonly LineupCandidate[],
  maximum: number,
  cap: number,
) {
  const counts: Frontier[] = Array.from(
    { length: maximum + 1 },
    () => new Map(),
  );
  counts[0].set(0, { score: 0, player: null, previous: null });
  for (const player of pool) {
    // Descending cardinality is essential: one player cannot fill two slots.
    for (let count = maximum; count >= 1; count--) {
      for (const [cost, previous] of counts[count - 1]) {
        const nextCost = cost + player.salary;
        if (nextCost > cap) continue;
        const score = previous.score + player.projectedFp;
        const existing = counts[count].get(nextCost);
        if (!existing || score > existing.score)
          counts[count].set(nextCost, { score, player, previous });
      }
      counts[count] = pareto(counts[count]);
    }
  }
  return counts;
}

function pathPlayers(path: Path): LineupCandidate[] {
  const result: LineupCandidate[] = [];
  for (let cursor: Path | null = path; cursor; cursor = cursor.previous)
    if (cursor.player) result.push(cursor.player);
  return result;
}

interface CombinedPath {
  score: number;
  group: Path | null;
  previous: CombinedPath | null;
}
type CombinedFrontier = Map<number, CombinedPath>;

/**
 * Exact cardinality/budget dynamic programming, with Pareto pruning. Position
 * frontiers are combined with a zero/one FLEX state; no lineup enumeration.
 * The frontier has at most cap+1 integer-dollar costs (501 at $100 granularity).
 * Dominance is safe here because all candidates have exactly one position and
 * there are no team, stack, or player-pair restrictions.
 */
function underCap(
  pool: readonly LineupCandidate[],
  salaryCap: number,
): OptimizedLineup | null {
  if (!Number.isSafeInteger(salaryCap) || salaryCap < 0)
    throw new Error('Salary cap must be a non-negative whole-dollar amount');
  const cheapest = unconstrained(pool, bySalary);
  if (!cheapest || cheapest.totalSalary > salaryCap) return null;
  const top = unconstrained(pool, byProjection)!;
  if (top.totalSalary <= salaryCap) return top;

  let combined: CombinedFrontier[] = [
    new Map([[0, { score: 0, group: null, previous: null }]]),
    new Map(),
  ];
  for (const position of POSITIONS) {
    const required = REQUIRED[position];
    const canFlex = isFlex(position);
    const groups = positionFrontiers(
      pool.filter((p) => p.position === position),
      required + Number(canFlex),
      salaryCap,
    );
    const next: CombinedFrontier[] = [new Map(), new Map()];
    for (let usedFlex = 0; usedFlex <= 1; usedFlex++) {
      for (
        let extra = 0;
        extra <= Number(canFlex) && usedFlex + extra <= 1;
        extra++
      ) {
        const destination = next[usedFlex + extra];
        for (const [cost, previous] of combined[usedFlex]) {
          for (const [groupCost, group] of groups[required + extra]) {
            const total = cost + groupCost;
            if (total > salaryCap) continue;
            const score = previous.score + group.score;
            const existing = destination.get(total);
            if (!existing || score > existing.score)
              destination.set(total, { score, group, previous });
          }
        }
      }
    }
    combined = next.map((frontier) => {
      let best = -Infinity;
      return new Map(
        [...frontier]
          .sort((a, b) => a[0] - b[0])
          .filter(([, path]) => {
            if (path.score <= best) return false;
            best = path.score;
            return true;
          }),
      );
    });
  }
  let best: CombinedPath | null = null;
  for (const path of combined[1].values())
    if (!best || path.score > best.score) best = path;
  if (!best) return null;
  const selected: LineupCandidate[] = [];
  for (let cursor: CombinedPath | null = best; cursor; cursor = cursor.previous)
    if (cursor.group) selected.push(...pathPlayers(cursor.group));
  return assemble(selected);
}

export function optimizeLineup(
  candidates: readonly LineupCandidate[],
  salaryCap = 50_000,
) {
  return underCap(prepare(candidates), salaryCap);
}

export function analyzeLineups(
  candidates: readonly LineupCandidate[],
  salaryCap = 50_000,
): LineupAnalysis {
  const pool = prepare(candidates);
  return {
    cheapest: unconstrained(pool, bySalary),
    highestProjected: unconstrained(pool, byProjection),
    bestUnderCap: underCap(pool, salaryCap),
    salaryCap,
  };
}

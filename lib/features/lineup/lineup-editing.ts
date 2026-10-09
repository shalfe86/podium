import { fits, ROSTER } from '../../domain/scoring';
import type { Player } from '../../domain/types';

export type LineupPlacementPlayer = Pick<Player, 'id' | 'position'>;
export type LineupCompletionPlayer = Pick<Player, 'id' | 'position' | 'salary'>;

// These are placement/cost rules, not full lineup validation. Callers retain
// duplicate toggling, cap/eligibility checks, and temporal lock enforcement.
// Input arrays/pools/lock facts are never mutated.
// Positional slots are filled first; the remaining cheapest eligible player fills FLEX.
export function minimumCompletion(
  ids: readonly string[],
  pool: readonly LineupCompletionPlayer[],
): number | null {
  const assigned = [...ids];
  const flexIndex = ROSTER.indexOf('FLEX');
  const flex = pool.find((p) => p.id === assigned[flexIndex]);
  const baseIndex = flex
    ? ROSTER.findIndex((slot, i) => !assigned[i] && slot === flex.position)
    : -1;
  if (flex && baseIndex !== -1) {
    assigned[baseIndex] = flex.id;
    assigned[flexIndex] = '';
  }
  const remaining = pool
    .filter((p) => !ids.includes(p.id))
    .sort((a, b) => a.salary - b.salary);
  const used = new Set<string>();
  let cost = 0;
  const missing = ROSTER.filter((_, i) => !assigned[i]);
  for (const slot of [
    ...missing.filter((s) => s !== 'FLEX'),
    ...missing.filter((s) => s === 'FLEX'),
  ]) {
    const next = remaining.find(
      (p) => !used.has(p.id) && fits(slot, p.position),
    );
    if (!next) return null;
    used.add(next.id);
    cost += next.salary;
  }
  return cost;
}

export function insertPlayer(
  ids: readonly string[],
  player: LineupPlacementPlayer,
  players: readonly LineupPlacementPlayer[],
  lockedPlayerIds: ReadonlySet<string>,
): string[] | null {
  const next = [...ids];
  const index = ROSTER.findIndex(
    (slot, i) => !next[i] && fits(slot, player.position),
  );
  if (index !== -1) {
    next[index] = player.id;
    return next;
  }
  // Moving an existing FLEX starter into an empty positional slot keeps swaps intuitive.
  const flexIndex = ROSTER.indexOf('FLEX');
  const flex = players.find((p) => p.id === next[flexIndex]);
  const baseIndex = flex
    ? ROSTER.findIndex((slot, i) => !next[i] && slot === flex.position)
    : -1;
  if (
    flex &&
    baseIndex !== -1 &&
    !lockedPlayerIds.has(flex.id) &&
    fits('FLEX', player.position)
  ) {
    next[baseIndex] = flex.id;
    next[flexIndex] = player.id;
    return next;
  }
  return null;
}

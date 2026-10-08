import type {
  ContestLiveState,
  ContestReadScope,
} from '../../contracts/contest-read-models';

export const FANTASY_DELTA_DURATION_MS = 1800;

interface TimedFantasyDelta {
  value: number;
  expiresAt: number;
}

/** Client presentation only. Accepted scores remain the authoritative values. */
export interface FantasyDeltaState {
  scope: ContestReadScope;
  baseline: {
    players: Record<string, number>;
    viewer: number | null;
  } | null;
  players: Record<string, TimedFantasyDelta>;
  viewer: TimedFantasyDelta | null;
}

export interface FantasyDeltaValues {
  players: Record<string, number>;
  viewer: number | null;
}

export function matchesFantasyDeltaScope(
  a: ContestReadScope,
  b: ContestReadScope,
) {
  return (
    a.leagueId === b.leagueId &&
    a.slateId === b.slateId &&
    a.userId === b.userId
  );
}

function emptyFantasyDeltas(scope: ContestReadScope): FantasyDeltaState {
  return { scope: { ...scope }, baseline: null, players: {}, viewer: null };
}

/** Expiring an indicator never alters its accepted score baseline. */
export function expireFantasyDeltas(
  state: FantasyDeltaState,
  now: number,
): FantasyDeltaState {
  const players = Object.fromEntries(
    Object.entries(state.players).filter(([, delta]) => delta.expiresAt > now),
  );
  const viewer =
    state.viewer && state.viewer.expiresAt > now ? state.viewer : null;
  if (
    Object.keys(players).length === Object.keys(state.players).length &&
    viewer === state.viewer
  )
    return state;
  return { ...state, players, viewer };
}

/**
 * Compare controller-accepted snapshots only. Scope/viewer mismatches are ignored;
 * superseded same-scope requests are rejected by the existing resource controller.
 */
export function acceptFantasyDeltaSnapshot(
  previous: FantasyDeltaState | null,
  scope: ContestReadScope,
  live: ContestLiveState | null,
  now: number,
): FantasyDeltaState {
  const state = expireFantasyDeltas(
    previous && matchesFantasyDeltaScope(previous.scope, scope)
      ? previous
      : emptyFantasyDeltas(scope),
    now,
  );
  if (!live || !matchesFantasyDeltaScope(live.context, scope)) return state;

  const scores = Object.fromEntries(
    (live.scores ?? [])
      .filter(
        (score) =>
          score.slateId === scope.slateId &&
          Number.isFinite(Number(score.fantasyPoints)),
      )
      .map((score) => [score.playerId, Number(score.fantasyPoints)]),
  );
  const result = live.results?.find(
    (row) => row.userId === scope.userId && row.slateId === scope.slateId,
  );
  const viewerScore =
    result && Number.isFinite(Number(result.fantasyScore))
      ? Number(result.fantasyScore)
      : null;
  const players = { ...state.players };
  let viewer = state.viewer;
  if (state.baseline) {
    for (const [playerId, score] of Object.entries(scores)) {
      const before = state.baseline.players[playerId];
      if (before !== undefined && score !== before)
        players[playerId] = {
          value: score - before,
          expiresAt: now + FANTASY_DELTA_DURATION_MS,
        };
    }
    if (
      viewerScore !== null &&
      state.baseline.viewer !== null &&
      viewerScore !== state.baseline.viewer
    )
      viewer = {
        value: viewerScore - state.baseline.viewer,
        expiresAt: now + FANTASY_DELTA_DURATION_MS,
      };
  }
  // Absent scores are unknown, never synthetic zeroes. A new observation establishes
  // its own baseline instead of animating its entire accumulated fantasy score.
  for (const playerId of Object.keys(players)) {
    if (scores[playerId] === undefined) delete players[playerId];
  }
  if (viewerScore === null) viewer = null;
  return {
    scope: state.scope,
    baseline: { players: scores, viewer: viewerScore },
    players,
    viewer,
  };
}

export function fantasyDeltaValues(
  state: FantasyDeltaState,
): FantasyDeltaValues {
  return {
    players: Object.fromEntries(
      Object.entries(state.players).map(([playerId, delta]) => [
        playerId,
        delta.value,
      ]),
    ),
    viewer: state.viewer?.value ?? null,
  };
}

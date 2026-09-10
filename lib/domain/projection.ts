import type {
  AvailabilityStatus,
  ExternalProjectionRow,
  PlayerProjection,
  Position,
  PositionPopulation,
  ProjectionDiagnostic,
  ProjectionHistoryRow,
  ProjectionPlayer,
  ProjectionPoolInput,
  ProjectionPoolResult,
  ProjectionSourceTiming,
} from './projection-types';

export type * from './projection-types';
export const PROJECTION_MODEL_VERSION = 'podium_projection_v2';
export const PROJECTION_PARAMETERS = {
  version: PROJECTION_MODEL_VERSION,
  winsorQuantiles: [0.02, 0.98],
  outputQuantile: 0.99,
  shrinkGames: 4,
  shrinkBelowGames: 3,
  defaultExpectedGames: 17,
  rookieMedianWeight: 0.1,
  recentWeights: [0.1, 0.2, 0.3, 0.4],
  baseWeights: [
    [0.65, 0.15, 0.2],
    [0.5, 0.3, 0.2],
    [0.35, 0.5, 0.15],
  ],
  recentBounds: [0.85, 1.15],
  recentElasticity: 0.2,
  opportunityBounds: [0.75, 1.25],
  opportunityElasticity: 0.24,
  qbOpportunityElasticity: 0.08,
  matchupBounds: [0.85, 1.15],
  matchupElasticity: 0.35,
  matchupPriorShrink: 8,
  matchupCurrentShrink: 6,
  matchupRecentWeight: 0.35,
  matchupCurrentMaxWeight: 0.7,
  hardCaps: { QB: 45, RB: 42, WR: 42, TE: 35, DST: 28 },
  historicalCompletionAssumptionHours: 24,
} as const;

const POSITIONS: readonly Position[] = ['QB', 'RB', 'WR', 'TE', 'DST'];
const EXCLUDED = new Set<AvailabilityStatus>([
  'out',
  'inactive',
  'injured_reserve',
  'suspended',
  'doubtful',
]);
const STATUSES = new Set<AvailabilityStatus>([
  'active',
  'questionable',
  'unknown',
  ...EXCLUDED,
]);
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const nonnegative = (value: unknown): value is number =>
  finite(value) && value >= 0;
const clamp = (value: number, low: number, high: number) =>
  Math.min(high, Math.max(low, value));
const mean = (values: readonly number[]) =>
  values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
const round = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;
const key = (...parts: (string | number)[]) => JSON.stringify(parts);

/** Reject timezone-less dates rather than depending on the machine running the forecast. */
export function projectionTimestamp(
  value: string | null | undefined,
): number | null {
  if (typeof value !== 'string' || !/(Z|[+-]\d{2}:\d{2})$/i.test(value))
    return null;
  const result = Date.parse(value);
  return Number.isFinite(result) ? result : null;
}

export function projectionQuantile(
  values: readonly number[],
  probability: number,
): number | null {
  const sorted = values.filter(finite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const index = clamp(probability, 0, 1) * (sorted.length - 1);
  const low = Math.floor(index);
  return sorted[low] + (sorted[Math.ceil(index)] - sorted[low]) * (index - low);
}

/** availableAt is local knowledge time. A provider's later revision also moves the cutoff. */
export function projectionSourceTime(
  row: ProjectionSourceTiming,
): number | null {
  const available = projectionTimestamp(row.availableAt);
  if (available === null) return null;
  if (row.sourceUpdatedAt != null) {
    const source = projectionTimestamp(row.sourceUpdatedAt);
    return source === null ? null : Math.max(available, source);
  }
  return available;
}

function issue(
  issues: ProjectionDiagnostic[],
  code: string,
  playerId?: string,
  detail?: string,
) {
  const existing = issues.find(
    (entry) =>
      entry.code === code &&
      entry.playerId === playerId &&
      entry.detail === detail,
  );
  if (existing) existing.count++;
  else
    issues.push({
      code,
      count: 1,
      ...(playerId ? { playerId } : {}),
      ...(detail ? { detail } : {}),
    });
}

function weightedRecent(values: readonly number[]): number | null {
  const recent = values.slice(-4);
  const weights = PROJECTION_PARAMETERS.recentWeights.slice(-recent.length);
  return recent.length
    ? recent.reduce((sum, value, i) => sum + value * weights[i], 0) /
        weights.reduce((a, b) => a + b, 0)
    : null;
}

interface DefenseGame {
  opponentTeamId: string;
  position: Position;
  season: number;
  gameId: string;
  kickoff: number;
  points: number;
}

export interface ProjectionContext {
  readonly input: ProjectionPoolInput;
  readonly cutoff: number;
  readonly history: readonly ProjectionHistoryRow[];
  readonly historyByPlayer: ReadonlyMap<
    string,
    readonly ProjectionHistoryRow[]
  >;
  readonly externalByPlayer: ReadonlyMap<
    string,
    readonly ExternalProjectionRow[]
  >;
  readonly population: Readonly<Record<Position, PositionPopulation>>;
  readonly defenseGames: readonly DefenseGame[];
  readonly diagnostics: readonly ProjectionDiagnostic[];
}

/** Build once per slate. No current roster fields are used to relabel historical games. */
export function buildProjectionContext(
  input: ProjectionPoolInput,
): ProjectionContext {
  const cutoff = projectionTimestamp(input.sourceCutoff);
  if (cutoff === null)
    throw new Error('sourceCutoff must be an ISO timestamp with timezone');
  if (
    !Number.isInteger(input.season) ||
    !Number.isInteger(input.week) ||
    input.week < 1 ||
    input.week > 22
  )
    throw new Error('A valid season and week are required');
  if (
    input.timingMode &&
    input.timingMode !== 'strict' &&
    input.timingMode !== 'event_time_assumption'
  )
    throw new Error('Unknown projection timing mode');
  const diagnostics: ProjectionDiagnostic[] = [];
  if (input.timingMode === 'event_time_assumption')
    issue(
      diagnostics,
      'historical_event_time_assumption',
      undefined,
      'Retrospective history is assumed known after completion, or kickoff + 24h. Provider timestamps are always enforced.',
    );
  const selected = new Map<string, ProjectionHistoryRow>();
  for (const row of input.history) {
    if (row.season !== input.season && row.season !== input.season - 1)
      continue;
    if (row.kickoffVerified === false) {
      issue(diagnostics, 'unverified_history_kickoff');
      continue;
    }
    if (row.season === input.season && row.week >= input.week) {
      issue(diagnostics, 'history_week_cutoff');
      continue;
    }
    if (row.scoreQuality === 'partial_dst') {
      issue(diagnostics, 'partial_dst_history_excluded');
      continue;
    }
    if (row.scoreQuality && row.scoreQuality !== 'complete')
      issue(diagnostics, 'incomplete_history_scoring');
    if (
      !row.playerId ||
      !row.gameId ||
      !row.teamId ||
      !row.opponentTeamId ||
      row.teamId === row.opponentTeamId ||
      !Number.isInteger(row.week) ||
      row.week < 1 ||
      row.week > 22 ||
      !row.gamePlayed
    ) {
      issue(diagnostics, 'invalid_or_unplayed_history');
      continue;
    }
    const kickoff = projectionTimestamp(row.kickoff);
    if (kickoff === null || kickoff >= cutoff) {
      issue(diagnostics, 'history_kickoff_cutoff');
      continue;
    }
    const completed = projectionTimestamp(row.completedAt);
    if (
      row.completedAt != null &&
      (completed === null || completed < kickoff || completed >= cutoff)
    ) {
      issue(diagnostics, 'history_completion_cutoff');
      continue;
    }
    const known = projectionSourceTime(row);
    if (input.timingMode === 'event_time_assumption') {
      if (
        (completed ??
          kickoff +
            PROJECTION_PARAMETERS.historicalCompletionAssumptionHours *
              3_600_000) >= cutoff
      ) {
        issue(diagnostics, 'history_completion_assumption_cutoff');
        continue;
      }
      if (known === null || known > cutoff)
        issue(diagnostics, 'history_availability_reconstructed');
    } else if (known === null || known > cutoff || known < kickoff) {
      issue(diagnostics, 'history_source_cutoff');
      continue;
    }
    const rowKey = key(row.playerId, row.gameId);
    const previous = selected.get(rowKey);
    if (previous) {
      issue(diagnostics, 'duplicate_history');
      // Prefer the latest known revision; lexicographic tie breaking makes input order irrelevant.
      const previousTime = projectionSourceTime(previous) ?? -Infinity;
      const nextTime = known ?? -Infinity;
      if (
        nextTime < previousTime ||
        (nextTime === previousTime &&
          JSON.stringify(row) <= JSON.stringify(previous))
      )
        continue;
    }
    selected.set(rowKey, row);
  }
  const history = [...selected.values()].sort(
    (a, b) =>
      projectionTimestamp(a.kickoff)! - projectionTimestamp(b.kickoff)! ||
      a.gameId.localeCompare(b.gameId) ||
      a.playerId.localeCompare(b.playerId),
  );
  const historyByPlayer = new Map<string, ProjectionHistoryRow[]>();
  for (const row of history) {
    const rows = historyByPlayer.get(row.playerId) ?? [];
    rows.push(row);
    historyByPlayer.set(row.playerId, rows);
  }
  const population = Object.fromEntries(
    POSITIONS.map((position) => {
      const values = history
        .filter((row) => row.position === position && finite(row.fantasyPoints))
        .map((row) => row.fantasyPoints!);
      return [
        position,
        {
          count: values.length,
          p02: projectionQuantile(values, 0.02),
          median: projectionQuantile(values, 0.5),
          p98: projectionQuantile(values, 0.98),
          p99: projectionQuantile(values, 0.99),
        },
      ];
    }),
  ) as Record<Position, PositionPopulation>;
  const defense = new Map<string, DefenseGame>();
  for (const row of history) {
    if (!row.position || !POSITIONS.includes(row.position)) {
      issue(diagnostics, 'missing_historical_position');
      continue;
    }
    if (!finite(row.fantasyPoints)) {
      issue(diagnostics, 'missing_history_points');
      continue;
    }
    const gameKey = key(
      row.season,
      row.gameId,
      row.opponentTeamId,
      row.position,
    );
    const previous = defense.get(gameKey);
    if (previous) previous.points += row.fantasyPoints;
    else
      defense.set(gameKey, {
        opponentTeamId: row.opponentTeamId,
        position: row.position,
        season: row.season,
        gameId: row.gameId,
        kickoff: projectionTimestamp(row.kickoff)!,
        points: row.fantasyPoints,
      });
  }
  const externalByPlayer = new Map<string, ExternalProjectionRow[]>();
  for (const row of input.externalProjections) {
    if (
      row.season !== input.season ||
      (row.projectionType === 'weekly' && row.week !== input.week)
    )
      continue;
    const rows = externalByPlayer.get(row.playerId) ?? [];
    rows.push(row);
    externalByPlayer.set(row.playerId, rows);
  }
  return {
    input,
    cutoff,
    history,
    historyByPlayer,
    externalByPlayer,
    population,
    defenseGames: [...defense.values()],
    diagnostics,
  };
}

export function externalProjectionConsensus(
  player: ProjectionPlayer,
  context: ProjectionContext,
) {
  const diagnostics: ProjectionDiagnostic[] = [];
  const latest = new Map<string, ExternalProjectionRow>();
  for (const row of context.externalByPlayer.get(player.playerId) ?? []) {
    if (row.projectionType !== 'weekly' && row.projectionType !== 'season') {
      issue(diagnostics, 'invalid_provider_type');
      continue;
    }
    if (
      !row.providerId ||
      (row.projectionType === 'season' && row.week !== null) ||
      (row.gameId && row.gameId !== player.gameId)
    ) {
      issue(diagnostics, 'invalid_provider_identity');
      continue;
    }
    const known = projectionSourceTime(row);
    if (known === null || known > context.cutoff) {
      issue(diagnostics, 'provider_source_cutoff');
      continue;
    }
    const previous = latest.get(row.providerId);
    // One vote per provider: a weekly estimate supersedes its season estimate.
    if (
      previous &&
      previous.projectionType === 'weekly' &&
      row.projectionType === 'season'
    )
      continue;
    if (previous && previous.projectionType === row.projectionType) {
      const previousTime = projectionSourceTime(previous)!;
      if (
        known < previousTime ||
        (known === previousTime &&
          JSON.stringify(row) <= JSON.stringify(previous))
      )
        continue;
    }
    latest.set(row.providerId, row);
  }
  const values: number[] = [];
  for (const row of [...latest.values()].sort((a, b) =>
    a.providerId.localeCompare(b.providerId),
  )) {
    const expectedGames =
      row.expectedGames ?? PROJECTION_PARAMETERS.defaultExpectedGames;
    if (
      !nonnegative(row.projectedFantasyPoints) ||
      (row.projectionType === 'season' &&
        (!finite(expectedGames) || expectedGames <= 0))
    ) {
      issue(diagnostics, 'invalid_provider_value');
      continue;
    }
    const value =
      row.projectedFantasyPoints /
      (row.projectionType === 'season' ? expectedGames : 1);
    if (value > (player.position === 'DST' ? 30 : 60)) {
      issue(diagnostics, 'provider_outlier_rejected');
      continue;
    }
    values.push(value);
  }
  return {
    consensus: projectionQuantile(values, 0.5),
    providerCount: values.length,
    diagnostics,
  };
}

function opportunity(
  row: ProjectionHistoryRow,
  position: Position,
): number | null {
  if (row.position !== position) return null; // Usage units are not interchangeable across position changes.
  if (position === 'DST') return null;
  if (position === 'QB')
    return nonnegative(row.rushingAttempts) ? row.rushingAttempts : null;
  if (position === 'WR' || position === 'TE')
    return nonnegative(row.targets) ? row.targets : null;
  return nonnegative(row.rushingAttempts) && nonnegative(row.targets)
    ? row.rushingAttempts + 1.5 * row.targets
    : null;
}

export function deriveMatchup(
  player: ProjectionPlayer,
  context: ProjectionContext,
) {
  const rates = [context.input.season - 1, context.input.season].map(
    (season, index) => {
      const league = context.defenseGames.filter(
        (row) => row.position === player.position && row.season === season,
      );
      const games = league
        .filter((row) => row.opponentTeamId === player.opponentTeamId)
        .sort(
          (a, b) => a.kickoff - b.kickoff || a.gameId.localeCompare(b.gameId),
        );
      const leagueAverage = mean(league.map((row) => row.points));
      let rate = mean(games.map((row) => row.points));
      if (index === 1 && games.length >= 4 && rate !== null)
        rate =
          0.65 * rate +
          PROJECTION_PARAMETERS.matchupRecentWeight *
            mean(games.slice(-4).map((row) => row.points))!;
      const k =
        index === 0
          ? PROJECTION_PARAMETERS.matchupPriorShrink
          : PROJECTION_PARAMETERS.matchupCurrentShrink;
      const shrunk =
        rate !== null && leagueAverage !== null
          ? (games.length * rate + k * leagueAverage) / (games.length + k)
          : null;
      return { n: games.length, leagueAverage, shrunk };
    },
  );
  const [prior, current] = rates;
  const validPrior =
    prior.shrunk !== null &&
    prior.leagueAverage !== null &&
    prior.leagueAverage > 0;
  const validCurrent =
    current.shrunk !== null &&
    current.leagueAverage !== null &&
    current.leagueAverage > 0;
  const weight = validCurrent
    ? validPrior
      ? Math.min(current.n / 8, PROJECTION_PARAMETERS.matchupCurrentMaxWeight)
      : 1
    : 0;
  const allowed =
    validPrior || validCurrent
      ? (1 - weight) * (prior.shrunk ?? 0) + weight * (current.shrunk ?? 0)
      : null;
  const average =
    validPrior || validCurrent
      ? (1 - weight) * (prior.leagueAverage ?? 0) +
        weight * (current.leagueAverage ?? 0)
      : null;
  const raw =
    allowed !== null && average !== null && average > 0
      ? allowed / average
      : null;
  const ratio =
    raw === null ? null : clamp(raw, ...PROJECTION_PARAMETERS.matchupBounds);
  return {
    priorGames: prior.n,
    currentGames: current.n,
    games: prior.n + current.n,
    raw,
    ratio,
    multiplier:
      ratio === null
        ? 1
        : 1 + PROJECTION_PARAMETERS.matchupElasticity * (ratio - 1),
  };
}

/** Per-player helper; use the collection helper for the slate-derived replacement prior. */
export function predictPlayerProjection(
  player: ProjectionPlayer,
  context: ProjectionContext,
  replacementPrior: number | null = null,
): PlayerProjection {
  const diagnostics: ProjectionDiagnostic[] = [];
  if (!POSITIONS.includes(player.position))
    throw new Error(`Unsupported position: ${String(player.position)}`);
  const kickoff = projectionTimestamp(player.kickoff);
  let eligible = Boolean(
    player.playerId &&
    player.teamId &&
    player.opponentTeamId &&
    player.gameId &&
    player.teamId !== player.opponentTeamId &&
    player.season === context.input.season &&
    player.week === context.input.week &&
    kickoff !== null &&
    kickoff >= context.cutoff,
  );
  if (!eligible) issue(diagnostics, 'invalid_slate_membership');
  const statusKnown = projectionTimestamp(player.availabilityAvailableAt);
  const status: AvailabilityStatus =
    statusKnown !== null &&
    statusKnown <= context.cutoff &&
    STATUSES.has(player.availabilityStatus)
      ? player.availabilityStatus
      : 'unknown';
  if (status === 'unknown') issue(diagnostics, 'unknown_availability');
  if (
    EXCLUDED.has(status) ||
    (statusKnown !== null &&
      statusKnown <= context.cutoff &&
      player.availableForGame === false)
  ) {
    eligible = false;
    issue(diagnostics, 'unavailable_player');
  }
  const injuryMultiplier =
    status === 'questionable' ? 0.97 : status === 'unknown' ? 0.98 : 1;
  const history = context.historyByPlayer.get(player.playerId) ?? [];
  const population = context.population[player.position];
  const pointRows = history.filter((row) => finite(row.fantasyPoints));
  const points = (row: ProjectionHistoryRow) => {
    // A changed position keeps its fantasy history, winsorized against its original position population.
    const bounds =
      row.position && POSITIONS.includes(row.position)
        ? context.population[row.position]
        : population;
    return clamp(
      row.fantasyPoints!,
      bounds.p02 ?? -Infinity,
      bounds.p98 ?? Infinity,
    );
  };
  const current = pointRows.filter((row) => row.season === player.season);
  const prior = pointRows.filter((row) => row.season === player.season - 1);
  const currentMean = mean(current.map(points));
  const priorMean = mean(prior.map(points));
  const shrink = (value: number | null, n: number) =>
    value === null
      ? null
      : n < PROJECTION_PARAMETERS.shrinkBelowGames && population.median !== null
        ? (n * value + PROJECTION_PARAMETERS.shrinkGames * population.median) /
          (n + PROJECTION_PARAMETERS.shrinkGames)
        : value;
  const currentShrunk = shrink(currentMean, current.length);
  const priorShrunk = shrink(priorMean, prior.length);
  const latestHistory = history.at(-1);
  const teamChanged =
    Boolean(latestHistory && latestHistory.teamId !== player.teamId) ||
    prior.some((row) => row.teamId !== player.teamId);
  const positionChanged =
    Boolean(
      latestHistory?.position && latestHistory.position !== player.position,
    ) ||
    prior.some(
      (row) => row.position !== null && row.position !== player.position,
    );
  if (teamChanged || positionChanged)
    issue(diagnostics, 'team_or_position_change');
  const external = externalProjectionConsensus(player, context);
  for (const entry of external.diagnostics)
    diagnostics.push({ ...entry, playerId: player.playerId });
  const band = current.length < 3 ? 0 : current.length < 8 ? 1 : 2;
  const configuredWeights = PROJECTION_PARAMETERS.baseWeights[band];
  const weights = [
    external.consensus !== null ? configuredWeights[0] : 0,
    currentShrunk !== null ? configuredWeights[1] : 0,
    priorShrunk !== null
      ? configuredWeights[2] * (teamChanged || positionChanged ? 0.5 : 1)
      : 0,
  ];
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  const normalized = weights.map((value) =>
    totalWeight ? value / totalWeight : 0,
  );
  let baseProjection = totalWeight
    ? normalized[0] * (external.consensus ?? 0) +
      normalized[1] * (currentShrunk ?? 0) +
      normalized[2] * (priorShrunk ?? 0)
    : null;
  let fallback: PlayerProjection['fallback'] = null;
  if (!pointRows.length && external.consensus !== null) {
    fallback = 'rookie_external';
    baseProjection =
      population.median !== null
        ? 0.9 * external.consensus +
          PROJECTION_PARAMETERS.rookieMedianWeight * population.median
        : external.consensus;
    if (population.median === null)
      issue(diagnostics, 'missing_position_median');
  } else if (external.consensus === null && pointRows.length)
    fallback = 'history_only';
  if (baseProjection === null) {
    baseProjection = nonnegative(replacementPrior) ? replacementPrior : null;
    fallback =
      baseProjection === null
        ? 'no_source_no_replacement'
        : 'no_source_replacement';
    issue(diagnostics, fallback);
  }
  const recentEwma = weightedRecent(pointRows.map(points));
  const longTermMean = mean(pointRows.map(points));
  const recentRatioRaw =
    pointRows.length >= 3 && longTermMean !== null && longTermMean > 0
      ? recentEwma! / longTermMean
      : null;
  const recentRatio =
    recentRatioRaw === null
      ? null
      : clamp(recentRatioRaw, ...PROJECTION_PARAMETERS.recentBounds);
  // If all history fits in the recent window and no external baseline exists, form repeats that same evidence.
  const onlyRecentBaseline =
    external.consensus === null && pointRows.length <= 4;
  const recentMultiplier =
    context.input.factors?.recent === false ||
    onlyRecentBaseline ||
    recentRatio === null
      ? 1
      : 1 + PROJECTION_PARAMETERS.recentElasticity * (recentRatio - 1);
  const comparable = history.map((row) => ({
    row,
    value: opportunity(row, player.position),
  }));
  const recentUsage = comparable.slice(-4);
  const validRecent = recentUsage.filter((entry) => entry.value !== null);
  const allCurrentUsage = comparable.filter(
    (entry) => entry.row.season === player.season && entry.value !== null,
  );
  const baselineUsage =
    allCurrentUsage.length >= 3
      ? allCurrentUsage
      : comparable.filter((entry) => entry.value !== null);
  const baselineOpportunity = mean(baselineUsage.map((entry) => entry.value!));
  // Do not reach farther back to make missing recent usage appear observed; preserve weights by game age.
  const usageWeights = PROJECTION_PARAMETERS.recentWeights.slice(
    -recentUsage.length,
  );
  const usageWeight = recentUsage.reduce(
    (sum, entry, i) => sum + (entry.value !== null ? usageWeights[i] : 0),
    0,
  );
  const recentOpportunity = usageWeight
    ? recentUsage.reduce(
        (sum, entry, i) => sum + (entry.value ?? 0) * usageWeights[i],
        0,
      ) / usageWeight
    : null;
  const opportunityRatioRaw =
    validRecent.length >= 3 &&
    baselineOpportunity !== null &&
    baselineOpportunity > 0 &&
    recentOpportunity !== null
      ? recentOpportunity / baselineOpportunity
      : null;
  const opportunityRatio =
    opportunityRatioRaw === null
      ? null
      : clamp(opportunityRatioRaw, ...PROJECTION_PARAMETERS.opportunityBounds);
  const elasticity =
    player.position === 'QB'
      ? PROJECTION_PARAMETERS.qbOpportunityElasticity
      : PROJECTION_PARAMETERS.opportunityElasticity;
  const opportunityMultiplier =
    context.input.factors?.opportunity === false || opportunityRatio === null
      ? 1
      : 1 + elasticity * (opportunityRatio - 1);
  const matchup = deriveMatchup(player, context);
  const matchupMultiplier =
    context.input.factors?.matchup === false ? 1 : matchup.multiplier;
  const snapGames = history.filter((row) => nonnegative(row.snapCount)).length;
  if (history.length && !snapGames && player.position !== 'DST')
    issue(diagnostics, 'snap_count_unavailable');
  const inconsistentSnaps = history.filter(
    (row) =>
      row.snapCount === 0 && (opportunity(row, player.position) ?? 0) > 0,
  ).length;
  if (inconsistentSnaps)
    diagnostics.push({
      code: 'usage_with_zero_snaps',
      count: inconsistentSnaps,
    });
  const recentSnaps = history
    .slice(-4)
    .map((row) => row.snapCount)
    .filter(nonnegative);
  const fullSnaps = history.map((row) => row.snapCount).filter(nonnegative);
  const snapBaseline = mean(fullSnaps);
  const snapShift =
    recentSnaps.length >= 3 &&
    snapBaseline !== null &&
    snapBaseline > 0 &&
    (weightedRecent(recentSnaps)! / snapBaseline < 0.5 ||
      weightedRecent(recentSnaps)! / snapBaseline > 1.5);
  if (snapShift) issue(diagnostics, 'snap_count_role_change');
  let confidence =
    (external.consensus !== null ? 0.4 : 0) +
    (current.length >= 3 ? 0.15 : 0) +
    (current.length >= 8 ? 0.1 : 0) +
    (prior.length >= 8 ? 0.15 : 0) +
    (validRecent.length >= 3 ? 0.1 : 0) +
    (matchup.games >= 6 && matchup.raw !== null ? 0.05 : 0) +
    (status === 'active' ? 0.05 : 0) -
    (status === 'questionable' || status === 'unknown' ? 0.1 : 0) -
    (teamChanged || positionChanged ? 0.1 : 0);
  // Snaps are not a share/points multiplier. Contradictory or sharply changed counts reduce trust.
  if (inconsistentSnaps || snapShift) confidence -= 0.05;
  if (external.consensus === null) confidence = Math.min(0.5, confidence);
  if (!pointRows.length)
    confidence = Math.min(external.consensus !== null ? 0.55 : 0.2, confidence);
  const noSource =
    fallback === 'no_source_replacement' ||
    fallback === 'no_source_no_replacement';
  if (noSource) confidence = Math.min(confidence, 0.2);
  const outputCap = Math.min(
    PROJECTION_PARAMETERS.hardCaps[player.position],
    Math.max(0, population.p99 ?? Infinity),
  );
  const uncappedProjection =
    baseProjection === null
      ? null
      : Math.max(
          0,
          baseProjection *
            recentMultiplier *
            opportunityMultiplier *
            matchupMultiplier *
            injuryMultiplier,
        );
  if (uncappedProjection !== null && uncappedProjection > outputCap)
    issue(diagnostics, 'projection_upper_cap');
  return {
    playerId: player.playerId,
    teamId: player.teamId,
    opponentTeamId: player.opponentTeamId,
    gameId: player.gameId,
    position: player.position,
    season: player.season,
    week: player.week,
    kickoff: player.kickoff,
    isHome: player.isHome ?? null,
    projectedFp:
      eligible && uncappedProjection !== null
        ? round(Math.min(outputCap, uncappedProjection))
        : null,
    eligible,
    requiresReview: noSource || status === 'unknown' || !eligible,
    confidence: round(clamp(confidence, 0, 1)),
    fallback,
    components: {
      externalConsensus: external.consensus,
      providerCount: external.providerCount,
      currentGames: current.length,
      priorGames: prior.length,
      currentMean,
      priorMean,
      currentShrunk,
      priorShrunk,
      baseWeights: {
        external: normalized[0],
        current: normalized[1],
        prior: normalized[2],
      },
      baseProjection,
      recentEwma,
      longTermMean,
      recentRatioRaw,
      recentRatio,
      recentMultiplier,
      opportunityGames: validRecent.length,
      recentOpportunity,
      baselineOpportunity,
      opportunityRatioRaw,
      opportunityRatio,
      opportunityMultiplier,
      matchupGames: matchup.games,
      matchupPriorGames: matchup.priorGames,
      matchupCurrentGames: matchup.currentGames,
      matchupRatioRaw: matchup.raw,
      matchupRatio: matchup.ratio,
      matchupMultiplier,
      injuryMultiplier,
      teamChanged,
      positionChanged,
      availabilityStatus: status,
      snapGames,
      population: { ...population },
      outputCap,
      uncappedProjection,
      replacementPrior: noSource ? replacementPrior : null,
    },
    diagnostics,
  };
}

/** Collection-level replacement priors require actual eligible, active, sourced slate peers. */
export function generateProjectionPool(
  input: ProjectionPoolInput,
): ProjectionPoolResult {
  const context = buildProjectionContext(input);
  const identities = new Set<string>();
  for (const player of input.players) {
    if (identities.has(player.playerId))
      throw new Error(`Duplicate slate playerId: ${player.playerId}`);
    identities.add(player.playerId);
  }
  const preliminary = input.players.map((player) =>
    predictPlayerProjection(player, context),
  );
  const replacements = new Map<Position, number | null>(
    POSITIONS.map((position) => [
      position,
      projectionQuantile(
        preliminary
          .filter(
            (row) =>
              row.position === position &&
              row.eligible &&
              row.components.availabilityStatus === 'active' &&
              row.projectedFp !== null &&
              row.fallback !== 'no_source_no_replacement',
          )
          .map((row) => row.projectedFp!),
        0.25,
      ),
    ]),
  );
  const projections = preliminary.map((row, index) =>
    row.fallback === 'no_source_no_replacement'
      ? predictPlayerProjection(
          input.players[index],
          context,
          replacements.get(row.position) ?? null,
        )
      : row,
  );
  const eligible = projections.filter((row) => row.eligible);
  const fallbackPlayers = eligible.filter(
    (row) =>
      row.fallback === 'no_source_replacement' ||
      row.fallback === 'no_source_no_replacement',
  ).length;
  const issues = context.diagnostics.map((entry) => ({ ...entry }));
  for (const row of projections)
    for (const entry of row.diagnostics)
      issues.push({ ...entry, playerId: row.playerId });
  return {
    modelVersion: PROJECTION_MODEL_VERSION,
    sourceCutoff: input.sourceCutoff,
    timingMode: input.timingMode ?? 'strict',
    parameters: {
      ...PROJECTION_PARAMETERS,
      timingMode: input.timingMode ?? 'strict',
      factors: {
        recent: input.factors?.recent !== false,
        opportunity: input.factors?.opportunity !== false,
        matchup: input.factors?.matchup !== false,
      },
    },
    projections,
    diagnostics: {
      inputPlayers: input.players.length,
      eligiblePlayers: eligible.length,
      sourcedPlayers: eligible.length - fallbackPlayers,
      fallbackPlayers,
      reviewPlayers: eligible.filter((row) => row.requiresReview).length,
      historyRowsUsed: context.history.length,
      publishable:
        eligible.length > 0 &&
        input.timingMode !== 'event_time_assumption' &&
        !eligible.some((row) => row.requiresReview || row.projectedFp === null),
      issues,
    },
  };
}

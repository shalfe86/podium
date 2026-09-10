import type { SupabaseClient } from '@supabase/supabase-js';
import { eligibleGame } from '../domain/scoring';
import { canonicalTeamId } from '../domain/salary';
import { PROJECTION_MODEL_VERSION } from '../domain/projection';
import {
  priceSalaryPool,
  type SalaryCandidate,
  type SalaryPricingOptions,
} from '../domain/salary-v2';
import type { AvailabilityStatus, Position } from '../domain/types';
import {
  numberOrNull,
  pagedRows,
  type CatalogPlayer,
  type ScheduleRow,
} from './model-data';
import { contentHash } from './projection-service';

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : {};
const excludedStatuses = new Set([
  'out',
  'inactive',
  'injured_reserve',
  'suspended',
  'doubtful',
  'unknown',
]);
export type StoredProjectionRun = {
  id: string;
  season: number;
  week: number;
  status: string;
  model_version: string;
  source_cutoff: string;
  diagnostics: Json;
  metadata: Json;
};
export type StoredModelProjection = {
  id: number;
  player_id: string;
  projection_run_id: string;
  season: number;
  week: number;
  provider_id: string;
  model_version: string;
  projected_fantasy_points: number | string | null;
  confidence: number | string | null;
  metadata: Json;
};
export type SalaryAvailability = {
  player_id: string;
  status: AvailabilityStatus;
  available_for_game: boolean;
  captured_at: string;
  provider_updated_at: string | null;
};
export type PreviousSalary = {
  player_id: string;
  salary: number;
  team_id: string | null;
  position: Position | null;
  availability_status: AvailabilityStatus | null;
};
type PriorSlate = { id: string; week: number };
type PriorSalaryRow = {
  slate_id: string;
  player_id: string;
  salary: number;
  pricing_detail: Json;
};
type PriorPoolRow = {
  slate_id: string;
  player_id: string;
  availability_status: AvailabilityStatus;
};
export type SalarySnapshot = {
  run: StoredProjectionRun;
  projections: StoredModelProjection[];
  players: CatalogPlayer[];
  games: ScheduleRow[];
  teams: { id: string; name: string; abbreviation: string | null }[];
  availability: SalaryAvailability[];
  previous: PreviousSalary[];
  existingSlateId: string | null;
};

/** A player returning from a bye keeps their own latest salary, not the most recent slate's pool. */
export function selectLatestPreviousSalaries(
  slates: readonly PriorSlate[],
  salaries: readonly PriorSalaryRow[],
  pool: readonly PriorPoolRow[],
): PreviousSalary[] {
  const slateWeek = new Map(slates.map((slate) => [slate.id, slate.week]));
  const statuses = new Map(
    pool.map((row) => [
      `${row.slate_id}:${row.player_id}`,
      row.availability_status,
    ]),
  );
  const latest = new Map<string, PriorSalaryRow>();
  for (const row of [...salaries].sort(
    (a, b) =>
      (slateWeek.get(b.slate_id) ?? -1) -
        (slateWeek.get(a.slate_id) ?? -1) ||
      b.slate_id.localeCompare(a.slate_id) ||
      a.player_id.localeCompare(b.player_id),
  )) {
    if (!slateWeek.has(row.slate_id) || latest.has(row.player_id)) continue;
    latest.set(row.player_id, row);
  }
  return [...latest.values()]
    .sort((a, b) => a.player_id.localeCompare(b.player_id))
    .map((row) => {
      const detail = object(row.pricing_detail);
      return {
        player_id: row.player_id,
        salary: row.salary,
        team_id: typeof detail.team_id === 'string' ? detail.team_id : null,
        position: ['QB', 'RB', 'WR', 'TE', 'DST'].includes(
          String(detail.position),
        )
          ? (detail.position as Position)
          : null,
        availability_status:
          statuses.get(`${row.slate_id}:${row.player_id}`) ?? null,
      };
    });
}

/** Read-only operator path. Published model rows are never fed back into V1. */
export async function loadSalarySnapshot(
  db: SupabaseClient,
  runId: string,
  season: number,
  week: number,
  now: string,
): Promise<SalarySnapshot> {
  if (
    !/^[a-f\d-]{36}$/i.test(runId) ||
    !Number.isInteger(season) ||
    !Number.isInteger(week) ||
    week < 1 ||
    week > 22
  )
    throw new Error('A projection run ID and valid season/week are required');
  const [
    run,
    projections,
    players,
    games,
    teams,
    availability,
    existing,
    priorSlates,
  ] = await Promise.all([
    db
      .from('projection_runs')
      .select(
        'id,season,week,status,model_version,source_cutoff,diagnostics,metadata',
      )
      .eq('id', runId)
      .single(),
    pagedRows<StoredModelProjection>((from, to) =>
      db
        .from('player_projections')
        .select(
          'id,player_id,projection_run_id,season,week,provider_id,model_version,projected_fantasy_points,confidence,metadata',
        )
        .eq('projection_run_id', runId)
        .order('id')
        .range(from, to),
    ),
    pagedRows<CatalogPlayer>((from, to) =>
      db
        .from('nfl_players')
        .select(
          'id,name,position,team_id,provider,provider_id,active,injury_status,jersey_number',
        )
        .order('id')
        .range(from, to),
    ),
    pagedRows<ScheduleRow>((from, to) =>
      db
        .from('nfl_schedule_games')
        .select(
          'id,season,week,season_type,kickoff,home_team,away_team,status,provider,provider_id',
        )
        .eq('season', season)
        .eq('week', week)
        .eq('season_type', 'regular')
        .order('id')
        .range(from, to),
    ),
    db.from('nfl_teams').select('id,name,abbreviation'),
    pagedRows<SalaryAvailability>((from, to) =>
      db
        .from('player_availability_snapshots')
        .select(
          'player_id,status,available_for_game,captured_at,provider_updated_at',
        )
        .eq('season', season)
        .eq('week', week)
        .lte('captured_at', now)
        .order('captured_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to),
    ),
    db
      .from('slates')
      .select('id')
      .eq('season', season)
      .eq('week', week)
      .limit(1),
    // Week 1 is deliberately unsmoothed. For later weeks, retain all earlier
    // same-season slates so each player can use their own latest appearance.
    db
      .from('slates')
      .select('id,week')
      .eq('season', season)
      .lt('week', week)
      .order('week', { ascending: false })
      .order('id', { ascending: false }),
  ]);
  for (const result of [run, teams, existing, priorSlates])
    if (result.error) throw new Error(result.error.message);
  if (!run.data || run.data.season !== season || run.data.week !== week)
    throw new Error('Selected run does not match season/week');
  let previous: PreviousSalary[] = [];
  if (week > 1 && priorSlates.data?.length) {
    const slateIds = priorSlates.data.map((slate) => slate.id);
    const [salaries, pool] = await Promise.all([
      pagedRows<PriorSalaryRow>(
        (from, to) =>
          db
            .from('weekly_player_salaries')
            .select('slate_id,player_id,salary,pricing_detail')
            .in('slate_id', slateIds)
            .order('slate_id')
            .order('player_id')
            .range(from, to),
      ),
      pagedRows<PriorPoolRow>(
        (from, to) =>
          db
            .from('slate_players')
            .select('slate_id,player_id,availability_status')
            .in('slate_id', slateIds)
            .order('slate_id')
            .order('player_id')
            .range(from, to),
      ),
    ]);
    previous = selectLatestPreviousSalaries(
      priorSlates.data as PriorSlate[],
      salaries,
      pool,
    );
  }
  return {
    run: run.data as StoredProjectionRun,
    projections,
    players,
    games,
    teams: teams.data ?? [],
    availability,
    previous,
    existingSlateId: existing.data?.[0]?.id ?? null,
  };
}

/** Canonical membership and freshness checks occur before the pure pricing model. */
export async function prepareSalarySlate(
  snapshot: SalarySnapshot,
  options: Omit<SalaryPricingOptions, 'publicationContext'> = {},
  now = new Date().toISOString(),
) {
  const { run } = snapshot;
  const instant = Date.parse(now),
    cutoff = Date.parse(run.source_cutoff);
  if (
    !Number.isFinite(instant) ||
    !Number.isFinite(cutoff) ||
    cutoff > instant ||
    run.status !== 'published' ||
    run.model_version !== PROJECTION_MODEL_VERSION
  )
    throw new Error(
      'A published V2 run with a nonfuture source cutoff is required',
    );
  if (!snapshot.projections.length)
    throw new Error('Selected run contains no projections');
  const gamesByMatchup = new Map<string, ScheduleRow>();
  for (const source of snapshot.games) {
    const g = {
      ...source,
      home_team: canonicalTeamId(source.home_team),
      away_team: canonicalTeamId(source.away_team),
    };
    if (
      g.season !== run.season ||
      g.week !== run.week ||
      g.season_type !== 'regular' ||
      !eligibleGame(g.kickoff) ||
      ['canceled', 'postponed'].includes(g.status)
    )
      continue;
    const key = `${Date.parse(g.kickoff)}:${g.home_team}:${g.away_team}`;
    const existing = gamesByMatchup.get(key);
    if (!existing || (g.provider === 'espn' && existing.provider !== 'espn'))
      gamesByMatchup.set(key, g);
  }
  const games = [...gamesByMatchup.values()].sort((a, b) =>
    a.id.localeCompare(b.id),
  );
  if (
    !games.length ||
    games.some(
      (g) =>
        g.provider !== 'espn' ||
        !g.provider_id ||
        Date.parse(g.kickoff) <= instant ||
        g.status !== 'upcoming',
    )
  )
    throw new Error(
      'Upcoming ESPN Sunday-afternoon games are required before lock',
    );
  const eligibleTeams = new Set(
    games.flatMap((g) => [g.home_team, g.away_team]),
  );
  if (eligibleTeams.size !== games.length * 2)
    throw new Error('A team appears in multiple slate games');
  const gameById = new Map(games.map((g) => [g.id, g]));
  const playerById = new Map(
    snapshot.players.map((p) => [
      p.id,
      { ...p, team_id: canonicalTeamId(p.team_id) },
    ]),
  );
  const prior = new Map(snapshot.previous.map((p) => [p.player_id, p]));
  const latestAvailability = new Map<string, SalaryAvailability>();
  for (const row of snapshot.availability) {
    const current = latestAvailability.get(row.player_id);
    if (
      !Number.isFinite(Date.parse(row.captured_at)) ||
      Date.parse(row.captured_at) > instant ||
      (row.provider_updated_at !== null &&
        (!Number.isFinite(Date.parse(row.provider_updated_at)) ||
          Date.parse(row.provider_updated_at) > instant))
    )
      continue;
    if (
      !current ||
      Date.parse(row.captured_at) > Date.parse(current.captured_at)
    )
      latestAvailability.set(row.player_id, row);
  }
  const candidates: SalaryCandidate[] = snapshot.projections.map((p) => {
    const metadata = object(p.metadata),
      components = object(metadata.components);
    const player = playerById.get(p.player_id),
      game = gameById.get(String(metadata.schedule_game_id));
    if (
      p.projection_run_id !== run.id ||
      p.season !== run.season ||
      p.week !== run.week ||
      p.provider_id !== 'podium-model' ||
      p.model_version !== run.model_version ||
      !player ||
      !game ||
      player.provider !== 'espn' ||
      !player.provider_id ||
      metadata.position !== player.position ||
      metadata.team_id !== player.team_id ||
      ![game.home_team, game.away_team].includes(player.team_id) ||
      Date.parse(String(metadata.kickoff)) !== Date.parse(game.kickoff) ||
      metadata.opponent_team_id !==
        (game.home_team === player.team_id ? game.away_team : game.home_team)
    )
      throw new Error(
        `Projection identity/schedule changed for ${p.player_id}; regenerate the run`,
      );
    const current = latestAvailability.get(p.player_id);
    if (
      !current ||
      current.status !== components.availabilityStatus ||
      current.available_for_game !== true ||
      excludedStatuses.has(current.status)
    )
      throw new Error(
        `Availability is missing or changed for ${p.player_id}; regenerate the run`,
      );
    const previous = run.week === 1 ? undefined : prior.get(p.player_id);
    return {
      playerId: p.player_id,
      position: player.position,
      gameId: game.id,
      projectedFp: numberOrNull(p.projected_fantasy_points),
      projectionId: p.id,
      eligible: metadata.eligible === true,
      requiresReview: metadata.requires_review !== false,
      confidence: numberOrNull(p.confidence),
      previousSalary: previous?.salary ?? null,
      opportunityRatioRaw: numberOrNull(components.opportunityRatioRaw),
      teamChanged:
        components.teamChanged === true ||
        (!!previous?.team_id &&
          canonicalTeamId(previous.team_id) !== player.team_id),
      positionChanged:
        components.positionChanged === true ||
        (!!previous?.position && previous.position !== player.position),
      returnedFromExcludedStatus:
        !!previous?.availability_status &&
        excludedStatuses.has(previous.availability_status),
      sourced:
        metadata.fallback !== 'no_source_replacement' &&
        metadata.fallback !== 'no_source_no_replacement',
    };
  });
  const reportId =
    typeof run.metadata.validation_input_hash === 'string'
      ? run.metadata.validation_input_hash
      : '';
  const pricing = priceSalaryPool(candidates, {
    ...options,
    publicationContext: {
      projectionValidationPassed: run.diagnostics.validation_passed === true,
      projectionValidationReportId: reportId,
      selectedPublishedProjectionRunId: run.id,
      publishedProjections: candidates.map((p) => ({
        projectionId: p.projectionId,
        playerId: p.playerId,
        gameId: p.gameId!,
      })),
    },
  });
  const teams = snapshot.teams.filter((t) => eligibleTeams.has(t.id));
  if (new Set(teams.map((t) => t.id)).size !== eligibleTeams.size)
    throw new Error('Canonical team metadata is incomplete');
  const catalog = {
    season: run.season,
    week: run.week,
    teams: teams.map((t) => ({ ...t, provider: 'espn' })),
    games: games.map((g) => ({
      id: g.id,
      provider: g.provider,
      provider_id: g.provider_id,
      schedule_game_id: g.id,
      home_team: g.home_team,
      away_team: g.away_team,
      kickoff: g.kickoff,
    })),
    players: pricing.players
      .filter((p) => p.selectable)
      .map((p) => ({
        ...playerById.get(p.playerId)!,
        availability_status: latestAvailability.get(p.playerId)!.status,
        available_for_game: true,
      })),
    salaries: pricing.players
      .filter((p) => p.selectable)
      .map((p) => ({
        player_id: p.playerId,
        game_id: p.gameId,
        salary: p.salary,
        source: pricing.modelVersion,
        projection_id: p.projectionId,
        expected_fantasy_points: p.projectedFp,
        pricing_detail: {
          model: pricing.modelVersion,
          config_version: pricing.configVersion,
          projection_run_id: run.id,
          projection_confidence: p.confidence,
          projection_summary:
            'Weekly model estimate using available history, usage and matchup inputs.',
          team_id: playerById.get(p.playerId)!.team_id,
          position: p.position,
          raw_salary: p.rawSalary,
          smoothed_salary: p.smoothedSalary,
          alpha: pricing.diagnostics.calibration.alpha,
          movement: p.movement,
          parameters: pricing.parameters,
          publication_gates: pricing.publicationGates,
        },
      })),
    pricing: {
      gates_passed: pricing.publishable,
      parameters: pricing.parameters,
      diagnostics: pricing.diagnostics,
      publication_gates: pricing.publicationGates,
    },
  };
  return {
    runId: run.id,
    catalog,
    pricing,
    existingSlateId: snapshot.existingSlateId,
    inputHash: await contentHash({ snapshot, options }),
  };
}

/** Freshly reload and reprice before the sole atomic write; never accept a JSON report as authority. */
export async function publishSalarySlate(
  db: SupabaseClient,
  reviewed: Awaited<ReturnType<typeof prepareSalarySlate>>,
  options: Omit<SalaryPricingOptions, 'publicationContext'> = {},
) {
  if (!reviewed.pricing.publishable || !reviewed.catalog.pricing.gates_passed)
    throw new Error('Salary publication gates have not passed');
  if (reviewed.existingSlateId)
    throw new Error('A slate already exists; published salaries are immutable');
  const now = new Date().toISOString();
  const current = await prepareSalarySlate(
    await loadSalarySnapshot(
      db,
      reviewed.runId,
      reviewed.catalog.season,
      reviewed.catalog.week,
      now,
    ),
    options,
    now,
  );
  if (
    current.inputHash !== reviewed.inputHash ||
    !current.pricing.publishable ||
    current.existingSlateId
  )
    throw new Error(
      'Salary inputs changed after review; rerun the dry-run before publication',
    );
  const { data, error } = await db.rpc('publish_model_slate', {
    catalog: current.catalog,
    projection_run: current.runId,
  });
  if (error) throw new Error(error.message);
  return String(data);
}

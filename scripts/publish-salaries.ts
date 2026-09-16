/**
 * Build and optionally publish a Podium Sunday-afternoon slate from the
 * normalized schedule, ESPN player mappings, imported projections, and
 * historical game stats.
 *
 * Usage:
 *   pnpm publish:slate 2026 1             # dry run
 *   pnpm publish:slate 2026 1 --publish   # create the immutable slate
 */
import { pathToFileURL } from 'node:url';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { eligibleGame } from '../lib/domain/scoring';
import type { AvailabilityStatus, Position } from '../lib/domain/types';
import {
  SALARY_MODEL_VERSION,
  canonicalTeamId,
  expectedPoints,
  median,
  projectionPerGame,
  salaryFor,
  playerIdentity,
} from '../lib/domain/salary';

type DbError = { message: string };
async function paged<T>(
  load: (
    from: number,
    to: number,
  ) => PromiseLike<{ data: T[] | null; error: DbError | null }>,
) {
  const rows: T[] = [];
  const size = 1000;
  for (let from = 0; ; from += size) {
    const { data, error } = await load(from, from + size - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < size) return rows;
  }
}

type ScheduleRow = {
  id: string;
  provider: string;
  provider_id: string | null;
  kickoff: string;
  home_team: string;
  away_team: string;
};
type TeamRow = { id: string; name: string; abbreviation: string | null };
type PlayerRow = {
  id: string;
  provider: string;
  provider_id: string | null;
  name: string;
  position: Position;
  team_id: string;
  injury_status: string | null;
  jersey_number: number | null;
  active: boolean;
};
type ProjectionRow = {
  player_id: string;
  provider_id: string;
  projection_type: string;
  projected_fantasy_points: number | null;
  projected_ppg: number | null;
};
type HistoricalRow = { player_id: string; fantasy_points: number | null };
type HistoricalTeamRow = { team_id: string; fantasy_points: number | null };
type AvailabilityRow = {
  player_id: string;
  status: AvailabilityStatus;
  available_for_game: boolean;
  captured_at: string;
};
type ProviderTeamRow = { external_id: string; team_id: string };

export async function publishCurrentSalarySlate(
  db: SupabaseClient,
  season: number,
  week: number,
  publish = true,
) {
  if (!Number.isInteger(season) || season < 2000 || season > 2100)
    throw new Error('Pass a valid season, for example: 2026');
  if (!Number.isInteger(week) || week < 1 || week > 22)
    throw new Error('Pass a valid NFL week from 1 through 22');

const [
  scheduleResult,
  teamsResult,
  playersResult,
  projectionsResult,
  availabilityResult,
  providerTeamsResult,
  existingSlateResult,
] = await Promise.all([
  db
    .from('nfl_schedule_games')
    .select('id,provider,provider_id,kickoff,home_team,away_team')
    .eq('season', season)
    .eq('week', week)
    .eq('season_type', 'regular'),
  db.from('nfl_teams').select('id,name,abbreviation'),
  db
    .from('nfl_players')
    .select(
      'id,provider,provider_id,name,position,team_id,injury_status,jersey_number,active',
    ),
  db
    .from('player_projections')
    .select(
      'player_id,provider_id,projection_type,projected_fantasy_points,projected_ppg',
    )
    .eq('season', season)
    .or(`week.eq.0,week.eq.${week}`),
  db
    .from('player_availability_snapshots')
    .select('player_id,status,available_for_game,captured_at')
    .eq('season', season)
    .eq('week', week)
    .order('captured_at', { ascending: false }),
  db
    .from('provider_teams')
    .select('external_id,team_id')
    .eq('provider_id', 'espn'),
  db
    .from('slates')
    .select('id,status')
    .eq('season', season)
    .eq('week', week)
    .maybeSingle(),
]);
for (const result of [
  scheduleResult,
  teamsResult,
  playersResult,
  projectionsResult,
  availabilityResult,
  providerTeamsResult,
  existingSlateResult,
])
  if (result.error) throw result.error;

const historical = await paged<HistoricalRow>((from, to) =>
  db
    .from('historical_player_game_stats')
    .select('player_id,fantasy_points')
    .eq('season', season - 1)
    .range(from, to),
);
const historicalTeams = await paged<HistoricalTeamRow>((from, to) =>
  db
    .from('historical_team_game_stats')
    .select('team_id,fantasy_points')
    .eq('season', season - 1)
    .range(from, to),
);

const schedule = (scheduleResult.data ?? []) as ScheduleRow[];
const gamesByMatchup = new Map<string, ScheduleRow>();
for (const game of schedule.filter((item) => eligibleGame(item.kickoff))) {
  const normalized = {
    ...game,
    home_team: canonicalTeamId(game.home_team),
    away_team: canonicalTeamId(game.away_team),
  };
  const matchup = `${normalized.kickoff}|${normalized.away_team}|${normalized.home_team}`;
  const current = gamesByMatchup.get(matchup);
  if (!current || (current.provider !== 'espn' && game.provider === 'espn'))
    gamesByMatchup.set(matchup, normalized);
}
const games = [...gamesByMatchup.values()].sort((a, b) =>
  a.kickoff.localeCompare(b.kickoff),
);
if (!games.length) throw new Error('No eligible Sunday afternoon games found');
if (games.some((game) => !game.provider_id))
  throw new Error('Every published game needs a provider event ID');

const eligibleTeams = new Set(
  games.flatMap((game) => [game.home_team, game.away_team]),
);
const gameByTeam = new Map<string, ScheduleRow>();
for (const game of games) {
  gameByTeam.set(game.home_team, game);
  gameByTeam.set(game.away_team, game);
}

const projectionsByPlayer = new Map<string, ProjectionRow[]>();
for (const row of (projectionsResult.data ?? []) as ProjectionRow[]) {
  const values = projectionsByPlayer.get(row.player_id) ?? [];
  values.push(row);
  projectionsByPlayer.set(row.player_id, values);
}
const historyByPlayer = new Map<string, number[]>();
for (const row of historical) {
  const points = Number(row.fantasy_points);
  if (!Number.isFinite(points)) continue;
  const values = historyByPlayer.get(row.player_id) ?? [];
  values.push(points);
  historyByPlayer.set(row.player_id, values);
}
const historyByTeam = new Map<string, number[]>();
for (const row of historicalTeams) {
  const points = Number(row.fantasy_points);
  if (!Number.isFinite(points)) continue;
  const team = canonicalTeamId(row.team_id);
  const values = historyByTeam.get(team) ?? [];
  values.push(points);
  historyByTeam.set(team, values);
}
const latestAvailability = new Map<string, AvailabilityRow>();
for (const row of (availabilityResult.data ?? []) as AvailabilityRow[])
  if (!latestAvailability.has(row.player_id))
    latestAvailability.set(row.player_id, row);

function average(values: number[]) {
  return values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : null;
}

const identityGroups = new Map<string, PlayerRow[]>();
for (const player of (playersResult.data ?? []) as PlayerRow[]) {
  const team = canonicalTeamId(player.team_id);
  if (!eligibleTeams.has(team)) continue;
  const id = playerIdentity(player.team_id, player.position, player.name);
  const rows = identityGroups.get(id) ?? [];
  rows.push(player);
  identityGroups.set(id, rows);
}

type PricedPlayer = {
  player: PlayerRow;
  game: ScheduleRow;
  salary: number;
  expected: number;
  projectionPpg: number | null;
  historicalPpg: number | null;
  projectionSources: string[];
  availability: AvailabilityStatus;
  available: boolean;
};
const priced: PricedPlayer[] = [];
let skippedUnmapped = 0;
for (const group of identityGroups.values()) {
  const player = group.find(
    (item) => item.provider === 'espn' && Boolean(item.provider_id),
  );
  if (!player) {
    skippedUnmapped += 1;
    continue;
  }
  const team = canonicalTeamId(player.team_id);
  const game = gameByTeam.get(team);
  if (!game) continue;
  const projectionRows = group.flatMap(
    (item) => projectionsByPlayer.get(item.id) ?? [],
  );
  const projectionPpg = median(
    projectionRows
      .map((row) =>
        projectionPerGame({
          projectionType: row.projection_type,
          projectedFantasyPoints: row.projected_fantasy_points,
          projectedPpg: row.projected_ppg,
        }),
      )
      .filter((value): value is number => value !== null),
  );
  const historicalPpg =
    player.position === 'DST'
      ? average(historyByTeam.get(team) ?? [])
      : average(group.flatMap((item) => historyByPlayer.get(item.id) ?? []));
  const expected = expectedPoints(projectionPpg, historicalPpg);
  if (expected === null || expected < 0) continue;
  const availability = latestAvailability.get(player.id);
  priced.push({
    player: { ...player, team_id: team },
    game,
    salary: salaryFor(player.position, expected),
    expected: Math.round(expected * 100) / 100,
    projectionPpg:
      projectionPpg === null ? null : Math.round(projectionPpg * 100) / 100,
    historicalPpg:
      historicalPpg === null ? null : Math.round(historicalPpg * 100) / 100,
    projectionSources: [
      ...new Set(projectionRows.map((row) => row.provider_id)),
    ],
    availability: availability?.status ?? (player.active ? 'active' : 'out'),
    available: availability?.available_for_game ?? player.active,
  });
}

const available = priced.filter((item) => item.available);
for (const position of ['QB', 'RB', 'WR', 'TE', 'DST'] as Position[]) {
  const count = available.filter(
    (item) => item.player.position === position,
  ).length;
  if (!count) throw new Error(`No available ${position} players were priced`);
}
const selected = new Set<string>();
function take(position: Position, count: number) {
  const choices = available
    .filter(
      (item) =>
        item.player.position === position && !selected.has(item.player.id),
    )
    .sort((a, b) => a.salary - b.salary)
    .slice(0, count);
  if (choices.length !== count)
    throw new Error(`Not enough ${position} players for a valid lineup`);
  for (const item of choices) selected.add(item.player.id);
  return choices;
}
const cheapest = [
  ...take('QB', 1),
  ...take('RB', 2),
  ...take('WR', 3),
  ...take('TE', 1),
  ...take('DST', 1),
];
const flex = available
  .filter(
    (item) =>
      ['RB', 'WR', 'TE'].includes(item.player.position) &&
      !selected.has(item.player.id),
  )
  .sort((a, b) => a.salary - b.salary)[0];
if (!flex) throw new Error('No FLEX player remains for a valid lineup');
cheapest.push(flex);
const cheapestLineup = cheapest.reduce((sum, item) => sum + item.salary, 0);
if (cheapestLineup > 50000)
  throw new Error(`Cheapest valid lineup costs $${cheapestLineup}`);

const positionSummary = Object.fromEntries(
  (['QB', 'RB', 'WR', 'TE', 'DST'] as Position[]).map((position) => {
    const rows = priced.filter((item) => item.player.position === position);
    return [
      position,
      {
        players: rows.length,
        available: rows.filter((item) => item.available).length,
        minimum: Math.min(...rows.map((item) => item.salary)),
        maximum: Math.max(...rows.map((item) => item.salary)),
      },
    ];
  }),
);
console.log(
  JSON.stringify(
    {
      mode: publish ? 'publish' : 'dry-run',
      season,
      week,
      games: games.length,
      pricedPlayers: priced.length,
      skippedUnmapped,
      cheapestLineup,
      positions: positionSummary,
    },
    null,
    2,
  ),
);
if (!publish)
  return { published: false, slateId: null, players: priced.length };
if (existingSlateResult.data)
  throw new Error(
    `Week ${week} already has slate ${existingSlateResult.data.id}; salaries are immutable after publication`,
  );

const teams = (teamsResult.data ?? []) as TeamRow[];
const providerTeamRows = (providerTeamsResult.data ?? []) as ProviderTeamRow[];
const providerTeamByCanonical = new Map(
  providerTeamRows.map((row) => [
    canonicalTeamId(row.team_id),
    row.external_id,
  ]),
);
const catalog = {
  season,
  week,
  teams: teams
    .filter((team) => eligibleTeams.has(canonicalTeamId(team.id)))
    .filter((team) => team.id !== 'WSH')
    .map((team) => ({
      id: canonicalTeamId(team.id),
      name: team.name,
      abbreviation: canonicalTeamId(team.abbreviation ?? team.id),
      provider: 'espn',
      provider_id: providerTeamByCanonical.get(canonicalTeamId(team.id)),
    })),
  players: priced.map((item) => ({
    id: item.player.id,
    provider: 'espn',
    provider_id: item.player.provider_id ?? undefined,
    name: item.player.name,
    position: item.player.position,
    team_id: item.player.team_id,
    injury_status: item.player.injury_status ?? undefined,
    jersey_number: item.player.jersey_number ?? undefined,
    active: item.player.active,
    availability_status: item.availability,
    available_for_game: item.available,
  })),
  games: games.map((game) => ({
    id: game.id,
    provider: 'espn',
    provider_id: game.provider_id ?? undefined,
    schedule_game_id: game.id,
    home_team: game.home_team,
    away_team: game.away_team,
    kickoff: game.kickoff,
  })),
  salaries: priced.map((item) => ({
    player_id: item.player.id,
    game_id: item.game.id,
    salary: item.salary,
    source: SALARY_MODEL_VERSION,
  })),
};
const { data: slateId, error: publishError } = await db.rpc('import_slate', {
  catalog,
});
if (publishError) throw publishError;

for (let index = 0; index < priced.length; index += 200) {
  const rows = priced.slice(index, index + 200).map((item) => ({
    slate_id: slateId,
    player_id: item.player.id,
    game_id: item.game.id,
    salary: item.salary,
    source: SALARY_MODEL_VERSION,
    expected_fantasy_points: item.expected,
    pricing_detail: {
      model: SALARY_MODEL_VERSION,
      projection_ppg: item.projectionPpg,
      historical_ppg: item.historicalPpg,
      projection_sources: item.projectionSources,
    },
  }));
  const { error } = await db
    .from('weekly_player_salaries')
    .upsert(rows, { onConflict: 'slate_id,player_id' });
  if (error) throw error;
}
console.log(`Published slate ${slateId} with ${priced.length} salaries`);
return { published: true, slateId: String(slateId), players: priced.length };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const season = Number(process.argv[2]);
  const week = Number(process.argv[3]);
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key)
    throw new Error('Set the Supabase server environment variables');
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  void publishCurrentSalarySlate(
    db,
    season,
    week,
    process.argv.includes('--publish'),
  ).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

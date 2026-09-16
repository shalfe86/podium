import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { canonicalTeamId } from '../lib/domain/salary';

type Team = { id: string; abbreviation: string; displayName: string };
type Event = {
  id: string;
  date: string;
  season?: { year?: number; type?: number };
  week?: { number?: number };
  status?: { type?: { state?: string; name?: string; detail?: string } };
  competitions?: Array<{
    venue?: { fullName?: string };
    broadcasts?: unknown[];
    competitors?: Array<{ homeAway?: string; team?: Team }>;
  }>;
};
type Athlete = {
  id: string;
  fullName: string;
  jersey?: string;
  position?: { abbreviation?: string };
  status?: { type?: string; name?: string };
};
type Roster = { athletes?: Array<{ items?: Athlete[] }> };

export async function syncEspnCatalog(
  db: SupabaseClient,
  season: number,
  availabilityWeek?: number,
  baseUrl =
    process.env.ESPN_API_BASE ??
    'https://site.api.espn.com/apis/site/v2/sports/football/nfl',
) {
  if (!Number.isInteger(season) || season < 2000 || season > 2100)
    throw new Error('Pass a valid NFL season, for example: 2026');
  if (
    availabilityWeek !== undefined &&
    (!Number.isInteger(availabilityWeek) ||
      availabilityWeek < 1 ||
      availabilityWeek > 22)
  )
    throw new Error('Pass a valid NFL week from 1 through 22');

async function getJson<T>(path: string) {
  const response = await fetch(
    new URL(path.replace(/^\//, ''), `${baseUrl.replace(/\/$/, '')}/`),
    {
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    },
  );
  if (!response.ok) throw new Error(`ESPN ${path} failed (${response.status})`);
  return (await response.json()) as T;
}
function batches<T>(items: T[], size = 100) {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    result.push(items.slice(i, i + size));
  return result;
}
async function upsert(
  table: string,
  rows: Record<string, unknown>[],
  onConflict: string,
) {
  for (const batch of batches(rows)) {
    const { error } = await db.from(table).upsert(batch, { onConflict });
    if (error) throw error;
  }
}
async function recordFetch(
  resourceType: string,
  externalId: string,
  payload: unknown,
) {
  const raw = JSON.stringify(payload);
  const { error } = await db.from('provider_fetches').upsert(
    {
      provider_id: 'espn',
      resource_type: resourceType,
      external_id: externalId,
      fetched_at: new Date().toISOString(),
      http_status: 200,
      payload_hash: createHash('sha256').update(raw).digest('hex'),
      raw_payload: payload,
      parse_status: 'parsed',
      parser_version: 'espn-catalog-v1',
    },
    { onConflict: 'provider_id,resource_type,external_id,payload_hash' },
  );
  if (error) throw error;
}
function playerUuid(id: string) {
  const bytes = createHash('sha1')
    .update(`podium:espn:player:${id}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function availability(type?: string) {
  const value = type?.toLowerCase() ?? '';
  if (value === 'active') return { status: 'active', available: true };
  if (value.includes('out')) return { status: 'out', available: false };
  if (value.includes('injured'))
    return { status: 'injured_reserve', available: false };
  if (value.includes('suspend'))
    return { status: 'suspended', available: false };
  if (value.includes('inactive') || value.includes('practice'))
    return { status: 'inactive', available: false };
  if (value.includes('question') || value.includes('day-to-day'))
    return { status: 'questionable', available: true };
  if (value.includes('doubt')) return { status: 'doubtful', available: true };
  return { status: 'unknown', available: true };
}
function status(event: Event) {
  const state = event.status?.type?.state;
  const name = event.status?.type?.name?.toLowerCase() ?? '';
  if (state === 'post') return 'final';
  if (state === 'in') return name.includes('halftime') ? 'halftime' : 'live';
  if (state === 'canceled') return 'canceled';
  if (state === 'postponed') return 'postponed';
  return 'upcoming';
}

const scoreboard = await getJson<{ events?: Event[] }>(
  `/scoreboard?limit=1000&dates=${season}`,
);
await recordFetch('schedule', String(season), scoreboard);
const events = (scoreboard.events ?? []).filter(
  (event) => event.season?.year === season && event.season.type === 2,
);
if (!events.length)
  throw new Error(`ESPN returned no regular-season games for ${season}`);
const teams = new Map<string, Team>();
for (const event of events)
  for (const competitor of event.competitions?.[0]?.competitors ?? [])
    if (competitor.team?.abbreviation)
      teams.set(competitor.team.abbreviation, competitor.team);
const now = new Date().toISOString();
await upsert(
  'nfl_teams',
  [...teams.values()].map((team) => ({
    id: canonicalTeamId(team.abbreviation),
    name: team.displayName,
    abbreviation: canonicalTeamId(team.abbreviation),
  })),
  'id',
);
await upsert(
  'provider_teams',
  [...teams.values()].map((team) => ({
    provider_id: 'espn',
    external_id: team.id,
    team_id: canonicalTeamId(team.abbreviation),
    display_name: team.displayName,
    last_seen_at: now,
  })),
  'provider_id,external_id',
);

const rosters = await Promise.all(
  [...teams.values()].map(async (team) => {
    let roster: Roster;
    try {
      roster = await getJson<Roster>(`/teams/${team.id}/roster`);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes('(404)'))
        throw error;
      const fallback = await getJson<{ team?: Roster }>(
        `/teams/${team.id}?enable=roster`,
      );
      roster = fallback.team ?? {};
    }
    await recordFetch('roster', team.id, roster);
    return { team, roster };
  }),
);
const players = new Map<string, { athlete: Athlete; team: Team }>();
for (const { team, roster } of rosters) {
  for (const item of (roster.athletes as any[]) ?? []) {
    if (item.items && Array.isArray(item.items)) {
      for (const athlete of item.items) {
        if (athlete.id) players.set(athlete.id, { athlete, team });
      }
    } else {
      if (item.id) players.set(item.id, { athlete: item, team });
    }
  }
}
const eligible = [...players.values()].filter(({ athlete }) =>
  ['QB', 'RB', 'WR', 'TE'].includes(athlete.position?.abbreviation ?? ''),
);
const playerRows = eligible.map(({ athlete, team }) => {
  const state = availability(athlete.status?.type);
  return {
    id: playerUuid(athlete.id),
    provider: 'espn',
    provider_id: athlete.id,
    name: athlete.fullName,
    position: athlete.position?.abbreviation,
    team_id: canonicalTeamId(team.abbreviation),
    injury_status: athlete.status?.name ?? null,
    jersey_number: athlete.jersey ? Number(athlete.jersey) : null,
    active:
      state.status === 'active' ||
      state.status === 'questionable' ||
      state.status === 'doubtful',
  };
});
const dstRows = [...teams.values()].map((team) => ({
  id: playerUuid(`team:${team.id}:dst`),
  provider: 'espn',
  provider_id: `team:${team.id}:dst`,
  name: `${team.displayName} D/ST`,
  position: 'DST',
  team_id: canonicalTeamId(team.abbreviation),
  injury_status: null,
  jersey_number: null,
  active: true,
}));
await upsert('nfl_players', [...playerRows, ...dstRows], 'id');
await upsert(
  'provider_players',
  [...playerRows, ...dstRows].map((player) => ({
    provider_id: 'espn',
    external_id: player.provider_id,
    player_id: player.id,
    display_name: player.name,
    last_seen_at: now,
  })),
  'provider_id,external_id',
);

const scheduleRows = events.map((event) => {
  const competitors = event.competitions?.[0]?.competitors ?? [];
  const home = competitors.find((item) => item.homeAway === 'home')?.team;
  const away = competitors.find((item) => item.homeAway === 'away')?.team;
  if (!home?.abbreviation || !away?.abbreviation)
    throw new Error(`ESPN game ${event.id} is missing home/away teams`);
  return {
    provider: 'espn',
    provider_id: event.id,
    season,
    week: event.week?.number ?? 0,
    season_type: 'regular',
    kickoff: event.date,
    status: status(event),
    home_team: canonicalTeamId(home.abbreviation),
    away_team: canonicalTeamId(away.abbreviation),
    venue: event.competitions?.[0]?.venue?.fullName ?? null,
    broadcast_info: { broadcasts: event.competitions?.[0]?.broadcasts ?? [] },
    metadata: {
      name: `${canonicalTeamId(away.abbreviation)} at ${canonicalTeamId(home.abbreviation)}`,
    },
    last_synced_at: now,
  };
});
const scheduleIds = new Map<string, string>();
for (const row of scheduleRows) {
  const existing = await db
    .from('nfl_schedule_games')
    .select('id')
    .eq('provider', 'espn')
    .eq('provider_id', row.provider_id)
    .maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data) {
    const { error } = await db
      .from('nfl_schedule_games')
      .update(row)
      .eq('id', existing.data.id);
    if (error) throw error;
    scheduleIds.set(row.provider_id, existing.data.id);
  } else {
    const { data, error } = await db
      .from('nfl_schedule_games')
      .insert(row)
      .select('id')
      .single();
    if (error) throw error;
    scheduleIds.set(row.provider_id, data.id);
  }
}
await upsert(
  'provider_schedule_games',
  events.map((event) => ({
    provider_id: 'espn',
    external_id: event.id,
    schedule_game_id: scheduleIds.get(event.id),
    last_seen_at: now,
  })),
  'provider_id,external_id',
);
const firstWeek = Math.min(...events.map((event) => event.week?.number ?? 99));
const snapshotWeek = availabilityWeek ?? firstWeek;
const availabilityRows = [...playerRows, ...dstRows].map((player) => {
  const source = eligible.find(
    ({ athlete }) => athlete.id === player.provider_id,
  );
  const state = availability(source?.athlete.status?.type);
  return {
    player_id: player.id,
    team_id: player.team_id,
    season,
    week: snapshotWeek,
    status: state.status,
    injury_status: player.injury_status ?? null,
    practice_status: null,
    available_for_game: state.available,
    provider_id: 'espn',
    provider_updated_at: null,
    captured_at: now,
    metadata: { source: 'roster' },
  };
});
for (const batch of batches(availabilityRows)) {
  const { error } = await db
    .from('player_availability_snapshots')
    .insert(batch);
  if (error) throw error;
}
function teamRowsCount() {
  return teams.size;
}
const summary = {
  provider: 'espn',
  season,
  regularSeasonGames: events.length,
  teams: teamRowsCount(),
  offensivePlayers: playerRows.length,
  dstPlayers: dstRows.length,
  availabilityWeek: snapshotWeek,
};
console.log(JSON.stringify(summary));
return summary;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const season = Number(process.argv[2] ?? new Date().getFullYear());
  const availabilityWeek = process.argv[3]
    ? Number(process.argv[3])
    : undefined;
  const supabaseUrl =
    process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceKey)
    throw new Error(
      'Set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY',
    );
  const db = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  void syncEspnCatalog(db, season, availabilityWeek).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

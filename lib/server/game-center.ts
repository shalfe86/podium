import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  GameCenterIdentity,
  GameCenterResponse,
  GameCenterTeam,
} from '../contracts/game-center';
import type { Position, ScheduleGame } from '../domain/types';
import { normalizeEspnGameCenter } from '../providers/espn-game-center';
import {
  normalizeEspnStatus,
  parseEspnSummary,
} from '../providers/espn-parser';
import {
  readEspnGameCenterSource,
  type GameCenterSource,
  type GameCenterSourcePayload,
} from '../providers/game-center-source';

type ScheduleRow = {
  id: string;
  season: number;
  week: number;
  kickoff: string;
  status: ScheduleGame['status'];
  home_team: string;
  away_team: string;
  provider: string;
  provider_id: string | null;
};

type ArchivedSummary = {
  raw_payload: unknown;
  fetched_at: string;
};

export class GameCenterReadError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 503,
  ) {
    super(message);
    this.name = 'GameCenterReadError';
  }
}

function unavailable(
  schedule: ScheduleRow,
  home: GameCenterTeam,
  away: GameCenterTeam,
): GameCenterResponse {
  return {
    game: {
      scheduleGameId: schedule.id,
      season: schedule.season,
      week: schedule.week,
      kickoff: schedule.kickoff,
      status: schedule.status,
      home,
      away,
      homeScore: null,
      awayScore: null,
      period: null,
      clock: null,
      observedAt: null,
    },
    situation: null,
    currentDrive: null,
    drives: [],
    recentPlays: [],
    boxScore: { teams: [], players: [] },
    freshness: 'unavailable',
  };
}

async function playerMappings(db: SupabaseClient, summary: unknown) {
  let externalIds: string[] = [];
  try {
    externalIds = [
      ...new Set(
        parseEspnSummary(summary).players.map((row) => row.externalPlayerId),
      ),
    ];
  } catch {
    // Pregame summaries can legitimately have no player box score.
  }
  const ids = new Map<string, string>();
  const positions = new Map<string, Position>();
  if (!externalIds.length) return { ids, positions };
  const result = await db
    .from('provider_players')
    .select('external_id,player_id')
    .eq('provider_id', 'espn')
    .in('external_id', externalIds);
  if (result.error) return { ids, positions };
  for (const row of result.data ?? []) ids.set(row.external_id, row.player_id);
  if (!ids.size) return { ids, positions };
  const players = await db
    .from('nfl_players')
    .select('id,position')
    .in('id', [...new Set(ids.values())]);
  if (!players.error)
    for (const row of players.data ?? []) positions.set(row.id, row.position);
  return { ids, positions };
}

async function normalize(
  db: SupabaseClient,
  identity: GameCenterIdentity,
  payload: GameCenterSourcePayload,
  freshness: GameCenterResponse['freshness'],
) {
  if (identity.status === 'final') {
    const summary = payload.summary as {
      header?: { competitions?: { status?: unknown }[] };
    } | null;
    const status = summary?.header?.competitions?.[0]?.status;
    if (normalizeEspnStatus(status) !== 'final')
      throw new Error('Completed game snapshot is not final');
  }
  // Validate event and teams before loading any optional player mappings.
  normalizeEspnGameCenter({ identity, ...payload });
  const mappings = await playerMappings(db, payload.summary);
  const response = normalizeEspnGameCenter({
    identity,
    ...payload,
    playerIds: mappings.ids,
    playerPositions: mappings.positions,
  });
  return { ...response, freshness };
}

/** Auth is required by the route before passing these clients. All operations are reads. */
export async function loadGameCenter(
  userDb: SupabaseClient,
  adminDb: SupabaseClient,
  scheduleGameId: string,
  options: { source?: GameCenterSource } = {},
): Promise<GameCenterResponse> {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      scheduleGameId,
    )
  )
    throw new GameCenterReadError('Invalid game identifier', 400);
  const selected = await userDb
    .from('nfl_schedule_games')
    .select(
      'id,season,week,kickoff,status,home_team,away_team,provider,provider_id',
    )
    .eq('id', scheduleGameId)
    .maybeSingle();
  if (selected.error)
    throw new GameCenterReadError(
      'Game information is unavailable. Try again.',
      503,
    );
  if (!selected.data) throw new GameCenterReadError('Game not found', 404);
  const schedule = selected.data as ScheduleRow;
  const teamResult = await userDb
    .from('nfl_teams')
    .select('id,name,abbreviation')
    .in('id', [schedule.home_team, schedule.away_team]);
  if (teamResult.error)
    throw new GameCenterReadError(
      'Game information is unavailable. Try again.',
      503,
    );
  const teams = new Map<string, GameCenterTeam>(
    (teamResult.data ?? []).map((row) => [
      row.id,
      {
        teamId: row.id,
        name: row.name,
        abbreviation: row.abbreviation ?? row.id,
      },
    ]),
  );
  const home = teams.get(schedule.home_team) ?? {
    teamId: schedule.home_team,
    name: schedule.home_team,
    abbreviation: schedule.home_team,
  };
  const away = teams.get(schedule.away_team) ?? {
    teamId: schedule.away_team,
    name: schedule.away_team,
    abbreviation: schedule.away_team,
  };
  const fallback = unavailable(schedule, home, away);
  let externalId = schedule.provider === 'espn' ? schedule.provider_id : null;
  if (!externalId) {
    const mapping = await adminDb
      .from('provider_schedule_games')
      .select('external_id')
      .eq('provider_id', 'espn')
      .eq('schedule_game_id', scheduleGameId)
      .maybeSingle();
    if (mapping.error) return fallback;
    externalId = mapping.data?.external_id ?? null;
  }
  if (!externalId || !/^\d{1,20}$/.test(externalId)) return fallback;
  const teamMappings = await adminDb
    .from('provider_teams')
    .select('external_id,team_id')
    .eq('provider_id', 'espn')
    .in('team_id', [schedule.home_team, schedule.away_team]);
  if (teamMappings.error) return fallback;
  const externalTeams = new Map<string, string>(
    (teamMappings.data ?? []).map((row) => [row.team_id, row.external_id]),
  );
  const externalHomeTeamId = externalTeams.get(schedule.home_team);
  const externalAwayTeamId = externalTeams.get(schedule.away_team);
  if (
    !externalHomeTeamId ||
    !externalAwayTeamId ||
    externalHomeTeamId === externalAwayTeamId
  )
    return fallback;
  const identity: GameCenterIdentity = {
    scheduleGameId: schedule.id,
    season: schedule.season,
    week: schedule.week,
    kickoff: schedule.kickoff,
    status: schedule.status,
    home,
    away,
    externalId,
    externalHomeTeamId,
    externalAwayTeamId,
  };
  try {
    const payload = await (options.source ?? readEspnGameCenterSource)(
      identity,
    );
    return await normalize(adminDb, identity, payload, 'current');
  } catch {
    // Provider errors and mismatched snapshots never overwrite accepted data.
  }
  const archives = await adminDb
    .from('provider_fetches')
    .select('raw_payload,fetched_at')
    .eq('provider_id', 'espn')
    .eq('resource_type', 'game_summary')
    .eq('external_id', externalId)
    .eq('parse_status', 'parsed')
    .eq('http_status', 200)
    .order('fetched_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(5);
  if (archives.error) return fallback;
  for (const row of (archives.data ?? []) as ArchivedSummary[]) {
    if (!Number.isFinite(Date.parse(row.fetched_at))) continue;
    try {
      return await normalize(
        adminDb,
        identity,
        { summary: row.raw_payload, observedAt: row.fetched_at },
        'stored',
      );
    } catch {
      // A bad latest archive may fall back only to an earlier same-game archive.
    }
  }
  return fallback;
}

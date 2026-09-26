import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeEspnAvailability, resolveAvailability } from '@/lib/domain/availability';

type Athlete = {
  id: string;
  status?: { type?: string; name?: string };
};
type Roster = { athletes?: Array<Athlete | { items?: Athlete[] }> };
type Injury = {
  status?: string;
  date?: string;
  athlete?: { id?: string; links?: { href?: string; rel?: string[] }[] };
  type?: { description?: string };
  details?: { type?: string; location?: string; detail?: string; side?: string; returnDate?: string };
};
type InjuryReport = {
  season?: { year?: number; type?: number };
  injuries?: { id: string; injuries: Injury[] }[];
};

function athleteId(injury: Injury) {
  if (injury.athlete?.id) return injury.athlete.id;
  // This feed omits athlete.id but supplies the provider ID in its structured player link.
  const link = injury.athlete?.links?.find((item) => item.rel?.includes('playercard'));
  return link?.href?.match(/\/player\/_\/id\/(\d+)(?:\/|$)/)?.[1];
}
type PoolPlayer = {
  player_id: string;
  nfl_players: {
    provider_id: string | null;
    team_id: string;
    position: string;
  };
};

async function roster(url: string): Promise<Roster> {
  const response = await fetch(url, {
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`ESPN roster failed (${response.status})`);
  return (await response.json()) as Roster;
}

/** Refresh display-only, week-scoped statuses for players already in a published slate. */
export async function refreshSlateAvailability(
  db: SupabaseClient,
  slate: { id: string; season: number; week: number },
) {
  const players: PoolPlayer[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('weekly_player_salaries')
      .select('player_id,nfl_players(provider_id,team_id,position)')
      .eq('slate_id', slate.id)
      .range(from, from + 999);
    if (error) throw error;
    players.push(...((data ?? []) as unknown as PoolPlayer[]));
    if (!data || data.length < 1000) break;
  }
  if (!players.length) return { season: slate.season, week: slate.week, players: 0 };

  const { data: providerTeams, error: teamsError } = await db
    .from('provider_teams')
    .select('external_id,team_id')
    .eq('provider_id', 'espn');
  if (teamsError) throw teamsError;
  const teamIds = new Map(
    (providerTeams ?? []).map((team) => [team.team_id, team.external_id]),
  );
  const requiredTeams = [...new Set(players
    .filter((player) => player.nfl_players.position !== 'DST')
    .map((player) => player.nfl_players.team_id))];
  const missing = requiredTeams.filter((team) => !teamIds.has(team));
  if (missing.length) throw new Error('ESPN team mapping missing for availability refresh');

  const base = (process.env.ESPN_API_BASE ??
    'https://site.api.espn.com/apis/site/v2/sports/football/nfl').replace(/\/$/, '');
  const injuryResponse = await fetch(`${base}/injuries`, {
    cache: 'no-store', signal: AbortSignal.timeout(20_000),
  });
  if (!injuryResponse.ok) throw new Error(`ESPN injuries failed (${injuryResponse.status})`);
  const report = await injuryResponse.json() as InjuryReport;
  // Never turn a failed/malformed or different-season report into healthy snapshots.
  if (report.season?.year !== slate.season || report.season.type !== 2 || !Array.isArray(report.injuries))
    throw new Error('ESPN injury report does not match the current regular season');
  const injuries = new Map<string, Injury>();
  for (const team of report.injuries) {
    for (const injury of team.injuries) {
      const id = athleteId(injury);
      if (!id) throw new Error('ESPN injury report is missing an athlete provider ID');
      const key = `${team.id}:${id}`;
      const previous = injuries.get(key);
      if (!previous || Date.parse(injury.date ?? '') > Date.parse(previous.date ?? ''))
        injuries.set(key, injury);
    }
  }
  const rosters: { teamId: string; result: Roster }[] = [];
  for (let from = 0; from < requiredTeams.length; from += 8) {
    const batch = await Promise.all(requiredTeams.slice(from, from + 8).map(async (teamId) => {
      const externalId = teamIds.get(teamId)!;
      const path = `${base}/teams/${encodeURIComponent(externalId)}/roster`;
      let result: Roster;
      try {
        result = await roster(path);
      } catch (error) {
        if (!(error instanceof Error) || !error.message.includes('(404)')) throw error;
        const fallback = await roster(`${base}/teams/${encodeURIComponent(externalId)}?enable=roster`) as { team?: Roster };
        result = fallback.team ?? {};
      }
      return { teamId, result };
    }));
    rosters.push(...batch);
  }
  const athletes = new Map<string, Athlete>();
  for (const { teamId, result } of rosters) {
    for (const item of result.athletes ?? []) {
      const group = 'items' in item && Array.isArray(item.items) ? item.items : [item as Athlete];
      for (const athlete of group)
        if (athlete.id) athletes.set(`${teamId}:${athlete.id}`, athlete);
    }
  }

  const capturedAt = new Date().toISOString();
  const rows = players.map((player) => {
    const source = athletes.get(`${player.nfl_players.team_id}:${player.nfl_players.provider_id}`);
    const injury = injuries.get(`${teamIds.get(player.nfl_players.team_id)}:${player.nfl_players.provider_id}`);
    const rosterRaw = source?.status?.name ?? source?.status?.type ?? null;
    const injuryRaw = injury?.status ?? injury?.type?.description ?? null;
    const injuryLabel = resolveAvailability(null, injuryRaw).label;
    const gameDesignation = ['OUT', 'INACTIVE', 'DOUBTFUL', 'QUESTIONABLE', 'DAY-TO-DAY'].includes(injuryLabel);
    const rosterState = normalizeEspnAvailability(source?.status?.type ?? rosterRaw ?? undefined);
    const injuryState = normalizeEspnAvailability(injuryRaw ?? undefined);
    const state = player.nfl_players.position === 'DST'
      ? { status: 'active', available: true }
      : gameDesignation ? injuryState
      : !rosterState.available ? rosterState
      : !injuryState.available ? injuryState
      : source ? { status: 'active', available: true } : { status: 'unknown', available: true };
    return {
      player_id: player.player_id,
      team_id: player.nfl_players.team_id,
      season: slate.season,
      week: slate.week,
      status: state.status,
      injury_status: injuryLabel === 'ACTIVE' ? null : injuryRaw,
      practice_status: null,
      available_for_game: state.available,
      provider_id: 'espn',
      provider_updated_at: injury?.date && Number.isFinite(Date.parse(injury.date))
        ? new Date(injury.date).toISOString() : null,
      captured_at: capturedAt,
      metadata: {
        source: 'espn', injury_source: `${base}/injuries`,
        roster_status: rosterRaw, roster_status_type: source?.status?.type ?? null,
        injury_status_raw: injuryRaw, injury_detail: injury?.details ?? null,
        practice_squad: resolveAvailability(rosterRaw).practiceSquad,
      },
    };
  });
  for (let from = 0; from < rows.length; from += 200) {
    const { error } = await db.from('player_availability_snapshots').insert(rows.slice(from, from + 200));
    if (error) throw error;
  }
  return { season: slate.season, week: slate.week, players: rows.length };
}

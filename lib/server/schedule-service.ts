import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { eligibleGame } from '@/lib/domain/scoring';
import type { ScheduleGame } from '@/lib/domain/types';

type ScheduleRow = {
  id: string;
  season: number;
  week: number;
  season_type: ScheduleGame['seasonType'];
  provider: string;
  provider_id: string | null;
  kickoff: string;
  status: ScheduleGame['status'];
  home_team: string;
  away_team: string;
  venue: string | null;
  broadcast_info: Record<string, unknown> | null;
};

export async function loadSchedule(
  db: SupabaseClient,
  season: number,
  week?: number,
) {
  let query = db
    .from('nfl_schedule_games')
    .select(
      'id,season,week,season_type,provider,provider_id,kickoff,status,home_team,away_team,venue,broadcast_info',
    )
    .eq('season', season)
    .order('kickoff', { ascending: true });
  if (week !== undefined) query = query.eq('week', week);
  const schedule = await query;
  if (schedule.error) throw schedule.error;

  const rows = (schedule.data ?? []) as ScheduleRow[];
  const teamIds = [
    ...new Set(rows.flatMap((game) => [game.home_team, game.away_team])),
  ];
  const teams = teamIds.length
    ? await db
        .from('nfl_teams')
        .select('id,name,abbreviation')
        .in('id', teamIds)
    : { data: [], error: null };
  if (teams.error) throw teams.error;
  const teamMap = new Map(
    (teams.data ?? []).map((team) => [
      team.id,
      {
        id: team.id,
        name: team.name,
        abbreviation: team.abbreviation ?? team.id,
      },
    ]),
  );

  return {
    season,
    weeks: [...new Set(rows.map((game) => game.week))].sort((a, b) => a - b),
    games: rows.map((game) => ({
      id: game.id,
      season: game.season,
      week: game.week,
      seasonType: game.season_type,
      provider: game.provider,
      providerId: game.provider_id,
      kickoff: game.kickoff,
      status: game.status,
      homeTeam: teamMap.get(game.home_team) ?? {
        id: game.home_team,
        name: game.home_team,
        abbreviation: game.home_team,
      },
      awayTeam: teamMap.get(game.away_team) ?? {
        id: game.away_team,
        name: game.away_team,
        abbreviation: game.away_team,
      },
      venue: game.venue,
      broadcastInfo: game.broadcast_info ?? {},
      podiumEligible: eligibleGame(game.kickoff),
    })),
  };
}

import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { canonicalTeamId } from '@/lib/domain/salary';
import type { Position } from '@/lib/domain/types';
import { playerGameLogStats, type PlayerGameLogData, type PlayerGameLogRow } from '@/lib/domain/player-game-log';

type HistoryRow = {
  schedule_game_id: string;
  season: number;
  week: number;
  team_id: string;
  stats: Record<string, unknown>;
  source_row: Record<string, unknown>;
  fantasy_points: number | null;
};
type ScheduleRow = {
  id: string;
  season: number;
  week: number;
  season_type: string;
  status: string;
  kickoff: string;
  home_team: string;
  away_team: string;
};
type GameRow = {
  id: string;
  schedule_game_id: string | null;
  status: string;
  home_score: number;
  away_score: number;
};
type SlateRow = { id: string; week: number; name: string };
type SalaryRow = { slate_id: string; game_id: string; salary: number };

function played(row: HistoryRow) {
  const flag = row.stats.game_played ?? row.source_row['Game Played'];
  return flag !== false && flag !== 'false' && flag !== 0;
}

function resultFor(row: HistoryRow, schedule: ScheduleRow, game?: GameRow) {
  if (!game || game.status !== 'final')
    return { result: null, resultTone: null } as const;
  const team = canonicalTeamId(row.team_id);
  const home = canonicalTeamId(schedule.home_team);
  const away = canonicalTeamId(schedule.away_team);
  if (team !== home && team !== away)
    return { result: null, resultTone: null } as const;
  const own = team === home ? game.home_score : game.away_score;
  const opponent = team === home ? game.away_score : game.home_score;
  if (!Number.isFinite(own) || !Number.isFinite(opponent))
    return { result: null, resultTone: null } as const;
  const resultTone = own > opponent ? 'win' : own < opponent ? 'loss' : 'tie';
  const prefix = resultTone === 'win' ? 'W' : resultTone === 'loss' ? 'L' : 'T';
  return { result: `${prefix} ${own}–${opponent}`, resultTone } as const;
}

/** One selected player's completed regular-season rows, with optional stored salary/result. */
export async function loadPlayerGameLog(
  db: SupabaseClient,
  playerId: string,
  season: number,
): Promise<PlayerGameLogData> {
  const playerResult = await db.from('nfl_players')
    .select('id,position,team_id').eq('id', playerId).maybeSingle();
  if (playerResult.error) throw playerResult.error;
  if (!playerResult.data) throw new Error('Player not found');
  const player = playerResult.data as { id: string; position: Position; team_id: string };
  const historyQuery = player.position === 'DST'
    ? db.from('historical_team_game_stats').select('schedule_game_id,season,week,team_id,stats,source_row,fantasy_points')
      .eq('team_id', player.team_id).eq('season', season).order('week', { ascending: false })
    : db.from('historical_player_game_stats').select('schedule_game_id,season,week,team_id,stats,source_row,fantasy_points')
      .eq('player_id', playerId).eq('season', season).order('week', { ascending: false });
  const [historyResult, slatesResult] = await Promise.all([
    historyQuery,
    db.from('slates').select('id,week,name').eq('season', season),
  ]);
  if (historyResult.error) throw historyResult.error;
  if (slatesResult.error) throw slatesResult.error;
  const history = (historyResult.data ?? []) as HistoryRow[];
  if (!history.length) return { rows: [], seasonFantasyPoints: null };
  const scheduleIds = [...new Set(history.map((row) => row.schedule_game_id))];
  const slates = (slatesResult.data ?? []) as SlateRow[];
  const [scheduleResult, gamesResult, salariesResult] = await Promise.all([
    db.from('nfl_schedule_games')
      .select('id,season,week,season_type,status,kickoff,home_team,away_team')
      .in('id', scheduleIds),
    db.from('games').select('id,schedule_game_id,status,home_score,away_score')
      .in('schedule_game_id', scheduleIds),
    slates.length
      ? db.from('weekly_player_salaries').select('slate_id,game_id,salary')
        .eq('player_id', playerId).in('slate_id', slates.map((slate) => slate.id))
      : Promise.resolve({ data: [] as SalaryRow[], error: null }),
  ]);
  if (scheduleResult.error) throw scheduleResult.error;
  if (gamesResult.error) throw gamesResult.error;
  if (salariesResult.error) throw salariesResult.error;

  const schedules = new Map(((scheduleResult.data ?? []) as ScheduleRow[])
    .map((schedule) => [schedule.id, schedule]));
  const games = (gamesResult.data ?? []) as GameRow[];
  const gameById = new Map(games.map((game) => [game.id, game]));
  const finalGameBySchedule = new Map<string, GameRow>();
  for (const game of games.sort((left, right) => left.id.localeCompare(right.id)))
    if (game.schedule_game_id && game.status === 'final' &&
      !finalGameBySchedule.has(game.schedule_game_id))
      finalGameBySchedule.set(game.schedule_game_id, game);
  const slateById = new Map(slates.map((slate) => [slate.id, slate]));
  const salaryBySchedule = new Map<string, number>();
  for (const salary of ((salariesResult.data ?? []) as SalaryRow[])
    .sort((left, right) => {
      const leftSlate = slateById.get(left.slate_id);
      const rightSlate = slateById.get(right.slate_id);
      return Number(rightSlate?.name === 'Sunday afternoon') -
        Number(leftSlate?.name === 'Sunday afternoon') ||
        left.slate_id.localeCompare(right.slate_id);
    })) {
    const game = gameById.get(salary.game_id);
    const schedule = game?.schedule_game_id ? schedules.get(game.schedule_game_id) : null;
    if (schedule && slateById.get(salary.slate_id)?.week === schedule.week &&
      !salaryBySchedule.has(schedule.id))
      salaryBySchedule.set(schedule.id, salary.salary);
  }

  const rows: PlayerGameLogRow[] = [];
  for (const row of history) {
    const schedule = schedules.get(row.schedule_game_id);
    if (!schedule || schedule.season !== season || schedule.week !== row.week ||
      schedule.season_type !== 'regular' || schedule.status !== 'final' ||
      !played(row) || row.fantasy_points === null ||
      !Number.isFinite(Number(row.fantasy_points))) continue;
    const result = resultFor(row, schedule, finalGameBySchedule.get(schedule.id));
    rows.push({
      gameId: schedule.id,
      week: row.week,
      fantasyPoints: Number(row.fantasy_points),
      salary: salaryBySchedule.get(schedule.id) ?? null,
      matchup: `${schedule.away_team} @ ${schedule.home_team}`,
      ...result,
      stats: playerGameLogStats(row.stats ?? {}),
    });
  }
  rows.sort((left, right) => right.week - left.week ||
    left.gameId.localeCompare(right.gameId));
  return {
    rows,
    seasonFantasyPoints: rows.length
      ? rows.reduce((sum, row) => sum + row.fantasyPoints, 0) : null,
  };
}

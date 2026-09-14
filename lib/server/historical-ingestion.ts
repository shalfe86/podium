import 'server-only';
import { fantasyScore } from '@/lib/domain/scoring';
import { ESPN_PARSER_VERSION } from '@/lib/providers/espn-parser';
import { EspnProvider } from '@/lib/providers/espn-provider';
import { createEspnHistoricalStore } from '@/lib/providers/espn-store';
import { adminClient } from '@/lib/supabase/server';

type ScheduleGame = {
  id: string;
  season: number;
  week: number;
  kickoff: string;
  home_team: string;
  away_team: string;
};

function throwIf(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

function opponent(game: ScheduleGame, teamId: string) {
  if (teamId === game.home_team) return game.away_team;
  if (teamId === game.away_team) return game.home_team;
  return null;
}

export async function ingestCurrentNflWeekHistory(now = new Date()) {
  const db = adminClient();
  const windowStart = new Date(now.getTime() - 8 * 86_400_000).toISOString();
  const windowEnd = new Date(now.getTime() + 86_400_000).toISOString();
  const { data: current, error: currentError } = await db
    .from('nfl_schedule_games')
    .select('season,week,kickoff')
    .eq('season_type', 'regular')
    .gte('kickoff', windowStart)
    .lte('kickoff', windowEnd)
    .order('kickoff', { ascending: false })
    .limit(1)
    .maybeSingle();
  throwIf(currentError);
  if (!current)
    return {
      season: null,
      week: null,
      gamesScanned: 0,
      gamesFinal: 0,
      playerRows: 0,
      teamRows: 0,
      failedGames: 0,
    };

  const { data: schedule, error: scheduleError } = await db
    .from('nfl_schedule_games')
    .select('id,season,week,kickoff,home_team,away_team')
    .eq('season_type', 'regular')
    .eq('season', current.season)
    .eq('week', current.week)
    .order('kickoff');
  throwIf(scheduleError);
  const games = (schedule ?? []) as ScheduleGame[];
  const scheduleById = new Map(games.map((game) => [game.id, game]));
  const provider = new EspnProvider(createEspnHistoricalStore(db));
  const result = await provider.statisticsForSync(
    games.map((game) => game.id),
    { includeFinal: true },
  );
  const finalGameIds = new Set(
    result.games
      .filter((game) => game.status === 'final')
      .map((game) => game.id),
  );
  const finalStats = result.players.filter((row) =>
    finalGameIds.has(row.gameId),
  );

  const playerIds = [...new Set(finalStats.map((row) => row.playerId))];
  const { data: players, error: playersError } = playerIds.length
    ? await db
        .from('nfl_players')
        .select('id,position,team_id')
        .in('id', playerIds)
    : { data: [], error: null };
  throwIf(playersError);
  const playersById = new Map(
    (players ?? []).map((player) => [player.id, player]),
  );
  const sourceRow = {
    source: 'espn_game_summary',
    parser_version: ESPN_PARSER_VERSION,
  };
  const playerRows = [];
  const teamRows = [];

  for (const update of finalStats) {
    const game = scheduleById.get(update.gameId);
    const player = playersById.get(update.playerId);
    if (!game || !player) continue;
    const opponentTeamId = opponent(game, player.team_id);
    if (!opponentTeamId) continue;
    const common = {
      schedule_game_id: game.id,
      team_id: player.team_id,
      opponent_team_id: opponentTeamId,
      season: game.season,
      week: game.week,
      stats: update.stats,
      fantasy_points: fantasyScore(update.stats, player.position === 'DST'),
      provider_id: 'espn',
      provider_updated_at: update.updatedAt,
      source_row: sourceRow,
    };
    if (player.position === 'DST') teamRows.push(common);
    else playerRows.push({ ...common, player_id: player.id });
  }

  for (let index = 0; index < playerRows.length; index += 500) {
    const { error } = await db
      .from('historical_player_game_stats')
      .upsert(playerRows.slice(index, index + 500), {
        onConflict: 'schedule_game_id,player_id',
      });
    throwIf(error);
  }
  for (let index = 0; index < teamRows.length; index += 100) {
    const { error } = await db
      .from('historical_team_game_stats')
      .upsert(teamRows.slice(index, index + 100), {
        onConflict: 'schedule_game_id,team_id',
      });
    throwIf(error);
  }
  if (finalGameIds.size) {
    const { error } = await db
      .from('nfl_schedule_games')
      .update({ status: 'final', last_synced_at: now.toISOString() })
      .in('id', [...finalGameIds]);
    throwIf(error);
  }

  return {
    season: current.season,
    week: current.week,
    gamesScanned: games.length,
    gamesFinal: finalGameIds.size,
    playerRows: playerRows.length,
    teamRows: teamRows.length,
    failedGames:
      'failedGameIds' in result ? result.failedGameIds.length : 0,
  };
}

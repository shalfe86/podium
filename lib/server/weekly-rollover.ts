import 'server-only';
import { adminClient } from '@/lib/supabase/server';
import type { ingestCurrentNflWeekHistory } from './historical-ingestion';
import { publishCurrentSalarySlate } from '@/scripts/publish-salaries';
import { syncEspnCatalog } from '@/scripts/sync-espn-catalog';

type HistoricalSweep = Awaited<
  ReturnType<typeof ingestCurrentNflWeekHistory>
>;

function throwIf(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

export async function rolloverAfterHistoricalSweep(sweep: HistoricalSweep) {
  if (sweep.season === null || sweep.week === null)
    return { status: 'no_current_week' as const };
  if (
    sweep.gamesScanned === 0 ||
    sweep.gamesFinal !== sweep.gamesScanned ||
    sweep.failedGames > 0
  )
    return {
      status: 'waiting_for_final_games' as const,
      season: sweep.season,
      week: sweep.week,
      gamesScanned: sweep.gamesScanned,
      gamesFinal: sweep.gamesFinal,
      failedGames: sweep.failedGames,
    };

  const db = adminClient();
  const { data: nextGame, error: nextGameError } = await db
    .from('nfl_schedule_games')
    .select('season,week,kickoff')
    .eq('season_type', 'regular')
    .eq('season', sweep.season)
    .gt('week', sweep.week)
    .order('week', { ascending: true })
    .order('kickoff', { ascending: true })
    .limit(1)
    .maybeSingle();
  throwIf(nextGameError);
  if (!nextGame)
    return {
      status: 'no_next_regular_season_week' as const,
      season: sweep.season,
      week: sweep.week,
    };

  const { data: existing, error: existingError } = await db
    .from('slates')
    .select('id')
    .eq('season', nextGame.season)
    .eq('week', nextGame.week)
    .limit(1);
  throwIf(existingError);
  if (existing?.[0]) {
    const refresh = await publishCurrentSalarySlate(
      db,
      nextGame.season,
      nextGame.week,
      true,
      true,
    );
    return {
      status: 'already_published' as const,
      season: nextGame.season,
      week: nextGame.week,
      slateId: existing[0].id,
      players: refresh.players,
    };
  }

  const catalog = await syncEspnCatalog(
    db,
    nextGame.season,
    nextGame.week,
  );
  const { data: refreshedExisting, error: refreshedExistingError } = await db
    .from('slates')
    .select('id')
    .eq('season', nextGame.season)
    .eq('week', nextGame.week)
    .limit(1);
  throwIf(refreshedExistingError);
  if (refreshedExisting?.[0]) {
    const refresh = await publishCurrentSalarySlate(
      db,
      nextGame.season,
      nextGame.week,
      true,
      true,
    );
    return {
      status: 'already_published' as const,
      season: nextGame.season,
      week: nextGame.week,
      slateId: refreshedExisting[0].id,
      catalog,
      players: refresh.players,
    };
  }

  const publication = await publishCurrentSalarySlate(
    db,
    nextGame.season,
    nextGame.week,
    true,
  );
  return {
    status: 'published' as const,
    season: nextGame.season,
    week: nextGame.week,
    slateId: publication.slateId,
    players: publication.players,
    catalog,
  };
}

import { eligibleGame } from "../../../lib/domain/scoring.ts";

export async function loadCloudflareSchedule(db, params) {
  const season = Number(params.get("season") ?? new Date().getFullYear());
  const weekParam = params.get("week");
  const week = weekParam ? Number(weekParam) : null;
  if (!Number.isInteger(season) || season < 2000 || season > 2100 ||
      (week !== null && (!Number.isInteger(week) || week < 1 || week > 22))) {
    return Response.json({ error: "Invalid NFL season or week." }, { status: 400 });
  }
  const rows = (await db.prepare(`SELECT s.*,
      h.name AS home_name,h.abbreviation AS home_abbreviation,
      a.name AS away_name,a.abbreviation AS away_abbreviation,
      COALESCE((SELECT g.status FROM games g WHERE g.schedule_game_id=s.id
        AND g.status<>'upcoming' ORDER BY g.id LIMIT 1),s.status) AS live_status
    FROM nfl_schedule_games s JOIN nfl_teams h ON h.id=s.home_team
    JOIN nfl_teams a ON a.id=s.away_team
    WHERE s.season=? AND (? IS NULL OR s.week=?) ORDER BY julianday(s.kickoff),s.id`)
    .bind(season, week, week).all()).results;
  return Response.json({ season,
    weeks: [...new Set(rows.map((row) => row.week))].sort((a,b) => a-b),
    games: rows.map((row) => ({
      id: row.id, season: row.season, week: row.week, seasonType: row.season_type,
      provider: row.provider, providerId: row.provider_id, kickoff: row.kickoff,
      status: row.status === "final" ? "final" : row.live_status,
      homeTeam: { id: row.home_team, name: row.home_name, abbreviation: row.home_abbreviation ?? row.home_team },
      awayTeam: { id: row.away_team, name: row.away_name, abbreviation: row.away_abbreviation ?? row.away_team },
      venue: row.venue, broadcastInfo: JSON.parse(row.broadcast_info ?? "{}"),
      podiumEligible: eligibleGame(row.kickoff),
    })),
  }, { headers: { "Cache-Control": "no-store" } });
}

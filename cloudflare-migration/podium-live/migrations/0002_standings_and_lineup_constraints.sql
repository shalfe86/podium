CREATE UNIQUE INDEX IF NOT EXISTS idx_lineups_user_league_slate
  ON lineups(user_id,league_id,slate_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_lineup_players_unique_player
  ON lineup_players(lineup_id,player_id);
CREATE INDEX IF NOT EXISTS idx_weekly_results_slate
  ON weekly_results(slate_id,league_id,finish,user_id);
CREATE VIEW IF NOT EXISTS season_standings AS
SELECT r.league_id,
       s.season,
       r.user_id,
       CAST(SUM(r.league_points) AS INTEGER) AS league_points,
       CAST(COUNT(*) AS INTEGER) AS weeks_participated,
       CAST(SUM(CASE WHEN r.finish=1 THEN 1 ELSE 0 END) AS INTEGER) AS wins,
       CAST(SUM(CASE WHEN r.league_points>0 THEN 1 ELSE 0 END) AS INTEGER) AS scoring_finishes,
       SUM(r.fantasy_score) AS total_fantasy_points,
       ROUND(AVG(r.fantasy_score),2) AS average_fantasy_score,
       MAX(r.fantasy_score) AS highest_weekly_score,
       ROUND(AVG(r.finish),2) AS average_finish,
       MIN(r.finish) AS best_finish
FROM weekly_results r
JOIN slates s ON s.id=r.slate_id
WHERE r.provisional=0
GROUP BY r.league_id,s.season,r.user_id;
INSERT OR IGNORE INTO podium_schema_migrations(version)
VALUES ('0002_standings_and_lineup_constraints');

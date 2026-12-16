CREATE TABLE IF NOT EXISTS championship_sprint_results (
  league_id TEXT NOT NULL,
  slate_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
  PRIMARY KEY (league_id, slate_id),
  FOREIGN KEY (league_id, slate_id) REFERENCES weekly_point_distributions (league_id, slate_id)
);

INSERT OR IGNORE INTO podium_schema_migrations(version) VALUES ('0008_championship_sprint');

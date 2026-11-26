CREATE TABLE IF NOT EXISTS podium_migration_runs(
  run_id TEXT PRIMARY KEY,
  source_project_id TEXT NOT NULL,
  source_snapshot_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('running','validated','failed')),
  started_at TEXT NOT NULL,
  finished_at TEXT,
  report_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS podium_migration_checkpoints(
  run_id TEXT NOT NULL REFERENCES podium_migration_runs(run_id) ON DELETE CASCADE,
  table_name TEXT NOT NULL,
  last_key_json TEXT,
  source_rows INTEGER NOT NULL DEFAULT 0,
  upserted_rows INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY(run_id,table_name)
);
CREATE INDEX IF NOT EXISTS idx_podium_migration_runs_snapshot
  ON podium_migration_runs(source_snapshot_at,status);
INSERT OR IGNORE INTO podium_schema_migrations(version)
VALUES ('0003_migration_checkpoints');

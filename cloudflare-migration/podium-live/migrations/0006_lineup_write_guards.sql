CREATE TABLE podium_lineup_write_guards (
  id TEXT NOT NULL PRIMARY KEY,
  allowed INTEGER NOT NULL CONSTRAINT podium_lineup_write_allowed CHECK (allowed = 1)
);

INSERT INTO podium_schema_migrations(version) VALUES ('0006_lineup_write_guards');

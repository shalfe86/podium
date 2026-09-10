# Podium research and model input dictionary

Implementation contract: `podium-research-history-v1`. This describes the existing workbook import profile, not a general NFL data importer.

## Source and provenance

`Podium_2026_NFL_Fantasy_Data_Updated.xlsx` is preserved unchanged. Contrary to the initial audit assumption, its historical and provider data were already imported into the configured Podium database. Do not reimport those populated rows. New imports are only for reviewed missing history.

`scripts/read-research-workbook.py` reads ZIP/XML using the Python standard library. It preserves worksheet names, row numbers, cell addresses, typed/cached cell values, formula text/attributes, cell errors, date system and workbook SHA-256. It does not execute Excel formulas. `normalizeResearchWorkbook` rejects formula/error cells used as numeric inputs rather than trusting cached calculations.

The manifest stores provider, source URL, actual retrieval time, a hash of the raw workbook representation plus reviewed mappings, contract version and scoring limitations. Retrieval time is not a historical pregame availability timestamp. All source rows remain auditable in normalized output and imported `source_row` JSON.

## Source grain and field mapping

| Source | Grain / source field | Normalized meaning |
| --- | --- | --- |
| QB/RB/WR/TE tabs | Player, 2025 Team, Position, Week, Opponent | One 2025 regular-season player/game; historical identity, not current roster identity |
| Offense tabs | Game Played | Only explicit true/1 rows enter history; missing/false is never a zero-point appearance |
| Offense tabs | DK Fantasy Points | Source-reported weekly label, kept raw for evaluation; not recomputed as complete Podium scoring |
| Offense tabs | Passing Yards, Passing TD, Interceptions | `passing_yards`, `passing_td`, `interceptions` |
| Offense tabs | Rushing Attempts, Rushing Yards, Rushing TD | `rushing_attempts`, `rushing_yards`, `rushing_td` |
| Offense tabs | Targets, Receptions, Receiving Yards, Receiving TD | `targets`, `receptions`, `receiving_yards`, `receiving_td` |
| Offense tabs | Fumbles Lost, Snap Count | `fumbles_lost`, `snap_count`; absent remains null |
| DST tab | Defense, Week, Opponent | One 2025 regular-season team/game, joined to a canonical DST player only in the model adapter |
| DST tab | DK DST Fantasy Points | Partial source label, never treated as a complete DST target |
| DST tab | Points Allowed, Sacks, Interceptions, Fumble Recoveries | `points_allowed`, `sacks`, `defensive_interceptions`, `fumble_recoveries` |
| DST tab | Defensive TD, Safeties, Kick/Punt Return TD | `defensive_td`, `safeties`, `return_td` |
| 2025 Schedule | Week, Away Team, Home Team, Game Identifier | Season/week/team pair; verified canonical game UUID and actual kickoff must be supplied separately |
| Appended 2026 projection sections, summary/no-week rows | Source 1 / 2026 Projection headers | Audit-only; never append to 2025 weekly history or use as 2025 pregame features |

Passing attempts, team snap counts and blocked kicks are unavailable in this profile and remain null. `DK Bonuses` and `Active/Injury Status` are retained as source context, not retrospectively asserted as dated pregame information. This profile accepts only 2025 regular-season weeks 1–18; another season needs a separately reviewed profile.

## Identity and missingness

- Source player keys encode name, historical position and 2025 team. They are labels, not proof of canonical identity. A reviewed mapping with UUID and review note is required; there is no fuzzy-name auto-merge.
- Source game keys encode season, regular-season type, week and sorted team pair. A reviewed mapping must match canonical season/week/opponents and include a verified kickoff.
- Team aliases are explicit in research mappings. The existing application adapter normalizes WSH to WAS when resolving current ESPN schedule membership.
- Null, blank, `n/a`, `na`, `null`, `none`, hyphen and em dash are missing. Numeric zero remains zero. Booleans, nonfinite values, malformed numbers and duplicate identities are rejected.
- Negative yardage is allowed; counting statistics must be nonnegative integers, except defensive sacks may be fractional.
- Row exclusions require a stored reason. Duplicate player/game or conflicting team/week rows block publication.

## Existing hosted-history limitations

The read-only inventory found 5,380 offensive and 544 team-game historical rows. Many imported kickoff instants repeat across different weeks; the model adapter marks 3,117 affected rows `kickoffVerified=false` and excludes them from chronological features and labels. Simultaneous games within the same week are not excluded merely for sharing a kickoff.

Offense labels lack reliable fumbles lost; DST labels omit scoring components such as points allowed. Model history records `missing_fumbles_lost` or `partial_dst` rather than silently filling absent components with zero. Partial DST labels are excluded from model scoring and validation.

The imported historical rows were retrieved in September 2026. The historical backtest can only reconstruct event-time availability as an explicitly retrospective assumption. Current 2026 provider projections cannot be used as 2025 forecasts. Current roster position/team and end-of-season summaries must not leak into earlier weeks.

## Database boundary

`import_research_history(manifest, player_rows, team_rows)` is service-role-only and transactional. It verifies canonical game/season/week/team identity, preserves existing history, rejects conflicting prior provider or stat rows, and treats identical prior import rows idempotently. It never performs fallback upserts over stronger sources. See migration `20260908001349_research_history_import.sql` and `tests/model-database.test.ts`.

The default CLI modes are offline dry-run/validate. Only explicit `--publish` initializes a server database client, and unresolved mappings or invalid rows fail before that happens. Normalized report and mapping-template files use exclusive creation to avoid overwriting prior reviews.

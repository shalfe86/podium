# Podium target architecture

## Architectural goal

Evolve the existing application without replacing its proven contest-integrity path. Supabase remains the system of record, Next.js remains the web/API layer, the provider boundary remains replaceable, and the transactional lineup/lock/result RPCs remain authoritative. The overhaul adds reproducible projection and salary pipelines, stronger operations, smaller frontend boundaries, and a genuinely mobile-first lineup experience.

## Non-negotiable behavior

- Existing Supabase Auth users, profiles, league IDs, memberships, invites, slates, games, lineups, results, corrections, and historical rows remain valid.
- Existing users can sign up, sign in, recover passwords, update profiles, create/join leagues, and sign out.
- One lineup per user/league/slate remains editable until the database clock reaches `slates.lock_at`.
- Roster remains QB, RB, RB, WR, WR, WR, TE, FLEX, DST with nine unique players and a $50,000 cap.
- Published salary snapshots and lineup `salary_snapshot` values never change retroactively.
- Participant count and league-point settings remain frozen at lock. Later membership/settings changes cannot rewrite prior contests.
- Classic PPR scoring, bonuses, DST tiers, deterministic tie policy, provisional results, finalization, revisions, and commissioner adjustments remain unchanged unless a separately approved scoring migration/version is created.
- Browsers never call ESPN or hold service-role/provider/cron secrets.
- Raw provider fetches, historical game rows, model outputs, and final contest rows remain separately auditable.
- Supabase Cron, Vercel deployment, Realtime updates, and the explicit offline screen remain supported.
- `/demo` stays isolated from Supabase and must visibly identify illustrative data.

Intentional changes: projection generation becomes an explicit versioned application pipeline; salary generation consumes that projection; the mobile navigation and lineup/player browser change interaction structure; API payloads become explicit DTOs; sync observability and reconciliation become first-class operator workflows.

## Target data flow

```mermaid
flowchart LR
  Sources[ESPN + approved research imports] --> Raw[provider_fetches / import staging]
  Raw --> Canonical[canonical teams, players, schedule, historical stats]
  Canonical --> Features[projection feature builder]
  Features --> Run[projection_runs]
  Run --> Projections[player_projections: podium weekly model]
  Projections --> Salary[versioned salary engine]
  Salary --> Snapshot[weekly_player_salaries + slate_players]
  Snapshot --> Builder[mobile/desktop lineup builder]
  Builder --> Submit[submit_lineup RPC]
  ESPN[ESPN live summaries] --> Live[preparePlayerChanges + ingest_stats]
  Live --> Results[calculateContest + persist_results]
  Results --> UI[Realtime + compact contest APIs]
```

## Module responsibilities

### Domain modules

- `lib/domain/scoring.ts`: unchanged scoring and roster invariants.
- `lib/domain/projection.ts`: pure feature transformations and projection formula. No database or network access.
- `lib/domain/salary.ts`: versioned pricing formula, smoothing, bounds, and diagnostics. No database access.
- `lib/domain/types.ts`: user-facing domain types only; provider/import feature types move to focused modules.

### Server/model modules

- `lib/server/projection-service.ts`: loads as-of data, builds features without future leakage, persists a model run and rows.
- `lib/server/salary-service.ts`: loads one published projection run and previous salary snapshots, prices the eligible slate, runs feasibility/distribution gates, and prepares publication input.
- `lib/server/contest-service.ts`: remains the result calculator; optimize lookups but do not merge it with projection/pricing concerns.
- `lib/server/live-state.ts`: remains the live cumulative-stat diff/scoring boundary.
- `lib/providers/*`: remains provider normalization and raw-fetch audit. Extend normalized feature ingestion only when a source field is verified.
- `scripts/import-research-data.ts`: one-time/operator-only conversion of approved workbook rows into canonical historical/projection rows. The workbook is never a runtime production dependency.
- `scripts/generate-projections.ts`: dry run by default; explicit publish flag.
- `scripts/publish-salaries.ts`: consumes one projection run; preserves dry-run-first operation.
- `scripts/reconcile-slate.ts`: explicit operator recovery for delayed/final corrections outside normal cron limits.

### Frontend modules

- `components/league/league-shell.tsx`: shared connected league navigation/header/status.
- `components/lineup/lineup-builder.tsx`: orchestration only.
- `components/lineup/player-browser.tsx`: search, position/team filters, sorting, player cards/rows.
- `components/lineup/lineup-summary.tsx`: roster, salary remaining/used, validation, submit state.
- `components/league/leaderboard.tsx`, `standings.tsx`, `history.tsx`, `members.tsx`, `settings.tsx`: focused views.
- `components/mobile/mobile-nav.tsx`: four destinations (`Game day`, `Lineup`, `Standings`, `More`) with safe-area padding. History, members, settings, profile, and sign out move into `More`.
- `components/podium.tsx`: reduced to demo data orchestration and shared view composition, or retained as a thin compatibility wrapper during migration.
- `components/connected-league.tsx`: reduced to connected data orchestration and shared view composition.

Do not force demo and production into one state store. Share presentational components, domain validation, DTOs, and selectors while keeping their persistence adapters separate.

## Database responsibilities

Keep existing contest tables and RPCs. Add only model lineage and measured performance support:

- `projection_runs`: one immutable model execution with season, week, version, source cutoff, parameter snapshot, input hash, status, diagnostics, and timestamps.
- `player_projections`: add nullable `projection_run_id`, `model_version`, and `confidence`; existing provider rows remain valid.
- `weekly_player_salaries`: add nullable `projection_id` so every v2 salary can resolve to the exact weekly forecast; existing rows remain valid.
- Add an index on `lineup_players(player_id,lineup_id)` only after an `EXPLAIN` confirms the cron affected-league query benefits.
- Add a small `updated_at` trigger for `nfl_schedule_games` or make every schedule upsert explicitly set it. Prefer the trigger because multiple writers exist.
- Use existing `historical_player_game_stats` to derive defense-versus-position by joining `nfl_players.position`; do not add an aggregate DvP table until measured query/runtime cost justifies it.
- Populate the existing `provider_sync_attempts` table from live sync rather than inventing a second operations table.

New objects must be additive and nullable first. No migration rewrites historical projections, salaries, lineups, or results.

## Projection architecture

Projection runs are as-of snapshots. A run may read only records whose source/game timestamp precedes `source_cutoff`. It combines external consensus, current/prior performance, restrained recent and opportunity trends, opponent defense-versus-position, and availability. Every output stores model version, confidence, input summary, component multipliers, and fallback reason in `player_projections`/metadata. Backtests use rolling origin and the same feature builder.

The first model intentionally does not use passing attempts, red-zone usage, weather, betting totals, or team snap share because the current database/import source does not reliably provide them. These can be added only through a new model version after coverage and backtest value are proven.

## Salary architecture

Salary v2 uses the published Podium weekly projection, a nonlinear within-position percentile curve, unchanged position salary bands, previous-week smoothing, and a bounded slate-wide calibration. It cannot alter a published slate. Every row stores the projection FK, raw/smoothed/final values, anchors, scale, prior salary, availability, and model version in `pricing_detail`.

Publication remains dry-run-first and fails when coverage, roster feasibility, source lineage, or distribution gates fail. An operator may rerun before publication with a new model run; overrides must be explicit, reasoned, and stored in audit metadata rather than hand-editing salary rows.

## Frontend architecture

The mobile layout owns the information hierarchy instead of compressing the desktop table. At 320–430px, lineup salary/status stays visible, player rows become cards with a 44px add/remove control, filters are horizontally compact but not below 44px, and secondary detail opens in a bottom sheet. Tables become ranked cards or responsive rows on mobile; desktop retains efficient tabular views. Tablet uses the mobile interaction model until there is enough width for a two-column builder.

Data fetching remains simple: one league summary request and one contest request, with explicit DTOs and selective refresh. Realtime invalidates the affected contest data; a fallback timer remains, but duplicate concurrent reloads are deduplicated. Loading, stale/reconnecting, empty, locked, provider-delayed, and error states are distinct.

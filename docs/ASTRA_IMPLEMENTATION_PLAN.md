# Astra implementation plan

## Execution rules

- Preserve the non-negotiable behavior in `docs/PODIUM_TARGET_ARCHITECTURE.md` and run `docs/PODIUM_REGRESSION_CHECKLIST.md` after every phase.
- Default to additive migrations and dual-run/dry-run model changes. Never mutate a published slate or historical result to make a test pass.
- Read the installed Next 16 guide under `node_modules/next/dist/docs/` before changing routing, proxy, caching, or server/client boundaries.
- Record baseline query plans, payloads, screenshots, and model metrics before optimization so acceptance criteria are measurable.
- Labels below control concurrency: `MUST BE SEQUENTIAL`, `CAN BE PARALLEL`, and `OPTIONAL`.

## Phase 0 — Safety and baseline

### Task 0.1 — Reproducible baseline and production inventory

**Order:** MUST BE SEQUENTIAL. All later work depends on a trusted baseline.

**Objective:** Capture the current repository, schema, hosted configuration, data counts, tests, and visible behavior before any implementation.

**Why this change is needed:** The local canonical schema is tested, but hosted Auth/Storage/Realtime/cron state and migration parity are not proven.

**Exact files/components/functions likely involved:** `package.json`; `README.md`; `supabase/schema.sql`; `supabase/migrations/*`; `supabase/cron.sql`; `tests/*`; `scripts/smoke.mjs`; `proxy.ts`; `app/auth/*`; `app/api/cron/sync/route.ts`.

**Database objects involved:** Every existing table/view/function/policy; especially migration history, `slates`, `weekly_player_salaries`, `lineups`, `weekly_results`, `scoring_audit`, and Realtime publication.

**Dependencies:** Access to a staging copy or schema dump. Do not require production writes.

**Implementation instructions:** Create a feature branch/checkpoint. Export schema and row-count/checksum summaries without secrets. Compare hosted objects with migrations and `schema.sql`. Run 50 existing tests, typecheck, lint, both builds sequentially, and baseline browser captures at 320/375/390/430/768/1280. Record current contest API payload size/request count. Confirm which workbook data has already been imported, if any.

**Existing behavior to preserve:** Entire current production and demo behavior.

**Potential risks:** Accidental production mutation or secret disclosure. Use read-only queries and redact configuration values.

**Tests required:** Existing suite; schema diff; RLS smoke; auth/league/lineup smoke; browser overflow/touch baseline.

**Acceptance criteria:** Hosted/local differences are documented; backup/restore point exists; baseline results and known lint failures are recorded; no source or production data changed.

### Task 0.2 — Approved research-data inventory and canonical mapping

**Order:** CAN BE PARALLEL with hosted baseline collection, but must finish before Phase 1 import and Phase 2 modeling.

**Objective:** Turn the workbook into an explicit source contract without importing it yet.

**Why this change is needed:** The workbook contains valuable usage and DvP data but is untracked, not canonical-ID mapped, and has known gaps.

**Exact files/components/functions likely involved:** `Podium_2026_NFL_Fantasy_Data_Updated.xlsx`; new `docs/PODIUM_DATA_DICTIONARY.md` if useful; future `scripts/import-research-data.ts`; `lib/domain/types.ts` only for reference.

**Database objects involved:** `nfl_players`, `nfl_teams`, `nfl_schedule_games`, `historical_player_game_stats`, `historical_team_game_stats`, `player_projections`, provider mapping tables.

**Dependencies:** Task 0.1 identity inventory.

**Implementation instructions:** Document each sheet/column, type, units, season/week meaning, source, missing-value semantics, and known limitations. Define deterministic mapping by provider ID first; normalized name/team is review-only fallback. Quantify unmapped/duplicate players, missing games, fumbles-lost gap, and partial DST coverage. Do not accept name-only mappings silently.

**Existing behavior to preserve:** Workbook remains an offline source artifact; application runtime does not depend on it.

**Potential risks:** Incorrect player identity, treating blanks as zero, leakage of 2026 projection rows into 2025 actuals.

**Tests required:** Schema/type validation; row counts by sheet/position/week; duplicate keys; representative mapping fixtures; source-cutoff checks.

**Acceptance criteria:** Every importable row has a canonical mapping or explicit unresolved reason; missing fields are classified; no database write occurs.

## Phase 1 — Database integrity and ingestion foundation

### Task 1.1 — Add model lineage with an additive migration

**Order:** MUST BE SEQUENTIAL after Phase 0 and before projection/salary persistence.

**Objective:** Add immutable projection-run lineage and salary-to-projection linkage.

**Why this change is needed:** Current projection rows lack a run-level parameter/input snapshot, and salaries cannot point to the exact forecast that produced them.

**Exact files/components/functions likely involved:** new `supabase/migrations/<timestamp>_projection_run_lineage.sql`; `supabase/schema.sql`; `tests/database.test.ts`; generated database types if later introduced.

**Database objects involved:** new `projection_runs`; altered `player_projections`; altered `weekly_player_salaries`; provider row for `podium-model`.

**Dependencies:** Hosted schema parity from Task 0.1.

**Implementation instructions:** Add `projection_runs` as specified in target architecture. Add nullable `projection_run_id`, `model_version`, and bounded `confidence` to `player_projections`; add nullable `projection_id` FK to `weekly_player_salaries`. Add indexes for run/week lookup. Make run mutation service-role-only; preserve authenticated read of projection outputs. Keep every new column nullable for old rows and do not backfill invented lineage.

**Existing behavior to preserve:** All old projection/salary rows remain readable; existing publisher and contest APIs work before v2 is enabled.

**Potential risks:** FK type mismatch, RLS lockout, canonical schema/migration drift.

**Tests required:** Empty/current-data migration; rollback rehearsal on staging; old-row reads; RLS; invalid confidence/FK rejection; schema reset from migrations and canonical schema.

**Acceptance criteria:** Migration is additive, reversible by forward fix, preserves counts/IDs, and supports immutable run → projection → salary traceability.

### Task 1.2 — Historical research import pipeline

**Order:** MUST BE SEQUENTIAL after Tasks 0.2 and 1.1; blocks projection work.

**Objective:** Safely import approved workbook data into existing normalized history/projection tables.

**Why this change is needed:** V2 cannot use usage or DvP until source rows are canonical, validated, and reproducible.

**Exact files/components/functions likely involved:** new `scripts/import-research-data.ts`; `package.json`; possibly a dev-only workbook parser dependency; `lib/domain/research-data.ts`; tests/fixtures under `tests/`.

**Database objects involved:** `provider_fetches` or a dedicated import manifest in `projection_runs.metadata`; `historical_player_game_stats`; `historical_team_game_stats`; `player_projections`; provider mappings; schedule tables.

**Dependencies:** Canonical mapping contract and model lineage migration.

**Implementation instructions:** Implement validate/dry-run/publish modes. Parse workbook locally, convert blanks to null, preserve source row in `source_row`, use schedule-game/player UUID keys, and upsert only on documented natural keys. Do not overwrite higher-quality provider rows without an explicit source-precedence rule. Store import hash, retrieved date, source URL, and issue counts. Keep workbook parsing outside deployed runtime.

**Existing behavior to preserve:** ESPN catalog/live ingest; old historical rows; existing provider projections.

**Potential risks:** Duplicate player identities, wrong season/week, partial DST/FPTS mismatch, source copyright/licensing assumptions.

**Tests required:** Dry-run snapshot; idempotent double import; blank-vs-zero; unmapped failure; duplicate detection; source-row retention; row-count reconciliation; DvP aggregate spot checks.

**Acceptance criteria:** Two identical imports produce no duplicate logical rows; unresolved mappings prevent publish; imported counts reconcile; known data gaps remain explicit.

### Task 1.3 — Measured indexes and timestamp integrity

**Order:** CAN BE PARALLEL with Task 1.4 after Task 0.1; do not combine with lineage migration until query evidence exists.

**Objective:** Fix only demonstrated database performance/integrity gaps.

**Why this change is needed:** Cron filters `lineup_players` by `player_id` without a matching leading index, and schedule `updated_at` is not automatically maintained.

**Exact files/components/functions likely involved:** new focused migration; `scripts/sync-espn-catalog.ts`; `tests/database.test.ts`.

**Database objects involved:** `lineup_players`, `nfl_schedule_games`, optional private timestamp trigger function.

**Dependencies:** Baseline `EXPLAIN (ANALYZE, BUFFERS)` or staging-equivalent plans.

**Implementation instructions:** Add `lineup_players(player_id,lineup_id)` only if the affected-league query plan materially improves. Add a trigger that updates `nfl_schedule_games.updated_at`, or enforce the timestamp in every writer and test it; prefer one trigger because import/sync paths may multiply. Do not add speculative standalone indexes to `weekly_results` or `player_game_stats` when composite keys already serve current queries.

**Existing behavior to preserve:** Query results and all IDs/rows.

**Potential risks:** Index build locks/write amplification; trigger recursion or unexpected timestamp changes.

**Tests required:** Before/after plans; concurrent migration rehearsal; update timestamp test; database suite.

**Acceptance criteria:** Measured query improvement or task is documented as unnecessary; timestamps update reliably; no query semantic change.

### Task 1.4 — Sync attempt logging and reconciliation contract

**Order:** CAN BE PARALLEL with Task 1.3. Backend wiring in Phase 4 depends on it.

**Objective:** Use existing operational tables to make live sync observable and recoverable.

**Why this change is needed:** `provider_sync_attempts` exists but cron does not populate it; slates beyond 14 hours need a controlled recovery path.

**Exact files/components/functions likely involved:** `app/api/cron/sync/route.ts`; `lib/providers/espn-store.ts`; new `lib/server/sync-service.ts`; new `scripts/reconcile-slate.ts`; tests.

**Database objects involved:** `provider_sync_attempts`, `provider_fetches`, `slates`, `games`, `player_game_stats`, `scoring_audit`, existing lease/RPCs.

**Dependencies:** Preserve `claim_sync`, `ingest_stats`, and `persist_results` semantics.

**Implementation instructions:** Extract one-slate sync into a service. Insert running attempt after lease; finish succeeded/partial/failed/skipped with counts and sanitized error. Continue independent slates after one fails and return an aggregate status. Reconciliation CLI accepts an explicit slate ID and reason, reuses the same service with a bounded override to the time window, and records an audit action. It must not bypass finalization version checks.

**Existing behavior to preserve:** Cron secret, 55-second exclusion, cumulative merge, prior-score retention, all-final finalization.

**Potential risks:** Duplicate concurrent work, logging failure masking scoring, accidental reopening of final contests.

**Tests required:** lease race; partial provider failure; one-slate failure isolation; retry; final idempotence; reconciliation authorization/reason; sanitized logs.

**Acceptance criteria:** Every attempted slate has a terminal attempt row; one failure does not skip other slates; explicit reconciliation is audited and cannot rewrite unchanged finals.

## Phase 2 — Projection engine

### Task 2.1 — Pure feature builder and projection formula

**Order:** MUST BE SEQUENTIAL after historical import; Task 2.2 depends on its stable contract.

**Objective:** Implement `podium_projection_v2` exactly as `PODIUM_MODEL_SPEC.md`.

**Why this change is needed:** Current weekly expected points are provider/history blends without recent usage or matchup context.

**Exact files/components/functions likely involved:** new `lib/domain/projection.ts`; new `lib/domain/projection-types.ts`; `lib/domain/scoring.ts` for scoring constants only; `tests/projection.test.ts`.

**Database objects involved:** None in the pure module; fixtures mirror historical/projection rows.

**Dependencies:** Model specification and normalized input coverage.

**Implementation instructions:** Implement as-of filtering, source median, shrinkage, base weights, recent/opportunity/matchup/injury multipliers, confidence, fallback reasons, and diagnostics as pure deterministic functions. Keep parameters in a versioned constant object serializable into `projection_runs.parameters`. Missing values stay null; no future rows may enter a feature.

**Existing behavior to preserve:** `fantasyScore`, roster validation, and v1 salary helpers remain unchanged until cutover.

**Potential risks:** Data leakage, double-counting recent games, unstable small samples, accidental zero coercion.

**Tests required:** Exact fixtures for every position/sample band/status/fallback; multiplier bounds; source outlier median; team/position change; rookie; no-source; DST; future-row exclusion.

**Acceptance criteria:** Deterministic outputs match spec, every component is explainable, bounds hold, and no database/network dependency exists.

### Task 2.2 — Projection run service and operator CLI

**Order:** MUST BE SEQUENTIAL after Task 2.1.

**Objective:** Generate, validate, and persist one immutable weekly projection run.

**Why this change is needed:** Pure model logic needs an as-of data loader, lineage, publication gate, and repeatable operator workflow.

**Exact files/components/functions likely involved:** new `lib/server/projection-service.ts`; new `scripts/generate-projections.ts`; `package.json`; Supabase server client; tests.

**Database objects involved:** `projection_runs`, `player_projections`, schedule/player/history/availability tables.

**Dependencies:** Tasks 1.1, 1.2, and 2.1.

**Implementation instructions:** Dry run by default. Load all features with one cutoff; derive DvP from normalized rows; generate an input hash; write a draft run and child rows transactionally only with `--publish`; mark failures without partial published children. Support selecting season/week/cutoff/model version. Store per-player components in metadata and summary diagnostics on the run.

**Existing behavior to preserve:** Existing provider projection rows and v1 publisher remain usable.

**Potential risks:** Partially persisted runs, cutoff timezone errors, large unbounded reads.

**Tests required:** transaction rollback; idempotent same-input detection; changed-input new run; cutoff; RLS; coverage gate; query count/performance.

**Acceptance criteria:** One command produces a reviewable report; publish creates a complete traceable run; no partial run can be selected for salary publication.

### Task 2.3 — Rolling-origin backtest and calibration gate

**Order:** MUST BE SEQUENTIAL after Task 2.1; can develop in parallel with Task 2.2 if it imports only the pure model.

**Objective:** Prove or simplify each V2 factor using out-of-sample history.

**Why this change is needed:** Chosen weights are bounded hypotheses, not evidence of predictive improvement.

**Exact files/components/functions likely involved:** new `scripts/backtest-projections.ts`; `lib/domain/projection.ts`; fixtures/reports under a non-production `artifacts/` or ignored path; `tests/projection.test.ts`.

**Database objects involved:** Read-only historical/projection data; optionally run diagnostics, never weekly production rows.

**Dependencies:** Sufficient normalized historical coverage.

**Implementation instructions:** Walk weeks chronologically and enforce cutoffs. Compare V2 with external-only, PPG, and v1 baselines. Report model-spec metrics by position/tier/confidence. Ablate recent, opportunity, and matchup factors. Adjust only the versioned parameter set; document every change. Do not optimize on the same weeks used as a final holdout.

**Existing behavior to preserve:** No production data changes.

**Potential risks:** Leakage, overfitting one season, misleading sparse DST/rookie results.

**Tests required:** Synthetic leakage trap; metric calculations; split reproducibility; missing-label handling.

**Acceptance criteria:** V2 meets the model-spec gate or is simplified/rejected. If history is insufficient, stop before salary cutover and retain v1/provider projections.

## Phase 3 — Salary engine

### Task 3.1 — Pure salary V2 algorithm and lineup diagnostics

**Order:** MUST BE SEQUENTIAL after projection calibration.

**Objective:** Implement nonlinear, position-balanced, smoothed, explainable weekly pricing.

**Why this change is needed:** Current affine dollars-per-point bands cluster options and do not control slate strategy or week-to-week movement.

**Exact files/components/functions likely involved:** `lib/domain/salary.ts`; new `lib/domain/lineup-optimizer.ts` if needed; `tests/salary.test.ts`.

**Database objects involved:** None in pure logic; inputs mirror projection and previous salary rows.

**Dependencies:** A selected published V2 projection run.

**Implementation instructions:** Keep v1 exports for compatibility and add versioned V2 functions for anchors, curve, smoothing, movement exceptions, calibration alpha, rounding, and gates. Implement a deterministic valid-roster optimizer for cheapest and highest-projection lineups; avoid brute-force explosion. Return pricing detail and diagnostics, not just salary.

**Existing behavior to preserve:** Position bands, $100 rounding, $50,000 lineup cap, dry-run safety, v1 historical salaries.

**Potential risks:** Non-monotonic prices after smoothing, impossible lineups, overfitting slate calibration.

**Tests required:** Elite/average/backups/rookies/injuries/missing data/extreme weeks; monotonicity; anchors with small pools; movement caps; optimizer; every publication gate.

**Acceptance criteria:** Algorithm matches model spec, produces valid strategic slates across historical fixtures, and explains every final dollar value.

### Task 3.2 — Dual-run publisher and controlled cutover

**Order:** MUST BE SEQUENTIAL after Tasks 2.2, 2.3, and 3.1.

**Objective:** Integrate salary V2 into publication without risking the current Week/slate path.

**Why this change is needed:** `publish-salaries.ts` currently calculates expected points and prices in one script with v1 assumptions.

**Exact files/components/functions likely involved:** `scripts/publish-salaries.ts`; new `lib/server/salary-service.ts`; `lib/domain/salary.ts`; `supabase` RPC `import_slate`; tests.

**Database objects involved:** `projection_runs`, `player_projections`, `weekly_player_salaries`, `slate_players`, `slates`, `scoring_audit`.

**Dependencies:** Published projection run and salary V2.

**Implementation instructions:** Require `--projection-run`. Produce side-by-side v1/v2 diagnostics in dry run. Publish only V2 when every gate passes and no slate exists. Pass projection lineage through `import_slate` or a transactionally safe follow-up that cannot leave missing links. Store full pricing detail/model version. Keep an explicit `--model=v1` fallback until at least two successful staging/production dry runs.

**Existing behavior to preserve:** Immutable post-publication salaries, Sunday eligibility, player availability, cheapest-lineup guard, catalog audit.

**Potential risks:** Partial import before enrichment, wrong projection run/week, salary ordering surprises.

**Tests required:** Wrong-week/run rejection; failed-gate no-write; transactional lineage; duplicate slate rejection; v1 compatibility; dry-run snapshots.

**Acceptance criteria:** Operator can review all distributions and outliers before one atomic publish; every V2 salary traces to its projection; rollback is selection of v1 before publication, never rewriting after it.

## Phase 4 — Backend and API integration

### Task 4.1 — Explicit contest DTOs and query/deduplication improvements

**Order:** CAN BE PARALLEL with initial UI component extraction after model output fields stabilize.

**Objective:** Return only required contest/league data and prevent overlapping refresh work.

**Why this change is needed:** Current contest endpoint performs seven broad reads and clients repeatedly scan arrays and reload both endpoints.

**Exact files/components/functions likely involved:** `app/api/contest/route.ts`; `app/api/league/route.ts`; `components/connected-league.tsx`; new `lib/server/contest-query.ts`; new DTO types/selectors.

**Database objects involved:** Existing contest/player/projection/salary/availability tables; no schema change expected.

**Dependencies:** Projection/salary fields and current RLS.

**Implementation instructions:** Replace `select('*')` with explicit fields; return projection confidence/explanation required by UI; map results server-side to stable DTOs; create maps instead of repeated `find`; deduplicate in-flight reloads; invalidate only affected data on Realtime events. Keep latest-20 event behavior.

**Existing behavior to preserve:** Membership gate, all tabs, 60-second fallback, Realtime freshness, locked-lineup visibility.

**Potential risks:** Missing UI field, stale cache, leaking unlocked lineup data.

**Tests required:** API contract fixtures; RLS; payload size; request count; Realtime and fallback convergence; before/after query timing.

**Acceptance criteria:** UI behavior is unchanged, payload/request baselines improve, and no broad/internal fields are exposed.

### Task 4.2 — Complete sync-service integration

**Order:** MUST BE SEQUENTIAL after Task 1.4 service contract; can run in parallel with Task 4.1.

**Objective:** Replace monolithic cron orchestration with the logged one-slate service and recovery path.

**Why this change is needed:** Reliability changes must land before final end-to-end model/UI testing.

**Exact files/components/functions likely involved:** `app/api/cron/sync/route.ts`; `lib/server/sync-service.ts`; `scripts/reconcile-slate.ts`; `lib/server/contest-service.ts`.

**Database objects involved:** Existing sync/score tables and RPCs; `provider_sync_attempts`.

**Dependencies:** Task 1.4 and unchanged scoring semantics.

**Implementation instructions:** Wire route to service, add structured sanitized logs, isolate slate failures, and preserve finalization ordering. Document operator runbook and alert thresholds for repeated failed/partial attempts or slates approaching the 14-hour window.

**Existing behavior to preserve:** Exact live scoring/result calculations and cron auth.

**Potential risks:** Double finalization, lease expiry mid-run, partial summary marked final.

**Tests required:** Full ESPN fixtures; concurrency; partial/final; correction; multiple slates; timeout and retry.

**Acceptance criteria:** Baseline scoring suite stays green; attempts are observable; recovery works; no changed result without changed input/version.

## Phase 5 — Mobile-first UI overhaul

### Task 5.1 — Shared shell and four-item mobile navigation

**Order:** CAN BE PARALLEL with Task 5.2 only if file ownership is split; one agent owns shell/CSS, one owns lineup components. Merge shell first.

**Objective:** Remove 320px navigation clipping and establish safe mobile page structure.

**Why this change is needed:** The current five fixed items occupy about 416px at 320px and lack explicit safe-area handling.

**Exact files/components/functions likely involved:** `components/podium.tsx`; `components/connected-league.tsx`; `app/globals.css`; new `components/mobile/mobile-nav.tsx`; new `components/league/league-shell.tsx`.

**Database objects involved:** None.

**Dependencies:** Preserve routes/tabs and demo/connected adapters.

**Implementation instructions:** Use Game day, Lineup, Standings, More. Put history/members/settings/profile/sign-out in an accessible More drawer. Add `env(safe-area-inset-bottom)` padding and reserve content space. Keep desktop rail and tablet transition. Replace internal anchors with Next `Link` where lint requires.

**Existing behavior to preserve:** Every existing destination remains reachable and current-view state remains visible.

**Potential risks:** Broken deep links, hidden commissioner actions, focus loss in drawer.

**Tests required:** 320–1440 widths; keyboard/focus; safe-area simulation; active route; member versus commissioner menu.

**Acceptance criteria:** No clipped destination or document overflow; four primary targets have at least 44px hit areas; all routes remain reachable in two actions or fewer.

### Task 5.2 — Lineup builder and player browser

**Order:** MUST BE SEQUENTIAL after shared projection/salary DTO shape; can develop alongside Task 5.1 with exclusive file ownership.

**Objective:** Make lineup construction thumb-friendly while exposing salary, projection, status, and cap decisions.

**Why this change is needed:** Current mobile controls are 33–40px, dense, and the desktop-oriented player layout hides strategic context.

**Exact files/components/functions likely involved:** `components/podium.tsx`; `components/connected-league.tsx`; `app/globals.css`; new `components/lineup/lineup-builder.tsx`, `player-browser.tsx`, `player-card.tsx`, `lineup-summary.tsx`, `player-detail-drawer.tsx`.

**Database objects involved:** Read-only salary/projection/player/game/availability data; lineup submission unchanged.

**Dependencies:** Task 4.1 DTO and model explainability fields.

**Implementation instructions:** Mobile order: sticky compact salary/roster summary, search/filter/sort, player cards. Use 44px add/remove controls, salary/projection/status in each card, accessible selected/disabled state, and bottom-sheet details. Keep desktop two-column layout with sticky lineup. Use same presentational components for demo and connected adapters. Do not expose model internals beyond concise confidence/matchup explanation.

**Existing behavior to preserve:** Search/team/position filters, salary sort, roster slots, validation, practice/demo behavior, pre-lock edit, locked state.

**Potential risks:** Sticky regions consume viewport, stale salary totals, touch action not matching database validation.

**Tests required:** Complete lineup from empty at 320/375/390/430; exact-cap/over-cap; duplicate/wrong slot/unavailable; filters/sort; keyboard/screen reader; drawer focus; long names/statuses.

**Acceptance criteria:** A user can build and submit a valid lineup without horizontal scrolling; salary remaining and roster progress stay visible; all controls meet hit-area and accessibility criteria.

### Task 5.3 — Responsive live, standings, history, members, settings, and states

**Order:** CAN BE PARALLEL by distinct component files after Task 5.1 shell lands.

**Objective:** Replace cramped phone tables with task-appropriate rows/cards and complete non-happy states.

**Why this change is needed:** Existing tables rely on scroll/compressed typography and connected/demo views can drift.

**Exact files/components/functions likely involved:** new focused league components; `components/connected-league.tsx`; `components/podium.tsx`; `app/globals.css`; reusable UI primitives already present.

**Database objects involved:** Read-only results, lineups, members, audits, slates.

**Dependencies:** Shared shell and contest DTO.

**Implementation instructions:** Preserve desktop comparison tables; use ranked cards/rows on phones. Keep rank, member, score, points, provisional/final/tie visible. Add explicit loading, empty, reconnecting/stale, delayed-provider, locked, final, and mutation-error presentations. Use drawers/dialogs with bounded viewport and focus management. Consolidate duplicate render logic without merging demo persistence with production.

**Existing behavior to preserve:** Member locked-lineup inspection, history selection, commissioner settings/invite/remove/adjust/recalculate, season totals.

**Potential risks:** Hiding data needed for commissioner decisions, inconsistent demo/connected wording.

**Tests required:** All tabs at target widths; 0/1/large member counts; ties; no lineup; provisional/final; long league/member names; error/reconnect; commissioner/member roles.

**Acceptance criteria:** No essential phone view requires page-level horizontal scrolling; typography is readable; every current action remains available and permission-correct.

### Task 5.4 — Accessibility and lint closure

**Order:** SHOULD FIX IF LOW RISK throughout Phase 5; final closure is MUST BE SEQUENTIAL before release.

**Objective:** Resolve product-relevant lint/accessibility defects and document any generated primitive exceptions.

**Why this change is needed:** Baseline lint reports internal-anchor, semantic-role, label, keyboard, and synchronous-effect issues.

**Exact files/components/functions likely involved:** `components/podium.tsx`; `app/auth/page.tsx`; `app/profile/page.tsx`; `hooks/use-mobile.ts`; used files under `components/ui/*`; `scripts/smoke.mjs`; lint config.

**Database objects involved:** None.

**Dependencies:** Final component structure.

**Implementation instructions:** Fix used product paths first. Do not churn unused generated primitives solely for a green number; either remove genuinely unused primitives/dependencies in Phase 7 or document narrowly scoped lint exclusions. Preserve semantics and keyboard behavior.

**Existing behavior to preserve:** Navigation, forms, carousel/primitive behavior where used.

**Potential risks:** Changing generated primitives can introduce regressions.

**Tests required:** Oxlint; accessibility scan; keyboard-only walkthrough; 200% zoom; reduced motion.

**Acceptance criteria:** No lint/accessibility error remains in product-used code; any generated unused exception has an owner and removal plan.

## Phase 6 — Integration and regression

### Task 6.1 — Database/model/backend integration suite

**Order:** MUST BE SEQUENTIAL after Phases 1–4.

**Objective:** Protect migrations, model lineage, ingest, projection, salary, live scoring, and historical integrity in one repeatable suite.

**Why this change is needed:** Unit tests alone cannot prove the cross-system lifecycle.

**Exact files/components/functions likely involved:** `tests/database.test.ts`; new projection/salary/integration fixtures; `scripts/smoke.mjs`; test helpers.

**Database objects involved:** All modified/new objects and existing contest RPCs.

**Dependencies:** Completed backend/model work.

**Implementation instructions:** Extend PGlite tests for additive migration and old-data preservation. Add lifecycle fixture: import history → run projection → publish salary/slate → submit → lock → ingest → provisional → final → correction. Assert IDs/snapshots and audit lineage throughout.

**Existing behavior to preserve:** All 50 baseline tests remain valid unless an intentional behavior change is documented.

**Potential risks:** Tests that duplicate implementation or rely on wall clock/network.

**Tests required:** Full regression checklist database/scoring/model/API sections.

**Acceptance criteria:** Deterministic offline suite passes; historical fixtures remain unchanged; failures identify the broken boundary.

### Task 6.2 — Responsive end-to-end and hosted staging verification

**Order:** MUST BE SEQUENTIAL after Phase 5 and Task 6.1.

**Objective:** Validate the real connected flow and all target viewports against staging.

**Why this change is needed:** The audit rendered only the demo; Auth, Realtime, Storage, cron, and connected screens require hosted verification.

**Exact files/components/functions likely involved:** new browser tests under `tests/e2e/`; deployment/staging config; existing pages/APIs/PWA files.

**Database objects involved:** Staging users/leagues/slates only.

**Dependencies:** Seeded staging account/data and safe cron test route/fixture.

**Implementation instructions:** Test 320/375/390/430/768/980/1280/1440. Cover auth, profile/avatar, create/join, lineup, lock, Realtime/fallback, standings/history, commissioner actions, offline fallback, and error states. Capture overflow and hit-area assertions, not screenshots alone.

**Existing behavior to preserve:** Full target architecture regression list.

**Potential risks:** Flaky timing and accidental production targeting. Fail closed on non-staging host.

**Tests required:** Browser E2E, accessibility scan, network/request assertions, console/error-overlay check.

**Acceptance criteria:** Connected lifecycle passes on staging at all required widths with no unauthorized access, overflow, tiny targets, or console errors.

## Phase 7 — Final optimization and cleanup

### Task 7.1 — Remove proven dead weight and finalize operations

**Order:** OPTIONAL cleanup, then MUST BE SEQUENTIAL release review.

**Objective:** Remove only confirmed unused code/dependencies and finish operator/release documentation.

**Why this change is needed:** The UI primitive/dependency surface is large, but speculative cleanup would distract from product goals.

**Exact files/components/functions likely involved:** `components/ui/*`; `package.json`; `README.md`; operations/model docs; `.github/workflows/*` if CI is approved.

**Database objects involved:** None unless advisor findings require a separately reviewed migration.

**Dependencies:** Import graph and all regression tests.

**Implementation instructions:** Use static import inventory and build output to identify unused primitives/dependencies. Remove in small batches. Add CI for tests/typecheck/lint/build if repository policy allows. Document projection/salary commands, data cutoff, dry run, publish, reconciliation, monitoring, and rollback. Update all audit/architecture docs to actual final behavior.

**Existing behavior to preserve:** Builds, PWA, native Vercel and Sites deployment, all product routes.

**Potential risks:** Dynamic imports or adapter-required packages appear unused.

**Tests required:** Both builds sequentially, full suite/E2E, deployment smoke, bundle comparison.

**Acceptance criteria:** Only proven-unused assets are removed; docs/runbooks are current; release has explicit model versions, migration order, monitoring, and rollback decision.

## Parallelization map

| Work | Classification | Constraint |
|---|---|---|
| Hosted baseline and workbook inventory | CAN BE PARALLEL | Merge evidence before schema/model decisions. |
| Lineage migration | MUST BE SEQUENTIAL | Precedes import and persistence. |
| Historical import | MUST BE SEQUENTIAL | Precedes projection/backtest. |
| Index/timestamp and sync-service contract | CAN BE PARALLEL | Separate migration/service ownership. |
| Projection formula and run persistence | MUST BE SEQUENTIAL | Persistence consumes stable pure output. |
| Backtest harness | CAN BE PARALLEL with run service | Must use the same pure model and finish before cutover. |
| Salary model and publisher | MUST BE SEQUENTIAL | Salary depends on approved projection output. |
| Contest API and sync integration | CAN BE PARALLEL | Separate files/services. |
| Shell/navigation and lineup UI | CAN BE PARALLEL with exclusive files | Shared CSS/shell merges first; avoid simultaneous edits to `podium.tsx`/`connected-league.tsx`. |
| Secondary league views | CAN BE PARALLEL | One component owner per view after shell contract. |
| Integration/E2E/release | MUST BE SEQUENTIAL | Validate assembled system and staging. |

## Stop conditions requiring plan revision

Stop implementation and update this plan before proceeding if any of these occurs:

- Hosted schema, policies, grants, or migrations materially differ from the audited repository.
- A migration would drop, rewrite, renumber, or overwrite existing users, leagues, slates, salaries, lineups, stats, results, or audit history.
- A backup/restore point or staging rehearsal is unavailable for a hosted migration.
- Workbook/player mappings are ambiguous, data licensing is not approved, or required historical rows cannot be imported without treating blanks as zero.
- Fewer than the necessary historical weeks/positions exist for leakage-free backtesting, especially DST or rookies.
- Passing attempts, red-zone usage, team snap share, weather, totals, or role data is proposed without a verified normalized source and coverage report.
- V2 projection does not beat the best simple baseline or materially harms a position; remove/simplify factors before salary cutover.
- Salary gates cannot produce strategic but feasible $50,000 lineups within bounded calibration.
- Auth/RLS changes could lock out existing users, expose unlocked lineups, or broaden service-role access.
- ESPN/provider response shape changes, final summaries become incomplete, or cumulative-stat assumptions no longer hold.
- Reconciliation would alter a finalized contest without stats-version checks, audit, and explicit operator intent.
- Existing tests reveal behavior different from the non-negotiable list; decide whether documentation or intended behavior is wrong before changing code.
- Connected mobile UI cannot be verified with a safe staging user/data set.
- Native Next and Sites builds require conflicting framework changes. Consult installed Next docs and revise sequencing.

When a stop condition triggers, preserve evidence, make no destructive workaround, classify the new fact, and update `PODIUM_TARGET_ARCHITECTURE.md`, `PODIUM_MODEL_SPEC.md`, and this plan before resuming.

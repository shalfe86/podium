# Astra Podium Upgrade Progress

## Current Phase

Phases 2–5 implementation integration; Phase 6 regression checks in progress. Model cutover remains blocked by evidence, not bypassed.

## Overall Status

IN PROGRESS. Implementation branch `codex/podium-upgrade`, baseline commit `814d6bd`. No hosted data changed.

## Completed

- Read the nine architecture/audit documents and checked referenced files and core database objects.
- Established an isolated branch. Existing untracked workbook, MIDI file, and documentation are preserved.
- Existing 50 tests pass using bundled Node 24.19.0.
- Both baseline builds (native Next and Sites) pass. Standalone TypeScript passes; baseline lint has existing product/generated-component errors.
- Migrations `20260908000953_projection_run_lineage.sql` and `20260908001349_research_history_import.sql` are implemented and mirrored in canonical schema. They add model lineage, immutable published output, atomic projection/salary publication, schedule timestamps, and insert-only atomic history import.
- Added `tests/helpers/database.ts` and `tests/model-database.test.ts`: rollback, old-row preservation, immutable output, permission denial, history identity/conflict checks, and full migration-chain/canonical parity pass with the existing DB lifecycle test (4/4).
- Read-only hosted baseline via existing project environment: 824 players, 518 schedule games, 5,380 historical player rows, 544 historical team rows, 379 provider projections, 1 upcoming slate, 386 salaries, 0 lineups, 0 results. No hosted writes occurred.
- Pure V2 projection engine, historical backtest/ablations, bounded canonical input loader, reproducible hashes and atomic run service/CLI implemented. External-provider queries explicitly exclude Podium model output to prevent feedback.
- Pure V2 salary model and exact nine-player/FLEX optimizers implemented; literal-spec and opt-in provisional reference pricing are separate versioned configurations. Publication gates are never relaxed automatically.
- Salary service and V2 publisher integration implemented: selected run lineage, canonical player/game checks, availability recheck, week-1 unsmoothed pricing, historical movement diagnostics, immediate prepublication reload and one atomic RPC. V1 remains default. New CLI commands are registered.
- Contest/league reads use explicit projections. Contest membership is checked before data queries; public responses expose only bounded projection confidence and concise summaries, never raw pricing/provider payloads.
- Sync service extracted with lease ownership, per-slate attempt journal, bounded provider work, missing-field preservation, recovery after partial failures, and operator-only final reconciliation. No hosted reconciliation performed.
- Shared mobile navigation and lineup components are implemented by the UI worker; integration/browser verification still pending.

## In Progress

- Salary service tests, actual-input dry-run salary distributions, and API permission/DTO tests.
- Mobile integration, complete regression suite and both production builds.
- Final research-data dictionary and implementation deviations/documentation.

## Remaining

1. Finish salary service/API tests and review worker changes. Record full current test/type/build results.
2. Browser-test demo lineup/search/filter/details/navigation at 320/375/390/430px, tablet and desktop. Verify connected refresh safety with tests; authenticated staging lifecycle needs staging access.
3. Finish data dictionary, model evidence report, regression checklist and operator instructions; create logical verified git checkpoints.
4. Resolve required model validation inputs: verified historical dates, complete scoring labels including DST, dated provider forecasts and pregame pool snapshots. Re-run development/untouched holdout validation; current V2 does not demonstrate an improvement.
5. Empirically validate/version salary reference maxima and fallback anchors; both built-in configurations remain provisional. Do not publish current V2.
6. Verify hosted schema/backup/restore and staging migrations/lifecycle before any production migration or release. Complete final cleanup/release validation only after required gates pass.

## Decisions / Deviations

- Supabase connector exposes an unrelated project, but the existing local Podium environment permits read-only access. Hosted DDL parity and backup/restore are still unverified; no hosted migrations are applied.
- Material audit correction: the workbook WAS imported previously. Historical/provider rows explicitly reference its cells and filename. Reuse existing history; never re-import over it. New importer rejects conflicting/higher-quality existing provider rows.
- Historical retrieval timestamps are September 2026 for 2025 games. A retrospective backtest must label event-time assumptions; 2026 provider projections cannot validate 2025 predictions. Partial DST labels cannot establish predictive accuracy. Keep V1 selected until prospective/valid historical gates pass.
- Pure salary implementation may proceed using the stable projection interface while cutover waits for evidence; this avoids blocking independent implementation on unavailable historical source snapshots.
- Existing historical tables have canonical UUID keys and provider metadata but no enforced game/season consistency; import validation will enforce that without rewriting old rows.
- User explicitly authorized disjoint code agents; this takes precedence over generic Sites guidance limiting spawned agents to assets.
- Imported historical schedule reuses the exact kickoff across different weeks. Flag these as unverified (3,117 history rows affected); do not infer chronology from placeholder dates. Keep an independent season/week cutoff even when timestamps appear valid. Legitimate simultaneous kickoffs within one week remain usable.
- Salary spec has a structural counterexample: saturated RB/WR FLEX roster costs $78,000; alpha 0.90 still rounds to $73,200, above the $62,000 gate. The opt-in reference envelope scales above-floor ranges by 63/103 toward $58,000 while preserving hard bands, alpha bounds and all gates. This is algebraic, NOT empirical calibration.
- Salary movement exceptions use the raw opportunity ratio. The bounded projection ratio (0.75–1.25) cannot reach the specified 0.70/1.30 exception thresholds.
- Week 1 deliberately ignores previous-season salaries per model specification. Historical team/position changes use stored snapshots where present, never today's catalog as fabricated prior state.

## Known Issues

- Hosted Podium/staging schema-management access and restore point are not verified.
- Baseline lint errors reproduced: internal Next anchors, generated primitive semantics, mobile-hook synchronous effect, and smoke const; one PostCSS warning.
- Workbook lacks reliable fumbles-lost values and has partial DST labels; these limitations must remain visible in model evaluation.
- No eligible current canonical DST forecast can be sourced from complete history or external provider rows. Current V2 pool therefore fails roster coverage. Offense-only results are review artifacts, not a publishable slate.
- Exploratory holdout V2 MAE 4.914 on 587 rows; on the 564 rows shared with PPG, V2 MAE 4.962 vs baseline 4.889. No evidence of improvement; no holdout-driven tuning performed.

## Tests / Validation

- Baseline: 50/50 tests pass (2026-09-07).
- Baseline TypeScript and both builds pass. Initial concurrent typecheck raced with Next type regeneration; sequential rerun passes. Future builds/typechecks run sequentially.
- Additive model/history migrations and existing database lifecycle: 4/4 tests pass locally.
- Prior audit reproduced bottom-nav clipping at 320px and 33–40px controls at 390px.
- Whole suite passed 115 tests before latest salary/mobile additions; latest expanded run in progress. Sequential standalone TypeScript passed after salary-service integration (2026-09-08).
- `outputs/backtest-2025-verified-dates.json` / `.md`: 587 scored / 647 eligible forecasts (90.7% label coverage), MAE 4.914, RMSE 7.074, bias −0.319, Pearson 0.627, Spearman 0.644. DST labels: 0. Gate: insufficient evidence (retrospective availability, incomplete source scoring, missing dated external/V1 baselines and pregame pool). Supersedes the earlier zero-row exploratory report.
- Current projection dry run: QB 50, RB 59, WR 109, TE 72, DST 0; 274 excluded/unreviewed. No projection run, salary or slate published.

## Resume Here

Do not restart discovery. Poll active test/typecheck sessions if still present, integrate salary/UI/contest-test workers, then complete local browser QA and sequential native Next/Sites builds. Parent owns salary-service/publisher, model-data/projection-service, SQL and progress docs. Workers: Avicenna salary-v2/optimizer/tests; Mill mobile components/connected-league/podium/CSS; Dewey contest-query tests (sync recommendation read-only). Keep V1 default, preserve existing Week 1 slate, workbook and MIDI, and do not apply hosted migrations or publish model output until evidence/staging/recovery gates pass.

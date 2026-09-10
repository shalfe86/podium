# Podium regression checklist

Run the relevant section after every phase and the full checklist before release.

## Safety and data

- [ ] Work is on an isolated branch/checkpoint; unrelated working-tree files are unchanged.
- [ ] A production backup/restore point exists before any hosted migration.
- [ ] Migrations apply cleanly to an empty database and a copy of the current schema/data.
- [ ] Migration rollback or forward-fix procedure has been rehearsed on staging.
- [ ] Existing user, league, slate, game, lineup, salary, result, audit, and historical row counts reconcile before/after migration.
- [ ] Existing primary keys and public IDs remain unchanged.
- [ ] No published salary or lineup salary snapshot is rewritten.
- [ ] No finalized weekly result changes without an explicit correction/revision audit.

## Authentication and permissions

- [ ] Signup, email confirmation configuration, sign-in, sign-out, reset, and recovery work.
- [ ] Profile read/update and avatar upload/read work for the owner.
- [ ] Unauthenticated users cannot access production APIs/data.
- [ ] Members can read their leagues; nonmembers cannot.
- [ ] Unlocked lineups are visible only to their owner; locked lineups are visible to league members.
- [ ] Members cannot call commissioner/operator RPCs.
- [ ] Commissioners can invite, configure future settings, remove members, recalculate, and adjust finalized scores.
- [ ] Service-role, sports API, and cron secrets never appear in browser bundles/logs/responses.

## League and contest behavior

- [ ] Create league and join by valid, unexpired invite.
- [ ] Duplicate membership and invalid/expired invite are rejected.
- [ ] Submit and replace one lineup before lock.
- [ ] Exactly nine unique picks match QB/RB/RB/WR/WR/WR/TE/FLEX/DST.
- [ ] Players outside the slate, wrong game/team, or unavailable are rejected by the database RPC.
- [ ] Salary above $50,000 is rejected; exactly $50,000 is accepted.
- [ ] Lock uses database time, freezes valid participants/settings, and blocks later edits.
- [ ] Membership/settings changes after lock do not change frozen participant count or awards.
- [ ] Tie ordering, point conservation, provisional results, finalization, idempotence, and revisions match baseline tests.
- [ ] Season standings aggregate only final results.

## NFL ingestion and live scoring

- [ ] Catalog import preserves canonical player/team/game mappings and WSH/WAS normalization.
- [ ] Raw provider responses and parser version/status are recorded.
- [ ] Scheduled, live, halftime, final, delayed, postponed, and canceled states have explicit behavior.
- [ ] Cumulative partial stats merge without erasing stored fields.
- [ ] Unchanged stats do not increment result work or create events.
- [ ] Known offensive stat lines, bonuses, negative yardage, turnovers, returns, and every DST tier score correctly.
- [ ] A failed final summary does not erase stats or prematurely finalize a game.
- [ ] Cron authorization, lease exclusion, retry, sync-attempt logging, and affected-league recalculation work.
- [ ] Reconciliation can recover a slate beyond the normal 14-hour window without duplicating results.
- [ ] Realtime and 60-second fallback refresh produce the same contest state.

## Projection model

- [ ] Each run has version, cutoff, parameter snapshot, input hash, status, diagnostics, and immutable outputs.
- [ ] No feature uses a game or source timestamp after the run cutoff.
- [ ] External, current, prior, recent, opportunity, matchup, injury, rookie, team-change, and no-source paths have unit tests.
- [ ] Missing values remain missing/fallback-marked rather than becoming zero.
- [ ] Defense-versus-position aggregates reconcile to independent fixtures.
- [ ] Matchup, recent, and opportunity multipliers remain within documented bounds.
- [ ] Out/inactive/doubtful players are excluded; questionable/unknown behavior matches the model spec.
- [ ] Backtest reports MAE, RMSE, bias, correlation, calibration, coverage, position, and tier metrics versus all baselines.
- [ ] Every displayed projection resolves to the same persisted row used by salary generation.

## Salary model

- [ ] Position bands, percentile anchors, nonlinear curve, smoothing, movement caps, calibration, rounding, and clamps match fixtures.
- [ ] Elite, average, replacement, backup, rookie, injured, missing-data, and extreme-week scenarios are covered.
- [ ] Prices are monotonic with projection within position before justified smoothing exceptions.
- [ ] Publication gates report position distributions, minimum frequency, elite separation, prior-week movement, and outliers.
- [ ] Cheapest valid lineup is at most $44,000; a valid lineup fits $50,000; top-projection lineup cost is $54,000–$62,000.
- [ ] Publication is dry-run-first, idempotent before publish, and rejects an existing slate.
- [ ] `weekly_player_salaries.projection_id` and `pricing_detail` reproduce every final price.

## API and performance

- [ ] API responses use explicit fields/DTOs and do not expose provider internals.
- [ ] Contest/league requests are membership-protected and validate UUIDs/bodies.
- [ ] Same-origin mutation protection remains active.
- [ ] Realtime and mutation invalidations do not create overlapping duplicate reload loops.
- [ ] Query plans confirm intended indexes; no new sequential scan is accepted without measured justification.
- [ ] Contest payload size and request count are recorded for a full slate and largest expected league.

## Responsive UI

- [ ] Test widths 320, 375, 390, 430, 768, 980, 1280, and 1440px.
- [ ] No document-level horizontal overflow at any width.
- [ ] At 320px all four primary bottom-navigation destinations are fully visible.
- [ ] Safe-area padding protects fixed navigation and sticky controls.
- [ ] Interactive controls are at least 44×44 CSS px or have an equivalent 44px hit area.
- [ ] Search, position/team filters, sorting, add/remove, details, and clear/reset work by touch and keyboard.
- [ ] Salary remaining, salary used, roster progress, validation, and submit/locked state stay visible and understandable.
- [ ] Player cards show name, team/opponent, position, salary, projection, status, and add/remove state without tiny text.
- [ ] Tables switch to mobile rows/cards where horizontal comparison is not essential; intentional scroll regions are labeled and usable.
- [ ] Drawers/dialogs fit viewport, trap/restore focus, close by keyboard, and do not sit behind bottom navigation.
- [ ] Loading, empty, error, reconnecting/stale, upcoming, live, locked, and final states are distinct.
- [ ] Text supports 200% zoom, focus indicators are visible, reduced motion is respected, and contrast passes automated/manual review.

## Build and release

- [ ] Unit/database tests pass.
- [ ] TypeScript passes.
- [ ] Oxlint passes or every remaining baseline exception is explicitly documented.
- [ ] Native Next build and Sites build pass sequentially.
- [ ] PWA manifest/icons/offline fallback work; service worker does not cache authenticated/API/live data.
- [ ] Staging smoke covers auth → league → lineup → lock → ingest → provisional → final → correction.
- [ ] Production cron/Vault URL and secret are verified without exposing secret values.
- [ ] Release notes identify model versions, migrations, operator steps, monitoring, and rollback criteria.

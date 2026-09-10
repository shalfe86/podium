# Astra implementation brief

This is a handoff for a future implementation model. It is not a replacement design and does not authorize changes by itself.

## Current architecture

Podium is a Next 16 TypeScript App Router app with Supabase Auth/Postgres/RLS/Realtime. Production flows use authenticated route handlers, service-role RPC calls, immutable weekly slate snapshots, and a one-minute Supabase Cron → `/api/cron/sync` pipeline. ESPN is the default source; a normalized HTTPS provider contract is available. `/demo` is a separate serialized simulation and must not be confused with production data.

Core storage is normalized around leagues, slates, games, canonical players/teams, salary snapshots, lineups, locked participants, current player stats, results, audits, provider mappings/fetches, availability, projections, and historical stats. Scoring is versioned per slate and calculated by `lib/domain/scoring.ts` plus database persistence/version checks.

## Highest-priority weaknesses

1. Weekly projections are inputs, not a generated model. The current salary publisher blends median provider PPG 75% with simple historical PPG 25% and uses position-specific affine salary bands. Matchups, positional defense, usage, game environment, recent trends, injuries, sample size, volatility, and rookie priors are not modeled.
2. Salary differentiation is constrained by hard bands and $100 rounding; expected points can cluster and injury status affects availability more than price.
3. Production, demo, and UI adapters share concepts but not one end-to-end result contract. Keep parity tests before changing scoring or ranking.
4. Cron has a 55-second lease and a 14-hour active window, but no visible durable sync-attempt writes or robust postponed/correction reconciliation.
5. Authenticated read RLS for sports/history data is intentionally broad but should be revalidated against privacy/product requirements.
6. Live contest reads are large and repeated; the connected client and demo client are both monolithic enough to make drift likely.

## Dangerous areas

- Do not change `fantasy_scoring_rules` in place for existing slates. Add a new version and pin future slates.
- Do not update published `weekly_player_salaries` casually; lineup salary snapshots and contest fairness depend on immutability.
- Do not bypass `submit_lineup`, `lock_slate`, `ingest_stats`, or `persist_results` with direct table writes. Their transactions, timestamps, leases, participant snapshots, and version checks are the integrity boundary.
- Preserve provider-to-Podium ID mappings. External IDs are not canonical player/game IDs.
- Treat cumulative provider stats and partial records carefully: omitted fields are merged, changed records create live events, and provider corrections can affect finalized results.
- Preserve the separation between raw provider payloads, current stats, historical stats, projections, and weekly snapshots.
- Verify the current Next 16/`proxy.ts` conventions against the repository’s installed framework docs before changing routing infrastructure.

## Recommended order of future work

1. Add a hosted staging smoke path for Auth, Storage, Realtime, cron authorization, ESPN parsing, slate lock, lineup submit, live ingest, finalization, and correction.
2. Add structured `provider_sync_attempts` lifecycle logging, retry/backoff, alerting, and a reconciliation/operator path for delayed/postponed/correction cases.
3. Specify and test one result/scoring contract shared by demo, live-state preparation, contest calculation, and database persistence.
4. Build a projection feature pipeline from historical player/team data, explicit usage/stat components, availability, schedule, game environment, and opponent positional defense. Preserve feature inputs and model version with every forecast.
5. Replace salary pricing only after projection backtests and contest-level calibration. Keep the current model as a versioned fallback and retain explainable pricing metadata.
6. Split the connected and demo clients by data loading, lineup builder, player pool, leaderboard, history, members, and settings boundaries. Reduce duplicate fetches and use maps/memoized selectors for large pools.
7. Perform device/accessibility testing at 320–430px widths; redesign dense player/lineup interactions, table hierarchy, dialogs, safe-area handling, and touch targets based on evidence.
8. Review RLS/data exposure, missing FK indexes, schema snapshot drift, unused UI primitives, dependency surface, and CI/deployment automation.

## Verification baseline

The repository contains tests for scoring, salary, ESPN parsing, and database behavior, plus a smoke script. Direct execution with the bundled Node runtime passed all 50 tests and TypeScript type-checking. Direct Oxlint reports pre-existing accessibility/navigation/compiler-rule errors in generated UI primitives, the demo shell, auth/profile links, `hooks/use-mobile.ts`, and `scripts/smoke.mjs`. The normal pnpm wrapper is currently blocked by a local registry/store SQLite error. Re-run all checks in a functioning package-manager environment after any implementation change.

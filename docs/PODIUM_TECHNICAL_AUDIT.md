# Podium technical audit

Audit date: 2026-09-07. Findings are based on source inspection, SQL migration inspection, and the repository test configuration. No fixes were applied.

## Severity summary

| Severity | Finding |
|---|---|
| High | Production scoring/import paths depend on service-role access and operator cron configuration; a misconfigured deployment fails closed for data access but has no end-to-end hosted verification in the repository. This is an operational-readiness risk, not a demonstrated critical data-loss defect. |
| High | Projection and salary generation are not an application pipeline: weekly projections are stored inputs, and salary pricing ignores matchup strength, usage, injuries beyond availability, and volatility. |
| High | `fantasyScore()` exists as a pure model and live scoring uses it, but the demo ranker separately derives scores from seeded player stats; there is no single shared result-calculation path across demo and production. |
| High | Cron sync has a hard 14-hour eligibility window and no automatic reconciliation path for postponed/delayed games or provider corrections after a slate falls outside the window. |
| High | Broad authenticated read policies expose all players, salaries, games, raw live stats, projections, historical stats, and availability to any signed-in user; this may be intentional for a fantasy pool, but it is broader than league-scoped RLS. |
| Medium | `/api/contest` performs seven parallel reads, including broad nested rows and the latest 20 live events; payload size and repeated refreshes can grow with slate/player count. |
| Medium | `components/podium.tsx` is a very large client component containing navigation, state, data loading, mutations, lineup UI, standings, history, and settings. `connected-league.tsx` duplicates much of the same view logic through an adapter. |
| Medium | No GitHub Actions workflow is present. Scheduling is external Supabase Cron, and the Vercel config has no cron entry. Deployment, migrations, and hosted smoke tests are not automated in this repository. |
| Medium | `supabase/config.toml` enables a local seed path (`./seed.sql`) but no `supabase/seed.sql` is present in the inventory. Fresh local resets may not match expectations. |
| Medium | `schema.sql` is a compressed canonical snapshot while behavior is also spread across seven timestamped migrations. They can drift and are difficult to review as a single source of truth. |
| Low | A large generated UI primitive directory contains components not referenced by product screens; unused dependencies/components increase maintenance surface. |
| Low | The two untracked binary files are not referenced by the app and should be classified or removed by the owner later. |

## Scoring audit

`lib/domain/scoring.ts` defines Classic PPR-style values: 0.04 passing yards, 4 passing TD, -1 interception, 0.1 rushing/receiving yards, 6 rushing/receiving TD, 1 reception, -1 fumble lost, 2-point conversions, return TD, defensive sacks/interceptions/recoveries/TD/safeties/blocked kicks, and DraftKings-like yardage bonuses. DST points-allowed tiers are encoded as 10/7/4/1/0/-1/-4 for 0, 1–6, 7–13, 14–20, 21–27, 28–34, and 35+ points allowed. Scores round to hundredths.

The live path uses `preparePlayerChanges()` → `fantasyScore()` with stored slate rules merged over defaults. The database stores the calculated value in `player_game_stats.fantasy_points`; `calculateContest()` sums those values, adds commissioner adjustments, ranks, and calls `persist_results`. The demo uses the same pure score function through `rankEntries()`.

Risks and edge cases:

- Rule JSON is not strongly typed at the database boundary; malformed/missing keys silently fall back to defaults in live scoring.
- `fantasyScore()` is key-driven and accepts runtime JSON stats; unknown keys are ignored, while negative non-yard values throw. Provider validation separately rejects negative non-yard values.
- DST scoring requires `dst=true` and `pointsAllowed` to be present. A missing points-allowed value silently omits the tier.
- The provider parser has to reconstruct return TD and defensive stats from ESPN boxscore/team data; provider schema changes can produce valid-looking partial scores.
- There is no visible scoring-rule administration UI; rule versions are operator/database concerns.
- `rankEntries()` does an `Array.find` for every pick, which is fine for the demo but not a scalable production pattern.

## Salary audit

The complete publisher is `scripts/publish-salaries.ts`; the primitive model is `lib/domain/salary.ts`.

Current formula:

1. Canonicalize WSH to WAS and group duplicate provider/manual player rows by team, position, normalized name.
2. Choose the ESPN-mapped identity.
3. Take the median of all valid projection rows after `projectionPerGame()` converts season totals to `/17` and preserves weekly projections.
4. Compute simple arithmetic mean historical fantasy points per game. DST uses team history; other positions use player history.
5. Blend `expected = 0.75 * projectionPpg + 0.25 * historicalPpg` when both exist; otherwise use the one available source.
6. Apply position bands: QB $4,000–$8,500 at $180/point; RB/WR $3,000–$9,500 at $220/point; TE $2,500–$7,500 at $220/point; DST $2,000–$5,000 at $240/point. Round to the nearest $100 and clamp to the band.
7. Filter unavailable players, require every position to have coverage, and verify a constructed cheapest valid lineup fits under $50,000.
8. Publish through `import_slate`, then upsert expected points and `pricing_detail` into the immutable salary snapshot.

What it does not do: no opponent/matchup adjustment, no positional defensive strength, no home/away, game total, pace, weather, snap/share, target/carry/pass-volume, touchdown regression, recent-form weighting, explicit injury downgrade, rookie prior, sample-size shrinkage, volatility/ceiling/floor modeling, or cross-position normalization. Injury data only controls `available`/status; it does not reduce expected points for questionable players who remain available. Salary clustering is likely because each position is an affine expected-points transform with a hard band and coarse $100 rounding.

## Projection audit

The database supports `player_projections` and `team_game_stats`, plus historical player/team game tables. `scripts/publish-salaries.ts` consumes already-imported projection rows and historical fantasy points; it does not calculate the projections. No code found computes weekly player forecasts from carries, targets, routes, snap share, opponent defense, home/away, game environment, or recent trends.

The available defensive data is team-game-level (`team_game_stats` and `historical_team_game_stats`) rather than a modeled fantasy-points-allowed-by-position feature table. Therefore the current production pricing/projection path cannot be said to use QB/RB/WR/TE defensive allowance, recent defensive trends, or component-level yards/TD allowed in a projection formula.

Correction after workbook inspection: the untracked root workbook contains position-specific defense sheets (`DEF vs QB`, `DEF vs RB`, `DEF vs WR`, `DEF vs TE`) and player sheets with weekly fantasy points, rushing attempts, targets, and snap counts. It also records known source gaps, including unavailable fumbles lost in the selected weekly mirror and partial DST data. These rows are not imported, mapped to canonical UUIDs, or read by application code. They are a potential bootstrap source, not evidence that Supabase or the current model supports those features.

Fallbacks are simple: median available provider projection; historical average; D/ST team historical average; or skip the player if neither source exists. Missing historical data and rookies therefore reduce pool coverage rather than receive a principled prior.

## Database and data-model findings

- The schema has good core invariants: composite identities, foreign keys, unique provider mappings, check constraints, immutable slate salary primary keys, lineup uniqueness, stats versions, and audit tables.
- RLS is enabled across public tables. League tables are member-scoped; sports/catalog tables are authenticated-readable. `lineup_players` is readable when its parent lineup exists, relying on the parent lineup policy for secrecy.
- Mutating RPCs are service-role-only at the grant layer, but application handlers must correctly authenticate and pass actor IDs. This is a sensitive trust boundary.
- `weekly_participants` snapshots valid locked lineups and `weekly_point_distributions` snapshots scoring settings, which is appropriate for historical integrity.
- JSONB `stats`, `rules`, `metadata`, `source_row`, and raw provider payloads are flexible but weaken schema validation and queryability.
- There are indexes for primary lookup paths, but no explicit index was found on some common foreign-key/filter combinations such as `lineup_players.player_id`, `weekly_results.slate_id`, or `player_game_stats.player_id`. Verify with query plans before changing.
- `provider_sync_attempts` is modeled but the visible cron route does not write start/success/failure rows; operational observability is therefore less complete than the schema suggests.
- `nfl_schedule_games.updated_at` has no visible trigger to maintain it automatically.
- `league_invites` stores one invite row per league and upserts a fresh code. This invalidates the previous code, which is simple but limits multi-invite/audit history.

## API/security findings

- Authenticated production handlers use Zod for IDs and mutation bodies and same-origin checks on browser mutations.
- `/api/demo` is intentionally unauthenticated and accepts a serialized state, bounded to 150 KB and 100 entries. It is demo-only but still performs server work from user-provided state.
- `/api/cron/sync` correctly fails without `CRON_SECRET`; it should remain excluded from browser-facing proxy assumptions.
- Service-role access is kept server-side in source. `.env.example` distinguishes public, service, sports, and cron secrets.
- The app sends raw error messages through `failure()` in several handlers; confirm production error responses do not expose database/provider internals.

## Performance and code-quality findings

- `connected-league.tsx` uses initial loads, Realtime subscriptions, and a 60-second fallback timer. A result event triggers both league and contest reloads; mutations then reload both again. This is correct but can create duplicate traffic.
- `/api/contest` returns nested salary/player/game rows, all lineups, stats, events, and availability in one response. The live client then scans arrays repeatedly with `find()` while mapping players and entries.
- Server contest ranking uses `adjustments?.find()` per participant and maps stats once; small leagues are fine, larger leagues should use maps.
- `components/podium.tsx` and `components/connected-league.tsx` have duplicated display concepts and two state/data adapters, increasing drift risk.
- Error handling is mostly “show message”; retry/backoff and structured user/operator diagnostics are limited.
- Direct execution with the bundled Node runtime passes all 50 tests and TypeScript type-checking. The normal `pnpm` wrapper is currently unusable in this environment because it attempts registry/store access and fails with a local SQLite/store error. Direct Oxlint execution reports pre-existing errors in generated UI primitives, internal `<a>` navigation in `components/podium.tsx`/auth/profile, a synchronous state-setting effect in `hooks/use-mobile.ts`, `scripts/smoke.mjs`, and a few type/accessibility rules; these are recorded findings, not changes made during the audit.

## Mobile/UI findings

Strengths: explicit 760px mobile breakpoint, bottom navigation, touch-action manipulation, responsive grids, scrollable tables, reduced-motion support, PWA manifest/icons, and no stale API caching in the service worker.

Verified risks: at 390px, several position tabs and add controls render at 33px, below a 44px touch-target goal; at 320px the fixed five-item navigation is wider than the viewport and visibly clips destinations. The main standings/player tables compress columns to tiny text; table scrolling is a fallback rather than a mobile-specific information hierarchy; player selection and roster slots are dense; no explicit safe-area padding was found; large inline style usage and a custom CSS system coexist with generated UI primitives; the connected and demo shells can diverge. The rendered check covered `/demo?view=lineup`; the authenticated connected screen could not be rendered without a test account and remains source-verified only.

## Audit validation classification

| Prior claim | Classification | Validation result |
|---|---|---|
| Next 16 App Router + Supabase production path + isolated demo | Verified | Matches `package.json`, `app`, Supabase clients, API routes, and demo service. |
| Supabase Cron calls sync every minute with a 55-second lease | Verified | Matches `supabase/cron.sql`, `claim_sync`, and `/api/cron/sync`. |
| Current projection engine is only stored inputs/fallbacks | Verified | No generator exists; `publish-salaries.ts` only consumes rows. |
| No defense-versus-position data is available | Incorrect if read as repository-wide | It exists in the untracked workbook, but not in Supabase/runtime code. |
| `/api/contest` returns all live events | Incorrect | Query is limited to the latest 20. |
| Missing standalone indexes are defects | Partially verified | `lineup_players.player_id` serves a real cron query and merits measurement; `weekly_results` and `player_game_stats` existing composite keys cover current primary query shapes. |
| Broad authenticated sports-data reads are a security bug | Partially verified | The policies are broad, but the data appears intentionally shared across authenticated fantasy users. Reassess only if projection/provider data is proprietary. |
| Service-role/cron dependency is critical | Outdated severity | It is high operational risk; no demonstrated exploit or data-loss path makes it critical today. |
| Mobile overflow is only a possibility | Outdated | Bottom-navigation clipping is reproduced at 320px; small targets are reproduced at 390px. |
| All 50 tests and TypeScript pass | Verified | Direct bundled-Node execution passed; Oxlint still reports existing issues. |

## Recommended priority order

1. Establish hosted end-to-end observability and reconciliation for cron, provider sync, finalization, and Realtime.
2. Define one authoritative scoring/result service contract and test demo/production parity.
3. Build a real projection feature pipeline before changing salaries; retain inputs and explainability in the snapshot.
4. Replace salary affine bands with a tested, position-aware, matchup-aware pricing model only after projection quality is measurable.
5. Reduce API payloads and split the large client components around data boundaries.
6. Run mobile device/accessibility checks and redesign high-density lineup/player interactions.

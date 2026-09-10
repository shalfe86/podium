# Podium function index

This index covers the important application logic rather than every generated UI helper.

## Domain

### `lib/domain/scoring.ts`

`fantasyScore(stats, dst, rules)` — Calculates one player's fantasy score from normalized cumulative stats, including yardage bonuses and DST points-allowed tiers. Called by `lib/server/live-state.ts` and `rankEntries()`; reads `Stats` and scoring rules; writes nothing.

`scoringPositions(participants, percentage, maximum)` — Computes `min(maximum, round(participants * percentage))`. Called by the league-point engine, demo seed, and tests; reads league settings; writes nothing.

`leaguePointEngine(participantCount, scoringPercentage, maximumScoringPositions, orderedResults)` — Assigns descending league points, rank, and tie flags to an already score-ordered list. Called by `lib/server/contest-service.ts` and demo ranking; writes nothing.

`validateLineup(ids, players, games, cap)` — Client/domain validation for nine unique picks, availability, roster slots, eligible Sunday game, and salary cap. Called by demo/lineup UI; production submission repeats the authoritative checks in SQL.

`eligibleGame(kickoff)` — Eastern-time Sunday 13:00/16:05/16:25 eligibility predicate. Called by schedule service and lineup validation.

`participants(entries, players, games)` — Filters locked entries with valid lineups. Demo helper.

`rankEntries(entries, players, settings)` — Demo-only score aggregation and ordering; uses `fantasyScore` but does repeated player lookup.

### `lib/domain/salary.ts`

`median(values)` — Median finite-number helper. Called by `scripts/publish-salaries.ts` for provider projections.

`expectedPoints(projectionPpg, historicalPpg)` — 75/25 projection/history blend with single-source fallback. Called by salary publisher.

`salaryFor(position, points)` — Position band + dollars-per-point transform, nearest-$100 rounding, min/max clamp. Called by salary publisher.

`projectionPerGame(input)` — Converts season fantasy totals to `/17`, preserves weekly totals, or accepts valid PPG. Called by salary publisher.

`canonicalTeamId(teamId)` — Maps WSH to WAS for provider identity matching. Called by salary and catalog scripts.

## Server services

### `lib/server/contest-service.ts`

`calculateContest(league, slate, final, actor)` — Reads slate version, distribution, participants, stats, and score adjustments; builds ordered scores; calls `persist_results`. Called by cron and commissioner routes. Reads `slates`, `weekly_point_distributions`, `weekly_participants`, `player_game_stats`, `score_adjustments`; writes through `persist_results` to `weekly_results`, audit/revision data.

### `lib/server/live-state.ts`

`mergeStats(previous, incoming)` — Preserves omitted provider fields and overlays incoming cumulative fields.

`preparePlayerChanges(incoming, current, positions, storedRules)` — Merges provider updates, skips unchanged rows, scores changed players via `fantasyScore`, returns RPC-ready updates. Called by cron.

`prepareGameChanges(incoming, current)` — Diffs status/clock/scores. Called by cron.

### `lib/server/schedule-service.ts`

`loadSchedule(db, season, week?)` — Reads schedule and team rows, converts database columns to UI `ScheduleGame` objects, adds `podiumEligible`. Called by `/api/schedule`.

### `lib/server/league-navigation.ts`

`primaryLeaguePath(view)` — Gets current authenticated user and oldest membership to choose a league route; redirects to auth or leagues when absent.

### `lib/server/http.ts`

`json(data, status)` — JSON response helper.

`failure(error)` — Common error response wrapper used by production API handlers.

`sameOrigin(request)` — Mutation origin check used by league/lineup/commissioner handlers.

### `lib/server/demo-service.ts`

`getDemoView(state)` — Derives demo leaderboard/player scores/positions from serialized `DemoState`.

`finalizeDemo(state)` — Finalizes simulated week and history.

`demoAction(state, action, payload)` — Validates and applies demo actions such as draft, lock, tick, settings, invite, and finish.

## Providers

### `lib/providers/espn-parser.ts`

`normalizeEspnStatus(value)` — Maps ESPN status data to upcoming/live/halftime/final.

`parseEspnScoreboard(payload)` — Validates ESPN event/competition/competitor shape and returns game state.

`parseEspnSummary(payload)` — Parses passing, rushing, receiving, fumbles, returns, defenses, and derived defensive stats into normalized player/team results.

### `lib/providers/espn-provider.ts`

`EspnProvider.statistics(gameIds)` — Resolves Podium-to-ESPN mappings, fetches one scoreboard and eligible summaries, parses payloads, maps IDs back to Podium, and returns cumulative game/player updates.

### `lib/providers/sports-data.ts`

`NormalizedHttpProvider.schedule/teams/players/availability/statistics` — HTTPS adapter for a licensed normalized feed; all responses are Zod-validated.

`sportsProvider()` — Selects ESPN by default or the normalized adapter when `SPORTS_DATA_PROVIDER=normalized`.

### `lib/providers/espn-store.ts`

`createEspnStore(db)` — Provides game/player/team/DST mapping lookups and records raw provider fetches in Supabase.

## Operator scripts

### `scripts/publish-salaries.ts`

`paged(query)` — Fetches Supabase rows in pages.

`identity(player)` — Canonical team/position/name key for duplicate provider identities.

`average(values)` — Arithmetic mean historical fantasy points.

`take(position, count)` — Chooses cheapest available position rows for the cheapest-lineup guard.

Main flow — Reads schedule, teams, players, projections, availability, mappings, and historical player/team stats; computes expected points and salaries; optionally invokes `import_slate` and persists enriched salary rows.

### `scripts/sync-espn-catalog.ts`

`getJson(path)` — Fetches ESPN JSON.

`batches(items, size)` / `upsert(table, rows, onConflict)` — Batch catalog writes.

`availability(type)` / `status(event)` — Normalize ESPN roster status and schedule status.

Main flow — Imports ESPN schedule/team/roster catalog and availability snapshots, provider mappings, and raw fetch records.

### `scripts/import-slate.ts`

CLI parsing and catalog/CSV loading — Builds an operator-approved catalog and calls the `import_slate` RPC. The SQL function is the atomic validation/persistence authority.

## API route handlers

`GET/POST /api/demo` — Demo state load/action endpoint; no Supabase.

`GET /api/leagues` — Authenticated dashboard read; `POST` creates/joins via RPC.

`GET/PATCH/DELETE /api/league` — Reads a league; configures league or removes member through RPC.

`GET /api/contest` — Membership check plus contest pool, lineups, results, distribution, stats, events, availability.

`POST /api/lineups` — Authenticated request validation and `submit_lineup` RPC.

`POST /api/commissioner` — Commissioner gate; invite generation, recalculate, or score adjustment.

`GET /api/schedule` — Authenticated schedule query and mapping.

`GET /api/cron/sync` — Cron secret gate, slate lease, provider fetch, state diff, ingest, contest recalculation, finalization.

## Database RPCs

`create_league(actor, league_name)` — Creates league + commissioner membership.

`join_league(actor, invite)` — Validates invite and creates membership.

`configure_league(actor, league, new_name, percentage, maximum)` — Commissioner-only settings update.

`remove_member(actor, league, member)` — Commissioner-only member removal.

`import_slate(catalog)` — Operator-only atomic catalog/salary/slate import.

`submit_lineup(actor, league, slate, picks)` — Transactional lineup validation and replacement.

`lock_slate(slate)` — Freezes slate/player pool/valid lineups and creates weekly distributions/participants.

`persist_results(league, slate, expected_version, ordered_results, make_final, actor)` — Version-checked result persistence and audit/revision handling.

`claim_sync(slate)` — 55-second lease acquisition.

`ingest_stats(slate, updates, game_updates)` — Timestamp-aware stats/game upsert, live event creation, stats version increment.

`adjust_score(actor, league, slate, member, adjustment, explanation)` — Finalized-week commissioner correction and audit.


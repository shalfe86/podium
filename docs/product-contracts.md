# Podium product and database contract baseline

Phase 2A Task 1. Inspected baseline: `0682b6f035543c286b69ce16882deae1975605fe` on `podium-v2`.
This document describes repository behavior, not the verified state of hosted Supabase.
Task 1 authorized characterization only. Separately authorized Phase 2A Task 2B local privacy hardening covers fail-closed API redaction and fresh-schema per-player reveal parity; it does not authorize a hosted policy migration or change scoring, salary, locking, late swap, or membership semantics.

## How to interpret this document

- **Protected intent:** requirements explicitly supplied for V2, including preserving the existing formulas, nine-slot roster, $50,000 cap, per-player locking, late swap, opponent privacy, historical results, identity, membership, and rollover behavior.
- **Current implementation:** behavior confirmed in the named code/SQL, with executable coverage where listed below. Characterizing it does not approve every consequence.
- **Contradiction:** layers disagree or jointly produce an ambiguous outcome. Do not silently select a preferred layer during extraction.
- **Unresolved decision:** a product/security decision or deployed-state check is still needed. Tests must not turn a known privacy exposure into an accepted contract.

Authority remains in server services and SQL transactions/RLS. Client validation and hiding are interpretation and feedback, not authorization. Future work stays on `podium-v2`; main merges/pushes require explicit authorization. Schema changes and production mutation jobs require explicit task scope.

## Protected contracts and current enforcement

### Roster and FLEX

`lib/domain/scoring.ts` exports `ROSTER`, `fits`, and `validateLineup`.
Exact order is **QB, RB, RB, WR, WR, WR, TE, FLEX, DST**. TypeScript arrays use indexes 0–8; SQL slots use 1–9. FLEX accepts RB, WR, or TE, never QB or DST. There must be exactly nine nonempty, distinct canonical player IDs, each in the appropriate slot and selected slate pool.

Latest `public.submit_lineup` independently enforces cardinality/distinct IDs and all nine position requirements. Database keys additionally enforce one row per `(lineup_id, slot)` and unique `(lineup_id, player_id)`. SQL checks the player's current catalog team belongs to the game's teams. Preserve canonical UUIDs; name/team matching helpers are not permission to merge player identities.

### Salary cap and saved salaries

The default validator cap and authoritative RPC cap are **$50,000 inclusive**; $50,001 is rejected. SQL reads `weekly_player_salaries` for the requested slate. A successful save atomically replaces all pick rows and stores those salaries in `lineup_players.salary_snapshot`. Resaving takes a new snapshot from the current published rows, including retained started players; it is not an append-only lineup version.

`lock_slate` checks nine saved rows and their saved salary sum when capturing participants. The browser validator and displayed budget use the loaded player-pool salaries. Their current display must not replace SQL authority or casually redefine saved salary behavior.

### Fantasy scoring and snapshots

Canonical scorer: `fantasyScore` and `DEFAULT_RULES` in `lib/domain/scoring.ts`. Existing tests cover coefficients, full PPR, yardage bonuses, turnovers, DST buckets, negative yardage, and invalid statistics. Formulas are protected and unchanged.

The scorer returns `Math.round((score + Number.EPSILON) * 100) / 100`. `rankEntries` and `calculateContest` separately round the summed contest score to two decimals with `Math.round(total * 100) / 100`; do not replace these with another rounding convention.

`slates.scoring_rules_id` references a named/versioned `fantasy_scoring_rules` row. Live ingestion loads that row and `preparePlayerChanges` merges its stored fields over defaults before scoring cumulative stats. The seeded SQL rule JSON omits bonus thresholds and DST buckets, so defaults fill them. The reference is not a deep copy and SQL does not enforce immutability of the rule row. Historical ingestion directly uses the default scorer rather than a league/slate custom rule.

At participant capture, `weekly_point_distributions` freezes participant count, scoring percentage, maximum positions, and tie policy. Finalization audits results, prior results, raw stats, input version, and that distribution snapshot; this is not a separate full fantasy-rule JSON snapshot. Preserve these distinct meanings of "snapshot".

### Slate eligibility and timezones

Podium contest games are Sunday **13:00, 16:05, or 16:25 in America/New_York**, including Eastern daylight-saving changes. They are a subset of the all-NFL `nfl_schedule_games` catalog; Thursday, Monday, Sunday night, and early international games do not qualify for this contest window.

TypeScript `eligibleGame` validates date parsing and Eastern weekday/hour/minute. SQL `games` has an Eastern Sunday/exact-local-time check. **Known precision difference:** TypeScript ignores seconds, while SQL compares the complete local `time`; a nonzero-second timestamp within a qualifying minute can pass TypeScript and fail SQL. The contract fixtures preserve this difference pending a later decision; do not normalize timestamps here.

### Locking and late swap

Latest SQL is the final `submit_lineup` definition in `supabase/schema.sql` and migration `20260919140914_individual_player_kickoff_locking.sql`.

- Submission is allowed only for an upcoming/live slate with at least one game whose kickoff is strictly later than the RPC's captured `clock_timestamp()`.
- A saved pick whose game kickoff is at or before that timestamp must remain in the same slot. Moving a started RB into FLEX is also prohibited.
- A newly selected started player is prohibited. Future-game players can be replaced within roster/cap/pool rules, even when the lineup has a `locked_at` timestamp.
- SQL's temporal rule reads kickoff, not `games.status`. It does not mean "all players locked at the first game".

Client `gameHasStarted` treats a game as started if status is not `upcoming`, kickoff is invalid, or kickoff is at/before the supplied time. Builder also locks missing-game players and treats final/no-games/all-started slates as fully locked. Thus a future-kickoff game marked live can be locked by the client but still pass SQL's timestamp check. `validateLineup` itself validates roster/eligibility, not edit-time locking. Demo has a separate whole-phase edit restriction and is not the production late-swap authority.

Saved lineup/participant lock, individual pick editability, current contest phase, and successful save are separate concepts. Participant and timestamp contradictions are listed below; no new entry-deadline policy is selected.

### Submission and participant capture

`app/api/lineups/route.ts` checks same origin, authenticates the user, validates UUIDs and nine IDs, and sends that authenticated actor to the service-role-only `submit_lineup` RPC. SQL validates current league membership and matching league/slate season, locks the slate and existing lineup rows, validates picks, upserts the saved lineup, replaces picks with salary snapshots, and inserts a `lineup_submitted` audit event in one transaction. Rejection leaves the previous saved lineup/picks/audit intact.

One saved lineup exists per `(league, slate, user)`. A successful update retains its ID/`locked_at` and changes `submitted_at`. Saving does **not** insert a `weekly_participants` row or bump `slates.stats_version`.

`lock_slate` verifies first kickoff matches `min(games.kickoff)`, freezes slate-player lock markers, marks qualifying member lineups submitted **strictly before** `lock_at`, records distribution/participants, and transitions the slate to live. Subsequent calls return once status is no longer upcoming. Current settings/membership are captured then; later member removal does not recalculate that snapshot or delete historical awards.

### Privacy and reveal

**Protected intent:** an owner can see their picks; opponent players remain hidden until their normal per-player reveal condition. Membership alone must not authorize a future opponent pick. An aggregate opponent score is not permission to expose hidden IDs.

Enforcement/interpretation layers:

1. `lineup_read` RLS permits member owners immediately and opponent lineup headers after slate first kickoff.
2. The ordered privacy migration adds an individual-player kickoff condition to `picks_read` using `slate_players`/`games`.
3. `loadContest` verifies membership, uses privileged reads for lineups/results, and applies `redactLineups` before returning the response. Phase 2A Task 2B makes opponent reveal fail closed: only a finite, mapped kickoff at or before a valid supplied time permits the ID; future, missing, unparseable, or null kickoff information produces `hidden`, preserving the slot. An invalid supplied time also hides opponents. Owners retain their picks.
4. `ConnectedLeague.livePlayer` additionally hides opponents while their game status is `upcoming`. That status interpretation can lag timestamp-based server reveal and does not secure other data paths.

Phase 2A Task 2B also aligns fresh-schema `picks_read` with the existing ordered privacy migration. These local protections do not establish hosted deployment parity or close the separate sensitive-audit read path below. No test may treat opponent exposure as an accepted contract.

### Podium Points and contest order

For `N` captured participants, percentage `p`, and maximum `m`, scoring positions are `K = min(m, round(N * p))` (defaults `p = 0.60`, `m = 10`). Ordered finish `i` (one-based) receives `max(0, K - i + 1)` whole Podium Points. The total is `K * (K + 1) / 2`. Ties are flagged but **do not split awards or share finish numbers**.

`rankEntries` and production `calculateContest` order by fantasy score descending, then earliest `submitted_at` if the captured tie policy is `earliest_submission`, then member ID ascending. Under `member_id`, submission time is ignored. Production adds any score adjustment before rounding/ranking. The current save timestamp is the tie input, including after swaps (unresolved below).

`leaguePointEngine` validates count/unique entrants/finite nonincreasing scores. `persist_results` checks snapshot version, participant identity/count, and nonincreasing score order, and derives finish/points itself; supplied `rank`/`points` do not override SQL awards. SQL accepts the caller's equal-score ordering/tied flag; it does not independently reconstruct the timestamp/ID tiebreak. Preserve both responsibilities.

### Standings, final results, and membership

`season_standings` is a security-invoker view over **nonprovisional** weekly results grouped by league, slate season, and user. It calculates total Podium Points, weeks participated, wins (`finish = 1`), scoring finishes (`league_points > 0`), total/average fantasy points, highest score, average finish, and best finish. It supplies aggregates, not display ordering.

`persist_results` rejects stale versions, mismatched participants, premature finalization, and provisional replacement of finalized results. Same-version finalization is idempotent; explicitly corrected inputs can produce a new audited revision. These historical results and formulas are protected.

Current overview/table/dashboard recompute finalized totals from API results for **current members**. Their API result queries are league-scoped but not explicitly season-filtered; the database view groups by season. Removed members' persisted results remain, while current-member displays can omit them. Do not change membership/history behavior or infer a new season filter during extraction. Equal-total display ordering also differs as documented below.

### Period/week selection

There is currently no single meaning of "current":

| Consumer | Current implementation |
| --- | --- |
| League API | Latest-20 slates for that league's `current_season`, ordered lock time descending; prefers a live slate, otherwise nearest future upcoming, otherwise latest past. |
| Dashboard API | First-100 slates ordered ascending; filters using the first membership's season where its join shape resolves it; prefers live, nearest future upcoming, latest past. `lineupsOpen` uses upcoming/before slate first kickoff, not all production late-swap opportunities. |
| ConnectedLeague | Valid selected local slate/history state overrides defaults; otherwise prefers `activeSlateId`, then first listed nonfinal, then first listed slate. View/query does not durably identify historical week. An upcoming slate past its lock is displayed as live without persisting that interpretation. |
| Schedule | Explicit season/week query selection; default season is calendar year and missing week means all weeks. |
| Historical ingestion | Latest regular-season schedule game in now minus eight days through now plus one day identifies the week to ingest. |
| Rollover | Requires the selected sweep's complete final games/no failures, then chooses the next regular-season week in the same season; does not automatically advance into another season. |
| Availability refresh | Highest league season, then that season's nonfinal slates ordered week ascending; prefers first stored live, otherwise first nonfinal. Its week scopes display snapshots. |

`season + week` alone does not uniquely identify a slate: SQL uniqueness includes `name`. Stable slate IDs and league season must remain explicit. No resolver unification, pagination change, calendar policy, rollover change, or future/test data cleanup is made here.

### Availability: three separate policies

1. **Display observations:** latest current-week `player_availability_snapshots`, ordered capture time then ID descending, supply normalized/raw labels. `resolveAvailability` determines labels/tones; an OUT warning does not itself write contest eligibility.
2. **Submission eligibility:** `slate_players.available_for_game` is the published contest flag. If any managed slate-player rows exist, SQL requires a true row for every pick. Without a managed pool SQL retains its legacy salary-pool path. Builder additionally combines mutable catalog `nfl_players.active` with this flag.
3. **Publication policy:** production salary publication consumes week snapshot selectability, falling back to catalog active; available candidates determine replacement-level peers while pricing includes unavailable candidates too. The separate provisional publisher additionally excludes doubtful/unknown and enforces projection-run snapshot freshness. `normalizeEspnAvailability` allows doubtful/unknown while normalizing out/IR/inactive/suspended to unavailable. These are not one interchangeable boolean.

`refreshSlateAvailability` is display-only: it appends observations and does not update catalog active status, frozen pool flags, salaries, or lineups. Preserve these distinctions pending the explicit stale/frozen eligibility decision below.

### FPPG, logs, and OPRK

- **Contest FPPG:** `loadCurrentSeasonFppg` in `lib/server/contest-query.ts` averages historical fantasy-point rows from the selected slate's season and earlier weeks. Offensive rows are by canonical player ID; DST uses historical team rows for the player's current team. Numeric conversion happens before finite checking, so null points currently contribute zero and a denominator row. No schedule-final/DNP/cutoff/duplicate qualification is applied. No qualifying rows returns null, not a fabricated projection.
- **Player game log:** `lib/server/player-detail.ts` requires matching regular-season schedule/year/week, final status, no explicit DNP, and non-null finite points. Missing played markers are accepted. It retains historical game team/matchup context; log salaries are matching stored salaries or null.
- **Production salary history:** `lib/server/salary-history.ts` imposes stricter numeric, matchup, identity, observation-cutoff, DNP, duplicate, and DST completeness qualification. Research rows explicitly marked played can qualify after kickoff without a final schedule status. This is not the same denominator as FPPG/logs.
- **OPRK:** `calculateOpponentRanks` in `lib/domain/opponent-rank.ts` sums position-specific fantasy points allowed per opponent/game, averages those game totals, and blends previous-season and earlier-current-season averages. Prior/current weights are 40/60% through week 2, 30/70% week 3, 20/80% week 4, and 10/90% afterward. A missing side uses the other; prior league average is the missing-team prior fallback. Lower allowed points rank harder/lower; equal values sort by canonical team-position key. DST uses opposing team DST-history points. Present player positions come from the catalog; null points convert to zero. This path does not apply salary/log qualification.
- Contest reads recompute OPRK, falling back to a valid stored rank (integer 1–32). Salary matchup inputs have their own qualified samples. `Player.average` currently contains `expected_fantasy_points`, while `currentSeasonFppg` is separate. Do not conflate expected points, actual FPPG, OPRK, and salary production value.

### Active and provisional salary models

**Active production model: `podium_fantasy_salary_v2`.** Version constant and production/replacement/opponent/price functions are in `lib/domain/salary.ts`; `scripts/publish-salaries.ts::publishCurrentSalarySlate` calls them, with verified QB-role handling and qualified salary history. `weekly-rollover.ts` calls this production publisher. Expected fantasy points are computed separately with `expectedPointsV1`; they are not the final salary production value.

**Separate provisional/operator model: `podium_salary_v2`.** It lives in `lib/domain/salary-v2.ts`, with `lib/server/salary-service.ts` and `scripts/publish-salaries-v2.ts` providing a projection-run-linked, gated operator path. Podium V2 architecture work does not activate this model. Neither model/formula/configuration changes in this task.

## Confirmed contradictions and decisions intentionally deferred

### C1 — First submission after participant capture

- **Current implementation:** latest `submit_lineup` can create a lineup on a live slate using only future-game picks. `lock_slate` captures participants once and does not add this entrant afterward.
- **Affected files/SQL:** final `submit_lineup`/`lock_slate` in `schema.sql`, individual-locking migration, `contest-service.ts`, `lineups`/`weekly_participants`.
- **Ambiguity:** successful saving and entering the scoring contest are different operations, without an explicit late-entry rejection in the save RPC.
- **User consequence:** a saved lineup can appear submitted without contributing a participant/result.
- **Risk:** high, silent missing awards/support disputes.
- **Later decision:** whether first entry is forbidden after capture, remains a nonparticipating save, or follows an explicitly approved entry rule. No new rule chosen.

### C2 — Late swap rewrites the tie timestamp

- **Current implementation:** each successful save overwrites `submitted_at`; production order uses it for earliest-submission ties. Captured lineup ID/participant stays the same.
- **Affected files/SQL:** `submit_lineup`, `contest-service.ts`, `scoring.ts::rankEntries`.
- **Ambiguity:** the field is both latest successful save and contest tie precedence.
- **User consequence:** a valid swap, or resaving identical picks, can change equal-score ordering and Podium Points.
- **Risk:** high, award changes without score changes.
- **Later decision:** first valid entry time versus latest save time versus another explicit tiebreak. Do not add a timestamp column here.

### C3 — Delayed capture and a future-player swap

- **Current implementation:** while capture is delayed, SQL can accept a swap of an unstarted player after first slate kickoff, retaining already-started slots. The replacement save timestamp is after `lock_at`; later `lock_slate` requires `submitted_at < lock_at` and can omit the previously valid entrant.
- **Affected files/SQL:** `submit_lineup`, `lock_slate`, `sync-service.ts` lock orchestration.
- **Ambiguity:** on-time entry depends on scheduler execution order and a mutable timestamp.
- **User consequence:** the same permissible swap can retain participation if capture already happened, but lose participation if it has not.
- **Risk:** high, timing-dependent results.
- **Later decision:** durable on-time-entry evidence and capture behavior, approved together with C1/C2.

### C4 — Lineup changes are outside result input versioning

- **Current implementation:** aggregation reads `slates.stats_version`, then current participant lineups; `persist_results` checks that version. Saves replace picks without changing the version. A lineup can change after aggregation and before persistence without invalidating it.
- **Affected files/SQL:** `contest-service.ts::calculateContest`, `submit_lineup`, `persist_results`, `ingest_stats`, `adjust_score`.
- **Ambiguity:** the concurrency token covers stats/adjustments, not every result input. SQL row locks protect individual transactions but do not make the separate read/aggregate/persist workflow atomic.
- **User consequence:** a result may temporarily reflect superseded picks despite a valid input-version check. This is a code-inspection race; no hosted or concurrent runtime reproduction is claimed.
- **Risk:** high for scoring correctness; local coverage proves a save leaves the version unchanged, not the whole race.
- **Later decision:** result-input lineage/version policy covering lineup changes and tie inputs. No concurrency mechanism changed.

### C5 — Equal season-total ordering differs by display

- **Current implementation:** overview sorts finalized Podium Points, fantasy total, then display name. Standings table and dashboard sort the first two only, retaining their input member order on full ties. SQL standings does not specify ordering.
- **Affected files/SQL:** `ConnectedLeague` overview and standings branches, `app/api/leagues/route.ts`, `season_standings` view.
- **Ambiguity:** display-name versus source-order tie precedence; current-member UI aggregation also differs in season/history scope from the database view.
- **User consequence:** equal totals can show different ranks across dashboard/podium/table.
- **Risk:** medium, trust and migration drift.
- **Later decision:** season/history scope and deterministic display tie policy. Do not rewrite standings formulas or add a UI source-text regression test to canonize inconsistency.

### C6 — Historical qualification differs by metric

- **Current implementation:** FPPG/OPRK accept a broader historical set, including null-as-zero; game log requires completed regular-season non-null records; salary history additionally filters cutoff/identity/completeness and handles research completion/duplicates.
- **Affected files:** `contest-query.ts`, `opponent-rank.ts`, `player-detail.ts`, `salary-history.ts`, `model-data.ts` for the separate projection path.
- **Ambiguity:** shared source tables do not imply shared metric population. A null score, nonfinal/DNP row, or research-completed row can count differently.
- **User consequence:** displayed FPPG, log totals/row count, OPRK inputs, and salary evidence can disagree.
- **Risk:** high if extraction silently changes denominators or salary inputs.
- **Later decision:** define each metric's qualified population and correction policy explicitly. No harmonization here.

### C7 — Current availability warning versus published eligibility

- **Current implementation:** display refresh can show OUT while frozen `available_for_game` remains true. RPC reads the frozen flag; Builder additionally reads mutable catalog `active`. Provider normalization and provisional publication have different doubtful/unknown exclusions.
- **Affected files/SQL:** `availability.ts`, `availability-refresh.ts`, `contest-query.ts`, `ConnectedLeague` player adaptation, production/provisional publishers, `submit_lineup`.
- **Ambiguity:** warning, selection permission, and publication decision operate at different observation times and with different policies.
- **User consequence:** a warned player can remain submit-eligible, or client selection can be disabled while SQL still accepts the saved pool player.
- **Risk:** high, rejected expectations and accidental eligibility changes.
- **Later decision:** frozen versus refreshed eligibility, unknown/doubtful policy, and client interpretation. No data/eligibility writes here.

## Database privacy and fresh-schema/migration parity

All eleven ordered migrations through `20260919140914` must be considered. An early function in `schema.sql` is overwritten later; first-definition inspection is insufficient.

| Layer | Fresh `schema.sql` | Ordered migration chain | Protected intent / verification gap |
| --- | --- | --- | --- |
| `lineup_read` | Owner before first slate kickoff; other league members afterward. | Same header rule. | Header visibility does not imply visibility of all picks. |
| `picks_read` | Phase 2A Task 2B aligns the policy with member-and-owner-or-player-kickoff via `slate_players`/`games`. | Existing privacy migration already installs that rule. | Local creation paths must both hide future-game opponent picks after first slate kickoff; hosted parity remains unverified. |
| Latest submission | Per-player timestamp locking/late swaps; service-role-only invoker RPC. | Individual-locking migration installs the same rule. | Transaction/slot/cap/uniqueness behavior can be compared locally. |
| Sensitive submission audit | `scoring_audit` authenticated SELECT plus member-scoped `league_read`; save audit detail contains all `player_ids`. | Same grants/policy/detail; privacy migration changes only picks. | Potential alternate pre-reveal path if these grants/policies are deployed and reachable. Exposure is not an approved fixture. |
| API redaction | Same application code for either DB creation path. | Same. | Phase 2A Task 2B reveals an opponent ID only with a finite, mapped kickoff at/before a valid supplied time; unknown reveal eligibility stays hidden. |
| Client interpretation | Status-based opponent hiding in live rows. | Same application code. | It cannot repair raw response/table/audit visibility. |

`submit_lineup`, `lock_slate`, and `persist_results` are `SECURITY INVOKER`, revoked from PUBLIC/anon/authenticated and granted to service_role. Member lookup functions live in `private`, use SECURITY DEFINER with fixed search paths, and have explicit grants. Main tables have RLS; `season_standings` uses `security_invoker=true`. The privacy migration leaves these shared controls in place.

**Task 2 deployed-state verification:** inspect the actual migration ledger, `pg_policies`, table/column/sequence privileges, effective role privileges, relevant `pg_get_functiondef` output/search paths/security modes, view options, and publication membership. Verify role-scoped owner/opponent/nonmember reads of headers/picks/audit and API redaction using already-existing safe test actors/data. A service-role read does not prove RLS enforcement. Redact sensitive evidence; never export hidden player IDs into logs/reports.

**Hosted verification blocker — 2026-10-05:** project metadata access was denied during Task 2. The hosted migration ledger, effective policies/grants, Data API reachability, and role-scoped behavior remain unverified. This establishes neither production safety nor a production vulnerability. Hosted verification is required before applying a database policy migration; a local schema/test result does not substitute for it. Hosted review remains read-only: no fixture creation, writes/RPC submissions, clock changes, sync/publish/ingestion/rollover, or policy repairs.

### Sensitive audit read boundary and smallest future migration

Repository evidence is specific: `scoring_audit.detail` is JSONB; the latest `submit_lineup` writes `lineup_id`, the complete `player_ids` array, and `salary` on **every** save. Both fresh SQL and the ordered migration chain grant authenticated SELECT and use member-scoped `league_read` on the audit table. The lineup privacy migration changes only `lineup_players.picks_read`. Thus a readable `lineup_submitted` audit could reveal future opponent choices, including replaced choices retained by older save events, without going through API redaction. This is a repository risk requiring hosted verification, not a confirmed deployed exposure.

No current route/component/server read selects or serializes `scoring_audit.detail`. The commissioner form promises a reason "visible in the audit history", but no audit-history view is implemented in the inspected paths. Commissioner adjustment/recalculation uses service-role RPCs and returns contest results; invitation returns its code. These workflows do not require authenticated audit SELECT.

**Phase 3C-1 local resolution — 2026-10-09:** the release-gate audit reproduced the pre-reveal audit exposure in PGlite for both the fresh schema and the ordered migration chain. New migration `20261009194159_scoring_audit_server_only.sql` and fresh-schema parity remove `league_read`, revoke PUBLIC/anon/authenticated table privileges, and remove separate column SELECT grants. Audit rows, submission/finalization RPCs, scoring rules, and service-role access remain intact. The two previously failing TODOs are now required passing denial assertions for owners/commissioners, opponents, nonmembers, and anonymous clients, including retained older submissions and partial reveal. Service-role submission, settings, finalization, and adjustment audit writes pass; table/column/policy/RPC/view parity and idempotent grant hardening are tested locally. The following future-migration guidance records the original Phase 2A state. **Nothing has been applied remotely; hosted grants/RLS and deployment parity remain UNVERIFIED because project access was denied.**

After hosted verification and an explicit check for required audit-read workflows, the smallest conservative future migration would be confined to **authenticated reads of `scoring_audit`**: if direct member audit reads are not required, revoke direct authenticated SELECT and remove its broad member read policy. Preserve service-role access, transaction audit inserts, all stored rows/revisions, and commissioner mutation authorization. Do not delete history, rewrite audit payloads, alter submission/finalization RPCs, or add commissioner access to hidden opponent picks. Verify effective/inherited grants and apply equivalent definitions to fresh SQL and a separately authorized forward migration. This option is conditional, not authorization to apply it now.

If an audit-history product view is later required, explicitly approve its read contract first. Expose an allowlisted projection through a membership-checked server read; do not return arbitrary `detail` JSON. Submission detail can be owner-only, while selected non-roster events can supply safe history fields. First slate kickoff must never reveal the entire nine-player submission array. Any eventual opponent submission-history access must wait for every referenced player's verified reveal condition and fail closed on missing mappings; commissioners receive no pre-reveal bypass.

Future verification must cover owner/opponent/nonmember effective reads, mixed early/late picks, old saved submission events, and the absence of alternate view/function grants. Independently confirm service-role audit writes and commissioner adjustment/recalculation still succeed without changing stored audit history. No audit grant/policy migration is included in Phase 2A Task 2B local hardening.

## Executable coverage and validation boundaries

| Contract | Existing coverage reused | Focused baseline additions |
| --- | --- | --- |
| Scoring/formulas/rounding | `scoring.test.ts`; stored-rule/partial-merge test in `sync.test.ts`; production model fixtures in `salary-v2-production.test.ts`. | Exact edge cases only where missing in `product-contracts.test.ts`. |
| Roster/FLEX/cap/unique | Broad invalid cases in `scoring.test.ts`; basic transaction in `database.test.ts`. | Exact slots, complete FLEX rosters, inclusive cap, and matching canonical/migrated SQL acceptance/rejection. |
| Points/order | Point-count matrix/conservation/deterministic ties in `scoring.test.ts`. | Explicit timestamp/ID order and tied cutoff awards; SQL distribution/persistence parity. |
| Lock/swap/submission/capture | Existing DB lock/finalize/correction coverage. | Started-slot protection, future-player swap, transaction rollback, saved salaries, mutable timestamp, one-time participation, version gap. |
| Reveal | `contest-query.test.ts` owner/future-player hiding and exact kickoff boundary; membership-first query guards. | Phase 2A Task 2B adds unknown/malformed kickoff and incomplete-pool API checks, and requires secure per-player reveal on both fresh SQL and ordered migrations. No expected exposure assertions. |
| Audit privacy | Repository grants/policies and full submission payload inspection. | Originally two explicitly failing TODOs documented the Phase 2A risk. Phase 3C-1 converts them into required deny-read and service-write tests on fresh SQL and ordered migrations; hosted verification is still required. |
| Standings | Existing finalization/results checks. | Final-only database aggregate inputs. UI ordering inconsistency remains documented. |
| Current reads/metrics | Existing explicit query/DTO allowlists; `model-data.test.ts` metadata sanitizer. | Repair stale mock/DTO expectations to today's safe fields and add focused metric characterization where practical. |

The original database fixture placed all games in 2025 while submitting against a future slate; the new per-player RPC correctly rejects it before availability validation. Test-only timing corrections restore the intended path and move both slate/game clocks together for simulated capture. Contest mocks/sanitizer expectations also predate current metric reads/DTO fields; updates preserve explicit field allowlists and private-payload rejection rather than weakening assertions.

The database test helper loads only actual timestamp-named SQL migrations. macOS `._*.sql` sidecars are not migrations and are left untouched; feeding them to PGlite caused binary-parser errors before any migration parity could be tested.

Two sync fixtures also omitted published `(slate, game, player)` pairs now required by the current stat-input guard. They are corrected in memory without weakening unpublished-player rejection, failure isolation, dry-run, or zero-write assertions.

Use the repository's installed Node/tsx and local PGlite only:

```sh
node --conditions=react-server --import tsx --test tests/scoring.test.ts tests/contest-query.test.ts tests/product-contracts.test.ts
node --conditions=react-server --import tsx --test tests/database.test.ts tests/product-database-contracts.test.ts tests/model-database.test.ts
node --conditions=react-server --import tsx --test tests/sync.test.ts tests/model-data.test.ts tests/salary-v2-production.test.ts
node node_modules/typescript/bin/tsc --noEmit --incremental false
```

PGlite is in-memory and the query/provider fixtures intercept requests. No production credentials, hosted connections, cron routes, operator mutation jobs, or browser/E2E runs are needed. The root TypeScript include also covers pre-existing untracked scratch files; report unrelated errors without modifying them. Runtime files must not be edited just to make characterization green.

Passing local checks proves the exercised inputs and creation paths; it does not prove hosted deployment parity, races, concurrent PostgREST behavior, every historical dataset, or closure of the audit read boundary. Phase 2A Task 2B turns the former fresh-schema picks privacy TODO into an ordinary required assertion. Two audit-privacy TODO assertions still fail against current repository policy; no security TODO counts as passing coverage.

Historical Task 1 validation on Node 24.19.0: the three targeted groups above reported **83 passed**, **30 passed plus one TODO**, and **41 passed**, with zero unexpected failures. Those counts describe the characterization baseline, not validation of Phase 2A Task 2B changes. The fresh-schema picks TODO exposed a local policy gap now addressed by per-player policy parity; future-player exposure was never an accepted expected result. TypeScript checking of tracked files plus the new test files passed with zero diagnostics across 182 root files. The unchanged repository-wide configuration reported 34 diagnostics exclusively in pre-existing untracked `scratch/test_api_flow.ts`, `scratch/verify_publish.ts`, and `scratch/verify_publish2.ts`; these files were not repaired or removed. No build/browser/hosted check was run.

Phase 2A Task 2B local validation (2026-10-05): **60 domain/contest tests passed** on the final redactor, and **32 database checks passed with two audit-security TODOs**, exercising fresh SQL and ordered migrations. Both TODO assertions execute and fail against the still-unmodified audit read policy; they are not passing privacy coverage. Tracked-file TypeScript checking passed with zero diagnostics across 182 root files, and focused lint passed for the changed TypeScript files. No hosted access, browser checks, production jobs, or remote migrations occurred; pre-existing untracked files were left untouched.

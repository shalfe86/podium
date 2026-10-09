# Contest contract boundary

Phase 2B-1, starting at `17160fad91cb4fbf26108b9d477dcdc69831579e` on `podium-v2`.

`loadContest` performs its existing membership check, queries, privacy filtering and metric enrichment, then calls `lib/server/contest-mapper.ts`. The mapper explicitly projects those values into `lib/contracts/contest.ts`. `/api/contest` serializes `ContestResponse` with the existing no-store/error behavior. Contracts import only pure domain types and contain no provider, database client, React, Next.js or browser dependencies.

## Complete boundary map

| Previous response field | Existing source | Canonical field | Current consumers / character |
| --- | --- | --- | --- |
| `userId` | Authenticated user argument | `context.userId` | Owner/draft/member selection; member-private context |
| `season` | Selected slate metadata in current-season FPPG read | `context.season` | Builder/profile period; selected context, nullable |
| Query league/slate IDs; already-read week | Validated request arguments and same slate metadata | `context.leagueId`, `slateId`, `week` | Contest identity; no new query or current-period resolver |
| `pool` | Weekly salaries joined to player catalog/games, existing enrichment | `players`, `games` | Lineup, Player Select, profile entry, Game Day and best-lineup comparison; catalog/pricing, derived metrics, current availability and live games |
| `lineups` | Existing privileged lineup read, followed by fail-closed redaction | `lineups` | Saved draft/entrants/opponent comparison; member-private, identity-filtered before serialization |
| `results` | Existing privileged weekly results ordered by finish | `results` | Live ranking, provisional/final results, commissioner participant selection; member-private scores, existing order |
| `distribution` | First selected weekly distribution or null | `distribution` | Settings/participant/award labels; captured contest rules |
| `stats` | Player game stats joined to selected slate | `scores` | Player stats, player scores, best-lineup comparison; existing normalized sport stats and fantasy values |
| `events` | Latest twenty persisted live events in existing descending order | `events` | Game Day stat-change feed; persisted deltas and before/after stats, not visual animation state |
| `availability` | Frozen `slate_players` fields | `availability` | Builder eligibility plus display fallback; frozen eligibility, not latest display status |

The same endpoint can be requested for a historical slate. Mapping does not reinterpret current versus historical values or recompute results. Member names/images, league settings/name, slate phase/first kickoff and selected-week navigation still come from `/api/league`; no member list or speculative permissions were added to the contest response.

## Player and game values

| Existing value | Product contract value |
| --- | --- |
| `player_id`, `game_id` | `playerId`, `gameId`; original stored identities |
| `nfl_players.name`, `position`, `team_id` | `name`, `position`, `team` |
| Catalog `injury_status`, `jersey_number`, `active` | `injuryStatus`, `jerseyNumber`, `active` |
| `salary`, `expected_fantasy_points` | `salary`, `expectedFantasyPoints` |
| `current_season_fppg`, `opponent_rank` | `currentSeasonFppg`, `opponentRank` |
| Sanitized `projection_confidence`, `projection_summary` | `projectionConfidence`, `projectionSummary` |
| Sanitized latest `current_availability` | `currentAvailability`: status, injuryStatus, capturedAt, practiceSquad |
| `games.id`, home/away, kickoff/status/clock/scores | `GameSummary`: gameId, homeTeam, awayTeam, kickoff, status, clock, homeScore, awayScore |

Games are grouped by their existing ID using the same Map ordering/replacement behavior already used by ConnectedLeague. The selected salary's game foreign key connects each player to that game. Opponent/home-away interpretation stays in the existing UI assembly. No schedule ID, period, possession, drive or provider payload is invented. Nullable game clock values remain null; the existing domain `Game.clock` type now accurately permits them.

`NumericValue` preserves number/string transport values where existing clients already apply `Number(...)`. There is no new rounding, projection fallback, metric qualification or missing-value normalization. Current display snapshots and frozen eligibility remain separate contracts; the existing UI keeps its status/availability/practice-squad interpretation.

## Lineup and privacy boundary

`SavedLineup` contains only the already-selected header ID, user ID, submitted/locked timestamps and ordered slot data. Slot indices are copied, never renumbered or sorted by the mapper. Salary snapshots and per-player locking metadata are not selected by this endpoint and were not added.

`VisibleLineupSlot` is a discriminated union. Hidden slots contain only `slot` and `visibility: 'hidden'`; they have no player/game identity or salary. Visible slots retain their player ID. The mapper accepts already-redacted records and never consults the pool to recover an unknown/hidden pick. Owner behavior and the finite kickoff-at-or-before-server-time reveal predicate are unchanged. The privacy helper's only change here is a generic TypeScript parameter retaining selected header types; its executable body is identical.

The explicit projection excludes audit payloads, provider/model details, unselected source fields and invented owner/commissioner data. Public catalog IDs/sport events are distinct from the protected member-to-selected-player association. Hosted RLS/grants/RPCs and `scoring_audit` accessibility remain unverified and unchanged; see `product-contracts.md`.

## Temporary client bridge and removal boundary

`lib/adapters/legacy-contest.ts` converts canonical values back to the existing ConnectedLeague input names and restores the `hidden` sentinel. It renames/copies values only. Null collections stay null; temporary non-null assertions retain the existing UI assumption that successful reads contain arrays, without introducing new missing-data fallbacks. New feature consumers must handle the canonical nullability explicitly. The component still assembles DemoState-compatible players, games, entries and local draft inputs with its existing formulas/defaults. Builder, Player Select, profile and Game Day UI are not redesigned.

The former inline `Contest` type is removed. The formatting module keeps a compatibility `LineupPlayer` re-export of the existing domain Player type instead of owning another public data definition. Local draft state remains in Builder; no draft or animation state enters the API contract.

Phase 2B-2 moves production Lineup off this bridge; see the feature boundary below. Overview/Game Day, standings, history, members and the existing shared league projections still use the legacy contest/assembly path. Remove the adapter as those consumers migrate. Do not copy its temporary database-style names into new feature APIs. The broad endpoint, ConnectedLeague monolith, separate league-response types, duplicated metadata reads, and stable/live transport ownership deliberately remain. Phase 2B-3 will address stable/live separation independently.

## Lineup feature boundary (Phase 2B-2)

`lib/features/lineup/lineup-view-model.ts` owns `LineupViewModel`, a plain feature contract. `toLineupViewModel` in the adjacent `contest-lineup-mapper.ts` consumes `ContestResponse` directly plus the existing selected league name, week, phase and season fallback from ConnectedLeague. It does not fetch, resolve periods, recompute metrics, or make privacy decisions.

| Group | Purpose / preserved interpretation |
| --- | --- |
| `context` | League name, selected week, existing phase and profile season; no new current-period policy |
| `roster` | Only the viewer's saved player-ID sequence and submission-present flag; preserves the existing sort by slot, then map, rather than changing sparse-slot interpretation |
| `players` | Current Lineup/Player Select/Profile inputs: identity, position, team/opponent, game ID, salary, existing metrics/projection values, sport stats, display availability and eligibility input |
| `games` | Existing pure domain Game facts required by locking/display/profile widgets; no provider responses or new game-state inference |

Player `available` keeps the existing catalog-active AND frozen-contest-eligibility interpretation, including the existing missing-snapshot fallback. Latest display status/raw status/practice-squad metadata remain separate fields. An OUT display status does not independently change submission legality. These interpretations were moved from the old assembly unchanged, not normalized. Saved salary snapshots are not part of the contest endpoint, and Builder continues to use the same player-pool salary facts.

`expectedFantasyPoints` preserves nullable numeric transport values in the serializable model. `lineupPlayersForEditing` is a narrow compatibility projection into existing pure domain Player values for the rules and widgets: it performs the same Number conversion and restores the former NaN for absent projections locally. It does not substitute FPPG or compute a projection. This compatibility helper can disappear when those widgets accept the feature player type directly.

Builder accepts `model` plus `onSubmit(playerIds)`, busy/demo flags and the existing Game Day feedback link. Draft IDs, submitted-in-this-session IDs, selected slot/player, picker view, search/filter/sort/scroll, feedback, submitting state and the one-second/focus clock remain client-owned. Minimum-completion, insertion/FLEX relocation, lock checks, late-swap reconciliation, dirty-state handling and failure-retaining-draft logic remain in their existing locations. No endpoint, query, timer, navigation or markup changes accompany this boundary.

Demo alone imports `DemoState` into `lib/demo/lineup-adapter.ts`, converting its persisted practice roster into the same model. Demo's mutation wrapper retains the `draft` action; production retains `/api/lineups` through ConnectedLeague. The production feature and Builder do not import DemoState or the legacy contest adapter.

No opponent lineups, lineup header IDs/timestamps, audit data or private diagnostic payloads enter this model. An unexpected hidden owner slot stays the opaque `hidden` sentinel; the mapper never reconstructs it from the pool. Server redaction and its fail-closed unknown-kickoff behavior remain untouched. Public player catalog IDs are not opponent selections. Hosted RLS/grants/RPC verification remains an outstanding production gate.

Explicit league/slate/period context extraction can be scoped without resolving the known current-period contradictions. Stable-player-pool/live transport separation still needs shared context and transport-ownership work; the broad fetch, polling and Realtime code are deliberately unchanged. Pure editing rules are now extracted as described below.

## Pure Lineup editing rules (Phase 2B-3)

`lib/features/lineup/lineup-editing.ts` now owns the existing `insertPlayer` and `minimumCompletion` implementations. Builder imports both; production and demo use the same rules. Their executable bodies are unchanged. Inputs are readonly roster-ID arrays, minimal player facts (identity/position; salary additionally for completion), and the already-computed lock-ID set for insertion. Outputs are a new roster array or null, and additional completion cost or null. Inputs are not mutated. The existing shared `ROSTER` and `fits` remain in the pure domain module; no constants or SQL enforcement were reorganized.

Insertion chooses the first empty compatible slot in roster order. If none exists, it may relocate an unlocked FLEX player into the first empty matching positional slot and put an eligible incoming player into FLEX. It does not overwrite occupied slots, independently reject duplicate IDs, check budget/availability, or determine kickoff locks. The unchanged Builder toggle/validation/eligibility/lock checks retain those responsibilities.

Completion preserves the current positional-first, salary-sorted calculation with FLEX last. It can reassign a found FLEX player to an empty same-position slot in its working copy. Selected IDs are excluded and remaining IDs cannot be reused. Missing compatible candidates return null; filled slots with unknown IDs are still treated as occupied. Caller-provided pools remain authoritative for filtering. This is not a new optimizer or a complete legality validator. The $50,000 comparison remains in Builder, including its inclusive boundary; fractional costs are not rounded.

The Builder function, including all state, effects, timers, handlers, submission/late-swap reconciliation and JSX, remains text-identical to the starting commit. No lock policy or submission logic was extracted. Seventeen focused tests characterize placement, FLEX relocation, duplicate/replacement helper scope, completion, cap boundaries, incomplete pools and immutability. Before replacing the inline helpers, a temporary oracle loaded their exact starting-commit implementations and confirmed parity across 18,480 insertion and 3,076 completion cases. No duplicate reference implementation is shipped.

Next foundation: extract explicit selected league/slate/period context while preserving the existing differing meanings of current. That boundary should precede stable-player-pool/live transport separation. Lineup controller extraction is now easier, but timer, reconciliation and submission ownership should be scoped separately rather than bundled into the context task.

## Explicit period contexts (Phase 2B-4)

`lib/contracts/league-context.ts` owns plain identity/period facts; `lib/features/leagues/period-selection.ts` owns query-independent selection. `ContestContext` composes `SelectedContestContext` and retains its exact fields and compatibility identity exports. No API response keys change. LineupViewModel remains unchanged. ConnectedLeague now resolves local selected and status-live contexts separately, but continues requesting/rendering the selected slate for every existing destination.

### Glossary

| Term / contract | Exact meaning |
| --- | --- |
| `LeagueIdentityContext`, `LeagueSeasonContext` | League ID and, where known, its stored `current_season`; not calendar year or an operational target |
| `SeasonWeek` | A supplied, non-null season/week pair; no resolver or default |
| `ContestIdentity` | League/slate pair, suitable for future scoped transport keys |
| `SelectedContestContext` / existing `ContestContext` | Requested/loaded contest identity plus nullable season/week metadata; ContestContext adds viewer identity |
| `SlateSelectionFacts` | Plain slate ID/week/status/stored lock-time inputs; `firstKickoff` copies `lock_at`, never derives it from games |
| `SelectedLeagueSlateContext` | Local view selection in the stored league season, with nullable metadata when the selected ID is absent from the list |
| `PlayingSlateContext` | First **stored status-live** candidate in the supplied league list; no clock/game-state inference or claim that all live slates are loaded |
| `LeagueViewContexts` | Keeps selected and playing identities separate; selecting history never makes it playing |
| Landing slate | Existing live → earliest future upcoming → latest past kickoff algorithm, with input-order ties and caller-specific query scope |
| `DashboardDisplayPeriod` | Existing `currentPeriod` response projection; its lineupsOpen indicator requires upcoming status and strictly future lock time |
| Selected display phase | Upcoming becomes live at or after stored lock time; absent/invalid upcoming metadata retains the old upcoming fallback |
| Historical selection | A selected status-final slate. The history list contains final candidates ordered by descending week; no new historical route/type/resolver is invented |
| Enterability | No universal period contract exists yet. Dashboard's pre-kickoff indicator and Lineup's per-player editing policy remain distinct |
| Operational target | Job-specific supplied or queried period, documented below; never implicitly substituted for local selection |

### Resolver map: inputs, outputs, callers and fallbacks

| Feature / current owner | Inputs and meaning | Output / existing fallback |
| --- | --- | --- |
| Dashboard `/api/leagues` | Earliest-joined memberships; first membership's `leagues[0].current_season` exactly as previously accessed; up to 100 global slates ordered lock ascending | `resolveDashboardLandingSlate`: filter that season unless null, then landing algorithm. Same slate applies to all cards. Display season falls back to the same membership season; week/status/lock null with no candidate |
| League landing `/api/league` | Requested league's stored season; up to 20 season slates ordered lock descending | `resolveLeagueLandingSlate`: same selection sequence, distinct bounded/ordered inputs. Existing activeSlateId and lineup-status query use the same selected source row; null if none |
| Overview / Game Day | Local chosen ID, server landing ID, supplied league candidates | `resolveLeagueViewContexts`: valid explicit choice → landing ID → first non-final → first candidate → empty. Game Day still renders this selection, including history. Playing context is separate and does not replace it |
| Lineup | Local selected week/phase; loaded ContestResponse season | Same selected week-or-1, loaded season-or-stored league season, and display phase. Frozen eligibility and individual kickoff editability remain separate; no enterable-week resolver added |
| Standings | League results returned by `/api/league`; provisional=false | Aggregates all returned finalized results; there is no season filter on that result query. Selected week does not redefine totals |
| Results/history | League-season slate list plus returned results | `resolveFinalizedHistorySlates`: final status only, descending week. Clicking a row changes local chosen ID and existing live tab; no durable URL. Empty list/undefined loading behavior preserved |
| Contest enrichment `contest-query.ts` | Explicit requested slate ID; separate metadata reads for OPRK and FPPG | Season/week come from that slate, not a wall-clock current week. Missing/error FPPG metadata yields nullable context. Latest display availability uses that period; OPRK retains its separate metadata/error behavior |
| Availability cron | Highest stored league season; non-final slates ordered week ascending | First live else first candidate, without a kickoff/time filter; no candidate returns no_current_open_slate. `refreshSlateAvailability` uses the supplied ID/season/week. Frozen slate eligibility is not refreshed by this display operation |
| Production salary publisher | Explicit caller/CLI season/week (or rollover's next schedule week) | `publishCurrentSalarySlate` validates and uses supplied period; “Current” in its name is not a current-week resolver. `podium_fantasy_salary_v2` unchanged. Provisional salary-service uses reviewed projection-run/catalog season/week and remains separate |
| History ingestion | now minus 8 days through now plus 1 day; regular-season schedule, latest kickoff first, limit 1 | Sweeps all regular-season games in that selected season/week; no candidate returns null period. Can select a future kickoff inside the window; does not use landing, league season or highest numeric week |
| Rollover | Successful, fully final historical sweep; Tuesday request flag | Next greater regular week in the same swept season, ordered week then kickoff, limit 1. Missing/current-incomplete/no-next cases unchanged; no automatic jump into a new season |
| Live sync | Non-final slates with lock between now minus 14 hours and now | Processes all matching IDs, not one playing/selected slate. Existing sync-service validation/reconciliation policies remain unchanged |
| Schedule page/API | Explicit season, otherwise calendar year; optional week | Loads supplied season/all weeks or supplied week. Page invalid inputs fall back; API validates/rejects. Not league-current resolution |
| Profile / commissioner / contest calculation | Explicit profile season or supplied slate ID | No current-period selector; uses the requested input. `primaryLeaguePath` chooses earliest joined league only and supplies no period |
| ESPN catalog sync | Supplied season (CLI default calendar year); supplied availability week or minimum returned event week | Provider/catalog snapshots use this period; it is not an application selected/playing context |

### Differences intentionally retained

Dashboard versus league landing shares a decision sequence but not scope/order: first-membership season versus individual league season; global oldest-lock-first bounded list versus season newest-lock-first bounded list. Multiple-live and tied-lock outcomes can therefore differ. The first membership's array-shaped relation access is preserved, not normalized; if actual relation data is object-shaped, its season fallback can remain null. Hosted shape/state is not established here.

Selected history versus Game Day is an existing navigation choice; selected and status-live context now make it explicit without changing that choice. Stored upcoming status can differ from the selected display phase after lock time. Dashboard selection accepts upcoming at kickoff (`>=`), its entry indicator uses `>`, and Lineup can permit per-player late swap after first kickoff. These are different policies, not a single enterable deadline.

Stored league season, calendar-year schedule defaults, highest-league-season availability targeting and rolling-window history ingestion can disagree around season boundaries/future test data. Rollover remains within the swept season. Standings can include returned results from other seasons. These differences are unresolved product/data-ownership decisions; no operational selection was changed.

Local selected context and loaded ContestContext may temporarily differ while the existing refresh resource retains a previous response. Existing display/profile fallbacks and refresh behavior remain unchanged; future transports must key responses by their loaded league/slate identity and characterize stale-response isolation explicitly. Do not disguise loaded payloads as the newly selected slate.

### Stable/live split preparation (not implemented)

Candidate stable data: contest/player/game identity, catalog metadata, game matchup/kickoff facts, published salary/projection summaries, selected-period FPPG/OPRK and frozen slate eligibility. They still need explicit invalidation for publication, schedule/stat corrections and period changes; stable does not mean an immutable kickoff. Current display availability is refreshable data and must not be frozen with eligibility.

Candidate live data: game status/clock/scores; player stats/fantasy scores; result rankings/points/provisional flags; safe lineup visibility/submission state; current distribution when participants change; persisted stat-change events. Member/league settings and the viewer's mutation-driven saved roster are separate context/feature data, not sport-tick data.

Game Day should own one league/slate-scoped live controller with Realtime invalidation and polling/visibility/online fallback. It must use the requested contest identity and preserve historical selection behavior until explicitly changed. Stable data should be loaded/invalidation-refreshed independently of live score ticks; no cadence, subscription, endpoint or cache changes are made here. Hosted RLS/grant verification remains a production gate.

Local validation on 2026-10-06: 84 focused period, contest-query, product-contract and LineupViewModel tests passed, including 13 new period cases. TypeScript passed across 194 tracked/task roots (pre-existing untracked scratch excluded). Extracted outputs matched exact starting-commit expressions across 2,000 dashboard, 500 league landing, 8,000 selected, 2,242 phase and 500 history cases. API query-call and ConnectedLeague JSX comparisons matched baseline. Focused lint passed apart from ConnectedLeague's existing unlabeled-control finding, reproduced on the starting commit. No hosted access, operational jobs, schema changes, browser tests or builds were required.

## Stable/live read boundary (Phase 2B-5)

Starting commit: `ff003a1be8e50c5d71e95c8ded2b96cef60d7be1`. The preparation above is now implemented with three plain contracts in `lib/contracts/contest-read-models.ts` and explicit mappers in `lib/server/contest-mapper.ts`.

| Read contract / loader | Data ownership | Refresh ownership |
| --- | --- | --- |
| `ContestStableData` / `loadContestStable` | Loaded ContestContext; player catalog, salary/projection summaries, FPPG/OPRK; game ID/matchup/kickoff; frozen `eligibility` | Initial load, league/slate selection, explicit mutation/retry reconciliation, known kickoff/matchup corrections |
| `ContestLiveState` / `loadContestLive` | League/slate/viewer identity; game ID/status/clock/scores; server-redacted lineups, results, distribution, player scores/stats, events | Existing score Realtime, polling, visibility/online and reconnect reconciliation |
| `ContestAvailabilityState` / `loadContestAvailability` | Loaded context and latest display observations (player ID, status, injury status, capture time, practice-squad flag) | Initial/selection load and explicit mutation/retry refresh; separately requestable, not score invalidation |

`/api/contest?league=...&slate=...&part=stable|live|availability` exposes each read. Omitting part retains the combined `ContestResponse` for compatibility callers. Auth, UUID validation, membership checks, no-store responses and failure status handling remain in the same boundary. There is no global cache, new route hierarchy or production migration.

### Query ownership and privacy

Each public read awaits the same membership check before constructing any data or privileged query. Stable retains the existing full pool and frozen-eligibility reads plus unchanged OPRK/FPPG qualification, paging, sanitization and error behavior. Its internal pool projection still retrieves existing joined game fields, but its mapper explicitly excludes sports updates and current observations. Live uses only a narrow pool projection `player_id,game_id,games(id,kickoff,status,clock,home_score,away_score)` and the existing five mutable groups: privileged lineups/results, member-readable distribution, player stats and latest twenty events. The narrow pool retains the same selected-slate filter and returned-pool mapping semantics; it does not recover missing identities from another source or broaden to all games.

Privileged lineup read → unchanged fail-closed `redactLineups` → explicit live mapper → serialized safe slots remains mandatory. Missing/invalid reveal facts stay hidden, owners remain visible and normal per-player kickoff reveal remains unchanged. Kickoff used for this server privacy check is read fresh with live game mapping; it is not serialized in live game state. No audit detail, pricing diagnostics or provider payload is introduced. Hosted RLS/grants/RPC and scoring_audit access remain unverified.

Availability reuses the existing selected-period snapshot query and timestamp/ID ordering/reduction. Missing/error slate metadata returns a nullable period and no observations. Missing observations compose as null. Frozen eligibility stays in stable data and is never derived from display observations. The UI keeps its existing availability fallback and filtering. Availability is no longer automatically re-read by sports ticks; no scheduled source or availability formula changes.

### Client compatibility and transport

ConnectedLeague starts all three URL-keyed resources in parallel and renders its existing compatibility view only after they can compose. `composeContestResponse` restores the unchanged canonical values consumed by `toLegacyContest` and `toLineupViewModel`; it performs no scoring, metric, reveal or eligibility decision. League/member settings remain in the existing league resource. Owner saved lineups remain in live temporarily because the current consumers need them; submission still forces league plus all-part reconciliation.

The same channel name, weekly_results league filter, games UPDATE slate filter, 250ms debounce, 60-second visible/online polling fallback and subscribed/reconnect handling remain. Contest invalidation now calls only the live refresh. Existing league reconciliation still runs where it previously did. Known supplied kickoff/home/away facts differing from a matching loaded stable game also invalidate stable data through that debounce; ordinary scores/status do not. Current observations do not join that score loop. Explicit mutations and Retry refresh all three parts, retaining forced-request reconciliation.

Responses are checked against the URL's requested league/slate before resource acceptance; existing abort, in-flight sharing, URL isolation and generation protection remain. Composition also requires matching league/slate/viewer identities, including the current league viewer, and complete live coverage of stable games. Historical selection never follows another playing slate automatically. No previous-scope payload is used as fallback. Independent same-scope reads can reflect successive database snapshots; this task introduces no cross-request database transaction/version contract. Incomplete game coverage waits for a complete read set instead of inventing game state.

### Code-path evidence and retained debt

The existing minimal mock fixture executes 14 queries for a combined refresh; live now executes 7 (membership plus six live/reveal groups). Live performs no FPPG history, OPRK history/position batches, full catalog metadata, salary enrichment or availability history reduction. It still reads the salary table's lean player/game association for privacy and game state. These are code-path counts, not measured latency or bandwidth improvements. Initial split loading costs 18 queries in that fixture due to separate authorization/metadata and game-mapping reads; no initial-load speedup is claimed. Production counts depend on existing pool/history batches and pages.

Retained debt: broad default endpoint, full internal stable projection, owner saved-lineup state in live, ConnectedLeague transport/composition ownership, legacy UI adapter, unpaginated pool semantics, explicit-only observation refresh, and independent snapshot consistency. A later Game Day controller should own these scoped live requests and transport without changing existing historical selection or refresh policy. Shell/design-system and Lineup-controller work remain separate.

Local validation on 2026-10-06: 118 focused contest/query/composition/transport, LineupViewModel, period and product-contract tests passed (34 new tests); the focused PGlite fresh-schema/migration privacy parity test also passed. Twelve comparisons against exact starting-commit loader/mapper code matched across six fixtures. TypeScript passed across 198 tracked/task roots with zero diagnostics. Focused lint passed apart from the unchanged ConnectedLeague accessibility finding. No hosted project access, operational jobs, schema changes, browser tests or build were used.

## Scoped contest resource ownership (Phase 2B-6)

`lib/features/contest/use-contest-resource.ts` now owns the selected-contest React lifecycle. Its scope is league/slate identity plus viewer identity when available; it never substitutes the playing slate for a historical selection. It returns composed `contest`, aggregate `error`/`refreshing`, existing `connection` feedback, scoped `stable`/`live`/`availability` resource states, and explicit `refreshLive`, `refreshStable`, `refreshAvailability`, `refreshAll` operations. Each part exposes accepted data/scope and its existing error/refreshing state. No global store or new transport is introduced.

The unchanged URL-keyed request implementation lives in `lib/client/use-refresh-resource.ts`. It retains abort/generation protection, in-flight sharing, forced same-scope replacement, no-store requests and last-known same-resource data after errors. Acceptance checks requested league/slate and known viewer identity before replacing data; composition also checks all three accepted scopes. Resolving/changing viewer identity reconciles the private resources through the acceptance callback dependency. The existing league resource remains in ConnectedLeague, with a narrow refresh callback injected into the contest hook because current transport also reconciles league standings.

| Trigger | Contest resources refreshed |
| --- | --- |
| Initial load or selected scope change | Stable, live, availability in parallel |
| Ordinary relevant score/game invalidation | Live only |
| Known matching-game kickoff/home/away correction | Live and stable |
| Visible/online polling, visibility/online reconciliation, Realtime subscribed reconciliation | Live only, plus the existing caller-owned league refresh |
| Explicit Retry or mutation reconciliation | All three; forced replacement remains available |

The transport effect is moved unchanged: one `league:leagueId:slateId` channel, `weekly_results` league filter, `games` UPDATE slate filter, 250ms trailing debounce, 60-second visible/online polling, existing offline/reconnect messages and complete channel/listener/timer cleanup. Availability does not join ordinary scoring invalidation. Submission still awaits forced league plus all-part refresh. ConnectedLeague keeps destination/navigation/history state, callbacks, commissioner operations, compatibility adaptation and unchanged JSX.

Focused local verification on 2026-10-06 covers actual controller/request bodies with fake requests, timers and channels, including historical scope, league/slate/viewer rejection, supersession, cleanup, error retention and composition after live updates. The six selected test files pass 127 tests; TypeScript passes across 200 tracked/task roots. Hosted RLS/grants remain unverified. Destination extraction, the legacy presentation bridge, owner-lineup/live coupling and independent-read snapshot consistency remain deferred.

## Focused validation

Existing contest query/value/privacy assertions run through the compatibility bridge to keep independent expectations for the old UI input. Small additional tests exercise canonical JSON serialization, hidden-slot identity exclusion, numeric/null preservation and nullable collections. Query whitelist, membership-first, ordering, metric, availability and failure tests remain required; serialization does not prove hosted database policy safety.

Local validation on 2026-10-06: 64 focused contest/domain tests passed; TypeScript checking passed with zero diagnostics across 185 tracked/task roots. Transpiled ConnectedLeague runtime code matches the starting commit after removing the explicit transport bridge. Focused lint passed on the changed non-TSX modules; the existing `jsx-a11y/control-has-associated-label` finding in ConnectedLeague was reproduced on the starting commit and left untouched. No browser/build, hosted access, production jobs or database mutations were needed.

Phase 2B-2 validation on 2026-10-06: 118 focused contest, product-contract, scoring, lineup-optimizer and view-model tests passed (seven new mapping tests). TypeScript passed across 189 tracked/task roots; pre-existing untracked scratch files were excluded. The Builder helpers are text-identical to the starting commit, and its entire state/effect/edit/submission/JSX body matches after only input-reference and callback renames. New modules, tests and demo integration pass lint. The existing Builder `react/react-compiler` EffectSetState finding and ConnectedLeague accessibility finding were reproduced on the baseline and left untouched. No browser, build, hosted access, schema changes or production jobs were needed.

Phase 2B-3 validation on 2026-10-06: 97 focused editing, view-model, product-contract, contest-query and lineup-optimizer tests passed, including 17 new characterization tests. TypeScript passed across 191 tracked/task roots. The new pure module and tests pass lint; Builder's existing EffectSetState finding was reproduced from the starting commit and left unchanged. Exact helper-body and complete Builder-function comparisons confirmed the extraction boundary. No browser/build, hosted access, infrastructure changes or production jobs were needed.

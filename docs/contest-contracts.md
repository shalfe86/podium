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

## Focused validation

Existing contest query/value/privacy assertions run through the compatibility bridge to keep independent expectations for the old UI input. Small additional tests exercise canonical JSON serialization, hidden-slot identity exclusion, numeric/null preservation and nullable collections. Query whitelist, membership-first, ordering, metric, availability and failure tests remain required; serialization does not prove hosted database policy safety.

Local validation on 2026-10-06: 64 focused contest/domain tests passed; TypeScript checking passed with zero diagnostics across 185 tracked/task roots. Transpiled ConnectedLeague runtime code matches the starting commit after removing the explicit transport bridge. Focused lint passed on the changed non-TSX modules; the existing `jsx-a11y/control-has-associated-label` finding in ConnectedLeague was reproduced on the starting commit and left untouched. No browser/build, hosted access, production jobs or database mutations were needed.

Phase 2B-2 validation on 2026-10-06: 118 focused contest, product-contract, scoring, lineup-optimizer and view-model tests passed (seven new mapping tests). TypeScript passed across 189 tracked/task roots; pre-existing untracked scratch files were excluded. The Builder helpers are text-identical to the starting commit, and its entire state/effect/edit/submission/JSX body matches after only input-reference and callback renames. New modules, tests and demo integration pass lint. The existing Builder `react/react-compiler` EffectSetState finding and ConnectedLeague accessibility finding were reproduced on the baseline and left untouched. No browser, build, hosted access, schema changes or production jobs were needed.

Phase 2B-3 validation on 2026-10-06: 97 focused editing, view-model, product-contract, contest-query and lineup-optimizer tests passed, including 17 new characterization tests. TypeScript passed across 191 tracked/task roots. The new pure module and tests pass lint; Builder's existing EffectSetState finding was reproduced from the starting commit and left unchanged. Exact helper-body and complete Builder-function comparisons confirmed the extraction boundary. No browser/build, hosted access, infrastructure changes or production jobs were needed.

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

Remove the legacy adapter as individual production features begin accepting product contracts/view models. Do not copy its temporary database-style names into new feature APIs. The broad endpoint, ConnectedLeague monolith, separate league-response types, duplicated metadata reads, and stable/live transport ownership deliberately remain. Phase 2B-3 will address stable/live separation independently.

## Focused validation

Existing contest query/value/privacy assertions run through the compatibility bridge to keep independent expectations for the old UI input. Small additional tests exercise canonical JSON serialization, hidden-slot identity exclusion, numeric/null preservation and nullable collections. Query whitelist, membership-first, ordering, metric, availability and failure tests remain required; serialization does not prove hosted database policy safety.

Local validation on 2026-10-06: 64 focused contest/domain tests passed; TypeScript checking passed with zero diagnostics across 185 tracked/task roots. Transpiled ConnectedLeague runtime code matches the starting commit after removing the explicit transport bridge. Focused lint passed on the changed non-TSX modules; the existing `jsx-a11y/control-has-associated-label` finding in ConnectedLeague was reproduced on the starting commit and left untouched. No browser/build, hosted access, production jobs or database mutations were needed.

# Podium V2 performance — Phase 3B-1

Baseline: `acfce33e966dc8990338d82fbc74b16afb6039dd` on `podium-v2`.
Measured October 9, 2026. No main, hosted database, provider ingestion, schema,
scoring, privacy, or refresh-cadence changes.

## Measurement boundaries

Authenticated Preview measurement was unavailable: the existing Preview tab
remained on `/auth`. No credentials or production mutations were used. These
results establish local improvements, not production latency guarantees.

- **Browser:** real Next/React components on a temporary localhost fixture;
  480 players, eight games, nine members, three slates, an active ticker, and
  80 ms simulated API delay. Warm development builds; compilation excluded.
  Instrumented fetch and React Profiler captured requests, bytes, clicks and
  commits. Fixture APIs replaced hosted reads/Realtime. Temporary fixture files
  were removed after verification.
- **Server:** actual contest query functions with a deterministic paged database
  harness: 250 players, eight games, nine members, 3,500 player-history rows,
  600 team-history rows; 25 ms simulated latency per read, seven runs.
- **Lineup:** actual Builder in a hook harness, 480 players/eight upcoming games;
  three sequential trials of 60 one-second checks. CPU and call counts are
  harness measurements, not browser interaction latency.
- **Game Center:** saved ESPN fixtures, injected database/provider reads, and
  250 normalization samples. No real ESPN latency was measured.
- JSON sizes are uncompressed serialized payloads. HTTP compression, assets,
  document requests, Auth calls, and SQL execution time are separate.

## Measured improvements

| Optimization | Before | After | Explanation |
| --- | --- | --- | --- |
| Warm Overview → Lineup | 331.9 ms click → first Lineup commit; one 206.8 ms/5,299-byte RSC request | 84.0 ms; zero RSC/API requests | Native query-history navigation reuses the mounted league resource owner. Single warm browser samples; not a median/SLA. React render time itself was 66.0 → 67.9 ms. |
| Stable contest read | 15 reads; median 299.46 ms | 14 reads; median 227.33 ms | One authorized slate metadata read serves FPPG/OPRK; independent player/team history paging overlaps. Simulated DB latency. |
| Combined compatibility read | 21 reads; median 301.34 ms | 20 reads; median 249.62 ms | Same metadata reuse and history overlap; normal V2 boot still uses split resources. |
| Builder initial CPU | median 99.08 ms | median 30.05 ms | Eligible game IDs are computed once per game metadata change instead of formatting kickoff per player. Hook harness. |
| Builder 60 idle checks | 61 meaningful harness renders, 29,280 eligibility-format calls, 61 validation/completion calls each; median 4,451.86 ms CPU | one initial render, eight format calls, one validation/completion call each; median 1.19 ms CPU | Same second/focus checks publish time only when a game crosses its existing started/lock boundary. Backward-clock transitions and corrected metadata remain covered. |
| Same player open → close → reopen | two history requests; populated server fixture: 12 DB reads / 888 bytes across both | one request; six reads / 444 bytes | Mounted, player+season-scoped history retention. Browser also confirmed immediate accepted log on reopening, with no second request. No comparative latency claim. |

Unchanged server controls: live remains seven reads, median 52.24 → 51.89 ms;
availability remains three reads, 78.60 → 77.09 ms. These small timing differences
are noise, not claimed improvements. Every contest response's before/after
SHA-256 matched, including numeric values, ordering and redaction.

Navigation request counts refer to the interaction window. Later development
RSC reads occurred outside it (one 54.7 seconds after a Game Day click); their
cause/production behavior is unmeasured. This is not a claim that Next never
performs background RSC reconciliation.

## Structural improvements

| Path | Before → after | Boundaries |
| --- | --- | --- |
| Initial league boot | four API reads → four; fixture DB total 30 → 29 | League metadata resolves viewer/slate, then stable/live/availability start in parallel. No authorization shortcut. |
| Same-scope Overview/Lineup/Game Day | route RSC read → none; contest API reads already zero → zero | URLs, bookmarks, legacy aliases, modified clicks, browser back/forward and commissioner hash anchors preserved. Unused local-destination Link prefetch disabled. |
| Previously visited finalized week | three contest reads → two | Skip stable only within two minutes, maximum three mounted entries, keyed by league+viewer+URL. Live/results and availability still reconcile; active ticker scope is separate. Browser confirmed Week 4 → Week 3 → Week 4 sends only live/availability on return. |
| Current-week re-entry from history | three → three | Non-final stable data is never retained across scopes; current kickoff/eligibility corrections must reconcile. |
| Unrelated contest renders/refresh flags | four repeated compositions → zero in focused counter test | Accepted canonical join and legacy bridge reuse their input identity. A newly accepted live snapshot still recomposes. |

Explicit retries, post-mutation reconciliation and known stable corrections
bypass retained stable entries. Scope change aborts prior requests; generation
and identity acceptance remain intact. A same-URL last accepted snapshot stays
visible during refresh, even when a refresh fails. Retention expires on revisit;
it does not blank useful same-URL accepted content at a timer boundary.

Profile history uses a separate mounted eight-entry LRU, keyed by player+season,
with a 60-second acceptance-age limit. Hits do not extend expiry. Retry fetches,
errors are not cached, and aborted parsing cannot write history. No global,
persistent, cross-user private cache or all-player preload was added.

## Flow and query audit

Counts below describe the exercised fixtures/code paths, not all possible league
sizes. History and availability paging can add reads; Supabase Auth operations
are excluded from table-read counts. Counted queries are client round trips,
not an executed hosted SQL plan.

| Flow/resource | Requests and dependencies | DB reads after |
| --- | --- | --- |
| Auth → Leagues | one sign-in Auth request, then `/api/leagues`; authenticated timing unavailable | seven: four independent initial reads → three dependent reads; six without an active slate, four without memberships |
| Open league | `/api/league` → stable/live/availability in parallel | five metadata + 14 stable + seven live + three availability = 29 |
| Overview → Lineup / Game Day | no additional query-navigation request after accepted scope | zero |
| Lineup → Player Select | local view; no fetch; 80 matching QB rows mounted in 480-player browser fixture | zero |
| Player Select search/team/sort | memoized local list; no fetch | zero |
| Player Profile first open | one API; player → history/slates parallel → schedule/games/salaries parallel | six for populated fixture; reopen hit zero |
| Game Day live refresh | league reconciliation and live read; stable/availability remain untouched by score ticks | five + seven; no added lifecycle |
| First Finished Weeks visit | selected stable/live/availability parallel + one compact current-slate games read | 14 + seven + three + two |
| Another finished week | three selected reads; existing active scoreboard stays separately owned | 24; retained stable revisit ten |
| Game View | page auth/canonical identity read → one game API; API auth retained | one page identity read + three API reads pregame / five when provider players map; possible provider-ID/archive lookups add one each |
| Game View refresh | one game API; retained accepted display; final games stop periodic polling | same API reads; no new cache |
| Ticker on normal active scope | composes existing stable/live; zero extra requests | zero additional |
| Ticker while viewing history | one compact active-slate games resource, shared existing channel/cadence | two per active scoreboard reconciliation |

Authorization remains at each independent endpoint. Repeated membership checks
across separate API requests were retained. Merging them would require a larger
bootstrap/API change without hosted timing evidence. No speculative indexes or
schema migrations were added.

## Payload and render audit

| Representative resource | Before / after raw bytes |
| --- | --- |
| Browser `/api/league` fixture | 1,409 / 1,409 |
| Server stable fixture | 121,403 / 121,403 |
| Server live fixture | 46,398 / 46,398 |
| Server availability fixture | 36,585 / 36,585 |
| Combined fixture | 197,472 / 197,472 |
| Browser active games fallback | 1,765 / 1,765 |
| Game Center upcoming / final fixture | 514 / 14,397, unchanged |
| Populated profile fixture | 444 / 444; second request removed |

The larger 480-player browser fixture had 190,535-byte stable and 66,923-byte
current live responses. A retained final revisit avoids that fixture's full
stable payload; its live response is 66,911 bytes. No contract fields were
removed without proving all consumers. Stored event semantics remain unchanged.

Player Select's first 80-row open cost 191.4 ms React render / 198.5 ms to commit
in one local development sample; reducing it to one search match cost 8.8 ms.
That is a remaining profiling candidate, not evidence for immediate
virtualization. Existing local filters/sort, callbacks and scroll behavior were
left intact. No blanket `React.memo` or new dependency was added.

Game Day's warm transition committed in 88.8 ms in one final after-only sample, with
no added requests. Ticker has no independent clock timer, per-game API reads or
duplicate subscriptions. Its normal transport remains live-only, 250 ms
debounced Realtime and 60-second fallback polling. Deltas retain their existing
1.8-second visual lifetime. Accepted live refresh/error retention passed tests.

Game Center normalization was 0.12 ms median / 0.29 ms p95 for the final fixture
(21 plays, six drives, 18 players; raw summary 29,788 bytes). Provider reads are
summary/status/situation in parallel → dependent latest-play read, three or four
upstream requests. This genuine dependency and unmeasured network time do not
justify a speculative shared live cache yet. Game Center response/freshness and
refresh behavior are unchanged.

Client import boundaries were inspected: provider parsing/database readers stay
behind server endpoints; no server/provider module or new package was added to
client entry points. Production bundle size and production render CPU were not
measured. Development chunks were not used as production bundle evidence.

## Perceived UX and prefetch

Local destination switches retain the mounted shell/resource owner instead of
waiting for server route reconstruction. Profile hits expose accepted history
immediately. Final-week revisits avoid rebuilding stable data while fetching
fresh authorized results. First-time scope changes still show honest loading
until compatible resources arrive; no mixed-scope content is shown.

No blanket profile/game prefetch was introduced. Player Select already owns its
data, and Game View's upstream cost needs hosted measurement first. Removing
unnecessary local-query prefetch reduces work rather than moving it earlier.

## Bottleneck priority and remaining work

- **P0, addressed:** unnecessary same-league RSC navigation and one-second
  Builder rebuilds.
- **P1, addressed:** duplicate slate metadata, serialized independent histories,
  repeated recent profile reads, repeated finalized stable reads/composition.
- **P1, measurement pending:** real Auth/Preview latency, Game View ESPN/archived
  fallback latency, membership/query plans and initial history-enrichment cost.
- **P2, deferred:** Player Select first mount, remaining ConnectedLeague legacy
  mappings and unrelated root rerenders, large live/event payloads, production
  bundle analysis, narrower historical-result-only response. These need stronger
  measurement before further changes.

## Validation and release qualification

**396 focused tests passed**, covering contest/resource/privacy/context, navigation/history, Game Day/delta,
ticker, Game Center/provider/field/entry, Lineup/editing/select, profile, Overview,
destination/account and sign-in behavior. TypeScript passed with zero diagnostics across 259 repository-owned
sources and task additions, excluding 5,286 pre-existing untracked artifacts.
Focused lint preserves one pre-existing Builder reconciliation-effect compiler
diagnostic; no new diagnostic is accepted. No CSS changed; existing CSS-module
presentation contracts and localhost compilation remain valid.

Browser verification exercised loaded Overview → Lineup → Player Select,
search, first/reopened profile, Game Day, completed-week selection/revisit and
browser Back, with the live ticker present. The real authenticated Game View,
hosted Realtime, SQL timing/plans and full login flow were not inspected.

Ready for broader Preview performance testing. Before replacing main, perform
authenticated production-build navigation/device measurements, hosted privacy/
authorization verification, real live refresh/Game Center freshness testing,
and query/bundle profiling. The existing member-readable submission-audit risk
also remains unresolved in repository SQL; deployed exposure has not been
verified. See [product-contracts.md](product-contracts.md#sensitive-audit-read-boundary-and-smallest-future-migration).
It requires a separate privacy decision/verification before main replacement.
This task makes no claim that those release gates have passed.

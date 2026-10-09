# NFL game-center data audit

## Evidence and existing ownership

The audit read the repository and public ESPN resources on 2026-10-09. It did
not execute Podium sync/history jobs, read privileged league payloads, or mutate
hosted data. There were no saved game JSON/JSONL/NDJSON archives in the repository;
the older `tests/espn.test.ts` summary is a hand-built scoring fixture.

Existing ingestion is owned by `lib/providers/espn-provider.ts`,
`espn-parser.ts`, `espn-store.ts`, `lib/server/sync-service.ts`, and
`historical-ingestion.ts`. The live adapter fetches site scoreboards and summaries,
archives raw payloads in `provider_fetches`, and normalizes cumulative player/DST
statistics through the existing parser. It skips summaries for upcoming and
halftime games. Schedule identity comes from `nfl_schedule_games`; the slate-local
`games.schedule_game_id` connects contest players to that identity.

Public evidence captured for this task:

- [2025 TB at ATL summary](https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=401772830): final, 20 drives and 187 plays before fixture truncation.
- [2026 TB at DAL summary](https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=401872980): final, 21 drives and 183 plays before fixture truncation.
- [Upcoming PHI at JAX summary](https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=401872981): no drives or game-player box score; its team statistics are season averages.
- [Current scoreboard](https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard): upcoming and final games, with structured `status.period` and `status.displayClock`.
- [Core competition](https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/401872980/competitions/401872980): explicitly links status and situation resources.
- [Core status](https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/401872980/competitions/401872980/status): final, period 4, `0:00`.
- [Core situation](https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/401872980/competitions/401872980/situation): final-state `down: 0`, `distance: 12`, `yardLine: 70`, `isRedZone: false`, and a latest-play reference. This is not an active situation.
- [Referenced final play](https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/401872980/competitions/401872980/plays/4018729804255): its structured end agrees with that situation and identifies TB through `end.team`.
- [Structured pass play](https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/401772830/competitions/401772830/plays/40177283063): structured passer/receiver/tackler participants and separate participant-stat references exist here; they are absent from the site-summary play.
- The TB/DAL summary's interception `4018729802466` changes `start.team.id` from DAL to `end.team.id` TB, with a resulting first down at TB 25. The compact turnover fixture characterizes the resulting team and fixed coordinate; its constructed live situation test is not an actual live capture.

Compact captures live in `tests/fixtures/game-center`. Summary fixtures preserve
selected actual drives/plays from both halves, goal-to-go and final context; they
omit unrelated news, odds, logos, provider marketing and most duplicate plays.
They are not complete game archives. Tests explicitly label constructed live,
first/second-half and halftime variants. **No real active or halftime snapshot
was available during this audit.** The optional `drives.current` wrapper is
characterized by the existing parser, but was not captured in an active game.

## Availability matrix

“Raw verified” means observed in the captured provider JSON, not previously
available in a Podium canonical game model.

| Fact | Before this task | Verified provider evidence | Boundary / limit |
| --- | --- | --- | --- |
| Game identity, teams, score, status | Normalized | Scoreboard/summary competition | Canonical schedule identity and home/away mappings must agree. |
| Period / quarter | Combined into a clock label only | Scoreboard and core status `period` | Site summary final status often omits period; absence stays null. |
| Clock | Normalized combined label | Core status `displayClock`; play `clock.displayValue` | No quarter parsing in React. |
| Possession | Not normalized | Latest play `end.team` is a structured resulting team | No direct possession field was captured in situation. Accept only during live status when exact referenced play end agrees with situation. |
| Ball yard line | Raw verified | Situation and play/drive `yardLine` | Home-origin coordinate; not offensive own-yard line. |
| Down / distance | Raw verified | Situation and play start/end | Down 0/-1 means unavailable; valid active downs are 1–4. |
| Goal-to-go | Raw verified label | Start/end `shortDownDistanceText`, e.g. `1st & Goal` | Exact structured-label normalization; never English play text. No boolean captured. |
| Red zone | Not ingested | Core situation `isRedZone` | Use supplied boolean only; do not derive a new red-zone model. |
| Drive ID | Raw verified | `drives.previous[].id`, core play `drive.$ref` | Stable ID used for deduplication/corrections. |
| Drive start/end | Raw verified | Period number, display clock, yardLine/text | Completed boundaries cannot be treated as active state. |
| Drive description/result | Raw verified | `description`, `result`, `displayResult` | Current drive requires explicit current wrapper, referenced matching ID/team, and no completed result/end. |
| Drive yards/plays/elapsed | Raw verified | `yards`, `offensivePlays`, `timeElapsed.displayValue` | Preserve supplied values; no reconstructed drive totals. |
| Play ID | Raw verified | `id` in site and core play | Corrected same ID replaces an earlier observation. |
| Play text | Raw verified | `text` | Display only; never interpret scoring from narration. |
| Play sequence/order | Raw verified | Numeric-string `sequenceNumber` | Newest-first, bounded to 25; missing sequence stays null. |
| Play period/clock | Raw verified | `period.number`, `clock.displayValue` | Real final histories include both halves. |
| Scoring play / score after | Raw verified | `scoringPlay`, `homeScore`, `awayScore` | Preserve provider values; no fantasy-score calculation. |
| Play start/end yard line | Raw verified | Structured start/end `yardLine` | Keep fixed coordinate; `yardsToEndzone` alone is unsafe for PAT rows. |
| Player attribution | Absent from ingested summary plays | Core play participants + separate stat references | Requires extra ingestion and correction-safe scoring mapping before play-level fantasy impact. Deferred. |
| Team box score | Some fields consumed for DST scoring | `totalYards`, `firstDowns`, `turnovers` | Whitelist game keys; upcoming season-average keys are excluded. |
| Player box score | Normalized cumulative `Stats` | Passing, rushing, receiving, fumbles groups | Reuse `parseEspnSummary`; no second stat interpretation. |

## Coordinate and acceptance rules

ESPN `yardLine` is the fixed home-origin coordinate observed across two games:

- ATL home own 35 → 35; TB away own 40 → 60.
- DAL home own 30 → 30; TB away own 27 → 73.
- ATL goal line → 0; TB goal line → 100 in the ATL game.

`GameFieldPosition.yardsFromHomeGoalLine` makes that orientation explicit. It is a
schematic field orientation, not an assertion about which end a team defends in a
given quarter. Numeric `yardsToEndzone` can be zero on a PAT at another yard line,
so it is not blindly used to position the ball.

An active situation requires live status, valid down/distance/position, an exact
same-event latest-play reference, a mapped latest-play end team, and agreement on
down/distance/yard line. If sources race or disagree, the active situation is null.
Both the site summary and effective core status must report live. Final reported
by either source wins over an older live read; halftime reported by either source
suppresses active presentation until the sources agree again.
If core status is final but the summary is still nonfinal, normalization rejects
the inconsistent response. The server can use a consistent archive or unavailable
state instead of presenting older scores as final. When a final summary wins over
an older live core status, clock/period come only from the final summary; missing
final timing remains null.
Pregame, halftime and final suppress active situation and current drive. The
adapter never uses the last scoring team, root play team, team participants, or
last completed drive to guess current possession.

`meta.lastUpdatedAt` is not used as a correction-freshness guarantee: the captured
2025 summary reports an earlier game timestamp than individual corrected
`play.modified` timestamps. Server observation time is retained instead.

## Remaining gaps

Actual live and halftime provider snapshots remain a release-verification gate.
Direct possession and the active-drive wrapper need observation during a real
game; nullable state and strict agreement gates keep absent facts honest.
Play-level fantasy impact is deferred: structured core participants exist, but
Podium does not ingest their per-play statistics or maintain correction-safe
per-play fantasy scoring. Text parsing and cumulative-score-delta attribution
would produce misleading play impacts.

## Read, storage and refresh ownership

`/games/[scheduleGameId]` and `/api/games/[scheduleGameId]` use the canonical
schedule UUID. Authentication precedes privileged provider-mapping/archive reads.
The response is league-neutral and includes no lineup ownership or audit data.
Optional validated player context highlights an existing public box-score row.

No new persistence or migration is required for this first game-center view.
Existing `provider_fetches` retain coherent summary snapshots (including drives
and plays) for games captured by the current jobs. Stable play/drive IDs dedupe
corrections inside each snapshot; changed archive payloads remain separate
observations. The new endpoint writes nothing and does not run ingestion.
Core status/situation are read on demand and are not persisted. Historical
fallback therefore depends on existing captures; it never reconstructs an active
field situation after final.

The game-scoped client uses the existing abort/generation resource boundary,
with visible/online 60-second reconciliation and manual retry. Final games stop
regular polling, retaining visibility/manual correction checks. Accepted state
remains during refresh failures. Older archived observations, unavailable
replacements, wrong scopes, and final reopening are rejected. This adds no
league Realtime subscription and changes no fantasy refresh cadence.

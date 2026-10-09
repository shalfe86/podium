# V2 Game Day

`?view=live` renders `components/game-day/game-day.tsx` inside LeagueShell.
ConnectedLeague passes `toGameDayViewModel` the composed canonical contest,
explicit selected context, existing display phase and member names. The mapper
rejects loaded league/slate/viewer mismatches. It does not select a playing slate,
score players, rank results or decide reveal policy.

The page prioritizes the viewer's authoritative result, own submitted roster,
NFL scoreboard, weekly leaderboard and five persisted fantasy stat changes.
Leaderboard order, finish, ties, points and provisional flags come directly from
ContestResult. Compact rows include the top five and viewer; remaining entrants
remain available through an expandable section. Comparison, player-stat and Best
Lineup dialogs keep their existing callbacks and implementation.

Saved slot numbering remains 1–9. Only explicitly visible owner slots can join
player/game/score facts; missing or unknown visibility remains opaque. Opponent
picks are not in the view model. Slate-wide public events are never associated
with another member's lineup.

`useFantasyDeltas` receives only the controller's accepted live resource. Its
local baseline compares player fantasy scores and the viewer's result separately.
First observations establish baselines, duplicate values do not extend indicators,
negative corrections remain negative and each indicator expires after four seconds.
League/slate/viewer changes reset baselines. Request generations, aborts and stale
response rejection remain with the existing contest controller. The deltas do not
own fetching, polling or Realtime. They are hidden from assistive announcements;
the authoritative score stays accessible, and reduced motion disables movement.

Final selected slates are labeled historical/final without redirecting to the
playing slate. No results means an unknown score/rank, not a synthetic zero. NFL
upcoming games show kickoff, while started games use existing status/clock/scores.
The clock is displayed as supplied; quarter is not parsed in presentation.

Future NFL situation/drive/play expansion needs normalized provider-neutral
contracts and server projections. Current provider archives and defensive-event
parsing are not a public play feed. Durable situation fields and drive/play history
need schema additions; broader cumulative stats may reuse existing JSON/stat
tables. That expansion, durable routes, dialog redesign and hosted RLS verification
remain separate work.

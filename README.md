# Podium

A mobile-first Sunday fantasy football league app. Next.js 16 App Router, TypeScript, Supabase Auth/PostgreSQL/Realtime, with a separate private Sites build using the same application source.

## Run

Node 22.13+ and pnpm are required.

```sh
pnpm install --frozen-lockfile
pnpm dev
pnpm test
pnpm typecheck
pnpm build
```

The root route leads to the real account flow. Use `/auth` and `/leagues` for real accounts and connected leagues. `/demo` is an isolated demonstration only; it does not write to Supabase. Demo state is stored in browser session storage; calculations are performed by `/api/demo`. Demo requests never become production submissions or awards.

### Production configuration

1. Create a dedicated Supabase project. Do not reuse an unrelated database.
2. Apply the SQL files in `supabase/migrations/` in filename order. `supabase/schema.sql` is the readable canonical copy for a fresh database. The CLI configuration is included for local Supabase development.
3. Copy `.env.example` to `.env.local`. Set the Supabase URL, publishable key, and server-only service-role key. The browser only receives the URL and publishable key. Never prefix the service-role or sports keys with `NEXT_PUBLIC_`.
4. Configure Supabase Auth Site URL and allowed callback URLs for your deployment, including `/auth/callback`. Enable email/password auth, email confirmation, SMTP, and the desired password policy. Password-reset callbacks use `?type=recovery`.
5. Deploy the repository to Vercel with the supplied `vercel.json`. Vercel Hobby does not support the app's one-minute cron declaration, so the config intentionally leaves scheduling to Supabase Cron. Enable `pg_cron`, `pg_net`, and Vault, store `CRON_SECRET` as `podium_cron_secret`, replace the domain placeholder in `supabase/cron.sql`, and run that SQL. Supabase then calls `/api/cron/sync` every minute with the secret as a Bearer token. Current cadence is 60 seconds with a 55-second database lease.
6. Publish the schedule and salary catalog with the operator import below. Create/join leagues, submit lineups, and verify your sports feed before the first real Sunday.
7. Enable the Realtime publication from the migration and run Supabase security/performance advisors on the provisioned project. The local integration test covers PostgreSQL access rules but does not replace an actual hosted Auth/Storage/Realtime smoke test.

The connected flow uses `/leagues/[id]`: build a lineup, inspect current or historical weeks, see live results, view members' locked lineups, manage members, generate invitations, change future settings, and apply/recalculate final score corrections. `/schedule` shows the imported full-season NFL schedule and highlights Podium-eligible Sunday afternoon games. No fees, payouts, wagering, or payments are implemented.

## Scoring

`lib/domain/scoring.ts` contains pure functions called from server services. No production result depends on browser-calculated scores.

- Classic full-PPR: 0.04 passing yards, 4 passing TD, −1 interception; 0.1 rushing/receiving yards, 6 rushing/receiving TD, 1 reception; 3-point 300 passing/100 rushing/100 receiving bonuses; −1 fumble lost; 2-point conversions; return TD; DST sacks, turnovers, defensive TD, safeties, blocked kicks, and points-allowed tiers. Negative yardage is supported. Fractional scores are rounded to hundredths.
- Rules are versioned in `fantasy_scoring_rules`; a slate pins its rule version. Do not edit an existing version; insert a new version for future slates. Default thresholds and DST values are held in one rules object, and the feed scorer merges the stored rule configuration with those defaults.
- Weekly points: `min(maximum, round(valid_locked_participants × percentage))`. Defaults are 60% and 10. Descending awards fill the scoring positions, then zero.
- Tie policy: earlier final valid submission first, then lexicographic member ID. A configurable `member_id` alternative is isolated in the ranking engine. Equal fantasy scores are labeled as ties; unique finishing slots conserve the whole-number points pool.
- Submission runs in a transaction that locks the slate row and checks the database clock, membership, nine unique picks, roster eligibility, player/game slate membership, and $50,000 cap. Submission timestamps are server-generated.
- Kickoff freezes the participant list and weekly settings independently of later membership changes. Unsubmitted members never count.
- Finalization confirms every eligible game is final, checks the scoring input version, and stores results atomically. Season standings aggregate final rows rather than incrementing a balance. Re-running an unchanged finalization does nothing.
- Stat corrections and commissioner adjustments trigger new revisions. Audit records retain prior results, underlying statistics, settings, reasons, and actors. Commissioner adjustments are separate from sports statistics and replace an earlier adjustment for that member/week.

## Sports provider and catalog import

`SportsDataProvider` defines the replaceable provider boundary. ESPN is the default live provider and needs no API key. Its scoreboard and game-summary parsing stays inside `lib/providers/`; the sync endpoint receives only Podium game/player IDs and normalized cumulative statistics. Set `SPORTS_DATA_PROVIDER=normalized` to use the existing HTTPS gateway adapter for a future licensed feed.

For a licensed gateway, set `SPORTS_DATA_PROVIDER=normalized`, `SPORTS_DATA_URL`, and `SPORTS_API_KEY`. `GET /statistics?games=<internal UUIDs>` must return:

```json
{
  "games": [
    {
      "id": "<game UUID>",
      "home": "PHI",
      "away": "DAL",
      "kickoff": "2026-10-18T17:00:00Z",
      "status": "live",
      "homeScore": 7,
      "awayScore": 0,
      "clock": "Q1 08:30"
    }
  ],
  "players": [
    {
      "gameId": "<game UUID>",
      "playerId": "<player UUID>",
      "updatedAt": "2026-10-18T17:20:00Z",
      "stats": { "passingYards": 100, "passingTD": 1 }
    }
  ]
}
```

Responses contain cumulative statistics, not deltas. Providers should send the complete current stat record; omitted fields preserve the last valid stored value. Actual stat differences generate the activity feed, while unchanged values do not advance the scoring version. The backend fetches once per active slate using a database lease, stores raw stats centrally, computes scores, and publishes results through Supabase. Browsers subscribe to league-filtered changes and use a 60-second backend fallback refresh; browsers never call the sports provider.

The ESPN adapter calls the public scoreboard once per slate date and requests detailed summaries only for in-progress games and games making their final transition. Halftime and already-final games do not receive repeated summary requests. ESPN IDs are resolved through `provider_games`, `provider_players`, and `provider_teams`; Podium IDs remain canonical. Raw scoreboard and summary payloads are retained in `provider_fetches`. Incoming partial player records are merged with the last valid stats, and unchanged values skip database ingestion and lineup recalculation.

The scheduler skips slates before kickoff, after finalization, and more than 14 hours after the lock time. Unresolved slates past that safety window require operator review. To incorporate a later provider correction, an operator must intentionally reopen the affected slate for sync, then allow it to re-finalize, or use a documented commissioner adjustment. Schedule changes after publication require operator review; cancelled/postponed games are not silently treated as final.

Publish a catalog before kickoff:

```sh
pnpm exec tsx scripts/import-slate.ts slate.json salaries.csv
```

When projections and prior-season game statistics have already been imported,
Podium can generate its own weekly salaries. The dry run reports eligible games,
position coverage, salary ranges, and the cheapest valid lineup without writing
anything. Add `--publish` only after reviewing that report:

```sh
pnpm publish:slate 2026 1
pnpm publish:slate 2026 1 --publish
```

The `podium_projection_v1` model uses the median per-game season projection,
blended 75/25 with the prior-season game average when both exist. A player with
only one source uses that source. D/ST uses prior-season team-game scoring as its
fallback. Salaries are rounded to $100 within position-specific bands, and the
publisher refuses to continue unless every roster position is available and a
valid lineup fits beneath the $50,000 cap. Published expected points and pricing
inputs remain attached to the weekly salary snapshot for display and audit.

Load environment variables into the shell first. JSON has `season`, `week`, `teams` (`id`, `name`, optional `abbreviation`, `provider`, `provider_id`), `players` (`id` UUID, `name`, `position`, `team_id`, with optional provider ID, injury/availability status, jersey number, and active flags), and `games` (`id` UUID, home/away teams, kickoff, with optional provider ID and full-schedule game ID). CSV header is exactly `player_id,game_id,salary`, followed by UUID/UUID/integer rows. The transactional import creates the immutable weekly player pool, records provider mappings, validates Sunday afternoon kickoff times, rejects past kickoffs and duplicate slates, and stores the original catalog in the audit log. Unavailable players are rejected in both the UI and the submission transaction. No DraftKings scraping is used. Global sports-catalog administration is restricted to server-side platform operators rather than ordinary league commissioners.

For the one-time 2026 catalog bootstrap, set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` locally and run `pnpm sync:espn 2026`. This imports ESPN's regular-season schedule, team roster catalog, stable provider mappings, synthetic D/ST players, and current Week 1 roster availability. It does not invent salaries or publish a contest slate; provide an approved salary catalog through `import-slate.ts` before opening lineup submissions. ESPN's public endpoints are unofficial and can change without notice, so the script records raw schedule and roster responses in `provider_fetches` for audit and replay.

For a safe read-only completed-game check, run `pnpm verify:espn <event-id>`. With Supabase environment variables loaded, the report also verifies the existing Podium mappings, current stat rows, changed rows, and affected lineups without writing to the database.

## Security and data model

All public tables have RLS. Private membership lookup functions use a fixed empty search path, require `auth.uid()`, and are not exposed as public RPCs. All mutation/scoring/import RPCs are SECURITY INVOKER, revoked from PUBLIC/anon/authenticated, and granted only to service_role. Authenticated server handlers verify the user and pass their ID; commissioner functions verify ownership again in the database. The service key never leaves the server.

Normalized tables cover profiles, leagues, membership, expiring invites, teams/players, the full NFL schedule, provider identity mappings and fetch history, availability snapshots, immutable slate player pools, slates/games, weekly salaries, versioned scoring rules, lineups/picks, frozen distributions/participants, raw stats, results, adjustments, and audit/activity. Indexes cover membership lookups, schedule/catalog ingestion, slate availability, league results, and activity chronology. `season_standings` is a security-invoker view. Private avatar uploads are limited to the user's own path, JPEG/PNG/WebP, and 3 MB. Existing deployments need the `avatar_upload_limit` migration applied to raise their bucket's former 2 MB limit; it does not change Storage policies.

## PWA

Manifest, 192/512 PNG icons, standalone mode, and offline screen are included. The service worker only caches icons and the offline page. It never caches API responses, live scoring, authentication, league pages, or profile data. Offline navigation shows an explicit reconnect message instead of old scores.

## Verification and operational limits

Unit tests cover scoring, every requested participation example, rounding/caps, point conservation, ties, validation, Eastern-time slate eligibility, locks, simulation deltas, finalization, and corrections. PGlite runs the actual schema against PostgreSQL with stubbed Supabase auth/storage schemas and tests RLS, rejected writes, transactions, frozen participants, finalization, and corrections.

The schema migrations have been applied to the Podium Supabase project, but hosted Auth flows, email delivery, avatar Storage, Realtime delivery, real sports data, and the complete deployed user journey still require live integration checks. This is a tested runnable foundation; do not treat the illustrative demo schedule as a real NFL schedule or the app as production-certified without completing those checks.

`pnpm build` is the native Next.js/Vercel build. `pnpm build:sites` produces the Cloudflare-compatible private preview. Run them sequentially because the Sites adapter generates Next-compatible route types in `.next`. The complete source remains compatible with the native Next.js stack.

# Podium system map

Audit date: 2026-09-07. This is a read-only repository audit; no application or schema behavior was changed.

## Executive summary

Podium is a Next.js 16 App Router application written in TypeScript. It has two deliberately separate modes:

1. The production path uses Supabase Auth, PostgreSQL/RLS, server-side RPCs, Supabase Realtime, and a one-minute Supabase Cron call into `/api/cron/sync`.
2. The `/demo` path is an isolated simulation. Its state is seeded in `lib/demo/seed.ts`, serialized in browser session storage, sent to `/api/demo`, and recalculated by `lib/server/demo-service.ts`. It does not write to Supabase.

The production scoring authority is the database-backed live pipeline. `lib/domain/scoring.ts` is also used by the server to score normalized provider updates. The salary publisher and projection inputs are operator/script driven; there is no in-application model that generates projections from raw historical data.

The root research workbook `Podium_2026_NFL_Fantasy_Data_Updated.xlsx` contains 2025 weekly player data, rushing attempts, targets, snap counts, defense-versus-position sheets, 2026 source projections, schedule data, and a data-issues register. It is untracked and no application code imports it, so these inputs are available for a future one-time ingestion pipeline but are not currently application data.

## Repository inventory

| Area | Important files | Responsibility |
|---|---|---|
| App shell/routes | `app/layout.tsx`, `app/page.tsx`, `app/*/page.tsx` | Server-rendered entry points and client screens |
| API | `app/api/*/route.ts` | Authenticated league, contest, schedule, lineup, commissioner, demo, and cron handlers |
| Domain | `lib/domain/scoring.ts`, `lib/domain/salary.ts`, `lib/domain/types.ts` | Pure scoring, lineup validation, salary primitives, shared types |
| Server services | `lib/server/*.ts` | Contest calculation, schedule mapping, live-state preparation, navigation, HTTP helpers, demo actions |
| Providers | `lib/providers/*.ts` | ESPN parsing/provider adapter, normalized-provider contract, Supabase mapping/fetch store |
| Supabase | `supabase/schema.sql`, `supabase/migrations/*.sql`, `supabase/cron.sql` | Tables, RLS, RPCs, realtime publication, scheduled HTTP call |
| Operator scripts | `scripts/import-slate.ts`, `scripts/publish-salaries.ts`, `scripts/sync-espn-catalog.ts`, `scripts/verify-espn-event.ts` | Catalog import, pricing publication, ESPN bootstrap, read-only verification |
| Tests | `tests/*.test.ts` | Scoring, salary, ESPN, database/PGlite coverage |
| UI primitives | `components/ui/*` | Large shadcn/Base UI component set; only a subset is used by product screens |
| PWA | `public/manifest.webmanifest`, `public/sw.js`, `public/offline.html` | Installability and offline shell only |
| Build/deploy | `package.json`, `next.config.ts`, `vite.config.ts`, `vercel.json`, `.openai/hosting.json` | Native Next/Vercel build plus private Sites/Vinext/Cloudflare build |

Top-level repository also contains two untracked binary files (`Podium_2026_NFL_Fantasy_Data_Updated.xlsx`, `Every_Way_to_Love_Soft_Sustain.mid`). They are not referenced by application code found in this audit. `.next`, `dist`, `.wrangler`, and `node_modules` are generated/tooling artifacts and should not be treated as source.

## Runtime architecture

```mermaid
flowchart LR
  Browser[Browser / PWA] --> Routes[Next App Router pages]
  Routes --> Auth[Supabase Auth session]
  Routes --> API[Next route handlers]
  API --> UserDB[Supabase user client + RLS]
  API --> AdminDB[Supabase service-role client]
  AdminDB --> RPC[Postgres SECURITY INVOKER RPCs]
  RPC --> Tables[(PostgreSQL tables)]
  Cron[Supabase pg_cron every minute] --> Sync[/api/cron/sync]
  Sync --> Provider[ESPN or normalized HTTP provider]
  Provider --> Sync
  Sync --> RPC
  Tables --> Realtime[Supabase Realtime]
  Realtime --> Browser
  Demo[Demo page] --> DemoAPI[/api/demo]
  DemoAPI --> DemoState[Serialized DemoState]
```

## Authentication and authorization

- Signup, password sign-in, reset, and recovery-password update live in `app/auth/page.tsx`.
- Supabase callback exchange is in `app/auth/callback/route.ts`.
- `lib/supabase/browser.ts` creates the browser client; `lib/supabase/server.ts` creates the cookie-aware user client, service-role admin client, and `requireUser()` guard.
- `proxy.ts` refreshes Auth claims/cookies for selected account/API paths. It does not itself deny routes; handlers and server components call `requireUser()`.
- A profile is created/upserted during league creation/join. `profiles.id` references `auth.users.id`.
- Database RPCs re-check actor identity and commissioner/membership permissions. Mutation/scoring/import RPCs are revoked from public/anon/authenticated and granted to `service_role`.
- RLS exposes member data only to the relevant league; post-lock lineups become visible to league members. Sports/catalog rows are broadly readable to authenticated users.

## League and contest flow

1. `/leagues` calls `GET /api/leagues`, showing memberships, upcoming schedule, and active slate.
2. `POST /api/leagues` upserts the caller profile, then invokes `create_league` or `join_league`.
3. `/leagues/[id]` renders `components/connected-league.tsx`. It loads league metadata from `/api/league` and a selected slate from `/api/contest`.
4. The lineup builder maps `weekly_player_salaries`, `nfl_players`, `games`, availability, and current stats into shared `Player`/`Game` models.
5. `POST /api/lineups` invokes `submit_lineup`, which locks the slate row, validates membership, nine unique picks, position slots, available player pool, game, and `$50,000` cap, then stores a lineup plus salary snapshots.
6. Once kickoff is reached, the cron route claims a database lease and invokes `lock_slate`. That freezes valid submitted participants, snapshots league distribution settings, and marks the slate live.
7. Cron fetches cumulative provider stats, merges partial records, calculates fantasy points, and invokes `ingest_stats`. Changed stats create `live_events`; changed games update scores/status.
8. Affected leagues are recalculated through `calculateContest()` and `persist_results`. When every slate game is final, results are finalized and the slate status becomes `final`.
9. Commissioner recalculation and score adjustment are exposed through `/api/commissioner`; database RPCs preserve audit entries and version checks.

## NFL data flow

ESPN is the default provider. `scripts/sync-espn-catalog.ts` bootstraps schedule, teams, roster players, provider mappings, synthetic DST rows, and availability snapshots. `lib/providers/espn-provider.ts` uses `lib/providers/espn-parser.ts` for scoreboard and game-summary normalization, and `lib/providers/espn-store.ts` resolves Podium IDs and records raw fetches.

The live adapter is intentionally cumulative: incoming player stats are merged with the stored row, unchanged rows are ignored, and fantasy points are recalculated only when the merged stats differ. `provider_fetches` retains raw payloads and parser status. The alternate `NormalizedHttpProvider` requires HTTPS, a configured endpoint, API key, and a strict Zod response shape.

Schedule data is stored separately from Podium-eligible slate games. `loadSchedule()` reads the full schedule and marks Sunday 13:00, 16:05, and 16:25 Eastern kickoffs as eligible. A published slate then has its own `games`, `weekly_player_salaries`, and immutable `slate_players` snapshot.

## Live scoring cadence

`supabase/cron.sql` schedules `GET /api/cron/sync` every minute. The route requires `Authorization: Bearer ${CRON_SECRET}`. Each active slate claims a 55-second lease through `claim_sync`, then fetches provider data. It processes slates locked within the previous 14 hours and not final. It recalculates only leagues affected by changed players during live play, or all participating leagues on a final transition. Errors return 503 and retain prior stored scores; retry behavior is supplied by the next cron tick and the database lease prevents concurrent work.

Known operational limit: the 14-hour window means a delayed/unresolved slate can fall out of automatic sync and needs operator review.

## UI and responsive structure

The connected product is split between account screens (`/leagues`, `/schedule`, `/profile`) and league screens (`/leagues/[id]` with live, lineup, standings, history, and members tabs). The demo uses one large client component, `components/podium.tsx`, with the same conceptual views and a custom CSS shell.

`app/globals.css` defines the design system and four responsive bands: desktop, 1200px, 980px, and 760px. The desktop rail is 244px; it becomes an 82px icon rail at 980px and a bottom navigation at 760px. Data tables use `.table-wrap { overflow: auto }`, and dialogs/rosters use scrollable containers. Touch action is set to manipulation and most primary controls are at least 40–46px high.

The UI is mobile-aware but not yet mobile-first in every interaction. Browser verification of the demo lineup found no document-level horizontal overflow at 390px, but filters are 40px high, position tabs and add buttons are 33px high, and text reaches 9–12px. At 320px the five fixed bottom-navigation items occupy about 416px, clipping the first and fifth destinations. The lineup/player layout, modal roster, and connected flow still need device-level verification.

## Major dependency graph

```mermaid
flowchart TD
  Salary[Salary publication] --> Projection[player_projections]
  Salary --> Hist[historical_player_game_stats]
  Salary --> Availability[player_availability_snapshots]
  Salary --> Slate[import_slate / weekly_player_salaries]
  Slate --> Builder[ConnectedLeague lineup builder]
  Builder --> Submit[submit_lineup]
  Submit --> Participants[weekly_participants]
  Provider[ESPN summaries] --> Live[preparePlayerChanges]
  Live --> Scoring[fantasyScore]
  Scoring --> Stats[player_game_stats]
  Stats --> Contest[calculateContest]
  Contest --> Results[weekly_results / season_standings]
  Results --> Realtime[Supabase Realtime]
  Realtime --> Dashboard[Live standings UI]
```

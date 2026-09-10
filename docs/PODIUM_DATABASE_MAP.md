# Podium database map

The readable canonical schema is `supabase/schema.sql`; migrations in `supabase/migrations/` are the applied evolution. All listed public tables have RLS enabled. Service-role grants are broad for server/operator work; authenticated policies are listed below.

## ER diagram

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : owns
  PROFILES ||--o{ LEAGUE_MEMBERS : joins
  LEAGUES ||--o{ LEAGUE_MEMBERS : has
  LEAGUES ||--o| LEAGUE_INVITES : issues
  NFL_TEAMS ||--o{ NFL_PLAYERS : roster
  SLATES ||--o{ GAMES : contains
  NFL_SCHEDULE_GAMES ||--o{ GAMES : schedules
  SLATES ||--o{ WEEKLY_PLAYER_SALARIES : prices
  NFL_PLAYERS ||--o{ WEEKLY_PLAYER_SALARIES : priced
  LEAGUES ||--o{ LINEUPS : receives
  SLATES ||--o{ LINEUPS : locks
  LINEUPS ||--o{ LINEUP_PLAYERS : contains
  NFL_PLAYERS ||--o{ LINEUP_PLAYERS : selected
  LEAGUES ||--o{ WEEKLY_POINT_DISTRIBUTIONS : awards
  SLATES ||--o{ WEEKLY_POINT_DISTRIBUTIONS : awards
  WEEKLY_POINT_DISTRIBUTIONS ||--o{ WEEKLY_PARTICIPANTS : freezes
  GAMES ||--o{ PLAYER_GAME_STATS : produces
  NFL_PLAYERS ||--o{ PLAYER_GAME_STATS : produces
  WEEKLY_POINT_DISTRIBUTIONS ||--o{ WEEKLY_RESULTS : records
  NFL_PLAYERS ||--o{ LIVE_EVENTS : changes
  SPORTS_PROVIDERS ||--o{ PROVIDER_FETCHES : records
  SPORTS_PROVIDERS ||--o{ PROVIDER_PLAYERS : maps
  SPORTS_PROVIDERS ||--o{ PROVIDER_TEAMS : maps
  SPORTS_PROVIDERS ||--o{ PROVIDER_GAMES : maps
  NFL_PLAYERS ||--o{ PLAYER_PROJECTIONS : projected
  NFL_SCHEDULE_GAMES ||--o{ HISTORICAL_PLAYER_GAME_STATS : history
  NFL_SCHEDULE_GAMES ||--o{ HISTORICAL_TEAM_GAME_STATS : history
```

## Core tables

| Table | Important columns / keys | Purpose and access |
|---|---|---|
| `profiles` | `id` PK → `auth.users`, `display_name`, `avatar_url` | User-facing profile. Own row or users sharing a league can read; own insert/update only. |
| `leagues` | `id`, `commissioner_id`, `current_season`, scoring settings | League definition. Member-readable. Mutations through commissioner RPC. |
| `league_members` | PK `(league_id,user_id)`, `role`, `joined_at` | Membership/commissioner role. Member-readable. |
| `league_invites` | PK `league_id`, unique `code`, `expires_at` | One current invite code per league. Commissioner-readable; generated through handler/admin client. |
| `nfl_teams` | text `id`, unique nullable abbreviation | Canonical NFL teams. Authenticated-readable. |
| `nfl_players` | UUID `id`, `(provider,provider_id)` unique, `position`, `team_id`, active/injury fields | Canonical players and synthetic DST players. Authenticated-readable. |
| `fantasy_scoring_rules` | `(name,version)` unique, JSONB `rules` | Versioned scoring configuration. Authenticated-readable; slates pin one row. |
| `slates` | `(season,week,name)` unique, `lock_at`, status, scoring rule, `stats_version`, lease | Weekly contest boundary and sync coordination. Authenticated-readable. |
| `nfl_schedule_games` | season/week/type, provider ID, kickoff/status, home/away | Full schedule, including non-Podium games. Authenticated-readable. |
| `games` | slate FK, schedule FK, provider ID, kickoff/status/scores | Podium-eligible live game snapshot. Authenticated-readable. |
| `weekly_player_salaries` | PK `(slate_id,player_id)`, game, salary, source, expected points, pricing detail | Immutable per-slate salary pool. Authenticated-readable. |
| `slate_players` | PK `(slate_id,player_id)`, game, availability snapshot, lock | Enforced immutable player pool/availability. Authenticated-readable. |
| `lineups` | unique `(league_id,slate_id,user_id)`, submitted/locked timestamps | One replaceable lineup per member/slate. Read own before lock; league members after lock. |
| `lineup_players` | PK `(lineup_id,slot)`, unique `(lineup_id,player_id)`, salary snapshot | Nine roster picks and historical salary. Read through lineup visibility. |
| `weekly_point_distributions` | PK `(league_id,slate_id)`, participant/scoring snapshot, revision/version | Frozen weekly award settings. Member-readable. |
| `weekly_participants` | PK `(league_id,slate_id,user_id)`, lineup FK | Locked valid entrants. Member-readable. |
| `player_game_stats` | PK `(game_id,player_id)`, JSONB stats, fantasy points, provider timestamp | Current cumulative stats and score. Authenticated-readable. Realtime. |
| `weekly_results` | PK `(league_id,slate_id,user_id)`, score, finish, league points, provisional | Live/final contest outcomes. Member-readable. Realtime. |
| `score_adjustments` | PK `(league_id,slate_id,user_id)`, delta/reason/actor | Commissioner corrections after finalization. Member-readable. |
| `scoring_audit` | identity PK, league/slate/actor/action/detail/revision | Audit trail for import, lineup, score, correction, and revision actions. League-readable. |
| `live_events` | identity PK, slate/player, delta, before/after stats, time | Activity feed for score changes. Authenticated-readable. Realtime. |

## Provider/catalog tables

`sports_providers` identifies ESPN/manual/normalized sources. `provider_teams`, `provider_players`, `provider_games`, and `provider_schedule_games` map external IDs to canonical IDs. `provider_fetches` retains raw payloads, hashes, parser version, HTTP/parse status, and errors. `provider_sync_attempts` is an operational attempt log schema, although the visible cron code does not currently populate it.

## Projection/history tables

`player_projections` stores provider/season/week season or weekly projection rows, including projected fantasy points/PPG, stats, provider ID, and metadata. `team_game_stats` stores normalized live team-defense stats. `historical_player_game_stats` and `historical_team_game_stats` store schedule-game-level historical rows. These tables are read by the salary publisher, but no in-app projection engine consumes them to generate new weekly projections.

## Views and functions

`season_standings` is a security-invoker aggregate over non-provisional `weekly_results`, joining `slates` to expose season, total league points, wins, scoring finishes, total/average/high score, and finish metrics.

Public RPCs: `create_league`, `join_league`, `configure_league`, `remove_member`, `submit_lineup`, `lock_slate`, `persist_results`, `claim_sync`, `ingest_stats`, `import_slate`, and `adjust_score`. All are `SECURITY INVOKER`, use an empty search path, and are revoked from public/anon/authenticated in the schema; the service role is granted execute. Private security-definer helpers `private.is_member` and `private.shares_league` have fixed search paths and authenticated-only execution.

## RLS policy summary

- `profiles`: own row or users who share a league can read; own insert/update only.
- `leagues`, `league_members`: member-only read.
- `league_invites`: commissioner-only read.
- `lineups`: member read; own lineup before lock, all league lineups after lock.
- `lineup_players`: readable when a parent lineup exists.
- `weekly_point_distributions`, `weekly_participants`, `weekly_results`, `scoring_audit`, `score_adjustments`: league-member reads.
- Players, teams, scoring rules, slates, games, salaries, stats, live events, schedule, availability, slate pool, projections, team stats, and historical stats: authenticated-readable broad policies.
- Provider internals (`sports_providers`, mappings, fetches, sync attempts) are service-role-only.
- Avatar storage is private and restricted to the authenticated user’s own first path segment; the bucket allows JPEG/PNG/WebP and 2 MB at the SQL schema level.

## Indexes and constraints

The schema has targeted indexes for membership by user, players by team, active slates, schedule by season/week/kickoff, games by slate/schedule, salaries by game, lineups by slate/user, results by league/user, audits by league/slate/time, live events by slate/time, provider mappings/fetches, availability latest/week, projections lookup/provider, historical stats by player/team/opponent, and slate-player availability.

Important constraints include position/status enums, season/week ranges, no same home/away team, Sunday-afternoon game check on `games`, $100–$50,000 salary, nine slot range, unique lineup players, $50,000 enforced in `submit_lineup`, distribution-point formula, and expected-points nonnegative checks.

Potential follow-up index review: confirm query plans for `lineup_players.player_id`, `weekly_results.slate_id`, and `player_game_stats.player_id`; PostgreSQL does not automatically index every FK.

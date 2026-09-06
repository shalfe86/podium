-- Full NFL schedule, historical player availability, and the immutable player
-- pool used by each Podium slate.

alter table public.nfl_teams
  add column if not exists abbreviation text;
create unique index if not exists nfl_teams_abbreviation_key
  on public.nfl_teams(abbreviation) where abbreviation is not null;

alter table public.nfl_players
  add column if not exists jersey_number smallint,
  add column if not exists active boolean not null default true;
alter table public.nfl_players
  add constraint nfl_players_jersey_number_check
  check (jersey_number is null or jersey_number between 0 and 99);

create table public.nfl_schedule_games(
  id uuid primary key default gen_random_uuid(),
  season int not null,
  week int not null check(week between 1 and 22),
  season_type text not null default 'regular' check(season_type in ('preseason','regular','postseason')),
  provider text not null default 'manual',
  provider_id text,
  kickoff timestamptz not null,
  status text not null default 'upcoming' check(status in ('upcoming','live','halftime','final','postponed','delayed','canceled')),
  home_team text not null references public.nfl_teams(id),
  away_team text not null references public.nfl_teams(id),
  venue text,
  broadcast_info jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check(home_team<>away_team)
);

create unique index nfl_schedule_games_provider_key
  on public.nfl_schedule_games(provider,provider_id) where provider_id is not null;
create index nfl_schedule_games_week
  on public.nfl_schedule_games(season,week,kickoff);
create index nfl_schedule_games_team
  on public.nfl_schedule_games(home_team,away_team,kickoff);

create table public.provider_schedule_games(
  provider_id text not null references public.sports_providers(id),
  external_id text not null,
  schedule_game_id uuid not null references public.nfl_schedule_games(id) on delete cascade,
  metadata jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key(provider_id,external_id),
  unique(provider_id,schedule_game_id)
);
create index provider_schedule_games_podium_game on public.provider_schedule_games(schedule_game_id);

alter table public.games
  add column if not exists schedule_game_id uuid references public.nfl_schedule_games(id);
create index games_schedule_game on public.games(schedule_game_id);

create table public.player_availability_snapshots(
  id bigint generated always as identity primary key,
  player_id uuid not null references public.nfl_players(id) on delete cascade,
  team_id text not null references public.nfl_teams(id),
  season int not null,
  week int not null check(week between 1 and 22),
  status text not null check(status in ('active','questionable','doubtful','out','inactive','injured_reserve','suspended','unknown')),
  injury_status text,
  practice_status text,
  available_for_game boolean not null,
  provider_id text not null references public.sports_providers(id),
  provider_updated_at timestamptz,
  captured_at timestamptz not null default now(),
  payload_hash text,
  metadata jsonb not null default '{}'::jsonb
);
create index player_availability_latest
  on public.player_availability_snapshots(player_id,season,week,captured_at desc);
create index player_availability_week
  on public.player_availability_snapshots(season,week,status,captured_at desc);

create table public.slate_players(
  slate_id uuid not null references public.slates(id) on delete cascade,
  player_id uuid not null references public.nfl_players(id),
  game_id uuid not null references public.games(id),
  availability_status text not null default 'unknown' check(availability_status in ('active','questionable','doubtful','out','inactive','injured_reserve','suspended','unknown')),
  available_for_game boolean not null default true,
  catalog_snapshot_at timestamptz not null default now(),
  locked_at timestamptz,
  primary key(slate_id,player_id),
  unique(slate_id,game_id,player_id),
  foreign key(slate_id,player_id) references public.weekly_player_salaries(slate_id,player_id)
);
create index slate_players_game on public.slate_players(slate_id,game_id);
create index slate_players_available on public.slate_players(slate_id,available_for_game,availability_status);

-- Preserve the existing raw-fetch table while allowing schedule/catalog/status
-- pulls to be audited alongside live scoreboard and summary pulls.
alter table public.provider_fetches drop constraint if exists provider_fetches_resource_type_check;
alter table public.provider_fetches add constraint provider_fetches_resource_type_check
  check(resource_type in ('schedule','player_catalog','availability','scoreboard','game_summary','roster','player_stats','team_stats'));

do $$declare t text;begin
  foreach t in array array['nfl_schedule_games','provider_schedule_games','player_availability_snapshots','slate_players'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('grant all on public.%I to service_role',t);
  end loop;
end$$;

create policy schedule_read on public.nfl_schedule_games
  for select to authenticated using ((select auth.uid()) is not null);
create policy availability_read on public.player_availability_snapshots
  for select to authenticated using ((select auth.uid()) is not null);
create policy slate_players_read on public.slate_players
  for select to authenticated using ((select auth.uid()) is not null);

grant usage,select on all sequences in schema public to service_role;

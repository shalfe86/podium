-- Provider-neutral catalog mappings and ingestion history.
-- The application owns the Podium IDs; external providers only populate mappings.

create table public.sports_providers(
  id text primary key check(length(id) between 2 and 40),
  name text not null check(length(name) between 2 and 80),
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.sports_providers(id,name)
values ('espn','ESPN')
on conflict (id) do update set name=excluded.name;

create table public.provider_teams(
  provider_id text not null references public.sports_providers(id),
  external_id text not null check(length(external_id) between 1 and 100),
  team_id text not null references public.nfl_teams(id) on delete cascade,
  display_name text,
  metadata jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key(provider_id,external_id),
  unique(provider_id,team_id)
);

create index provider_teams_podium_team on public.provider_teams(team_id);

create table public.provider_players(
  provider_id text not null references public.sports_providers(id),
  external_id text not null check(length(external_id) between 1 and 100),
  player_id uuid not null references public.nfl_players(id) on delete cascade,
  display_name text,
  metadata jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key(provider_id,external_id),
  unique(provider_id,player_id)
);

create index provider_players_podium_player on public.provider_players(player_id);

create table public.provider_games(
  provider_id text not null references public.sports_providers(id),
  external_id text not null check(length(external_id) between 1 and 100),
  game_id uuid not null references public.games(id) on delete cascade,
  metadata jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key(provider_id,external_id),
  unique(provider_id,game_id)
);

create index provider_games_podium_game on public.provider_games(game_id);

-- Raw responses are retained separately from the normalized scoring state so a
-- provider schema change or later stat correction can be investigated/replayed.
create table public.provider_fetches(
  id bigint generated always as identity primary key,
  provider_id text not null references public.sports_providers(id),
  resource_type text not null check(resource_type in ('scoreboard','game_summary','roster','player_stats','team_stats')),
  external_id text,
  fetched_at timestamptz not null default now(),
  http_status int check(http_status between 100 and 599),
  payload_hash text,
  raw_payload jsonb,
  parse_status text not null default 'not_parsed' check(parse_status in ('not_parsed','parsed','partial','rejected','failed')),
  error_message text,
  parser_version text,
  unique(provider_id,resource_type,external_id,payload_hash)
);

create index provider_fetches_lookup on public.provider_fetches(provider_id,resource_type,external_id,fetched_at desc);
create index provider_fetches_hash on public.provider_fetches(provider_id,payload_hash);

-- One row per slate/provider attempt gives the scheduler an operational trail
-- without making the current score tables responsible for provider diagnostics.
create table public.provider_sync_attempts(
  id bigint generated always as identity primary key,
  slate_id uuid not null references public.slates(id) on delete cascade,
  provider_id text not null references public.sports_providers(id),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null check(status in ('running','succeeded','partial','failed','skipped')),
  games_requested int not null default 0 check(games_requested>=0),
  games_updated int not null default 0 check(games_updated>=0),
  players_updated int not null default 0 check(players_updated>=0),
  error_message text,
  metadata jsonb not null default '{}'::jsonb
);

create index provider_sync_attempts_slate on public.provider_sync_attempts(slate_id,started_at desc);

-- Existing provider_id columns remain for compatibility with the current import
-- path. These columns now identify the source as well, allowing the catalog to
-- accept another provider later without external-ID collisions.
alter table public.nfl_players add column if not exists provider text not null default 'manual';
alter table public.games add column if not exists provider text not null default 'manual';

alter table public.nfl_players drop constraint if exists nfl_players_provider_id_key;
alter table public.games drop constraint if exists games_provider_id_key;
create unique index if not exists nfl_players_provider_external_id_key
  on public.nfl_players(provider,provider_id) where provider_id is not null;
create unique index if not exists games_provider_external_id_key
  on public.games(provider,provider_id) where provider_id is not null;

do $$declare t text;begin
  foreach t in array array['sports_providers','provider_teams','provider_players','provider_games','provider_fetches','provider_sync_attempts'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('grant all on public.%I to service_role',t);
  end loop;
end$$;

-- Provider internals are server-only. No authenticated or anonymous read policy
-- is created for these tables.
grant usage,select on all sequences in schema public to service_role;

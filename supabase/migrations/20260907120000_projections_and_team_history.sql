-- Provider-specific projections and normalized live team-defense statistics.
-- Historical player and team game records are added by the following migration.

create table public.player_projections(
  id bigint generated always as identity primary key,
  player_id uuid not null references public.nfl_players(id) on delete cascade,
  provider_id text not null references public.sports_providers(id),
  season int not null check(season between 2000 and 2100),
  week int not null default 0 check(week between 0 and 22),
  projection_type text not null default 'season' check(projection_type in ('season','weekly')),
  projected_fantasy_points numeric(10,2),
  projected_ppg numeric(10,2),
  projected_stats jsonb not null default '{}'::jsonb,
  source_url text,
  provider_projection_id text,
  provider_updated_at timestamptz,
  retrieved_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  check((projection_type='season' and week=0) or (projection_type='weekly' and week between 1 and 22))
);

create index player_projections_lookup
  on public.player_projections(player_id,season,week,projection_type,provider_id,retrieved_at desc);
create index player_projections_provider
  on public.player_projections(provider_id,season,week,retrieved_at desc);
create unique index player_projections_provider_key
  on public.player_projections(provider_id,provider_projection_id)
  where provider_projection_id is not null;

create table public.team_game_stats(
  game_id uuid not null references public.games(id) on delete cascade,
  team_id text not null references public.nfl_teams(id),
  opponent_team_id text not null references public.nfl_teams(id),
  provider_id text not null references public.sports_providers(id),
  stats jsonb not null default '{}'::jsonb,
  fantasy_points numeric(10,2),
  provider_updated_at timestamptz,
  retrieved_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  primary key(game_id,team_id),
  check(team_id<>opponent_team_id)
);

create index team_game_stats_team
  on public.team_game_stats(team_id,game_id);
create index team_game_stats_opponent
  on public.team_game_stats(opponent_team_id,game_id);
create index team_game_stats_provider
  on public.team_game_stats(provider_id,retrieved_at desc);

do $$
begin
  alter table public.player_projections enable row level security;
  alter table public.team_game_stats enable row level security;
  grant select on public.player_projections to authenticated;
  grant select on public.team_game_stats to authenticated;
  grant all on public.player_projections to service_role;
  grant all on public.team_game_stats to service_role;
  grant usage,select on sequence public.player_projections_id_seq to service_role;
  create policy player_projections_read on public.player_projections
    for select to authenticated using ((select auth.uid()) is not null);
  create policy team_game_stats_read on public.team_game_stats
    for select to authenticated using ((select auth.uid()) is not null);
end$$;

do $$
begin
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='player_game_stats') then
    alter publication supabase_realtime add table public.player_game_stats;
  end if;
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='team_game_stats') then
    alter publication supabase_realtime add table public.team_game_stats;
  end if;
end$$;

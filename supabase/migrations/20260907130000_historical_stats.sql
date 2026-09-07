-- Historical game-level stats are separate from live slate stats because the
-- live games table intentionally contains only Podium-eligible slate games.
create table public.historical_player_game_stats(
  schedule_game_id uuid not null references public.nfl_schedule_games(id) on delete cascade,
  player_id uuid not null references public.nfl_players(id) on delete cascade,
  season int not null check(season between 2000 and 2100),
  week int not null check(week between 1 and 22),
  team_id text not null references public.nfl_teams(id),
  opponent_team_id text not null references public.nfl_teams(id),
  stats jsonb not null default '{}'::jsonb,
  fantasy_points numeric(10,2),
  provider_id text not null references public.sports_providers(id),
  provider_updated_at timestamptz,
  source_row jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key(schedule_game_id,player_id),
  check(team_id<>opponent_team_id)
);
create index historical_player_stats_player on public.historical_player_game_stats(player_id,season,week);
create index historical_player_stats_opponent on public.historical_player_game_stats(opponent_team_id,season,week);

create table public.historical_team_game_stats(
  schedule_game_id uuid not null references public.nfl_schedule_games(id) on delete cascade,
  team_id text not null references public.nfl_teams(id),
  opponent_team_id text not null references public.nfl_teams(id),
  season int not null check(season between 2000 and 2100),
  week int not null check(week between 1 and 22),
  stats jsonb not null default '{}'::jsonb,
  fantasy_points numeric(10,2),
  provider_id text not null references public.sports_providers(id),
  provider_updated_at timestamptz,
  source_row jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key(schedule_game_id,team_id),
  check(team_id<>opponent_team_id)
);
create index historical_team_stats_team on public.historical_team_game_stats(team_id,season,week);
create index historical_team_stats_opponent on public.historical_team_game_stats(opponent_team_id,season,week);

alter table public.historical_player_game_stats enable row level security;
alter table public.historical_team_game_stats enable row level security;
grant select on public.historical_player_game_stats to authenticated;
grant select on public.historical_team_game_stats to authenticated;
grant all on public.historical_player_game_stats to service_role;
grant all on public.historical_team_game_stats to service_role;
create policy historical_player_stats_read on public.historical_player_game_stats
  for select to authenticated using ((select auth.uid()) is not null);
create policy historical_team_stats_read on public.historical_team_game_stats
  for select to authenticated using ((select auth.uid()) is not null);

alter table public.weekly_player_salaries
  add column if not exists expected_fantasy_points numeric(6,2),
  add column if not exists pricing_detail jsonb not null default '{}'::jsonb;

alter table public.weekly_player_salaries
  add constraint weekly_player_salaries_expected_points_check
  check(expected_fantasy_points is null or expected_fantasy_points>=0);

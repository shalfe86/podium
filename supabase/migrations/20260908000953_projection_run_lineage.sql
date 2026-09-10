-- Additive model lineage. Existing rows retain NULL lineage.
-- Recovery: keep V1 selected and apply a forward fix. Never delete published runs.
create table public.projection_runs (
  id uuid primary key default gen_random_uuid(),
  season int not null check (season between 2000 and 2100),
  week int not null check (week between 1 and 22),
  model_version text not null check (length(model_version) between 1 and 80),
  source_cutoff timestamptz not null,
  parameters jsonb not null check (jsonb_typeof(parameters)='object'),
  input_hash text not null check (input_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'draft' check (status in ('draft','published','failed')),
  diagnostics jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  unique (season,week,model_version,input_hash),
  check ((status='published')=(published_at is not null))
);
create index projection_runs_week on public.projection_runs(season,week,created_at desc);
alter table public.projection_runs enable row level security;
revoke all on public.projection_runs from public,anon,authenticated;
grant all on public.projection_runs to service_role;

insert into public.sports_providers(id,name) values ('podium-model','Podium projection model'),
  ('research-workbook','Approved research workbook') on conflict(id) do nothing;
alter table public.player_projections
  add column projection_run_id uuid references public.projection_runs(id),
  add column model_version text,
  add column confidence numeric(4,3) check (confidence between 0 and 1);
create unique index player_projections_run_player on public.player_projections(projection_run_id,player_id)
  where projection_run_id is not null;
alter table public.weekly_player_salaries
  add column projection_id bigint references public.player_projections(id);
create index weekly_salaries_projection on public.weekly_player_salaries(projection_id) where projection_id is not null;

create function private.protect_projection_run() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if old.status='published' then raise exception 'Published projection runs are immutable'; end if;
  if tg_op='DELETE' then return old; end if;
  if new.status='published' and not exists(
    select 1 from public.player_projections where projection_run_id=new.id
  ) then raise exception 'Cannot publish an empty projection run'; end if;
  return new;
end$$;
create trigger protect_projection_run before update or delete on public.projection_runs
for each row execute function private.protect_projection_run();

create function private.protect_model_projection() returns trigger
language plpgsql security invoker set search_path='' as $$
declare r public.projection_runs;
begin
  if tg_op<>'INSERT' and old.projection_run_id is not null then
    select * into r from public.projection_runs where id=old.projection_run_id for share;
    if r.status='published' then raise exception 'Published model projections are immutable'; end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  if new.projection_run_id is null then return new; end if;
  select * into r from public.projection_runs where id=new.projection_run_id for share;
  if r.id is null or r.status<>'draft' then raise exception 'Model projection requires a draft run'; end if;
  if new.season<>r.season or new.week<>r.week or new.projection_type<>'weekly'
    or new.provider_id<>'podium-model' or new.model_version is distinct from r.model_version
    or new.confidence is null or new.projected_fantasy_points is null
    or new.projected_fantasy_points<0 or new.projected_fantasy_points>60
    or new.projected_fantasy_points::text in ('NaN','Infinity','-Infinity')
  then raise exception 'Model projection does not match run'; end if;
  return new;
end$$;
create trigger protect_model_projection before insert or update or delete on public.player_projections
for each row execute function private.protect_model_projection();

create function private.check_salary_projection() returns trigger
language plpgsql security invoker set search_path='' as $$
declare p public.player_projections; r public.projection_runs; s public.slates; g public.games;
begin
  if tg_op<>'INSERT' and old.projection_id is not null then
    raise exception 'Published model salaries are immutable';
  end if;
  if tg_op='DELETE' then return old; end if;
  if new.projection_id is null then return new; end if;
  select * into p from public.player_projections where id=new.projection_id;
  select * into r from public.projection_runs where id=p.projection_run_id;
  select * into s from public.slates where id=new.slate_id;
  select * into g from public.games where id=new.game_id;
  if r.status is distinct from 'published' or p.player_id<>new.player_id
    or p.season<>s.season or p.week<>s.week or g.slate_id<>new.slate_id
    or new.expected_fantasy_points is distinct from p.projected_fantasy_points
    or nullif(p.metadata->>'schedule_game_id','')::uuid is distinct from g.schedule_game_id
  then raise exception 'Salary projection lineage mismatch'; end if;
  return new;
end$$;
create trigger check_salary_projection before insert or update or delete on public.weekly_player_salaries
for each row execute function private.check_salary_projection();

create function private.touch_schedule_updated_at() returns trigger
language plpgsql security invoker set search_path='' as $$
begin new.updated_at=clock_timestamp(); return new; end$$;
create trigger touch_schedule_updated_at before update on public.nfl_schedule_games
for each row execute function private.touch_schedule_updated_at();

-- One transaction creates a complete run; identical inputs resolve to the same run.
create function public.publish_projection_run(run jsonb, projections jsonb) returns uuid
language plpgsql security invoker set search_path='' as $$
declare rid uuid; item jsonb; existing public.projection_runs;
begin
  if jsonb_typeof(projections) is distinct from 'array' or jsonb_array_length(projections)=0
    then raise exception 'Projection rows required'; end if;
  if (run->>'source_cutoff')::timestamptz>clock_timestamp()
    then raise exception 'Source cutoff cannot be in the future'; end if;
  perform pg_advisory_xact_lock(hashtextextended(run->>'input_hash',0));
  select * into existing from public.projection_runs where season=(run->>'season')::int
    and week=(run->>'week')::int and model_version=run->>'model_version' and input_hash=run->>'input_hash';
  if existing.id is not null then
    if existing.status='published' then return existing.id; end if;
    raise exception 'Input already has an unfinished or failed run';
  end if;
  insert into public.projection_runs(season,week,model_version,source_cutoff,parameters,input_hash,diagnostics,metadata)
    values((run->>'season')::int,(run->>'week')::int,run->>'model_version',
      (run->>'source_cutoff')::timestamptz,run->'parameters',run->>'input_hash',
      coalesce(run->'diagnostics','{}'),coalesce(run->'metadata','{}')) returning id into rid;
  for item in select value from jsonb_array_elements(projections) loop
    insert into public.player_projections(player_id,provider_id,season,week,projection_type,
      projected_fantasy_points,projected_ppg,projection_run_id,model_version,confidence,metadata)
    values((item->>'player_id')::uuid,'podium-model',(run->>'season')::int,(run->>'week')::int,'weekly',
      (item->>'projected_fantasy_points')::numeric,(item->>'projected_fantasy_points')::numeric,
      rid,run->>'model_version',(item->>'confidence')::numeric,coalesce(item->'metadata','{}'));
  end loop;
  update public.projection_runs set status='published',published_at=clock_timestamp() where id=rid;
  return rid;
end$$;

-- Preserve the established import RPC; enrichment happens in this same transaction.
create function public.publish_model_slate(catalog jsonb, projection_run uuid) returns uuid
language plpgsql security invoker set search_path='' as $$
declare r public.projection_runs; sid uuid; item jsonb; p public.player_projections;
begin
  select * into r from public.projection_runs where id=projection_run for share;
  if r.status is distinct from 'published' or r.season<>(catalog->>'season')::int
    or r.week<>(catalog->>'week')::int then raise exception 'Published projection run for this week required'; end if;
  if coalesce((r.diagnostics->>'validation_passed')::boolean,false) is not true
    then raise exception 'Projection validation gate has not passed'; end if;
  if coalesce((catalog->'pricing'->>'gates_passed')::boolean,false) is not true
    then raise exception 'Salary publication gates have not passed'; end if;
  if jsonb_typeof(catalog->'salaries') is distinct from 'array' or jsonb_array_length(catalog->'salaries')=0
    then raise exception 'Salary rows required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('model-slate:'||r.season||':'||r.week,0));
  if exists(select 1 from public.slates where season=r.season and week=r.week)
    then raise exception 'A slate is already published for this week'; end if;
  for item in select value from jsonb_array_elements(catalog->'salaries') loop
    select * into p from public.player_projections where id=(item->>'projection_id')::bigint;
    if p.id is null or p.projection_run_id<>r.id or p.player_id<>(item->>'player_id')::uuid
      or coalesce((p.metadata->>'eligible')::boolean,false) is not true
      then raise exception 'Salary requires an eligible projection from selected run'; end if;
  end loop;
  sid:=public.import_slate(catalog);
  for item in select value from jsonb_array_elements(catalog->'salaries') loop
    update public.weekly_player_salaries set projection_id=(item->>'projection_id')::bigint,
      expected_fantasy_points=(item->>'expected_fantasy_points')::numeric,
      pricing_detail=coalesce(item->'pricing_detail','{}')
    where slate_id=sid and player_id=(item->>'player_id')::uuid;
  end loop;
  return sid;
end$$;

revoke all on function public.publish_projection_run(jsonb,jsonb),public.publish_model_slate(jsonb,uuid) from public,anon,authenticated;
grant execute on function public.publish_projection_run(jsonb,jsonb),public.publish_model_slate(jsonb,uuid) to service_role;
revoke all on function private.protect_projection_run(),private.protect_model_projection(),private.check_salary_projection(),private.touch_schedule_updated_at() from public,anon,authenticated;

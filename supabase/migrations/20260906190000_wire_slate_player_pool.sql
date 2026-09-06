-- Wire the normalized catalog fields into slate publication and enforce the
-- resulting availability state when lineups are submitted.

insert into public.sports_providers(id,name)
values ('manual','Manual operator')
on conflict(id) do update set name=excluded.name;

create or replace function public.import_slate(catalog jsonb) returns uuid
language plpgsql security invoker set search_path='' as $$
declare
  sid uuid;
  rule uuid;
  item jsonb;
  player_item jsonb;
  first_kick timestamptz;
  schedule_id uuid;
  source_provider text;
begin
  select min((value->>'kickoff')::timestamptz) into first_kick
  from jsonb_array_elements(catalog->'games');
  if first_kick is null or first_kick<=now() then
    raise exception 'Import must precede kickoff';
  end if;

  select id into rule from public.fantasy_scoring_rules
  where name='Classic PPR' order by version desc limit 1;

  for item in select value from jsonb_array_elements(catalog->'teams') loop
    source_provider:=coalesce(item->>'provider','manual');
    insert into public.nfl_teams(id,name,abbreviation)
    values(item->>'id',item->>'name',nullif(item->>'abbreviation',''))
    on conflict(id) do update set
      name=excluded.name,
      abbreviation=coalesce(excluded.abbreviation,public.nfl_teams.abbreviation);
    if nullif(item->>'provider_id','') is not null then
      insert into public.provider_teams(provider_id,external_id,team_id,display_name,last_seen_at)
      values(source_provider,item->>'provider_id',item->>'id',item->>'name',now())
      on conflict(provider_id,external_id) do update set
        team_id=excluded.team_id,
        display_name=excluded.display_name,
        last_seen_at=excluded.last_seen_at;
    end if;
  end loop;

  for item in select value from jsonb_array_elements(catalog->'players') loop
    source_provider:=coalesce(item->>'provider','manual');
    insert into public.nfl_players(
      id,provider,provider_id,name,position,team_id,injury_status,jersey_number,active
    ) values(
      (item->>'id')::uuid,source_provider,nullif(item->>'provider_id',''),
      item->>'name',item->>'position',item->>'team_id',
      nullif(item->>'injury_status',''),nullif(item->>'jersey_number','')::smallint,
      coalesce((item->>'active')::boolean,true)
    ) on conflict(id) do update set
      provider=excluded.provider,
      provider_id=coalesce(excluded.provider_id,public.nfl_players.provider_id),
      name=excluded.name,
      position=excluded.position,
      team_id=excluded.team_id,
      injury_status=excluded.injury_status,
      jersey_number=coalesce(excluded.jersey_number,public.nfl_players.jersey_number),
      active=excluded.active;
    if nullif(item->>'provider_id','') is not null then
      insert into public.provider_players(provider_id,external_id,player_id,display_name,last_seen_at)
      values(source_provider,item->>'provider_id',(item->>'id')::uuid,item->>'name',now())
      on conflict(provider_id,external_id) do update set
        player_id=excluded.player_id,
        display_name=excluded.display_name,
        last_seen_at=excluded.last_seen_at;
    end if;
  end loop;

  insert into public.slates(season,week,lock_at,scoring_rules_id)
  values((catalog->>'season')::int,(catalog->>'week')::int,first_kick,rule)
  returning id into sid;

  for item in select value from jsonb_array_elements(catalog->'games') loop
    source_provider:=coalesce(item->>'provider','manual');
    schedule_id:=nullif(item->>'schedule_game_id','')::uuid;
    if schedule_id is null and nullif(item->>'provider_id','') is not null then
      select id into schedule_id from public.nfl_schedule_games
      where provider=source_provider and provider_id=item->>'provider_id';
    end if;
    insert into public.games(
      id,provider,provider_id,schedule_game_id,slate_id,home_team,away_team,kickoff
    ) values(
      (item->>'id')::uuid,source_provider,nullif(item->>'provider_id',''),
      schedule_id,sid,item->>'home_team',item->>'away_team',
      (item->>'kickoff')::timestamptz
    );
    if nullif(item->>'provider_id','') is not null then
      insert into public.provider_games(provider_id,external_id,game_id,last_seen_at)
      values(source_provider,item->>'provider_id',(item->>'id')::uuid,now())
      on conflict(provider_id,external_id) do update set
        game_id=excluded.game_id,last_seen_at=excluded.last_seen_at;
    end if;
  end loop;

  for item in select value from jsonb_array_elements(catalog->'salaries') loop
    if not exists(
      select 1 from public.games
      where id=(item->>'game_id')::uuid and slate_id=sid
    ) then raise exception 'Salary game outside slate'; end if;
    insert into public.weekly_player_salaries(
      slate_id,player_id,game_id,salary,source
    ) values(
      sid,(item->>'player_id')::uuid,(item->>'game_id')::uuid,
      (item->>'salary')::int,coalesce(item->>'source','operator_csv')
    );
    select value into player_item from jsonb_array_elements(catalog->'players')
    where value->>'id'=item->>'player_id' limit 1;
    insert into public.slate_players(
      slate_id,player_id,game_id,availability_status,available_for_game
    ) values(
      sid,(item->>'player_id')::uuid,(item->>'game_id')::uuid,
      coalesce(player_item->>'availability_status','unknown'),
      coalesce((player_item->>'available_for_game')::boolean,
               (player_item->>'active')::boolean,true)
    );
  end loop;

  insert into public.scoring_audit(slate_id,action,detail)
  values(sid,'slate_imported',catalog);
  return sid;
end$$;

create or replace function public.submit_lineup(
  actor uuid,league uuid,slate uuid,picks uuid[]
) returns uuid language plpgsql security invoker set search_path='' as $$
declare
  s public.slates;
  lid uuid;
  pos text;
  cost int;
  total int:=0;
  i int;
  managed_pool boolean;
begin
  select * into s from public.slates where id=slate for update;
  if s.id is null or s.lock_at<=clock_timestamp() or s.status<>'upcoming' then
    raise exception 'Slate is locked';
  end if;
  if not exists(
    select 1 from public.league_members m join public.leagues l on l.id=m.league_id
    where m.league_id=league and m.user_id=actor and l.current_season=s.season
  ) then raise exception 'League membership permission required'; end if;
  if cardinality(picks)<>9 or (select count(distinct p) from unnest(picks) p)<>9 then
    raise exception 'Nine unique players required';
  end if;
  select exists(select 1 from public.slate_players where slate_id=slate)
  into managed_pool;
  for i in 1..9 loop
    select p.position,w.salary into pos,cost
    from public.weekly_player_salaries w
    join public.nfl_players p on p.id=w.player_id
    join public.games g on g.id=w.game_id
    where w.slate_id=slate and w.player_id=picks[i] and g.slate_id=slate
      and p.team_id in(g.home_team,g.away_team);
    if cost is null then raise exception 'Player outside slate'; end if;
    if managed_pool and not exists(
      select 1 from public.slate_players sp
      where sp.slate_id=slate and sp.player_id=picks[i]
        and sp.available_for_game
    ) then raise exception 'Player is not available for this slate'; end if;
    if (i=1 and pos<>'QB') or (i in(2,3) and pos<>'RB')
      or (i in(4,5,6) and pos<>'WR') or (i=7 and pos<>'TE')
      or (i=8 and pos not in('RB','WR','TE')) or (i=9 and pos<>'DST')
    then raise exception 'Invalid roster position'; end if;
    total:=total+cost;
  end loop;
  if total>50000 then raise exception 'Salary cap exceeded'; end if;
  insert into public.lineups(league_id,slate_id,user_id,submitted_at)
  values(league,slate,actor,clock_timestamp())
  on conflict(league_id,slate_id,user_id) do update
    set submitted_at=excluded.submitted_at returning id into lid;
  delete from public.lineup_players where lineup_id=lid;
  insert into public.lineup_players(lineup_id,slot,player_id,salary_snapshot)
  select lid,u.ordinality,u.id,w.salary
  from unnest(picks) with ordinality u(id,ordinality)
  join public.weekly_player_salaries w
    on w.player_id=u.id and w.slate_id=slate;
  insert into public.scoring_audit(league_id,slate_id,actor_id,action,detail)
  values(league,slate,actor,'lineup_submitted',
    jsonb_build_object('lineup_id',lid,'player_ids',picks,'salary',total));
  return lid;
end$$;

create or replace function public.lock_slate(slate uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare s public.slates;l record;n int;
begin
  select * into s from public.slates where id=slate for update;
  if s.id is null or s.lock_at>now() then raise exception 'Not time to lock'; end if;
  if s.status<>'upcoming' then return; end if;
  if not exists(select 1 from public.games where slate_id=slate)
    or s.lock_at<>(select min(kickoff) from public.games where slate_id=slate)
  then raise exception 'Slate schedule must be verified before lock'; end if;
  update public.slate_players set locked_at=now()
    where slate_id=slate and locked_at is null;
  update public.lineups lu set locked_at=now()
    where lu.slate_id=slate and lu.submitted_at<s.lock_at
      and exists(select 1 from public.league_members m where m.league_id=lu.league_id and m.user_id=lu.user_id)
      and (select count(*)=9 and sum(salary_snapshot)<=50000 from public.lineup_players where lineup_id=lu.id);
  for l in select * from public.leagues where current_season=s.season loop
    select count(*) into n from public.lineups where league_id=l.id and slate_id=slate and locked_at is not null;
    insert into public.weekly_point_distributions(league_id,slate_id,participant_count,scoring_percentage,maximum_scoring_positions,scoring_positions,tie_policy)
      values(l.id,slate,n,l.scoring_percentage,l.maximum_scoring_positions,least(l.maximum_scoring_positions,round(n*l.scoring_percentage)::int),l.tie_policy)
      on conflict do nothing;
    insert into public.weekly_participants(league_id,slate_id,user_id,lineup_id)
      select l.id,slate,user_id,id from public.lineups
      where league_id=l.id and slate_id=slate and locked_at is not null
      on conflict do nothing;
  end loop;
  update public.slates set status='live' where id=slate;
end$$;

revoke all on function public.import_slate(jsonb) from public,anon,authenticated;
revoke all on function public.submit_lineup(uuid,uuid,uuid,uuid[]) from public,anon,authenticated;
revoke all on function public.lock_slate(uuid) from public,anon,authenticated;
grant execute on function public.import_slate(jsonb) to service_role;
grant execute on function public.submit_lineup(uuid,uuid,uuid,uuid[]) to service_role;
grant execute on function public.lock_slate(uuid) to service_role;

-- Restore player-level submission locking in hosted installations with the legacy RPC.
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
  kickoff_at timestamptz;
  submitted_player uuid;
  game_status text;
  now_at timestamptz;
begin
  select * into s from public.slates where id=slate for update;
  now_at:=clock_timestamp();
  if s.id is null or s.status not in('upcoming','live') then
    raise exception 'Slate is locked';
  end if;
  if not exists(
    select 1 from public.games g
    where g.slate_id=slate and g.kickoff>now_at and g.status='upcoming'
  ) then raise exception 'No unstarted games remain'; end if;
  if not exists(
    select 1 from public.league_members m join public.leagues l on l.id=m.league_id
    where m.league_id=league and m.user_id=actor and l.current_season=s.season
  ) then raise exception 'League membership permission required'; end if;
  if cardinality(picks)<>9 or (select count(distinct p) from unnest(picks) p)<>9 then
    raise exception 'Nine unique players required';
  end if;

  select id into lid from public.lineups
  where league_id=league and slate_id=slate and user_id=actor
  for update;

  -- Read the server clock after waiting for both mutation locks.
  now_at:=clock_timestamp();
  if lid is not null and exists(
    select 1
    from public.lineup_players lp
    join public.weekly_player_salaries w
      on w.slate_id=slate and w.player_id=lp.player_id
    join public.games g on g.id=w.game_id and g.slate_id=slate
    where lp.lineup_id=lid and (g.kickoff<=now_at or g.status<>'upcoming')
      and picks[lp.slot] is distinct from lp.player_id
  ) then raise exception 'Started players cannot be changed'; end if;

  select exists(select 1 from public.slate_players where slate_id=slate)
  into managed_pool;
  for i in 1..9 loop
    select p.position,w.salary,g.kickoff,g.status into pos,cost,kickoff_at,game_status
    from public.weekly_player_salaries w
    join public.nfl_players p on p.id=w.player_id
    join public.games g on g.id=w.game_id
    where w.slate_id=slate and w.player_id=picks[i] and g.slate_id=slate
      and p.team_id in(g.home_team,g.away_team);
    if cost is null then raise exception 'Player outside slate'; end if;
    if kickoff_at<=now_at or game_status<>'upcoming' then
      select lp.player_id into submitted_player
      from public.lineup_players lp
      where lp.lineup_id=lid and lp.slot=i;
      if submitted_player is distinct from picks[i] then
        raise exception 'Player game has started';
      end if;
    end if;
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
  -- A kickoff may pass during validation. Recheck immediately before writing.
  now_at:=clock_timestamp();
  if lid is not null and exists(
    select 1 from public.lineup_players lp
    join public.weekly_player_salaries w on w.slate_id=slate and w.player_id=lp.player_id
    join public.games g on g.id=w.game_id and g.slate_id=slate
    where lp.lineup_id=lid and (g.kickoff<=now_at or g.status<>'upcoming')
      and picks[lp.slot] is distinct from lp.player_id
  ) then raise exception 'Started players cannot be changed'; end if;
  if exists(
    select 1 from unnest(picks) with ordinality u(player_id,slot)
    join public.weekly_player_salaries w on w.slate_id=slate and w.player_id=u.player_id
    join public.games g on g.id=w.game_id and g.slate_id=slate
    where (g.kickoff<=now_at or g.status<>'upcoming')
      and not exists(select 1 from public.lineup_players lp
        where lp.lineup_id=lid and lp.slot=u.slot and lp.player_id=u.player_id)
  ) then raise exception 'Player game has started. Refresh and choose a player in an upcoming game'; end if;
  insert into public.lineups(league_id,slate_id,user_id,submitted_at)
  values(league,slate,actor,now_at)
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

revoke all on function public.submit_lineup(uuid,uuid,uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.submit_lineup(uuid,uuid,uuid,uuid[]) to service_role;

-- Atomic, insert-only historical imports. Existing provider rows are never overwritten.
create function public.import_research_history(manifest jsonb, player_rows jsonb, team_rows jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare item jsonb; g public.nfl_schedule_games; p public.historical_player_game_stats;
  t public.historical_team_game_stats; pid bigint; inserted_players int:=0; inserted_teams int:=0;
  input_hash text:=manifest->>'input_hash'; import_provider text:=manifest->>'provider_id';
begin
  if import_provider is distinct from 'research-workbook' or input_hash is null or input_hash !~ '^[a-f0-9]{64}$'
    or nullif(manifest->>'source_url','') is null or nullif(manifest->>'retrieved_at','') is null
    then raise exception 'Complete research import manifest required'; end if;
  if jsonb_typeof(player_rows) is distinct from 'array' or jsonb_typeof(team_rows) is distinct from 'array'
    or jsonb_array_length(player_rows)+jsonb_array_length(team_rows)=0
    then raise exception 'Nonempty historical row arrays required'; end if;
  if (select count(*) from jsonb_array_elements(player_rows)) <>
     (select count(distinct (value->>'schedule_game_id',value->>'player_id')) from jsonb_array_elements(player_rows))
    or (select count(*) from jsonb_array_elements(team_rows)) <>
     (select count(distinct (value->>'schedule_game_id',value->>'team_id')) from jsonb_array_elements(team_rows))
    then raise exception 'Duplicate history keys'; end if;
  perform pg_advisory_xact_lock(hashtextextended('research:'||input_hash,0));
  select id into pid from public.provider_fetches where provider_id=import_provider
    and resource_type='player_stats' and external_id='research:'||input_hash and payload_hash=input_hash;
  if pid is not null then
    return jsonb_build_object('manifest_id',pid,'already_imported',true,'players_inserted',0,'teams_inserted',0);
  end if;
  for item in select value from jsonb_array_elements(player_rows||team_rows) loop
    select * into g from public.nfl_schedule_games where id=(item->>'schedule_game_id')::uuid;
    if g.id is null or g.season<>(item->>'season')::int or g.week<>(item->>'week')::int
      or g.season_type<>'regular' or g.kickoff>=clock_timestamp()
      or (item->>'team_id',item->>'opponent_team_id') not in ((g.home_team,g.away_team),(g.away_team,g.home_team))
      or item->>'provider_id' is distinct from import_provider
      or jsonb_typeof(item->'stats') is distinct from 'object'
      or jsonb_typeof(item->'source_row') is distinct from 'object'
      or coalesce((item->'stats'->>'game_played')::boolean,false) is not true
      then raise exception 'Historical game/season/team/source mismatch'; end if;
    if item->>'fantasy_points' in ('NaN','Infinity','-Infinity')
      then raise exception 'Nonfinite historical score'; end if;
  end loop;
  for item in select value from jsonb_array_elements(player_rows) loop
    select * into p from public.historical_player_game_stats
      where schedule_game_id=(item->>'schedule_game_id')::uuid and player_id=(item->>'player_id')::uuid for update;
    if p.schedule_game_id is not null then
      if p.provider_id is distinct from import_provider or p.stats is distinct from item->'stats'
        or p.fantasy_points is distinct from (item->>'fantasy_points')::numeric
        or p.season is distinct from (item->>'season')::int or p.week is distinct from (item->>'week')::int
        or p.team_id is distinct from item->>'team_id' or p.opponent_team_id is distinct from item->>'opponent_team_id'
        then raise exception 'Existing historical player row conflicts; no overwrite permitted'; end if;
      continue;
    end if;
    insert into public.historical_player_game_stats(schedule_game_id,player_id,season,week,team_id,opponent_team_id,
      stats,fantasy_points,provider_id,provider_updated_at,source_row)
    values((item->>'schedule_game_id')::uuid,(item->>'player_id')::uuid,(item->>'season')::int,(item->>'week')::int,
      item->>'team_id',item->>'opponent_team_id',item->'stats',(item->>'fantasy_points')::numeric,import_provider,
      (item->>'provider_updated_at')::timestamptz,item->'source_row');
    inserted_players:=inserted_players+1;
  end loop;
  for item in select value from jsonb_array_elements(team_rows) loop
    select * into t from public.historical_team_game_stats
      where schedule_game_id=(item->>'schedule_game_id')::uuid and team_id=item->>'team_id' for update;
    if t.schedule_game_id is not null then
      if t.provider_id is distinct from import_provider or t.stats is distinct from item->'stats'
        or t.fantasy_points is distinct from (item->>'fantasy_points')::numeric
        or t.season is distinct from (item->>'season')::int or t.week is distinct from (item->>'week')::int
        or t.opponent_team_id is distinct from item->>'opponent_team_id'
        then raise exception 'Existing historical team row conflicts; no overwrite permitted'; end if;
      continue;
    end if;
    insert into public.historical_team_game_stats(schedule_game_id,team_id,opponent_team_id,season,week,
      stats,fantasy_points,provider_id,provider_updated_at,source_row)
    values((item->>'schedule_game_id')::uuid,item->>'team_id',item->>'opponent_team_id',(item->>'season')::int,
      (item->>'week')::int,item->'stats',(item->>'fantasy_points')::numeric,import_provider,
      (item->>'provider_updated_at')::timestamptz,item->'source_row');
    inserted_teams:=inserted_teams+1;
  end loop;
  insert into public.provider_fetches(provider_id,resource_type,external_id,fetched_at,payload_hash,raw_payload,parse_status,parser_version)
    values(import_provider,'player_stats','research:'||input_hash,(manifest->>'retrieved_at')::timestamptz,
      input_hash,manifest||jsonb_build_object('players_inserted',inserted_players,'teams_inserted',inserted_teams),
      'parsed','research_import_v1') returning id into pid;
  return jsonb_build_object('manifest_id',pid,'already_imported',false,'players_inserted',inserted_players,'teams_inserted',inserted_teams);
end$$;
revoke all on function public.import_research_history(jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.import_research_history(jsonb,jsonb,jsonb) to service_role;

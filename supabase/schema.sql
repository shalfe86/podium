-- Podium: production schema. Service RPCs are SECURITY INVOKER and service_role-only.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;
create table public.profiles(id uuid primary key references auth.users(id) on delete cascade,display_name text not null check(length(display_name) between 2 and 40),avatar_url text,updated_at timestamptz not null default now());
create table public.leagues(id uuid primary key default gen_random_uuid(),name text not null check(length(name) between 2 and 60),commissioner_id uuid not null references auth.users(id),current_season int not null default extract(year from now()),scoring_percentage numeric not null default .60 check(scoring_percentage between 0 and 1),maximum_scoring_positions int not null default 10 check(maximum_scoring_positions between 1 and 100),tie_policy text not null default 'earliest_submission' check(tie_policy in ('earliest_submission','member_id')),created_at timestamptz not null default now());
create table public.league_members(league_id uuid not null references public.leagues(id) on delete cascade,user_id uuid not null references public.profiles(id),role text not null default 'member' check(role in ('commissioner','member')),joined_at timestamptz not null default now(),primary key(league_id,user_id));
create index memberships_user on public.league_members(user_id,league_id);
create table public.league_invites(league_id uuid primary key references public.leagues(id) on delete cascade,code text not null unique default replace(gen_random_uuid()::text,'-',''),expires_at timestamptz not null default now()+interval '30 days');
create table public.nfl_teams(id text primary key,name text not null,abbreviation text);
create unique index nfl_teams_abbreviation_key on public.nfl_teams(abbreviation) where abbreviation is not null;
create table public.nfl_players(id uuid primary key default gen_random_uuid(),provider text not null default 'manual',provider_id text,name text not null,position text not null check(position in ('QB','RB','WR','TE','DST')),team_id text not null references public.nfl_teams(id),injury_status text,jersey_number smallint,active boolean not null default true,check(jersey_number is null or jersey_number between 0 and 99));
create unique index nfl_players_provider_external_id_key on public.nfl_players(provider,provider_id) where provider_id is not null;
create index players_team on public.nfl_players(team_id);
create table public.fantasy_scoring_rules(id uuid primary key default gen_random_uuid(),name text not null,version int not null,rules jsonb not null,unique(name,version));
create table public.slates(id uuid primary key default gen_random_uuid(),season int not null,week int not null check(week between 1 and 22),name text not null default 'Sunday afternoon',lock_at timestamptz not null,status text not null default 'upcoming' check(status in ('upcoming','live','final')),scoring_rules_id uuid not null references public.fantasy_scoring_rules(id),stats_version bigint not null default 0,last_synced_at timestamptz,lease_until timestamptz,unique(season,week,name));
create index slates_active on public.slates(lock_at) where status<>'final';
create table public.nfl_schedule_games(id uuid primary key default gen_random_uuid(),season int not null,week int not null check(week between 1 and 22),season_type text not null default 'regular' check(season_type in ('preseason','regular','postseason')),provider text not null default 'manual',provider_id text,kickoff timestamptz not null,status text not null default 'upcoming' check(status in ('upcoming','live','halftime','final','postponed','delayed','canceled')),home_team text not null references public.nfl_teams(id),away_team text not null references public.nfl_teams(id),venue text,broadcast_info jsonb not null default '{}'::jsonb,metadata jsonb not null default '{}'::jsonb,last_synced_at timestamptz,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),check(home_team<>away_team));
create unique index nfl_schedule_games_provider_key on public.nfl_schedule_games(provider,provider_id) where provider_id is not null;
create index nfl_schedule_games_week on public.nfl_schedule_games(season,week,kickoff);
create table public.games(id uuid primary key default gen_random_uuid(),provider text not null default 'manual',provider_id text,schedule_game_id uuid references public.nfl_schedule_games(id),slate_id uuid not null references public.slates(id),home_team text not null references public.nfl_teams(id),away_team text not null references public.nfl_teams(id),kickoff timestamptz not null,status text not null default 'upcoming' check(status in ('upcoming','live','halftime','final')),clock text,home_score int not null default 0,away_score int not null default 0,check(home_team<>away_team),check(extract(dow from kickoff at time zone 'America/New_York')=0 and (kickoff at time zone 'America/New_York')::time in ('13:00','16:05','16:25')));
create index games_schedule_game on public.games(schedule_game_id);
create unique index games_provider_external_id_key on public.games(provider,provider_id) where provider_id is not null;
create index games_slate on public.games(slate_id);
create table public.weekly_player_salaries(slate_id uuid not null references public.slates(id),player_id uuid not null references public.nfl_players(id),game_id uuid not null references public.games(id),salary int not null check(salary between 100 and 50000),source text not null,expected_fantasy_points numeric(6,2) check(expected_fantasy_points is null or expected_fantasy_points>=0),pricing_detail jsonb not null default '{}'::jsonb,primary key(slate_id,player_id));
create index salaries_game on public.weekly_player_salaries(game_id);
create table public.lineups(id uuid primary key default gen_random_uuid(),league_id uuid not null references public.leagues(id),slate_id uuid not null references public.slates(id),user_id uuid not null references public.profiles(id),submitted_at timestamptz not null default now(),locked_at timestamptz,unique(league_id,slate_id,user_id));
create index lineups_slate on public.lineups(slate_id,league_id);
create index lineups_user on public.lineups(user_id);
create table public.lineup_players(lineup_id uuid not null references public.lineups(id) on delete cascade,slot int not null check(slot between 1 and 9),player_id uuid not null references public.nfl_players(id),salary_snapshot int not null check(salary_snapshot>0),primary key(lineup_id,slot),unique(lineup_id,player_id));
create table public.weekly_point_distributions(league_id uuid not null references public.leagues(id),slate_id uuid not null references public.slates(id),participant_count int not null check(participant_count>=0),scoring_percentage numeric not null,maximum_scoring_positions int not null,scoring_positions int not null,tie_policy text not null,locked_at timestamptz not null default now(),finalized_at timestamptz,revision int not null default 0,stats_version bigint not null default -1,primary key(league_id,slate_id),check(scoring_positions=least(maximum_scoring_positions,round(participant_count*scoring_percentage)::int)));
create table public.weekly_participants(league_id uuid not null,slate_id uuid not null,user_id uuid not null references public.profiles(id),lineup_id uuid not null references public.lineups(id),primary key(league_id,slate_id,user_id),foreign key(league_id,slate_id) references public.weekly_point_distributions(league_id,slate_id));
create table public.player_game_stats(game_id uuid not null references public.games(id),player_id uuid not null references public.nfl_players(id),stats jsonb not null,fantasy_points numeric(10,2) not null,provider_updated_at timestamptz not null,primary key(game_id,player_id));
create table public.weekly_results(league_id uuid not null,slate_id uuid not null,user_id uuid not null references public.profiles(id),fantasy_score numeric(12,2) not null,finish int not null check(finish>0),league_points int not null check(league_points>=0),tied boolean not null default false,provisional boolean not null default true,primary key(league_id,slate_id,user_id),foreign key(league_id,slate_id) references public.weekly_point_distributions(league_id,slate_id));
create index results_season on public.weekly_results(league_id,user_id);
create table public.scoring_audit(id bigint generated always as identity primary key,league_id uuid references public.leagues(id),slate_id uuid references public.slates(id),actor_id uuid references auth.users(id),action text not null,revision int,detail jsonb not null,created_at timestamptz not null default now());
create index audit_league_week on public.scoring_audit(league_id,slate_id,created_at);
create table public.live_events(id bigint generated always as identity primary key,slate_id uuid not null references public.slates(id),player_id uuid not null references public.nfl_players(id),delta numeric(10,2) not null,stats_before jsonb not null,stats_after jsonb not null,created_at timestamptz not null default now());
create index events_slate_time on public.live_events(slate_id,created_at desc);
create table public.sports_providers(id text primary key check(length(id) between 2 and 40),name text not null check(length(name) between 2 and 80),enabled boolean not null default true,created_at timestamptz not null default now());
create table public.provider_schedule_games(provider_id text not null references public.sports_providers(id),external_id text not null,schedule_game_id uuid not null references public.nfl_schedule_games(id) on delete cascade,metadata jsonb not null default '{}'::jsonb,first_seen_at timestamptz not null default now(),last_seen_at timestamptz not null default now(),primary key(provider_id,external_id),unique(provider_id,schedule_game_id));
create index provider_schedule_games_podium_game on public.provider_schedule_games(schedule_game_id);
create table public.provider_teams(provider_id text not null references public.sports_providers(id),external_id text not null,team_id text not null references public.nfl_teams(id) on delete cascade,display_name text,metadata jsonb not null default '{}'::jsonb,first_seen_at timestamptz not null default now(),last_seen_at timestamptz not null default now(),primary key(provider_id,external_id),unique(provider_id,team_id));
create index provider_teams_podium_team on public.provider_teams(team_id);
create table public.provider_players(provider_id text not null references public.sports_providers(id),external_id text not null,player_id uuid not null references public.nfl_players(id) on delete cascade,display_name text,metadata jsonb not null default '{}'::jsonb,first_seen_at timestamptz not null default now(),last_seen_at timestamptz not null default now(),primary key(provider_id,external_id),unique(provider_id,player_id));
create index provider_players_podium_player on public.provider_players(player_id);
create table public.provider_games(provider_id text not null references public.sports_providers(id),external_id text not null,game_id uuid not null references public.games(id) on delete cascade,metadata jsonb not null default '{}'::jsonb,first_seen_at timestamptz not null default now(),last_seen_at timestamptz not null default now(),primary key(provider_id,external_id),unique(provider_id,game_id));
create index provider_games_podium_game on public.provider_games(game_id);
create table public.provider_fetches(id bigint generated always as identity primary key,provider_id text not null references public.sports_providers(id),resource_type text not null check(resource_type in ('schedule','player_catalog','availability','scoreboard','game_summary','roster','player_stats','team_stats')),external_id text,fetched_at timestamptz not null default now(),http_status int check(http_status between 100 and 599),payload_hash text,raw_payload jsonb,parse_status text not null default 'not_parsed' check(parse_status in ('not_parsed','parsed','partial','rejected','failed')),error_message text,parser_version text,unique(provider_id,resource_type,external_id,payload_hash));
create index provider_fetches_lookup on public.provider_fetches(provider_id,resource_type,external_id,fetched_at desc);
create index provider_fetches_hash on public.provider_fetches(provider_id,payload_hash);
create table public.provider_sync_attempts(id bigint generated always as identity primary key,slate_id uuid not null references public.slates(id) on delete cascade,provider_id text not null references public.sports_providers(id),started_at timestamptz not null default now(),finished_at timestamptz,status text not null check(status in ('running','succeeded','partial','failed','skipped')),games_requested int not null default 0 check(games_requested>=0),games_updated int not null default 0 check(games_updated>=0),players_updated int not null default 0 check(players_updated>=0),error_message text,metadata jsonb not null default '{}'::jsonb);
create index provider_sync_attempts_slate on public.provider_sync_attempts(slate_id,started_at desc);
create table public.player_availability_snapshots(id bigint generated always as identity primary key,player_id uuid not null references public.nfl_players(id) on delete cascade,team_id text not null references public.nfl_teams(id),season int not null,week int not null check(week between 1 and 22),status text not null check(status in ('active','questionable','doubtful','out','inactive','injured_reserve','suspended','unknown')),injury_status text,practice_status text,available_for_game boolean not null,provider_id text not null references public.sports_providers(id),provider_updated_at timestamptz,captured_at timestamptz not null default now(),payload_hash text,metadata jsonb not null default '{}'::jsonb);
create index player_availability_latest on public.player_availability_snapshots(player_id,season,week,captured_at desc);
create table public.slate_players(slate_id uuid not null references public.slates(id) on delete cascade,player_id uuid not null references public.nfl_players(id),game_id uuid not null references public.games(id),availability_status text not null default 'unknown' check(availability_status in ('active','questionable','doubtful','out','inactive','injured_reserve','suspended','unknown')),available_for_game boolean not null default true,catalog_snapshot_at timestamptz not null default now(),locked_at timestamptz,primary key(slate_id,player_id),unique(slate_id,game_id,player_id),foreign key(slate_id,player_id) references public.weekly_player_salaries(slate_id,player_id));
create index slate_players_game on public.slate_players(slate_id,game_id);
create index slate_players_available on public.slate_players(slate_id,available_for_game,availability_status);
insert into public.sports_providers(id,name) values('espn','ESPN') on conflict(id) do update set name=excluded.name;
-- RLS lookup lives outside the exposed schema to avoid recursive membership policies.
create function private.is_member(league uuid) returns boolean language sql stable security definer set search_path='' as $$select auth.uid() is not null and exists(select 1 from public.league_members where league_id=league and user_id=auth.uid())$$;
revoke all on function private.is_member(uuid) from public;
grant execute on function private.is_member(uuid) to authenticated;
create function private.shares_league(other_user uuid) returns boolean language sql stable security definer set search_path='' as $$select auth.uid() is not null and exists(select 1 from public.league_members a join public.league_members b using(league_id) where a.user_id=auth.uid() and b.user_id=other_user)$$;
revoke all on function private.shares_league(uuid) from public;
grant execute on function private.shares_league(uuid) to authenticated;
do $$declare t text;begin foreach t in array array['profiles','leagues','league_members','league_invites','nfl_teams','nfl_players','fantasy_scoring_rules','slates','games','weekly_player_salaries','lineups','lineup_players','weekly_point_distributions','weekly_participants','player_game_stats','weekly_results','scoring_audit','live_events','sports_providers','provider_teams','provider_players','provider_games','provider_fetches','provider_sync_attempts','nfl_schedule_games','provider_schedule_games','player_availability_snapshots','slate_players'] loop execute format('alter table public.%I enable row level security',t);execute format('grant select on public.%I to authenticated',t);execute format('grant all on public.%I to service_role',t);end loop;end$$;
grant usage,select on all sequences in schema public to service_role;
create policy profile_read on public.profiles for select to authenticated using(id=(select auth.uid()) or private.shares_league(id));
create policy profile_insert on public.profiles for insert to authenticated with check(id=(select auth.uid()));
create policy profile_update on public.profiles for update to authenticated using(id=(select auth.uid())) with check(id=(select auth.uid()));
grant insert,update(display_name,avatar_url,updated_at) on public.profiles to authenticated;
create policy leagues_read on public.leagues for select to authenticated using(private.is_member(id));
create policy members_read on public.league_members for select to authenticated using(private.is_member(league_id));
create policy invites_read on public.league_invites for select to authenticated using(exists(select 1 from public.leagues l where l.id=league_id and l.commissioner_id=(select auth.uid())));
do $$declare t text;begin foreach t in array array['nfl_teams','nfl_players','fantasy_scoring_rules','slates','games','weekly_player_salaries','player_game_stats','live_events'] loop execute format('create policy sports_read on public.%I for select to authenticated using ((select auth.uid()) is not null)',t);end loop;foreach t in array array['weekly_point_distributions','weekly_participants','weekly_results','scoring_audit'] loop execute format('create policy league_read on public.%I for select to authenticated using (private.is_member(league_id))',t);end loop;end$$;
-- Audit history includes unrevealed and previously replaced submission picks.
-- Match the forward scoring_audit_server_only migration without changing server writes.
drop policy if exists league_read on public.scoring_audit;
revoke all privileges on table public.scoring_audit from public, anon, authenticated;
revoke select (id, league_id, slate_id, actor_id, action, revision, detail, created_at)
  on table public.scoring_audit from public, anon, authenticated;
create policy lineup_read on public.lineups for select to authenticated using(private.is_member(league_id) and (user_id=(select auth.uid()) or exists(select 1 from public.slates s where s.id=slate_id and s.lock_at<=now())));
create policy picks_read
on public.lineup_players
for select
to authenticated
using (
  exists (
    select 1
    from public.lineups l
    where l.id = lineup_players.lineup_id
      and private.is_member(l.league_id)
      and (
        l.user_id = (select auth.uid())
        or exists (
          select 1
          from public.games g
          join public.slate_players sp
            on sp.game_id = g.id
          where sp.slate_id = l.slate_id
            and sp.player_id = lineup_players.player_id
            and g.kickoff <= now()
        )
      )
  )
);
create policy schedule_read on public.nfl_schedule_games for select to authenticated using((select auth.uid()) is not null);
create policy availability_read on public.player_availability_snapshots for select to authenticated using((select auth.uid()) is not null);
create policy slate_players_read on public.slate_players for select to authenticated using((select auth.uid()) is not null);
create view public.season_standings with(security_invoker=true) as select r.league_id,s.season,r.user_id,sum(r.league_points)::int league_points,count(*)::int weeks_participated,count(*) filter(where finish=1)::int wins,count(*) filter(where league_points>0)::int scoring_finishes,sum(fantasy_score) total_fantasy_points,round(avg(fantasy_score),2) average_fantasy_score,max(fantasy_score) highest_weekly_score,round(avg(finish),2) average_finish,min(finish) best_finish from public.weekly_results r join public.slates s on s.id=r.slate_id where not r.provisional group by r.league_id,s.season,r.user_id;
grant select on public.season_standings to authenticated,service_role;
-- All writes below require the server's service-role client; no browser may execute them.
create function public.create_league(actor uuid,league_name text) returns uuid language plpgsql security invoker set search_path='' as $$declare lid uuid;begin
 insert into public.profiles(id,display_name) values(actor,'New member') on conflict(id) do nothing;
 insert into public.leagues(name,commissioner_id) values(league_name,actor) returning id into lid;
 insert into public.league_members(league_id,user_id,role) values(lid,actor,'commissioner');
 insert into public.league_invites(league_id) values(lid);return lid;end$$;
create function public.join_league(actor uuid,invite text) returns uuid language plpgsql security invoker set search_path='' as $$declare lid uuid;begin
 select league_id into lid from public.league_invites where code=invite and expires_at>now();if lid is null then raise exception 'Invite is invalid or expired';end if;
 insert into public.profiles(id,display_name) values(actor,'New member') on conflict(id) do nothing;
 insert into public.league_members(league_id,user_id) values(lid,actor) on conflict do nothing;return lid;end$$;
create function public.configure_league(actor uuid,league uuid,new_name text,percentage numeric,maximum int) returns void language plpgsql security invoker set search_path='' as $$begin
 if not exists(select 1 from public.leagues where id=league and commissioner_id=actor) then raise exception 'Commissioner permission required';end if;
 update public.leagues set name=new_name,scoring_percentage=percentage,maximum_scoring_positions=maximum where id=league;
 insert into public.scoring_audit(league_id,actor_id,action,detail) values(league,actor,'settings_updated',jsonb_build_object('percentage',percentage,'maximum',maximum));end$$;
create function public.remove_member(actor uuid,league uuid,member uuid) returns void language plpgsql security invoker set search_path='' as $$begin
 if actor=member or not exists(select 1 from public.leagues where id=league and commissioner_id=actor) then raise exception 'Commissioner permission required; cannot remove commissioner';end if;
 delete from public.league_members where league_id=league and user_id=member;
 insert into public.scoring_audit(league_id,actor_id,action,detail) values(league,actor,'member_removed',jsonb_build_object('user_id',member));end$$;
create function public.submit_lineup(actor uuid,league uuid,slate uuid,picks uuid[]) returns uuid language plpgsql security invoker set search_path='' as $$declare s public.slates;lid uuid;pos text;cost int;total int:=0;i int;begin
 select * into s from public.slates where id=slate for update;
 if s.id is null or s.lock_at<=clock_timestamp() or s.status<>'upcoming' then raise exception 'Slate is locked';end if;
 if not exists(select 1 from public.league_members m join public.leagues l on l.id=m.league_id where m.league_id=league and m.user_id=actor and l.current_season=s.season) then raise exception 'League membership permission required';end if;
 if cardinality(picks)<>9 or (select count(distinct p) from unnest(picks) p)<>9 then raise exception 'Nine unique players required';end if;
 for i in 1..9 loop
 select p.position,w.salary into pos,cost from public.weekly_player_salaries w join public.nfl_players p on p.id=w.player_id join public.games g on g.id=w.game_id where w.slate_id=slate and w.player_id=picks[i] and g.slate_id=slate and p.team_id in(g.home_team,g.away_team);
 if cost is null then raise exception 'Player outside slate';end if;
 if (i=1 and pos<>'QB') or (i in(2,3) and pos<>'RB') or (i in(4,5,6) and pos<>'WR') or (i=7 and pos<>'TE') or (i=8 and pos not in('RB','WR','TE')) or (i=9 and pos<>'DST') then raise exception 'Invalid roster position';end if;total:=total+cost;end loop;
 if total>50000 then raise exception 'Salary cap exceeded';end if;
 insert into public.lineups(league_id,slate_id,user_id,submitted_at) values(league,slate,actor,clock_timestamp()) on conflict(league_id,slate_id,user_id) do update set submitted_at=excluded.submitted_at returning id into lid;
 delete from public.lineup_players where lineup_id=lid;
 insert into public.lineup_players(lineup_id,slot,player_id,salary_snapshot) select lid,u.ordinality,u.id,w.salary from unnest(picks) with ordinality u(id,ordinality) join public.weekly_player_salaries w on w.player_id=u.id and w.slate_id=slate;
 insert into public.scoring_audit(league_id,slate_id,actor_id,action,detail) values(league,slate,actor,'lineup_submitted',jsonb_build_object('lineup_id',lid,'player_ids',picks,'salary',total));return lid;end$$;
create function public.lock_slate(slate uuid) returns void language plpgsql security invoker set search_path='' as $$declare s public.slates;l record;n int;begin
 select * into s from public.slates where id=slate for update;if s.id is null or s.lock_at>now() then raise exception 'Not time to lock';end if;if s.status<>'upcoming' then return;end if;
 if not exists(select 1 from public.games where slate_id=slate) or s.lock_at<>(select min(kickoff) from public.games where slate_id=slate) then raise exception 'Slate schedule must be verified before lock';end if;
 -- Only validated submissions from current members enter the immutable participant snapshot.
 update public.lineups lu set locked_at=now() where lu.slate_id=slate and lu.submitted_at<s.lock_at and exists(select 1 from public.league_members m where m.league_id=lu.league_id and m.user_id=lu.user_id) and (select count(*)=9 and sum(salary_snapshot)<=50000 from public.lineup_players where lineup_id=lu.id);
 for l in select * from public.leagues where current_season=s.season loop
 select count(*) into n from public.lineups where league_id=l.id and slate_id=slate and locked_at is not null;
 insert into public.weekly_point_distributions(league_id,slate_id,participant_count,scoring_percentage,maximum_scoring_positions,scoring_positions,tie_policy) values(l.id,slate,n,l.scoring_percentage,l.maximum_scoring_positions,least(l.maximum_scoring_positions,round(n*l.scoring_percentage)::int),l.tie_policy) on conflict do nothing;
 insert into public.weekly_participants(league_id,slate_id,user_id,lineup_id) select l.id,slate,user_id,id from public.lineups where league_id=l.id and slate_id=slate and locked_at is not null on conflict do nothing;end loop;
 update public.slates set status='live' where id=slate;end$$;
create function public.persist_results(league uuid,slate uuid,expected_version bigint,ordered_results jsonb,make_final boolean,actor uuid default null) returns void language plpgsql security invoker set search_path='' as $$declare s public.slates;d public.weekly_point_distributions;item jsonb;i int:=0;score numeric;previous_score numeric:='Infinity';old_rows jsonb;begin
 select * into s from public.slates where id=slate for update;
 select * into d from public.weekly_point_distributions where league_id=league and slate_id=slate for update;
 if d.league_id is null or s.stats_version<>expected_version then raise exception 'Snapshot changed; retry scoring';end if;
 if actor is not null and not exists(select 1 from public.leagues where id=league and commissioner_id=actor) then raise exception 'Commissioner permission required';end if;
 if d.finalized_at is not null and not make_final then raise exception 'Cannot replace final scores with provisional results';end if;
 if make_final and (not exists(select 1 from public.games where slate_id=slate) or exists(select 1 from public.games where slate_id=slate and status<>'final')) then raise exception 'All eligible games must be final';end if;
 if make_final and d.finalized_at is not null and d.stats_version=expected_version then return;end if;
 if jsonb_array_length(ordered_results)<>d.participant_count or (select count(distinct value->>'id') from jsonb_array_elements(ordered_results))<>d.participant_count then raise exception 'Participant mismatch';end if;
 select coalesce(jsonb_agg(to_jsonb(r)),'[]') into old_rows from public.weekly_results r where league_id=league and slate_id=slate;
 for item in select value from jsonb_array_elements(ordered_results) loop
 i:=i+1;score:=(item->>'score')::numeric;
 if score is null or score='NaN'::numeric or score>previous_score then raise exception 'Results must be ordered';end if;previous_score:=score;
 if not exists(select 1 from public.weekly_participants where league_id=league and slate_id=slate and user_id=(item->>'id')::uuid) then raise exception 'Unexpected participant';end if;
 insert into public.weekly_results(league_id,slate_id,user_id,fantasy_score,finish,league_points,tied,provisional) values(league,slate,(item->>'id')::uuid,score,i,greatest(0,d.scoring_positions-i+1),coalesce((item->>'tied')::boolean,false),not make_final) on conflict(league_id,slate_id,user_id) do update set fantasy_score=excluded.fantasy_score,finish=excluded.finish,league_points=excluded.league_points,tied=excluded.tied,provisional=excluded.provisional;
 end loop;
 if make_final then
 insert into public.scoring_audit(league_id,slate_id,actor_id,action,revision,detail) values(league,slate,actor,'week_finalized',d.revision+1,jsonb_build_object('previous_results',old_rows,'results',ordered_results,'stats_version',expected_version,'settings',to_jsonb(d),'raw_stats',(select coalesce(jsonb_agg(to_jsonb(p)),'[]') from public.player_game_stats p join public.games g on g.id=p.game_id where g.slate_id=slate)));
 update public.weekly_point_distributions set finalized_at=now(),revision=revision+1,stats_version=expected_version where league_id=league and slate_id=slate;
 end if;end$$;
-- Lease acquisition prevents every scheduler invocation from fetching the same sports feed.
create function public.claim_sync(slate uuid) returns boolean language plpgsql security invoker set search_path='' as $$begin
 update public.slates set lease_until=now()+interval '55 seconds' where id=slate and lock_at<=now() and status<>'final' and coalesce(lease_until,'epoch')<now();return found;end$$;
create function public.ingest_stats(slate uuid,updates jsonb,game_updates jsonb) returns void language plpgsql security invoker set search_path='' as $$declare item jsonb;old public.player_game_stats;gid uuid;pid uuid;begin
 perform 1 from public.slates where id=slate for update;
 for item in select value from jsonb_array_elements(updates) loop
 gid:=(item->>'gameId')::uuid;pid:=(item->>'playerId')::uuid;
 if not exists(select 1 from public.games g join public.weekly_player_salaries w on w.game_id=g.id where g.id=gid and g.slate_id=slate and w.player_id=pid and w.slate_id=slate) then raise exception 'Stats outside slate';end if;
 select * into old from public.player_game_stats where game_id=gid and player_id=pid;
 if old.provider_updated_at is not null and old.provider_updated_at>=(item->>'updatedAt')::timestamptz then continue;end if;
 insert into public.player_game_stats(game_id,player_id,stats,fantasy_points,provider_updated_at) values(gid,pid,item->'stats',(item->>'fantasyPoints')::numeric,(item->>'updatedAt')::timestamptz) on conflict(game_id,player_id) do update set stats=excluded.stats,fantasy_points=excluded.fantasy_points,provider_updated_at=excluded.provider_updated_at;
 if old.game_id is not null and old.stats<>item->'stats' then insert into public.live_events(slate_id,player_id,delta,stats_before,stats_after) values(slate,pid,(item->>'fantasyPoints')::numeric-old.fantasy_points,old.stats,item->'stats');end if;end loop;
 for item in select value from jsonb_array_elements(game_updates) loop
 update public.games set status=item->>'status',clock=item->>'clock',home_score=(item->>'homeScore')::int,away_score=(item->>'awayScore')::int where id=(item->>'id')::uuid and slate_id=slate;end loop;
 update public.slates set stats_version=stats_version+1,last_synced_at=now() where id=slate;end$$;
do $$declare r record;begin for r in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in('create_league','join_league','configure_league','remove_member','submit_lineup','lock_slate','persist_results','claim_sync','ingest_stats') loop execute format('revoke all on function %s from public,anon,authenticated',r.signature);execute format('grant execute on function %s to service_role',r.signature);end loop;end$$;
insert into public.fantasy_scoring_rules(name,version,rules) values('Classic PPR',1,'{"passingYards":0.04,"passingTD":4,"interceptions":-1,"rushingYards":0.1,"rushingTD":6,"receivingYards":0.1,"receptions":1,"receivingTD":6,"fumblesLost":-1,"twoPointConversions":2,"returnTD":6,"sacks":1,"defensiveInterceptions":2,"fumbleRecoveries":2,"defensiveTD":6,"safeties":2,"blockedKicks":2,"passingBonus":3,"rushingBonus":3,"receivingBonus":3}');
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('avatars','avatars',false,10485760,array['image/jpeg','image/png','image/webp']) on conflict(id) do nothing;
create policy avatar_read on storage.objects for select to authenticated using(bucket_id='avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy avatar_insert on storage.objects for insert to authenticated with check(bucket_id='avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy avatar_update on storage.objects for update to authenticated using(bucket_id='avatars' and (storage.foldername(name))[1]=(select auth.uid())::text) with check(bucket_id='avatars' and (storage.foldername(name))[1]=(select auth.uid())::text);
alter publication supabase_realtime add table public.weekly_results,public.live_events,public.games;
-- Atomic catalog/salary import. Never change a published slate's salaries after kickoff.
create function public.import_slate(catalog jsonb) returns uuid language plpgsql security invoker set search_path='' as $$declare sid uuid;rule uuid;item jsonb;first_kick timestamptz;begin
 select min((value->>'kickoff')::timestamptz) into first_kick from jsonb_array_elements(catalog->'games');
 if first_kick is null or first_kick<=now() then raise exception 'Import must precede kickoff';end if;
 select id into rule from public.fantasy_scoring_rules where name='Classic PPR' order by version desc limit 1;
 for item in select value from jsonb_array_elements(catalog->'teams') loop insert into public.nfl_teams(id,name) values(item->>'id',item->>'name') on conflict(id) do nothing;end loop;
 for item in select value from jsonb_array_elements(catalog->'players') loop insert into public.nfl_players(id,provider_id,name,position,team_id) values((item->>'id')::uuid,item->>'provider_id',item->>'name',item->>'position',item->>'team_id') on conflict(id) do nothing;end loop;
 insert into public.slates(season,week,lock_at,scoring_rules_id) values((catalog->>'season')::int,(catalog->>'week')::int,first_kick,rule) returning id into sid;
 for item in select value from jsonb_array_elements(catalog->'games') loop insert into public.games(id,provider_id,slate_id,home_team,away_team,kickoff) values((item->>'id')::uuid,item->>'provider_id',sid,item->>'home_team',item->>'away_team',(item->>'kickoff')::timestamptz);end loop;
 for item in select value from jsonb_array_elements(catalog->'salaries') loop
 if not exists(select 1 from public.games where id=(item->>'game_id')::uuid and slate_id=sid) then raise exception 'Salary game outside slate';end if;
 insert into public.weekly_player_salaries(slate_id,player_id,game_id,salary,source) values(sid,(item->>'player_id')::uuid,(item->>'game_id')::uuid,(item->>'salary')::int,'operator_csv');end loop;
 insert into public.scoring_audit(slate_id,action,detail) values(sid,'slate_imported',catalog);return sid;end$$;
revoke all on function public.import_slate(jsonb) from public,anon,authenticated;
grant execute on function public.import_slate(jsonb) to service_role;
-- Commissioner adjustments remain separate from raw sports statistics.
create table public.score_adjustments(league_id uuid not null,slate_id uuid not null,user_id uuid not null,delta numeric(10,2) not null check(delta between -1000 and 1000),reason text not null check(length(reason) between 10 and 500),actor_id uuid not null references auth.users(id),updated_at timestamptz not null default now(),primary key(league_id,slate_id,user_id),foreign key(league_id,slate_id,user_id) references public.weekly_participants(league_id,slate_id,user_id));
alter table public.score_adjustments enable row level security;
grant select on public.score_adjustments to authenticated;
grant all on public.score_adjustments to service_role;
create policy adjustments_read on public.score_adjustments for select to authenticated using(private.is_member(league_id));
create function public.adjust_score(actor uuid,league uuid,slate uuid,member uuid,adjustment numeric,explanation text) returns void language plpgsql security invoker set search_path='' as $$begin
 perform 1 from public.slates where id=slate for update;
 if not exists(select 1 from public.leagues where id=league and commissioner_id=actor) then raise exception 'Commissioner permission required';end if;
 if not exists(select 1 from public.weekly_point_distributions where league_id=league and slate_id=slate and finalized_at is not null) then raise exception 'Only finalized weeks can be corrected';end if;
 insert into public.scoring_audit(league_id,slate_id,actor_id,action,detail) values(league,slate,actor,'score_adjusted',jsonb_build_object('member',member,'delta',adjustment,'reason',explanation,'previous',(select to_jsonb(a) from public.score_adjustments a where league_id=league and slate_id=slate and user_id=member)));
 insert into public.score_adjustments(league_id,slate_id,user_id,delta,reason,actor_id) values(league,slate,member,adjustment,explanation,actor) on conflict(league_id,slate_id,user_id) do update set delta=excluded.delta,reason=excluded.reason,actor_id=excluded.actor_id,updated_at=now();
 -- Increment input version so stale calculations cannot overwrite this correction.
 update public.slates set stats_version=stats_version+1 where id=slate;end$$;
revoke all on function public.adjust_score(uuid,uuid,uuid,uuid,numeric,text) from public,anon,authenticated;
grant execute on function public.adjust_score(uuid,uuid,uuid,uuid,numeric,text) to service_role;
-- Final catalog/lineup definitions. Kept at the end so this canonical schema
-- produces the same functions as the incremental migrations.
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

-- Provider-specific projection snapshots and historical non-slate game stats.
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
create index player_projections_lookup on public.player_projections(player_id,season,week,projection_type,provider_id,retrieved_at desc);
create index player_projections_provider on public.player_projections(provider_id,season,week,retrieved_at desc);
create unique index player_projections_provider_key on public.player_projections(provider_id,provider_projection_id) where provider_projection_id is not null;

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
  primary key(game_id,team_id), check(team_id<>opponent_team_id)
);
create index team_game_stats_team on public.team_game_stats(team_id,game_id);
create index team_game_stats_opponent on public.team_game_stats(opponent_team_id,game_id);
create index team_game_stats_provider on public.team_game_stats(provider_id,retrieved_at desc);

create table public.historical_player_game_stats(
  schedule_game_id uuid not null references public.nfl_schedule_games(id) on delete cascade,
  player_id uuid not null references public.nfl_players(id) on delete cascade,
  season int not null check(season between 2000 and 2100), week int not null check(week between 1 and 22),
  team_id text not null references public.nfl_teams(id), opponent_team_id text not null references public.nfl_teams(id),
  stats jsonb not null default '{}'::jsonb, fantasy_points numeric(10,2), provider_id text not null references public.sports_providers(id),
  provider_updated_at timestamptz, source_row jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(),
  primary key(schedule_game_id,player_id), check(team_id<>opponent_team_id)
);
create index historical_player_stats_player on public.historical_player_game_stats(player_id,season,week);
create index historical_player_stats_opponent on public.historical_player_game_stats(opponent_team_id,season,week);

create table public.historical_team_game_stats(
  schedule_game_id uuid not null references public.nfl_schedule_games(id) on delete cascade,
  team_id text not null references public.nfl_teams(id), opponent_team_id text not null references public.nfl_teams(id),
  season int not null check(season between 2000 and 2100), week int not null check(week between 1 and 22),
  stats jsonb not null default '{}'::jsonb, fantasy_points numeric(10,2), provider_id text not null references public.sports_providers(id),
  provider_updated_at timestamptz, source_row jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(),
  primary key(schedule_game_id,team_id), check(team_id<>opponent_team_id)
);
create index historical_team_stats_team on public.historical_team_game_stats(team_id,season,week);
create index historical_team_stats_opponent on public.historical_team_game_stats(opponent_team_id,season,week);

alter table public.player_projections enable row level security;
alter table public.team_game_stats enable row level security;
alter table public.historical_player_game_stats enable row level security;
alter table public.historical_team_game_stats enable row level security;
grant select on public.player_projections,public.team_game_stats,public.historical_player_game_stats,public.historical_team_game_stats to authenticated;
grant all on public.player_projections,public.team_game_stats,public.historical_player_game_stats,public.historical_team_game_stats to service_role;
grant usage,select on sequence public.player_projections_id_seq to service_role;
create policy player_projections_read on public.player_projections for select to authenticated using ((select auth.uid()) is not null);
create policy team_game_stats_read on public.team_game_stats for select to authenticated using ((select auth.uid()) is not null);
create policy historical_player_stats_read on public.historical_player_game_stats for select to authenticated using ((select auth.uid()) is not null);
create policy historical_team_stats_read on public.historical_team_game_stats for select to authenticated using ((select auth.uid()) is not null);

do $$
begin
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='player_game_stats') then
    alter publication supabase_realtime add table public.player_game_stats;
  end if;
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='team_game_stats') then
    alter publication supabase_realtime add table public.team_game_stats;
  end if;
end$$;
-- BEGIN projection_run_lineage (kept in sync with migration 20260908000953)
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
-- END projection_run_lineage
-- BEGIN research_history_import (migration 20260908001349)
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
-- END research_history_import


create or replace function public.lock_slate(slate uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare s public.slates;l record;n int;
begin
  select * into s from public.slates where id=slate for update;
  if s.id is null or s.lock_at>clock_timestamp() then raise exception 'Not time to lock'; end if;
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

-- Enroll validated late submissions atomically using the existing frozen points settings.
create or replace function private.enroll_late_lineup(entry_id uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare
  entry public.lineups;
  slate_row public.slates;
  enrolled int;
  member_count int;
begin
  select * into entry from public.lineups where id=entry_id;
  select * into slate_row from public.slates where id=entry.slate_id for update;
  if entry.id is null or slate_row.status='final' then
    raise exception 'Contest is final';
  end if;
  if slate_row.lock_at>clock_timestamp() then return; end if;
  if slate_row.status='upcoming' then perform public.lock_slate(entry.slate_id); end if;
  if not exists(select 1 from public.league_members m
    join public.leagues l on l.id=m.league_id
    where m.league_id=entry.league_id and m.user_id=entry.user_id
      and l.current_season=slate_row.season)
  then raise exception 'League membership permission required'; end if;
  insert into public.weekly_point_distributions(
    league_id,slate_id,participant_count,scoring_percentage,
    maximum_scoring_positions,scoring_positions,tie_policy)
  select l.id,entry.slate_id,0,l.scoring_percentage,l.maximum_scoring_positions,0,l.tie_policy
  from public.leagues l where l.id=entry.league_id
  on conflict do nothing;
  if exists(select 1 from public.weekly_point_distributions d
    where d.league_id=entry.league_id and d.slate_id=entry.slate_id
      and d.finalized_at is not null)
  then raise exception 'Contest is final'; end if;
  update public.lineups set locked_at=coalesce(locked_at,clock_timestamp()) where id=entry.id;
  insert into public.weekly_participants(league_id,slate_id,user_id,lineup_id)
  values(entry.league_id,entry.slate_id,entry.user_id,entry.id)
  on conflict do nothing;
  get diagnostics enrolled=ROW_COUNT;
  if enrolled>0 then
    select count(*) into member_count from public.weekly_participants p
    where p.league_id=entry.league_id and p.slate_id=entry.slate_id;
    update public.weekly_point_distributions d
    set participant_count=member_count,
      scoring_positions=least(d.maximum_scoring_positions,round(member_count*d.scoring_percentage)::int)
    where d.league_id=entry.league_id and d.slate_id=entry.slate_id;
    -- Reject result calculations started before this participant was enrolled.
    update public.slates set stats_version=stats_version+1 where id=entry.slate_id;
  end if;
end$$;
revoke all on function private.enroll_late_lineup(uuid) from public,anon,authenticated;
grant usage on schema private to service_role;
grant execute on function private.enroll_late_lineup(uuid) to service_role;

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
  perform private.enroll_late_lineup(lid);
  insert into public.scoring_audit(league_id,slate_id,actor_id,action,detail)
  values(league,slate,actor,'lineup_submitted',
    jsonb_build_object('lineup_id',lid,'player_ids',picks,'salary',total));
  return lid;
end$$;

revoke all on function public.submit_lineup(uuid,uuid,uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.submit_lineup(uuid,uuid,uuid,uuid[]) to service_role;

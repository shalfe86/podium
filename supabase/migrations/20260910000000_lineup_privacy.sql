drop policy if exists picks_read on public.lineup_players;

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

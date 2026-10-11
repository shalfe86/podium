import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { testDatabase } from './helpers/database';

void test('late-entry RPC: Scenarios A–H with an authoritative server clock', async (t) => {
  const db = await testDatabase();
  try {
    // Control SQL time, not the client time supplied by a caller. Production uses clock_timestamp().
    await db.exec(`create function public.hotfix_clock() returns timestamptz language sql as $$
      select current_setting('hotfix.now')::timestamptz $$`);
    const sql = await readFile('supabase/migrations/20261011172744_fix_late_lineup_submission.sql', 'utf8');
    await db.exec(sql.replaceAll('clock_timestamp()', 'public.hotfix_clock()'));
    const clock = (time: string) => db.query("select set_config('hotfix.now',$1,false)", [`2026-10-11T${time}:00Z`]);
    await clock('16:59');
    const actor = '11111111-1111-4111-8111-111111111111';
    await db.query('insert into auth.users values($1)', [actor]);
    const league = (await db.query<{ id: string }>("select create_league($1,'Late entry fixture') id", [actor])).rows[0].id;
    await db.query('update leagues set current_season=2026 where id=$1', [league]);
    await db.exec("insert into nfl_teams(id,name) values('A','A'),('B','B')");
    const slate = (await db.query<{ id: string }>(`insert into slates(season,week,lock_at,scoring_rules_id)
      select 2026,6,'2026-10-11T17:00Z',id from fantasy_scoring_rules limit 1 returning id`)).rows[0].id;
    const games: string[] = [];
    for (const kickoff of ['17:00', '20:05', '20:25']) {
      games.push((await db.query<{ id: string }>(`insert into games(slate_id,home_team,away_team,kickoff)
        values($1,'A','B',$2) returning id`, [slate, `2026-10-11T${kickoff}Z`])).rows[0].id);
    }
    async function player(position: string, game: string) {
      const id = (await db.query<{ id: string }>('insert into nfl_players(name,position,team_id) values($1,$1,\'A\') returning id', [position])).rows[0].id;
      await db.query("insert into weekly_player_salaries(slate_id,player_id,game_id,salary,source) values($1,$2,$3,5000,'fixture')", [slate, id, game]);
      await db.query("insert into slate_players(slate_id,player_id,game_id,available_for_game) values($1,$2,$3,true)", [slate, id, game]);
      return id;
    }
    const positions = ['QB','RB','RB','WR','WR','WR','TE','RB','DST'];
    const late: string[] = [];
    for (const position of positions) late.push(await player(position, games[2]));
    const earlyQB = await player('QB', games[0]);
    const fourQB = await player('QB', games[1]);
    const spareRB = await player('RB', games[2]);
    const mixed = [earlyQB, ...late.slice(1)];
    const submit = (picks: string[]) => db.query('select submit_lineup($1,$2,$3,$4)', [actor,league,slate,picks]);
    const clear = () => db.query('delete from lineups where league_id=$1', [league]);
    await t.test('A: 12:59 first mixed lineup succeeds', async () => {
      await submit(mixed); await clear();
    });
    await t.test('B: 1:01 new started-game pick is rejected', async () => {
      await clock('17:01');
      await assert.rejects(submit(mixed), /Player game has started/);
      assert.equal((await db.query('select * from lineups where league_id=$1', [league])).rows.length, 0);
    });
    await t.test('C: 1:01 first all-later-game lineup succeeds in a live slate', async () => {
      await db.query("update slates set status='live' where id=$1", [slate]);
      await submit(late); await clear();
    });
    await t.test('D: 1:30 locked slot stays fixed; future RB can be swapped', async () => {
      await clock('16:59'); await submit(mixed); await clock('17:30');
      await assert.rejects(submit(late), /Started players cannot be changed/);
      await submit([earlyQB, spareRB, ...late.slice(2)]); await clear();
    });
    await t.test('E: 4:06 rejects 4:05 player but accepts 4:25 lineup', async () => {
      await clock('20:06');
      await assert.rejects(submit([fourQB, ...late.slice(1)]), /Player game has started/);
      await submit(late); await clear();
    });
    await t.test('F: 4:26 no started-game first lineup can be submitted', async () => {
      await clock('20:26'); await assert.rejects(submit(late), /No unstarted games remain/);
    });
    await t.test('G: kickoff passes between UI selection and server submission', async () => {
      await clock('20:24'); // The UI's prior snapshot was selectable.
      await clock('20:26'); await assert.rejects(submit(late), /No unstarted games remain/);
    });
    await t.test('H: live phase does not disable upcoming players; observed started game does', async () => {
      await clock('17:01'); await submit(late); await clear();
      await db.query("update games set status='live' where id=$1", [games[2]]);
      await assert.rejects(submit(late), /Player game has started/);
    });
    await t.test('kickoff equality rejects a new player', async () => {
      await db.query("update games set status='upcoming' where id=$1", [games[2]]);
      await clock('20:25'); await assert.rejects(submit(late), /No unstarted games remain/);
    });
    await t.test('kickoff during RPC validation is rechecked immediately before persistence', async () => {
      await db.exec(`create or replace function public.hotfix_clock() returns timestamptz language plpgsql as $$
        declare n int:=coalesce(nullif(current_setting('hotfix.tick',true),''),'0')::int;
        begin perform set_config('hotfix.tick',(n+1)::text,false);
        return case when n<2 then '2026-10-11T20:24:59Z'::timestamptz
          else '2026-10-11T20:25:01Z'::timestamptz end; end $$`);
      await assert.rejects(submit(late), /Player game has started. Refresh/);
      assert.equal((await db.query('select * from lineups where league_id=$1', [league])).rows.length, 0);
    });
  } finally { await db.close(); }
});

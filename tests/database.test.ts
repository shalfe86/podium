import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const user = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
void test('PostgreSQL schema, RLS, lineup transactions, locking, finalization, corrections', async () => {
  const db = new PGlite();
  await db.exec(
    `create role anon;create role authenticated;create role service_role bypassrls;create schema auth;create table auth.users(id uuid primary key);create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;grant usage on schema auth to authenticated;grant execute on function auth.uid() to authenticated;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid,name text,bucket_id text);alter table storage.objects enable row level security;create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,'/')$$;create publication supabase_realtime;`,
  );
  await db.exec(await readFile('supabase/schema.sql', 'utf8'));
  await db.exec(`insert into auth.users values('${user}'),('${other}');`);
  const { rows } = await db.query<{ id: string }>(
    `select public.create_league($1,'Test league') id`,
    [user],
  );
  const league = rows[0].id;
  const invite = (
    await db.query<{ code: string }>(
      'select code from league_invites where league_id=$1',
      [league],
    )
  ).rows[0].code;
  await db.query('select public.join_league($1,$2)', [other, invite]);
  await db.exec(
    `insert into nfl_teams(id,name) values('A','Team A'),('B','Team B');`,
  );
  const rule = (
    await db.query<{ id: string }>(
      'select id from fantasy_scoring_rules limit 1',
    )
  ).rows[0].id;
  const slate = (
    await db.query<{ id: string }>(
      `insert into slates(season,week,lock_at,scoring_rules_id) values(extract(year from now()),1,'2099-10-18T17:00:00Z',$1) returning id`,
      [rule],
    )
  ).rows[0].id;
  // Keep the game in the future while testing submission, then move both kickoff and lock together.
  const game = (
    await db.query<{ id: string }>(
      `insert into games(slate_id,home_team,away_team,kickoff) values($1,'A','B','2099-10-18T17:00:00Z') returning id`,
      [slate],
    )
  ).rows[0].id;
  const picks: string[] = [];
  for (const position of [
    'QB',
    'RB',
    'RB',
    'WR',
    'WR',
    'WR',
    'TE',
    'RB',
    'DST',
  ]) {
    const id = (
      await db.query<{ id: string }>(
        `insert into nfl_players(name,position,team_id) values('Player',$1,'A') returning id`,
        [position],
      )
    ).rows[0].id;
    picks.push(id);
    await db.query(
      `insert into weekly_player_salaries values($1,$2,$3,5000,'test')`,
      [slate, id, game],
    );
    await db.query(
      `insert into slate_players(slate_id,player_id,game_id,availability_status,available_for_game) values($1,$2,$3,'active',true)`,
      [slate, id, game],
    );
  }
  await db.query(
    `update slate_players set availability_status='out',available_for_game=false where slate_id=$1 and player_id=$2`,
    [slate, picks[0]],
  );
  await assert.rejects(
    db.query('select submit_lineup($1,$2,$3,$4)', [user, league, slate, picks]),
    /not available/,
  );
  await db.query(
    `update slate_players set availability_status='active',available_for_game=true where slate_id=$1 and player_id=$2`,
    [slate, picks[0]],
  );
  await db.query('select submit_lineup($1,$2,$3,$4)', [
    user,
    league,
    slate,
    picks,
  ]);
  await assert.rejects(
    db.query('select submit_lineup($1,$2,$3,$4)', [
      other,
      league,
      slate,
      [...picks.slice(0, 8), picks[0]],
    ]),
  );
  await assert.rejects(
    db.query('select configure_league($1,$2,$3,.8,10)', [
      other,
      league,
      'Attack',
    ]),
  );
  await db.exec(
    `set role authenticated;select set_config('request.jwt.claim.sub','${other}',false);`,
  );
  assert.equal(
    (await db.query('select * from lineups')).rows.length,
    0,
    'Other users cannot see an unlocked lineup',
  );
  await assert.rejects(
    db.query(`select submit_lineup($1,$2,$3,$4)`, [
      other,
      league,
      slate,
      picks,
    ]),
    'Browser cannot call privileged RPC',
  );
  await db.exec('reset role');
  // Move the submitted fixture into the past to simulate an actual kickoff transaction.
  await db.query(
    `update lineups set submitted_at='2025-10-18T12:00:00Z' where slate_id=$1`,
    [slate],
  );
  await db.query(
    `update slates set lock_at='2025-10-19T17:00:00Z' where id=$1`,
    [slate],
  );
  await db.query(
    `update games set kickoff='2025-10-19T17:00:00Z' where id=$1`,
    [game],
  );
  await db.query('select lock_slate($1)', [slate]);
  const dist = (
    await db.query<{ participant_count: number; scoring_positions: number }>(
      'select * from weekly_point_distributions',
    )
  ).rows[0];
  assert.equal(dist.participant_count, 1);
  assert.equal(dist.scoring_positions, 1);
  await assert.rejects(
    db.query('select submit_lineup($1,$2,$3,$4)', [user, league, slate, picks]),
  );
  await db.query('select remove_member($1,$2,$3)', [user, league, other]);
  assert.equal(
    (
      await db.query<{ participant_count: number }>(
        'select participant_count from weekly_point_distributions',
      )
    ).rows[0].participant_count,
    1,
  );
  await db.query('select ingest_stats($1,$2,$3)', [
    slate,
    JSON.stringify([
      {
        gameId: game,
        playerId: picks[0],
        stats: { passingYards: 80 },
        fantasyPoints: 3.2,
        updatedAt: '2025-10-19T17:10:00Z',
      },
    ]),
    JSON.stringify([
      {
        id: game,
        status: 'live',
        clock: 'Q1 10:00',
        homeScore: 0,
        awayScore: 0,
      },
    ]),
  ]);
  await db.query('select ingest_stats($1,$2,$3)', [
    slate,
    JSON.stringify([
      {
        gameId: game,
        playerId: picks[0],
        stats: { passingYards: 145 },
        fantasyPoints: 5.8,
        updatedAt: '2025-10-19T17:20:00Z',
      },
    ]),
    '[]',
  ]);
  const currentStats = await db.query<{ rows: string; yards: string }>(
    `select count(*)::text rows,max((stats->>'passingYards')::int)::text yards
     from player_game_stats where game_id=$1 and player_id=$2`,
    [game, picks[0]],
  );
  assert.deepEqual(currentStats.rows[0], { rows: '1', yards: '145' });
  await assert.rejects(
    db.query('select persist_results($1,$2,0,$3,true)', [
      league,
      slate,
      JSON.stringify([{ id: user, score: 100, tied: false }]),
    ]),
  );
  await db.query(`update games set status='final' where id=$1`, [game]);
  await db.query('select persist_results($1,$2,2,$3,true)', [
    league,
    slate,
    JSON.stringify([{ id: user, score: 100, tied: false }]),
  ]);
  await db.query('select persist_results($1,$2,2,$3,true)', [
    league,
    slate,
    JSON.stringify([{ id: user, score: 100, tied: false }]),
  ]);
  assert.equal(
    (
      await db.query<{ revision: number }>(
        'select revision from weekly_point_distributions',
      )
    ).rows[0].revision,
    1,
  );
  await db.query('update slates set stats_version=3 where id=$1', [slate]);
  await db.query('select persist_results($1,$2,3,$3,true)', [
    league,
    slate,
    JSON.stringify([{ id: user, score: 110, tied: false }]),
  ]);
  assert.equal(
    (
      await db.query<{ revision: number }>(
        'select revision from weekly_point_distributions',
      )
    ).rows[0].revision,
    2,
  );
  const standing = (
    await db.query<{ league_points: number; total_fantasy_points: string }>(
      'select * from season_standings',
    )
  ).rows[0];
  assert.equal(standing.league_points, 1);
  assert.equal(Number(standing.total_fantasy_points), 110);
  assert.equal(
    (
      await db.query(
        `select * from scoring_audit where action='week_finalized'`,
      )
    ).rows.length,
    2,
  );
  await assert.rejects(
    db.query('select adjust_score($1,$2,$3,$4,5,$5)', [
      other,
      league,
      slate,
      user,
      'Unauthorized correction',
    ]),
  );
  await db.query('select adjust_score($1,$2,$3,$4,5,$5)', [
    user,
    league,
    slate,
    user,
    'Commissioner verified correction',
  ]);
  assert.equal(
    (await db.query<{ delta: string }>('select delta from score_adjustments'))
      .rows[0].delta,
    '5.00',
  );
  assert.equal(
    (
      await db.query<{ stats_version: number }>(
        'select stats_version from slates',
      )
    ).rows[0].stats_version,
    4,
  );
  assert.equal(
    (
      await db.query(
        "select * from scoring_audit where action='score_adjusted'",
      )
    ).rows.length,
    1,
  );
  await db.exec(
    `set role authenticated;select set_config('request.jwt.claim.sub','${other}',false);`,
  );
  assert.equal(
    (await db.query('select * from weekly_results')).rows.length,
    0,
    'Removed member cannot read league scores',
  );
  await db.exec('reset role');
  await db.close();
});

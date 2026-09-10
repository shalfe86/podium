import { test } from 'node:test';
import assert from 'node:assert/strict';
import { testDatabase, applyUpgradeMigrations } from './helpers/database';

const player = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const schedule = '33333333-3333-4333-8333-333333333333';
const game = '44444444-4444-4444-8444-444444444444';
const cutoff = '2026-09-07T00:00:00Z';
const run = {season:2099, week:1, model_version:'podium_projection_v2', source_cutoff:cutoff,
  parameters:{test:true}, input_hash:'a'.repeat(64), diagnostics:{validation_passed:true}};
const projections = [{player_id:player, projected_fantasy_points:18.25, confidence:0.7,
  metadata:{eligible:true,schedule_game_id:schedule}}];

void test('additive migrations preserve old data and make model publication atomic and immutable', async () => {
  const db = await testDatabase('baseline');
  try {
    await db.exec(`insert into nfl_teams(id,name) values('A','Team A'),('B','Team B');
      insert into nfl_players(id,name,position,team_id) values('${player}','Quarterback','QB','A'),('${other}','Backup','QB','A');
      insert into player_projections(player_id,provider_id,season,week,projected_fantasy_points) values('${player}','manual',2026,0,250);
      insert into nfl_schedule_games(id,season,week,kickoff,home_team,away_team) values('${schedule}',2099,1,'2099-10-18T17:00:00Z','A','B');`);
    const original = (await db.query('select * from player_projections')).rows;
    await applyUpgradeMigrations(db);
    const upgraded = (await db.query<Record<string,unknown>>('select * from player_projections')).rows.map(row => {
      const { projection_run_id, model_version, confidence, ...old } = row;
      assert.equal(projection_run_id,null); assert.equal(model_version,null); assert.equal(confidence,null);
      return old;
    });
    assert.deepEqual(upgraded,original);
    await assert.rejects(db.query('select publish_projection_run($1,$2)', [run,[...projections,{...projections[0],player_id:game}]]));
    assert.equal((await db.query('select * from projection_runs')).rows.length,0,'child failure rolls back run');
    const rid = (await db.query<{id:string}>('select publish_projection_run($1,$2) id',[run,projections])).rows[0].id;
    assert.equal((await db.query<{id:string}>('select publish_projection_run($1,$2) id',[run,projections])).rows[0].id,rid);
    await assert.rejects(db.query('update projection_runs set model_version=$1 where id=$2',['changed',rid]),/immutable/);
    await assert.rejects(db.query('delete from player_projections where projection_run_id=$1',[rid]),/immutable/);
    await assert.rejects(db.query('update player_projections set confidence=.4 where projection_run_id=$1',[rid]),/immutable/);
    await assert.rejects(db.query('select publish_projection_run($1,$2)', [{...run,input_hash:'b'.repeat(64)},[{...projections[0],confidence:2}]]));
    const projectionId = (await db.query<{id:number}>('select id from player_projections where projection_run_id=$1',[rid])).rows[0].id;
    const catalog = {season:2099,week:1,teams:[],players:[{id:player,name:'Quarterback',position:'QB',team_id:'A',availability_status:'active',available_for_game:true}],
      games:[{id:game,schedule_game_id:schedule,home_team:'A',away_team:'B',kickoff:'2099-10-18T17:00:00Z'}],
      pricing:{gates_passed:true},salaries:[{player_id:player,game_id:game,salary:6000,source:'podium_salary_v2',projection_id:projectionId,expected_fantasy_points:18.25,pricing_detail:{model_version:'podium_salary_v2'}}]};
    await assert.rejects(db.query('select publish_model_slate($1,$2)',[{...catalog,pricing:{gates_passed:false}},rid]),/gates/);
    await assert.rejects(db.query('select publish_model_slate($1,$2)',[{...catalog,salaries:[{...catalog.salaries[0],expected_fantasy_points:19}]},rid]),/lineage/);
    assert.equal((await db.query('select * from slates')).rows.length,0,'failed salary enrichment rolls back entire slate');
    const sid = (await db.query<{id:string}>('select publish_model_slate($1,$2) id',[catalog,rid])).rows[0].id;
    await assert.rejects(db.query('select publish_model_slate($1,$2)',[catalog,rid]),/already published/);
    await assert.rejects(db.query('update weekly_player_salaries set salary=7000 where slate_id=$1',[sid]),/immutable/);
    await assert.rejects(db.query('delete from weekly_player_salaries where slate_id=$1',[sid]),/immutable/);
    const before = (await db.query<{updated_at:Date}>('select updated_at from nfl_schedule_games')).rows[0].updated_at;
    await db.query('update nfl_schedule_games set venue=$1 where id=$2',['Venue',schedule]);
    const after = (await db.query<{updated_at:Date}>('select updated_at from nfl_schedule_games')).rows[0].updated_at;
    assert.ok(new Date(after).getTime()>=new Date(before).getTime());
    await db.exec("set role authenticated; select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false)");
    assert.equal((await db.query('select * from player_projections')).rows.length,2);
    await assert.rejects(db.query('select * from projection_runs'),/permission/);
    await assert.rejects(db.query('select publish_projection_run($1,$2)',[run,projections]),/permission/);
    await assert.rejects(db.query('select publish_model_slate($1,$2)',[catalog,rid]),/permission/);
  } finally { await db.close(); }
});

void test('research imports validate canonical game identity and roll back conflicts without overwriting history', async () => {
  const db = await testDatabase();
  try {
    await db.exec(`insert into nfl_teams(id,name) values('A','A'),('B','B');
      insert into nfl_players(id,name,position,team_id) values('${player}','QB','QB','A');
      insert into nfl_schedule_games(id,season,week,kickoff,home_team,away_team,status) values('${schedule}',2025,1,'2025-09-07T17:00:00Z','A','B','final');`);
    const manifest = {provider_id:'research-workbook',input_hash:'c'.repeat(64),source_url:'https://example.com/source',retrieved_at:cutoff};
    const row = {schedule_game_id:schedule,player_id:player,season:2025,week:1,team_id:'A',opponent_team_id:'B',
      stats:{game_played:true,targets:null},fantasy_points:15,provider_id:'research-workbook',provider_updated_at:null,source_row:{sheet:'QB',row:2}};
    await assert.rejects(db.query('select import_research_history($1,$2,$3)',[manifest,[{...row,week:2}],[]]),/mismatch/);
    await assert.rejects(db.query('select import_research_history($1,$2,$3)',[manifest,[row,row],[]]),/Duplicate/);
    const first = (await db.query<{result:{players_inserted:number}}>('select import_research_history($1,$2,$3) result',[manifest,[row],[]])).rows[0].result;
    assert.equal(first.players_inserted,1);
    assert.equal((await db.query<{result:{already_imported:boolean}}>('select import_research_history($1,$2,$3) result',[manifest,[row],[]])).rows[0].result.already_imported,true);
    await assert.rejects(db.query('select import_research_history($1,$2,$3)',[{...manifest,input_hash:'d'.repeat(64)},[{...row,fantasy_points:30}],[]]),/no overwrite/);
    const stored = (await db.query<{fantasy_points:string;stats:{targets:null}}>('select fantasy_points,stats from historical_player_game_stats')).rows[0];
    assert.equal(Number(stored.fantasy_points),15); assert.equal(stored.stats.targets,null);
    assert.equal((await db.query('select * from provider_fetches')).rows.length,1);
    await db.exec('set role authenticated');
    await assert.rejects(db.query('select import_research_history($1,$2,$3)',[manifest,[row],[]]),/permission/);
  } finally { await db.close(); }
});

void test('full migration chain and canonical schema expose matching model columns and RPCs', async () => {
  const canonical = await testDatabase();
  const migrated = await testDatabase('migrations');
  try {
    const query = `select table_name,column_name,data_type,is_nullable from information_schema.columns
      where table_schema='public' and table_name in ('projection_runs','player_projections','weekly_player_salaries') order by table_name,ordinal_position`;
    assert.deepEqual((await canonical.query(query)).rows,(await migrated.query(query)).rows);
    const functions = `select proname,prosecdef,proconfig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and proname in ('publish_model_slate','publish_projection_run','import_research_history') order by proname`;
    assert.deepEqual((await canonical.query(functions)).rows,(await migrated.query(functions)).rows);
  } finally { await canonical.close(); await migrated.close(); }
});

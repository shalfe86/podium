import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { scoreSprint, sprintForViewer, sprintRules } from "../src/championship-sprint.mjs";
import { persistRanking } from "../src/live-scoring.mjs";

const kickoff = "2026-12-20T18:00:00.000Z";
const rules = sprintRules({season:2026,week:15});
const roster = ["QB","RB","RB","WR","WR","WR","TE","RB","DST"];

function starters(user_id, fantasy_points = 10) {
  return roster.map((position, i) => ({user_id, slot:i+1, player_id:user_id+i, name:user_id+i,
    position, team_id:"PHI", fantasy_points, eligible_game:1, salary_snapshot:5000,
    game_id:"game", kickoff, game_status:"live"}));
}

void test("only configured weeks use the multipliers", () => {
  assert.deepEqual([14,15,16,17,18,19].map(week=>sprintRules({season:2026,week})?.multiplier),[undefined,2,2,2,3,undefined]);
  assert.equal(sprintRules({season:2027,week:15}),null);
  assert.equal(rules.maxBonus,12);
});

void test("shared winner, tied distinct players, FLEX, multiple hits, Perfect Lineup and points outside placement", () => {
  const a=starters("a"), b=starters("b",1), c=starters("c",1);
  b[0]={...a[0],user_id:"b"};
  c[0].fantasy_points=10;
  b[7].fantasy_points=12;
  a[1].fantasy_points=12;
  a[7].fantasy_points=12;
  const picks = [...a,...b,...c];
  const placement = [{id:"a",points:3},{id:"b",points:2},{id:"c",points:0}];
  const scored=scoreSprint(rules,placement,picks,true);
  const [winner,second,unplaced]=scored.results;
  assert.equal(winner.points,17);
  assert.deepEqual(winner.breakdown.positional,["QB","RB","WR","TE","DST"]);
  assert.deepEqual(winner.breakdown.loneWolf,["RB","WR","TE","DST"]);
  assert.equal(winner.breakdown.perfect,2);
  assert.deepEqual(second.breakdown.positional,["QB","RB"]);
  assert.deepEqual(second.breakdown.loneWolf,["RB"]);
  assert.equal(second.points,7);
  assert.equal(unplaced.points,2);
  const finalWeek = scoreSprint(sprintRules({season:2026,week:18}),placement,picks,true);
  assert.equal(finalWeek.results[0].points,20);
  const viewer = sprintForViewer(rules,{...scored,final:true},"b");
  assert.equal(viewer.status,"final");
  assert.deepEqual(viewer.leaderboard[0].players.map(player=>player.selected),[true,false]);
  assert.ok(!JSON.stringify(viewer).includes('"selectedBy"'));
});

void test("projections ignore hidden, incomplete, duplicate, wrong-slot, and off-slate selections", () => {
  const reveal=Date.parse(kickoff);
  const valid = starters("valid",-3);
  const hidden = starters("hidden",80).map(pick=>({...pick,kickoff:"2026-12-20T21:25:00.000Z"}));
  const incomplete = starters("short",80).slice(0,-1);
  const duplicate = starters("dup",80);
  duplicate[2].player_id=duplicate[1].player_id;
  const invalid = starters("invalid",80);
  invalid[8].position="WR";
  const offSlate = starters("offSlate",80);
  offSlate[1].eligible_game=0;
  const picks=[...valid,...hidden,...incomplete,...duplicate,...invalid,...offSlate];
  const placement=[...new Set(picks.map(pick=>pick.user_id))].map(id=>({id,points:0}));
  const preview=scoreSprint(rules,placement,picks,false,reveal-1);
  assert.ok(Object.values(preview.leaders).every(list=>list.length===0));
  const live=scoreSprint(rules,placement,picks,false,reveal);
  assert.deepEqual(live.leaders.QB.map(p=>p.playerId),["valid0"]);
  assert.equal(live.results[0].points,12);
  assert.ok(live.results.slice(1).every(result=>result.points===0));
  const later=scoreSprint(rules,placement,picks,false,Date.parse("2026-12-20T21:25:00Z"));
  assert.deepEqual(later.leaders.QB.map(p=>p.playerId),["hidden0"]);
  assert.equal(later.results[0].points,0);
});

function database(sqlite) {
  return {
    prepare(sql) {
      return { bind(...values) { return {sql,values}; } };
    },
    async batch(statements) {
      sqlite.exec("BEGIN");
      try {
        const results=statements.map(({sql,values})=>{
          const query=sqlite.prepare(sql);
          return {results:/^\s*SELECT/i.test(sql)?query.all(...values):[], ...(!/^\s*SELECT/i.test(sql)?query.run(...values):{})};
        });
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

void test("D1 snapshots and standings converge after finalization, retries, and stat corrections", async (t) => {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const prefix of ["0001","0002","0006","0008"]) {
    const names={"0001":"hosted_podium_schema","0002":"standings_and_lineup_constraints","0006":"lineup_write_guards", "0008":"championship_sprint"};
    sqlite.exec(readFileSync(new URL(`../../podium-live/migrations/${prefix}_${names[prefix]}.sql`,import.meta.url),"utf8"));
  }
  const pastKickoff = "2026-01-01T18:00:00Z";
  sqlite.exec(`INSERT INTO profiles(id,display_name) VALUES('a','A One'),('b','B Two');
    INSERT INTO leagues(id,name,commissioner_id,current_season) VALUES('alpha','Alpha','a',2026),('beta','Beta','b',2026);
    INSERT INTO league_members(league_id,user_id) VALUES('alpha','a'),('alpha','b'),('beta','b');
    INSERT INTO nfl_teams(id,name) VALUES ('PHI','Philadelphia'),('DAL','Dallas');
    INSERT INTO fantasy_scoring_rules(id,name,version,rules) VALUES('rules','Rules',1,'{}');
    INSERT INTO slates(id,season,week,lock_at,scoring_rules_id,status) VALUES
      ('week14',2026,14,'2026-12-13T18:00:00Z','rules','final'),
      ('week15',2026,15,'${pastKickoff}','rules','live');
    INSERT INTO games(id,slate_id,home_team,away_team,kickoff,status)
      VALUES('game','week15','PHI','DAL','${pastKickoff}','live');
    INSERT INTO weekly_point_distributions(league_id,slate_id,participant_count,scoring_percentage,maximum_scoring_positions,scoring_positions,tie_policy,finalized_at)
      VALUES('alpha','week14',1,0.6,10,1,'member_id','2026-12-13'),
      ('alpha','week15',2,0.6,10,2,'member_id',NULL),('beta','week15',1,0.6,10,1,'member_id',NULL);
    INSERT INTO weekly_results(league_id,slate_id,user_id,fantasy_score,finish,league_points,provisional)
      VALUES('alpha','week14','a',100,1,4,0);`);
  for (const [league,user,points] of [["alpha","a",8],["alpha","b",4],["beta","b",4]]) {
    const lineup=league+user;
    sqlite.prepare("INSERT INTO lineups(id,league_id,slate_id,user_id) VALUES(?,?,'week15',?)").run(lineup,league,user);
    sqlite.prepare("INSERT INTO weekly_participants VALUES(?,'week15',?,?)").run(league,user,lineup);
    for (const row of starters(user,points)) {
      sqlite.prepare("INSERT OR IGNORE INTO nfl_players(id,name,position,team_id) VALUES(?,?,?,'PHI')").run(row.player_id,row.name,row.position);
      sqlite.prepare("INSERT OR IGNORE INTO weekly_player_salaries(slate_id,player_id,game_id,salary,source) VALUES('week15',?,'game',5000,'test')").run(row.player_id);
      sqlite.prepare("INSERT OR IGNORE INTO player_game_stats VALUES('game',?,'{}',?,'test')").run(row.player_id,points);
      sqlite.prepare("INSERT INTO lineup_players VALUES(?,?,?,5000)").run(lineup,row.slot,row.player_id);
    }
  }
  const db=database(sqlite);
  const read=()=>sqlite.prepare("SELECT league_id,slate_id,user_id,league_points,provisional FROM weekly_results ORDER BY league_id,slate_id,user_id")
    .all().map(row=>Object.values(row));
  await assert.rejects(persistRanking(db,"alpha","week15",true,{rules}),/podium_lineup_write_allowed/);
  assert.equal(read().length,1);
  await persistRanking(db,"alpha","week15",false,{rules});
  await persistRanking(db,"alpha","week15",false,{rules});
  assert.deepEqual(read(),[["alpha","week14","a",4,0],["alpha","week15","a",16,1],["alpha","week15","b",2,1]]);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM scoring_audit").get().n,1);

  sqlite.exec("UPDATE games SET status='final'");
  await persistRanking(db,"alpha","week15",true,{rules});
  assert.equal(sqlite.prepare("SELECT status FROM slates WHERE id='week15'").get().status,"live");
  await persistRanking(db,"beta","week15",true,{rules});
  assert.equal(sqlite.prepare("SELECT status FROM slates WHERE id='week15'").get().status,"final");
  assert.equal(sqlite.prepare("SELECT league_points FROM season_standings WHERE league_id='alpha' AND user_id='a'").get().league_points,20);

  sqlite.exec("UPDATE player_game_stats SET fantasy_points=90 WHERE player_id='b0'; UPDATE slates SET stats_version=stats_version+1 WHERE id='week15'");
  await persistRanking(db,"alpha","week15",true,{rules});
  const auditCount=sqlite.prepare("SELECT COUNT(*) AS n FROM scoring_audit").get().n;
  await persistRanking(db,"alpha","week15",true,{rules});
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM scoring_audit").get().n,auditCount);
  assert.deepEqual(read(),[["alpha","week14","a",4,0],["alpha","week15","a",10,0],["alpha","week15","b",6,0],["beta","week15","b",14,0]]);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM championship_sprint_results").get().n,2);
  assert.deepEqual(sqlite.prepare("PRAGMA foreign_key_check").all(),[]);
});

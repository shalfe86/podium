import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { submitLineup } from "../src/index.mjs";

test("submission rechecks the live slate in its write transaction", async () => {
  const sqlite = new DatabaseSync(":memory:");
  try {
    for (const file of ["0001_hosted_podium_schema.sql", "0002_standings_and_lineup_constraints.sql", "0006_lineup_write_guards.sql"]) {
      sqlite.exec(readFileSync(new URL(`../../podium-live/migrations/${file}`, import.meta.url), "utf8"));
    }
    const ids = ["qb","rb1","rb2","wr1","wr2","wr3","te","flex","dst"];
    const positions = ["QB","RB","RB","WR","WR","WR","TE","RB","DST"];
    const season = new Date().getUTCFullYear()+1;
    const kickoff = new Date(Date.UTC(season,11,1,18));
    kickoff.setUTCDate(1+(7-kickoff.getUTCDay())%7);
    sqlite.exec(`INSERT INTO profiles(id,display_name) VALUES('member','Member');
      INSERT INTO leagues(id,name,commissioner_id,current_season) VALUES('league','League','member',${season});
      INSERT INTO league_members(league_id,user_id,role) VALUES('league','member','commissioner');
      INSERT INTO nfl_teams(id,name) VALUES ('home','Home'),('away','Away');
      INSERT INTO fantasy_scoring_rules(id,name,version,rules) VALUES('rules','Rules',1,'{}');
      INSERT INTO slates(id,season,week,lock_at,scoring_rules_id) VALUES('slate',${season},1,'${kickoff.toISOString()}','rules');
      INSERT INTO games(id,slate_id,home_team,away_team,kickoff) VALUES('game','slate','home','away','${kickoff.toISOString()}');`);
    ids.forEach((id,i)=>{
      sqlite.prepare("INSERT INTO nfl_players(id,name,position,team_id) VALUES(?,?,?,'home')").run(id,id,positions[i]);
      sqlite.prepare("INSERT INTO weekly_player_salaries (slate_id,player_id,game_id,salary,source) VALUES('slate',?,'game',5000,'test')").run(id);
    });
    let finalizeBeforeWrite = false;
    const db = {
      prepare(sql) {
        const q = sqlite.prepare(sql);
        return { bind: (...values) => ({ first: async () => q.get(...values), all: async () => ({results:q.all(...values)}), execute: () => q.run(...values) }) };
      },
      async batch(commands) {
        if (finalizeBeforeWrite) sqlite.exec("UPDATE slates SET status='final'");
        sqlite.exec("BEGIN");
        try {
          for (const command of commands) command.execute();
          sqlite.exec("COMMIT");
        } catch (error) {
          sqlite.exec("ROLLBACK");
          throw error;
        }
      },
    };
    const submit = () => submitLineup(new Request("https://podium.example/lineup",{method:"POST",body:JSON.stringify({slateId:"slate",playerIds:ids})}),{PODIUM_DB:db},{id:"member"},"league");
    assert.equal((await submit()).status,201);
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM lineup_players").get().n,9);
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM podium_lineup_write_guards").get().n,0);
    finalizeBeforeWrite = true;
    assert.equal((await submit()).status,409);
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM lineup_players").get().n,9);
    assert.equal(sqlite.prepare("SELECT count(*) AS n FROM scoring_audit").get().n,1);
  } finally {
    sqlite.close();
  }
});

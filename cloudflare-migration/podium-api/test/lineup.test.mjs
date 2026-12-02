import test from "node:test";
import assert from "node:assert/strict";
import { validateLineupPicks } from "../src/index.mjs";

const ids=["qb","rb1","rb2","wr1","wr2","wr3","te","flex","dst"];
const positions=["QB","RB","RB","WR","WR","WR","TE","RB","DST"];
const salaries=[13000,6000,6000,5000,5000,5000,4000,4000,2000];
const future="2026-11-08T21:05:00.000Z";
function rows({ salaryDelta=0, kickoff=future, status="upcoming" }={}) {
  return new Map(ids.map((id,i)=>[id,{player_id:id,position:positions[i],salary:salaries[i]+(i===0?salaryDelta:0),team_id:"home",home_team:"home",away_team:"away",available_for_game:1,kickoff,game_status:status}]));
}

test("valid nine-slot lineup accepts the exact 50,000 salary cap",()=>{
  const result=validateLineupPicks(ids,rows(),new Map(),Date.parse("2026-11-08T19:00:00.000Z"));
  assert.deepEqual(result,{salary:50000});
});

test("salary cap, roster position, duplicates, and availability are enforced",()=>{
  assert.equal(validateLineupPicks(ids,rows({salaryDelta:1}),new Map(),Date.parse("2026-11-08T19:00:00.000Z")).error,"salary_cap_exceeded");
  const wrong=rows(); wrong.set("rb1",{...wrong.get("rb1"),position:"WR"});
  assert.equal(validateLineupPicks(ids,wrong,new Map(),Date.parse("2026-11-08T19:00:00.000Z")).error,"invalid_roster_position");
  assert.equal(validateLineupPicks([...ids.slice(0,8),"te"],rows(),new Map(),Date.parse("2026-11-08T19:00:00.000Z")).error,"invalid_lineup");
  const unavailable=rows(); unavailable.set("dst",{...unavailable.get("dst"),available_for_game:0});
  assert.equal(validateLineupPicks(ids,unavailable,new Map(),Date.parse("2026-11-08T19:00:00.000Z")).error,"player_unavailable");
});

test("kickoff locks preserve an existing started slot and reject replacements",()=>{
  const now=Date.parse("2026-11-08T19:00:00.000Z");
  const map=rows();
  map.set("qb",{...map.get("qb"),kickoff:"2026-11-08T18:00:00.000Z",game_status:"live"});
  const old=new Map([[1,{player_id:"qb",kickoff:"2026-11-08T18:00:00.000Z",game_status:"live"}]]);
  assert.equal(validateLineupPicks(ids,map,old,now).salary,50000);
  map.get("qb").available_for_game = 0;
  assert.equal(validateLineupPicks(ids,map,old,now).salary,50000);
  map.set("rb-new",{...map.get("rb1"),player_id:"rb-new",salary:6000});
  assert.equal(validateLineupPicks(["qb","rb-new",...ids.slice(2)],map,old,now).salary,50000);
  map.set("qb2",{...map.get("qb"),player_id:"qb2",kickoff:future,game_status:"upcoming"});
  assert.equal(validateLineupPicks(["qb2",...ids.slice(1)],map,old,now).error,"started_player_locked");
});

test("late entries may use only players whose kickoff has not passed",()=>{
  const now=Date.parse("2026-11-08T19:00:00.000Z");
  const map=rows();
  const result=validateLineupPicks(ids,map,new Map(),now);
  assert.equal(result.salary,50000);
  map.set("wr1",{...map.get("wr1"),kickoff:"2026-11-08T18:00:00.000Z",game_status:"live"});
  assert.equal(validateLineupPicks(ids,map,new Map(),now).error,"player_game_started");
});

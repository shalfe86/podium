import { eligibleGame } from "../../../lib/domain/scoring.ts";
import { canonicalTeamId } from "../../../lib/domain/salary.ts";
import { availabilityStatements, readSlateAvailability } from "./availability.mjs";
import { publishCurrentSalarySlate } from "../../../scripts/salary-publisher-core.ts";

const tables=new Set(["nfl_schedule_games","nfl_teams","nfl_players","player_projections",
  "player_availability_snapshots","provider_teams","slates","historical_player_game_stats",
  "historical_team_game_stats","weekly_player_salaries","games"]);
const jsonColumns=new Set(["stats","source_row","metadata"]);
const dateColumns=new Set(["created_at","captured_at"]);

function identifier(value) {
  if (!/^[a-z][a-z0-9_]*$/.test(value)) throw new Error("Invalid salary read column");
  return value;
}

// Only the fixed read operations used by the shared salary model are supported.
function reader(db,table) {
  if (!tables.has(table)) throw new Error("Unsupported salary table");
  const where=[],params=[],order=[];
  let columns="*",start=0,limit=1000,single=false;
  const compare=(name,op,value)=>{
    const col=identifier(name);
    where.push(dateColumns.has(col)?`julianday(${col}) ${op} julianday(?)`:`${col}${op}?`);
    params.push(value);
    return query;
  };
  const query={
    select(value){columns=value.split(",").map(c=>identifier(c.trim())).join(",");return query;},
    eq:(c,v)=>compare(c,"=",v),gte:(c,v)=>compare(c,">=",v),lte:(c,v)=>compare(c,"<=",v),
    or(value){
      const match=/^week\.eq\.0,week\.eq\.(\d{1,2})$/.exec(value);
      if(!match) throw new Error("Unsupported salary projection filter");
      where.push("week IN (0,?)");params.push(Number(match[1]));return query;
    },
    order(c,opts){order.push(identifier(c)+(opts?.ascending===false?" DESC":" ASC"));return query;},
    range(from,to){start=from;limit=to-from+1;return query;},
    maybeSingle(){single=true;limit=2;return query;},
    async then(resolve,reject) {
      try {
        const sql=`SELECT ${columns} FROM ${table}`+(where.length?" WHERE "+where.join(" AND "):"")+
          " ORDER BY "+[...order,"rowid"].join(",")+" LIMIT ? OFFSET ?";
        const rows=(await db.prepare(sql).bind(...params,limit,start).all()).results.map(row=>{
          for(const c of Object.keys(row)) {
            if(jsonColumns.has(c) && typeof row[c]==="string") row[c]=JSON.parse(row[c]);
            if(dateColumns.has(c) && row[c]!=null) row[c]=new Date(row[c]).toISOString();
            if((c==="active"||c==="available_for_game")&&row[c]!=null) row[c]=Boolean(row[c]);
          }
          return row;
        });
        if(single&&rows.length>1)throw new Error("More than one published salary slate");
        resolve({data:single?(rows[0]??null):rows,error:null});
      } catch(error){reject(error);}
    },
  };
  return query;
}

export async function publishNextCloudflareSlate(db,leagueId) {
  const previous=await db.prepare(`SELECT s.* FROM slates s JOIN leagues l ON l.current_season=s.season
    WHERE l.id=? ORDER BY s.week DESC LIMIT 1`).bind(leagueId).first();
  if (previous?.status === "upcoming") {
    const repair = await db.prepare(`SELECT id FROM slates s WHERE s.id=? AND ${repairableSlate}`)
      .bind(previous.id).first();
    if (repair) await publishSlate(db, previous, previous.week, previous.id);
    return;
  }
  if(previous?.status!=="final") return;
  const pending=await db.prepare(`SELECT count(*) AS n FROM nfl_schedule_games g
    WHERE g.season=? AND g.week=? AND g.season_type='regular'
    AND (g.status<>'final' OR (SELECT count(*) FROM historical_team_game_stats h
      WHERE h.schedule_game_id=g.id)<2)`).bind(previous.season,previous.week).first();
  if(pending.n) return;
  const target=await db.prepare(`SELECT MIN(week) week FROM nfl_schedule_games
    WHERE season=? AND season_type='regular' AND week>?`).bind(previous.season,previous.week).first();
  if(!target?.week) return;

  await publishSlate(db, previous, target.week);
}

const repairableSlate = `s.status='upcoming' AND julianday(s.lock_at)>julianday('now')
  AND NOT EXISTS (SELECT 1 FROM lineups l WHERE l.slate_id=s.id)
  AND NOT EXISTS (SELECT 1 FROM games g WHERE g.slate_id=s.id
    AND (g.status<>'upcoming' OR julianday(g.kickoff)<=julianday('now')))
  AND NOT EXISTS (SELECT 1 FROM weekly_player_salaries w WHERE w.slate_id=s.id
    AND json_extract(w.pricing_detail,'$.salary.roster_verified')=1)`;

async function publishSlate(db, previous, week, existingId) {
  const [schedule, catalogPlayers, teams] = (await db.batch([
    db.prepare("SELECT kickoff,home_team,away_team FROM nfl_schedule_games WHERE season=? AND week=? AND season_type='regular'")
      .bind(previous.season, week),
    db.prepare("SELECT id,team_id,position,provider_id FROM nfl_players WHERE provider='espn' AND provider_id IS NOT NULL"),
    db.prepare("SELECT external_id,team_id FROM provider_teams WHERE provider_id='espn'"),
  ])).map((result) => result.results);
  const eligibleTeams = new Set(schedule.filter((game) => eligibleGame(game.kickoff))
    .flatMap((game) => [game.home_team, game.away_team]).map(canonicalTeamId));
  const playersOnSlate = catalogPlayers.filter((player) => eligibleTeams.has(canonicalTeamId(player.team_id)));
  const observations = await readSlateAvailability(previous.season, playersOnSlate, teams);

  // The existing pricing model plans its writes. D1 publishes the plan atomically.
  let catalog;
  const salaries=[];
  const id=existingId ?? crypto.randomUUID();
  const client={
    from(table){
      if (existingId && table === "slates") return {
        select() { return this; }, eq() { return this; },
        async maybeSingle() { return { data: null, error: null }; },
      };
      const result=reader(db,table);
      if(table==="weekly_player_salaries") result.upsert=async rows=>{
        salaries.push(...rows);return {error:null};
      };
      return result;
    },
    async rpc(name,args) {
      if(name!=="import_slate") throw new Error("Unexpected salary publication operation");
      catalog=args.catalog;return {data:id,error:null};
    },
  };
  await publishCurrentSalarySlate(client,previous.season,week,true,false,observations);
  if(!catalog?.games.length||salaries.length!==catalog.players.length||salaries.length!==catalog.salaries.length)
    throw new Error("Incomplete salary plan");
  const lockAt=catalog.games.map(game=>game.kickoff).sort((a,b)=>Date.parse(a)-Date.parse(b))[0];
  if(Date.parse(lockAt)<=Date.now()||catalog.games.some(g=>!g.provider_id))
    throw new Error("Next contest schedule is invalid or already locked");
  const now=new Date().toISOString();
  const commands = existingId ? [] : [db.prepare(`INSERT INTO slates(id,season,week,lock_at,scoring_rules_id)
    SELECT ?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM slates WHERE season=? AND week=?)
    AND julianday(?)>julianday('now')`).bind(id,previous.season,week,lockAt,
      previous.scoring_rules_id,previous.season,week,lockAt),
    db.prepare(`INSERT INTO games(id,provider_id,slate_id,home_team,away_team,kickoff,provider,schedule_game_id)
      SELECT json_extract(value,'$.id'),json_extract(value,'$.provider_id'),?,
        json_extract(value,'$.home_team'),json_extract(value,'$.away_team'),
        json_extract(value,'$.kickoff'),'espn',json_extract(value,'$.schedule_game_id')
        FROM json_each(?) WHERE EXISTS(SELECT 1 FROM slates WHERE id=?)`).bind(id,JSON.stringify(catalog.games),id)];
  const guard = existingId ? crypto.randomUUID() : null;
  if (existingId) {
    const existingGames = (await db.prepare("SELECT id,schedule_game_id FROM games WHERE slate_id=?")
      .bind(id).all()).results;
    const gameIds = new Map(existingGames.map((game) => [game.schedule_game_id, game.id]));
    if (gameIds.size !== catalog.games.length || catalog.games.some((game) => !gameIds.has(game.id)))
      throw new Error("Existing slate games differ from the salary plan");
    for (const salary of salaries) salary.game_id = gameIds.get(salary.game_id);
    commands.push(
      db.prepare(`INSERT INTO podium_lineup_write_guards(id,allowed)
        SELECT ?,EXISTS(SELECT 1 FROM slates s WHERE s.id=? AND ${repairableSlate})`).bind(guard, id),
      db.prepare("DELETE FROM slate_players WHERE slate_id=?").bind(id),
      db.prepare("DELETE FROM weekly_player_salaries WHERE slate_id=?").bind(id),
    );
  }
  const players=new Map(catalog.players.map(p=>[p.id,p]));
  for(let at=0;at<salaries.length;){
    // Each SQL parameter remains below D1's per-value limit.
    const part=salaries.slice(at,at+16);
    at+=part.length;
    commands.push(db.prepare(`INSERT INTO weekly_player_salaries
      (slate_id,player_id,game_id,salary,source,expected_fantasy_points,pricing_detail)
      SELECT ?,json_extract(value,'$.player_id'),json_extract(value,'$.game_id'),
        json_extract(value,'$.salary'),json_extract(value,'$.source'),json_extract(value,'$.expected_fantasy_points'),
        json_extract(value,'$.pricing_detail') FROM json_each(?) WHERE EXISTS(SELECT 1 FROM slates WHERE id=?)`)
      .bind(id,JSON.stringify(part),id));
    const eligibility=part.map(row=>({id:row.player_id,game:row.game_id,
      status:players.get(row.player_id).availability_status,available:Number(players.get(row.player_id).available_for_game)}));
    commands.push(db.prepare(`INSERT INTO slate_players(slate_id,player_id,game_id,availability_status,available_for_game,catalog_snapshot_at)
      SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.game'),json_extract(value,'$.status'),
        json_extract(value,'$.available'),? FROM json_each(?) WHERE EXISTS(SELECT 1 FROM slates WHERE id=?)`)
      .bind(id,now,JSON.stringify(eligibility),id));
  }
  commands.push(...availabilityStatements(db, { id, season: previous.season, week }, observations));
  if (guard) commands.push(db.prepare("DELETE FROM podium_lineup_write_guards WHERE id=?").bind(guard));
  try {
    await db.batch(commands);
  } catch (error) {
    if (guard && String(error).includes("podium_lineup_write_allowed")) return;
    throw error;
  }
}

import { canManagePasswordRecovery } from "./recovery-admin.mjs";
import { manageLeague, joinLegends } from "./commissioner.mjs";
import { profileRoute } from "./profile.mjs";
import { loadCloudflareSchedule } from "./schedule.mjs";
import { sprintRules, sprintForViewer } from "./championship-sprint.mjs";
import { ROSTER, submitLineup } from "./index.mjs";
import { resolveDashboardLandingSlate, resolveLeagueLandingSlate } from "../../../lib/features/leagues/period-selection.ts";
import { redactLineups } from "../../../lib/server/lineup-privacy.ts";
import { mapContestStable, mapContestLive, mapContestAvailability, mapContestResponse } from "../../../lib/server/contest-mapping.ts";
import { canonicalTeamId } from "../../../lib/domain/salary.ts";

const json = (value, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
const all = async (statement) => (await statement.all()).results;
const slatesSql = "SELECT id,season,week,status,lock_at FROM slates WHERE season=? ORDER BY julianday(lock_at) DESC LIMIT 20";
const resultSql = "SELECT user_id,slate_id,fantasy_score,finish,league_points,provisional,tied FROM weekly_results WHERE league_id=?";
const slateOrder = (slates) => slates.map((s, sourceIndex) => ({ slateId:s.id, season:s.season, week:s.week,status:s.status,firstKickoff:s.lock_at,sourceIndex }));
const booleanResults = (rows) => rows.map((r) => ({...r, provisional:Boolean(r.provisional),tied:Boolean(r.tied)}));
const readObject = (jsonText) => {
  const value = JSON.parse(jsonText ?? "{}");
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
};

const gameLogStatAliases = {
  passYards: ["passingYards", "passing_yards", "Passing Yards"],
  passTd: ["passingTD", "passing_touchdowns", "Passing TD"],
  interceptions: ["interceptions", "Interceptions"],
  rushYards: ["rushingYards", "rushing_yards", "Rushing Yards"],
  rushTd: ["rushingTD", "rushing_touchdowns", "Rushing TD"],
  receptions: ["receptions", "Receptions"],
  targets: ["targets", "Targets"],
  recYards: ["receivingYards", "receiving_yards", "Receiving Yards"],
  recTd: ["receivingTD", "receiving_touchdowns", "Receiving TD"],
  sacks: ["sacks", "Sacks"],
  defensiveInterceptions: ["defensiveInterceptions", "defensive_interceptions", "Interceptions"],
  fumbleRecoveries: ["fumbleRecoveries", "fumble_recoveries", "Fumble Recoveries"],
  pointsAllowed: ["pointsAllowed", "points_allowed", "Points Allowed"],
};

function gameLogStats(stats) {
  const numberFrom = (keys) => {
    for (const key of keys) {
      const value = stats[key];
      if (typeof value === "number" && Number.isFinite(value)) return value;
      if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
    }
    return null;
  };
  const values = Object.fromEntries(Object.entries(gameLogStatAliases).map(([key, aliases]) => [key, numberFrom(aliases)]));
  const defensiveTd = numberFrom(["defensiveTD", "defensive_touchdowns", "Defensive TD"]);
  const returnTd = numberFrom(["returnTD", "return_touchdowns", "Kick/Punt Return TD"]);
  values.dstTd = defensiveTd === null && returnTd === null ? null : (defensiveTd ?? 0) + (returnTd ?? 0);
  return values;
}

async function playerProfile(db, parameters) {
  const playerId = parameters.get("player");
  const season = Number(parameters.get("season"));
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(playerId ?? "") ||
      !Number.isInteger(season) || season < 2000 || season > 2100)
    return json({ error: "Invalid player or season." }, 400);
  const player = await db.prepare("SELECT id,position,team_id FROM nfl_players WHERE id=?").bind(playerId).first();
  if (!player) return json({ error: "Player not found." }, 404);
  const historyTable = player.position === "DST" ? "historical_team_game_stats" : "historical_player_game_stats";
  const historyKey = player.position === "DST" ? "team_id" : "player_id";
  const history = await all(db.prepare(`SELECT h.schedule_game_id,h.week,h.team_id,h.stats,h.source_row,h.fantasy_points,
      s.season,s.season_type,s.status AS schedule_status,s.home_team,s.away_team,
      g.status AS game_status,g.home_score,g.away_score
    FROM ${historyTable} h JOIN nfl_schedule_games s ON s.id=h.schedule_game_id
    LEFT JOIN games g ON g.schedule_game_id=s.id
    WHERE h.${historyKey}=? AND h.season=? ORDER BY h.week DESC,s.id,g.id`).bind(player.position === "DST" ? player.team_id : playerId, season));
  if (!history.length) return json({ rows: [], seasonFantasyPoints: null });

  const salaries = await all(db.prepare(`SELECT g.schedule_game_id,w.salary,s.name AS slate_name,s.id AS slate_id
    FROM weekly_player_salaries w JOIN slates s ON s.id=w.slate_id
    JOIN games g ON g.id=w.game_id
    WHERE w.player_id=? AND s.season=? ORDER BY CASE WHEN s.name='Sunday afternoon' THEN 0 ELSE 1 END,s.id`).bind(playerId, season));
  const salaryBySchedule = new Map();
  for (const row of salaries) if (!salaryBySchedule.has(row.schedule_game_id)) salaryBySchedule.set(row.schedule_game_id, Number(row.salary));

  const rows = [];
  const seen = new Set();
  for (const row of history) {
    if (seen.has(row.schedule_game_id) || row.season !== season || row.season_type !== "regular" || row.schedule_status !== "final" ||
        row.fantasy_points == null || !Number.isFinite(Number(row.fantasy_points))) continue;
    const stats = readObject(row.stats);
    const played = stats.game_played ?? readObject(row.source_row)["Game Played"];
    if (played === false || played === "false" || played === 0) continue;
    seen.add(row.schedule_game_id);
    const team = canonicalTeamId(row.team_id);
    const home = canonicalTeamId(row.home_team);
    const away = canonicalTeamId(row.away_team);
    const own = team === home ? Number(row.home_score) : team === away ? Number(row.away_score) : NaN;
    const opponent = team === home ? Number(row.away_score) : team === away ? Number(row.home_score) : NaN;
    let result = null;
    let resultTone = null;
    if (row.game_status === "final" && Number.isFinite(own) && Number.isFinite(opponent)) {
      resultTone = own > opponent ? "win" : own < opponent ? "loss" : "tie";
      result = `${resultTone === "win" ? "W" : resultTone === "loss" ? "L" : "T"} ${own}–${opponent}`;
    }
    rows.push({ gameId: row.schedule_game_id, week: Number(row.week), fantasyPoints: Number(row.fantasy_points),
      salary: salaryBySchedule.get(row.schedule_game_id) ?? null, matchup: `${row.away_team} @ ${row.home_team}`,
      result, resultTone, stats: gameLogStats(stats) });
  }
  rows.sort((left, right) => right.week - left.week || left.gameId.localeCompare(right.gameId));
  return json({ rows, seasonFantasyPoints: rows.length ? rows.reduce((sum, row) => sum + row.fantasyPoints, 0) : null });
}

async function leagueScreen(db, league, user) {
  const [members, results, slates] = (await db.batch([
    db.prepare("SELECT m.user_id,m.role,p.display_name,p.avatar_url FROM league_members m JOIN profiles p ON p.id=m.user_id WHERE m.league_id=? ORDER BY m.joined_at").bind(league.id),
    db.prepare(resultSql).bind(league.id),
    db.prepare(slatesSql).bind(league.current_season),
  ])).map((r) => r.results);
  const current = resolveLeagueLandingSlate(slateOrder(slates), Date.now());
  const lineupStatuses = current ? await all(db.prepare("SELECT user_id,submitted_at FROM lineups WHERE league_id=? AND slate_id=?").bind(league.id,current.slateId)) : [];
  return { userId:user.id,league,results:booleanResults(results),slates,activeSlateId:current?.slateId??null,lineupStatuses,
    members:members.map(({user_id,role,display_name,avatar_url}) => ({user_id,role,
      profiles:{display_name,avatar_url:avatar_url?.startsWith("r2/")?avatar_url:null},
      avatarSrc:avatar_url?.startsWith("r2/")?"/api/profile/avatar?member="+encodeURIComponent(user_id)+"&v="+encodeURIComponent(avatar_url.split("/").at(-1)):null})) };
}

async function dashboard(db, league, user) {
  const [{ slates }, profile, standings, upcomingGames] = await Promise.all([
    leagueScreen(db,league,user),
    db.prepare("SELECT display_name FROM profiles WHERE id=?").bind(user.id).first(),
    db.prepare(`SELECT COUNT(*) AS count,
      SUM(CASE WHEN s.league_points>me.league_points OR (s.league_points=me.league_points AND s.total_fantasy_points>me.total_fantasy_points) THEN 1 ELSE 0 END) AS ahead
      FROM league_members m LEFT JOIN season_standings s ON s.league_id=m.league_id AND s.user_id=m.user_id AND s.season=?
      LEFT JOIN season_standings me ON me.league_id=m.league_id AND me.user_id=? AND me.season=? WHERE m.league_id=?`).bind(league.current_season,user.id,league.current_season,league.id).first(),
    all(db.prepare("SELECT id,season,week,kickoff,status,home_team,away_team FROM nfl_schedule_games WHERE season_type='regular' AND julianday(kickoff)>=julianday('now') ORDER BY julianday(kickoff) LIMIT 6")),
  ]);
  const landing = resolveDashboardLandingSlate(slateOrder(slates),league.current_season,Date.now());
  const activeSlate = landing ? slates[landing.sourceIndex] : null;
  const lineup = activeSlate ? await db.prepare(`SELECT l.submitted_at,l.locked_at,(SELECT COUNT(*) FROM lineup_players p WHERE p.lineup_id=l.id) AS player_count
    FROM lineups l WHERE l.user_id=? AND l.league_id=? AND l.slate_id=?`).bind(user.id,league.id,activeSlate.id).first() : null;
  return {user:{id:user.id,email:user.email,displayName:profile?.display_name??user.name},leagues:[{
    league_id:league.id,role:league.role,joined_at:league.joined_at,
    leagues:{id:league.id,name:league.name,current_season:league.current_season,commissioner_id:league.commissioner_id},
    memberCount:standings.count,currentRank:Number(standings.ahead??0)+1,
    lineup:{submitted:Boolean(lineup),submittedAt:lineup?.submitted_at??null,lockedAt:lineup?.locked_at??null,playerCount:lineup?.player_count??0},
  }], upcomingGames,activeSlate,preparingWeek:activeSlate?.week??null,
  currentPeriod:{season:league.current_season,week:activeSlate?.week??null,status:activeSlate?.status??null,lockAt:activeSlate?.lock_at??null,
    lineupsOpen:activeSlate?.status==="upcoming"&&Date.parse(activeSlate.lock_at)>Date.now()},rosterSize:ROSTER.length};
}

async function contest(db, league, user, parameters) {
  const part = parameters.get("part");
  if (part && !["games","stable","live","availability"].includes(part)) return json({error:"Invalid contest request."},400);
  const slate = await db.prepare("SELECT id,season,week FROM slates WHERE id=? AND season=?").bind(parameters.get("slate"),league.current_season).first();
  if (!slate) return json({error:"Week not found."},404);
  const context = {leagueId:league.id,slateId:slate.id,userId:user.id,season:slate.season,week:slate.week};
  if (part === "games") {
    const games=await all(db.prepare("SELECT id AS gameId,schedule_game_id AS scheduleGameId,home_team AS homeTeam,away_team AS awayTeam,kickoff,status,clock,home_score AS homeScore,away_score AS awayScore FROM games WHERE slate_id=? ORDER BY kickoff,id").bind(slate.id));
    return json({context,games});
  }
  const availabilityRead = () => all(db.prepare(`SELECT player_id,status,injury_status,captured_at,metadata FROM (
    SELECT player_id,status,injury_status,captured_at,metadata,ROW_NUMBER() OVER(PARTITION BY player_id ORDER BY julianday(captured_at) DESC,id DESC) AS sequence
    FROM player_availability_snapshots WHERE season=? AND week=?) WHERE sequence=1`).bind(slate.season,slate.week));
  const latest = (rows) => new Map(rows.map((r) => [r.player_id,{...r,practice_squad:readObject(r.metadata).practice_squad===true}]));
  if(part==="availability") return json(mapContestAvailability(context,latest(await availabilityRead())));
  const pool = part === "live"
    ? (await all(db.prepare("SELECT w.player_id,w.game_id,g.id,g.kickoff,g.status,g.clock,g.home_score,g.away_score FROM weekly_player_salaries w JOIN games g ON g.id=w.game_id AND g.slate_id=w.slate_id WHERE w.slate_id=?").bind(slate.id))).map(({player_id,game_id,...games})=>({player_id,game_id,games}))
    : (await all(db.prepare(`SELECT w.player_id,w.game_id,w.salary,w.expected_fantasy_points,w.pricing_detail,p.name,p.position,p.team_id,p.injury_status,p.jersey_number,p.active,
      (SELECT AVG(h.fantasy_points) FROM historical_player_game_stats h WHERE h.player_id=w.player_id AND h.season=? AND h.week<? AND h.fantasy_points IS NOT NULL) AS player_fppg,
      (SELECT AVG(h.fantasy_points) FROM historical_team_game_stats h WHERE h.team_id=p.team_id AND h.season=? AND h.week<? AND h.fantasy_points IS NOT NULL) AS team_fppg,
      g.id,g.schedule_game_id,g.home_team,g.away_team,g.kickoff,g.status,g.clock,g.home_score,g.away_score
      FROM weekly_player_salaries w JOIN nfl_players p ON p.id=w.player_id JOIN games g ON g.id=w.game_id AND g.slate_id=w.slate_id WHERE w.slate_id=?`).bind(slate.season,slate.week,slate.season,slate.week,slate.id))).map((r)=>{
        const {player_id,game_id,salary,expected_fantasy_points,name,position,team_id,injury_status,jersey_number,active,pricing_detail,player_fppg,team_fppg,...games}=r;
        const detail=readObject(pricing_detail);
        const confidence=detail.projection_confidence;
        const rank=detail.opponent_rank;
        return {player_id,game_id,salary,expected_fantasy_points,games,nfl_players:{name,position,team_id,injury_status,jersey_number,active:Boolean(active)},
          current_season_fppg:position==="DST"?team_fppg:player_fppg,opponent_rank:Number.isInteger(rank)&&rank>=1&&rank<=32?rank:null,
          projection_confidence:typeof confidence==="number"&&confidence>=0&&confidence<=1?confidence:null,
          projection_summary:typeof detail.projection_summary==="string"?detail.projection_summary.slice(0,180):null,current_availability:null};
      });
  const eligibilityRead = () => all(db.prepare("SELECT player_id,game_id,availability_status,available_for_game,catalog_snapshot_at,locked_at FROM slate_players WHERE slate_id=?").bind(slate.id))
    .then((rows)=>rows.map((row)=>({...row,available_for_game:Boolean(row.available_for_game)})));
  if(part==="stable") return json(mapContestStable({context,players:pool,availability:await eligibilityRead()}));
  const rules = sprintRules(slate);
  const [lineups, results, distributions, scores, events, sprint] = (await db.batch([
    db.prepare(`SELECT l.id,l.user_id,l.submitted_at,l.locked_at,
      (SELECT json_group_array(json_object('slot',p.slot,'player_id',p.player_id)) FROM (SELECT slot,player_id FROM lineup_players WHERE lineup_id=l.id ORDER BY slot) p) AS picks
      FROM lineups l WHERE league_id=? AND slate_id=?`).bind(league.id,slate.id),
    db.prepare(resultSql+" AND slate_id=? ORDER BY finish").bind(league.id,slate.id),
    db.prepare("SELECT participant_count,scoring_positions,scoring_percentage,maximum_scoring_positions FROM weekly_point_distributions WHERE league_id=? AND slate_id=?").bind(league.id,slate.id),
    db.prepare("SELECT p.player_id,p.fantasy_points,p.stats FROM player_game_stats p JOIN games g ON g.id=p.game_id WHERE g.slate_id=?").bind(slate.id),
    db.prepare("SELECT id,player_id,delta,stats_before,stats_after,created_at FROM live_events WHERE slate_id=? ORDER BY julianday(created_at) DESC,id DESC LIMIT 20").bind(slate.id),
    ...(rules ? [db.prepare("SELECT snapshot FROM championship_sprint_results WHERE league_id=? AND slate_id=?").bind(league.id,slate.id)] : []),
  ])).map((r)=>r.results);
  const visibleLineups=redactLineups(lineups.map(({picks,...row})=>({...row,lineup_players:JSON.parse(picks)})),pool,user.id);
  const live={ context,visibleLineups,results:booleanResults(results),distribution:distributions[0]??null,
    scores:scores.map((row)=>({...row,stats:readObject(row.stats),games:{slate_id:slate.id}})),
    events:events.map((row)=>({...row,stats_before:readObject(row.stats_before),stats_after:readObject(row.stats_after)}))};
  const championshipSprint=rules ? sprintForViewer(rules,sprint?.[0] ? JSON.parse(sprint[0].snapshot) : null,user.id) : undefined;
  if(part==="live") return json({...mapContestLive({...live,games:pool}),championshipSprint});
  const [availability, availabilityRows] = await Promise.all([eligibilityRead(),availabilityRead()]);
  const latestByPlayer=latest(availabilityRows);
  return json({...mapContestResponse({...live,availability,players:pool.map((row)=>({...row,current_availability:latestByPlayer.get(row.player_id)??null}))}),championshipSprint});
}

async function gameCenterContext(db, scheduleGameId) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(scheduleGameId ?? "")) {
    return json({ error: "Invalid NFL game identity." }, 400);
  }

  const schedule = await db.prepare(`
    SELECT s.id,s.season,s.week,s.kickoff,s.status,s.home_team,s.away_team,
      h.name AS home_name,h.abbreviation AS home_abbreviation,
      a.name AS away_name,a.abbreviation AS away_abbreviation,
      COALESCE(CASE WHEN s.provider='espn' THEN s.provider_id END,
        (SELECT external_id FROM provider_schedule_games WHERE provider_id='espn'
          AND schedule_game_id=s.id ORDER BY external_id LIMIT 1)) AS external_id,
      (SELECT external_id FROM provider_teams WHERE provider_id='espn'
        AND team_id=s.home_team ORDER BY external_id LIMIT 1) AS external_home,
      (SELECT external_id FROM provider_teams WHERE provider_id='espn'
        AND team_id=s.away_team ORDER BY external_id LIMIT 1) AS external_away
    FROM nfl_schedule_games s JOIN nfl_teams h ON h.id=s.home_team
    JOIN nfl_teams a ON a.id=s.away_team WHERE s.id=?
  `).bind(scheduleGameId.toLowerCase()).first();
  if (!schedule) return json({ error: "Game not found." }, 404);

  const [game, roster] = await Promise.all([
    db.prepare(`SELECT g.status,g.home_score,g.away_score,g.clock,s.last_synced_at
      FROM games g JOIN slates s ON s.id=g.slate_id WHERE g.schedule_game_id=?
      ORDER BY julianday(s.last_synced_at) DESC,g.id LIMIT 1`).bind(schedule.id).first(),
    db.prepare(`SELECT p.id,p.position,COALESCE(pp.external_id,p.provider_id) AS externalId
      FROM nfl_players p LEFT JOIN provider_players pp ON pp.player_id=p.id AND pp.provider_id='espn'
      WHERE p.position<>'DST' AND (pp.external_id IS NOT NULL OR p.provider='espn')
      AND (p.team_id IN (?,?) OR EXISTS (
        SELECT 1 FROM historical_player_game_stats hs WHERE hs.schedule_game_id=? AND hs.player_id=p.id
      ))`).bind(schedule.home_team,schedule.away_team,schedule.id).all(),
  ]);
  const home = { teamId: schedule.home_team, name: schedule.home_name,
    abbreviation: schedule.home_abbreviation ?? schedule.home_team };
  const away = { teamId: schedule.away_team, name: schedule.away_name,
    abbreviation: schedule.away_abbreviation ?? schedule.away_team };
  const status = schedule.status === "final" ? "final" : game?.status && game.status !== "upcoming"
    ? game.status : schedule.status;
  const identity = {
    scheduleGameId: schedule.id, season: schedule.season, week: schedule.week,
    kickoff: schedule.kickoff, status, home, away,
    externalId: schedule.external_id, externalHomeTeamId: schedule.external_home,
    externalAwayTeamId: schedule.external_away,
  };
  const storedGame = game && ["live","halftime","final"].includes(game.status) ? {
    homeScore: game.home_score, awayScore: game.away_score,
    clock: game.clock, observedAt: game.last_synced_at,
  } : null;
  return json({ identity, storedGame, roster: roster.results });
}

export async function originalUi(request,env,user,leagueId){
  const url = new URL(request.url);
  const db = env.PODIUM_DB;
  if(url.pathname==="/original-ui/leagues"&&request.method==="POST") return await joinLegends(request,db,user,leagueId);
  const league = await db.prepare(`SELECT l.id,l.name,l.commissioner_id,l.current_season,l.scoring_percentage,l.maximum_scoring_positions,m.role,m.joined_at
    FROM leagues l JOIN league_members m ON m.league_id=l.id WHERE l.id=? AND m.user_id=?`).bind(leagueId,user.id).first();
  if(!league) return json({error:"Legends membership is required."},403);
  const path=url.pathname;
  const requestedLeague=url.searchParams.get("league")??url.searchParams.get("id");
  if(requestedLeague&&requestedLeague!==leagueId) return json({error:"League not found."},404);
  if(path==="/original-ui/commissioner") return await manageLeague(request,db,user,league);
  if(path==="/original-ui/profile"||path==="/original-ui/profile/avatar") return await profileRoute(request,env,user,leagueId);
  if(path==="/original-ui/lineups"&&request.method==="POST"){
    const input=await request.json();
    if(input.leagueId!==leagueId) return json({error:"League not found."},404);
    return await submitLineup(new Request(request.url,{method:"POST",headers:request.headers,body:JSON.stringify(input)}),env,user,leagueId);
  }
  if(request.method!=="GET") return json({error:"That action is currently unavailable."},405);
  if(path==="/original-ui/leagues") return json({...await dashboard(db,league,user),canManagePasswordRecovery:canManagePasswordRecovery(user,env)});
  if(path==="/original-ui/schedule") return loadCloudflareSchedule(db,url.searchParams);
  if(path==="/original-ui/league") return json({...await leagueScreen(db,league,user),canManagePasswordRecovery:canManagePasswordRecovery(user,env)});
  if(path==="/original-ui/game-center") return await gameCenterContext(db,url.searchParams.get("game"));
  if(path==="/original-ui/player-profile") return await playerProfile(db,url.searchParams);
  if(path==="/original-ui/contest") return await contest(db,league,user,url.searchParams);
  return json({error:"Not found."},404);
}

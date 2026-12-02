import { createPodiumAuth, handlePodiumAuth } from "./auth.mjs";

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
export const ROSTER = ["QB","RB","RB","WR","WR","WR","TE","FLEX","DST"];
const json = (value, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { ...JSON_HEADERS, ...headers } });

function allowedOrigin(request, env) {
  const origin = request.headers.get("origin");
  const allow = String(env.ALLOWED_ORIGINS || "").split(",").map((x) => x.trim()).filter(Boolean);
  return origin && allow.includes(origin) ? origin : null;
}
function cors(request, env) {
  const origin = allowedOrigin(request, env);
  return origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", "vary": "Origin", "access-control-allow-headers": "authorization,content-type", "access-control-allow-methods": "GET,POST,DELETE,OPTIONS" } : {};
}
function fail(code, status, headers) { return json({ error: code }, status, headers); }

async function authenticate(request, env) {
  const authorization = request.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) return null;
  const response = await fetch(`${env.SUPABASE_URL.replace(/\/$/, "")}/auth/v1/user`, {
    headers: { authorization: `Bearer ${match[1]}`, apikey: env.SUPABASE_PUBLISHABLE_KEY, accept: "application/json" },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) return null;
  const user = await response.json();
  if (!user?.id || typeof user.id !== "string") return null;
  return user;
}

async function bodyJson(request, max = 32_000) {
  const text = await request.text();
  if (text.length > max) throw new Error("payload_too_large");
  return JSON.parse(text || "{}");
}
async function member(db, leagueId, userId) {
  return db.prepare("SELECT role FROM league_members WHERE league_id=? AND user_id=?").bind(leagueId,userId).first();
}
function inviteCode() { return [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(16).padStart(2,"0")).join(""); }
function newId() { return crypto.randomUUID(); }
function epoch(value) { const t=Date.parse(value); return Number.isFinite(t)?t:NaN; }
function eligibleSundayKickoff(value) {
  const time=epoch(value); if(!Number.isFinite(time)) return false;
  const parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",weekday:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(time));
  const p=(key)=>parts.find(x=>x.type===key)?.value;
  return p("weekday")==="Sun" && ["13:00","16:05","16:25"].includes(`${p("hour")}:${p("minute")}`);
}
export function validateLineupPicks(picks, byId, oldBySlot = new Map(), now = Date.now()) {
  if(!Array.isArray(picks)||picks.length!==9||picks.some(x=>typeof x!=="string")||new Set(picks).size!==9) return { error:"invalid_lineup" };
  let salary=0;
  for(let i=0;i<9;i++) {
    const row=byId.get(picks[i]);
    if(!row) return { error:"player_outside_slate" };
    if(!eligibleSundayKickoff(row.kickoff)) return { error:"ineligible_game" };
    const started=epoch(row.kickoff)<=now||row.game_status!=="upcoming";
    const old=oldBySlot.get(i+1);
    if(started && (!old||old.player_id!==row.player_id)) return { error:"player_game_started" };
    if(old && (epoch(old.kickoff)<=now||old.game_status!=="upcoming") && old.player_id!==picks[i]) return { error:"started_player_locked" };
    if (!started && (row.available_for_game === 0 || row.available_for_game === false))
      return { error: "player_unavailable" };
    const expected=ROSTER[i];
    if(expected!=="FLEX"?row.position!==expected:!['RB','WR','TE'].includes(row.position)) return { error:"invalid_roster_position" };
    if(![row.home_team,row.away_team].includes(row.team_id)) return { error:"player_game_team_mismatch" };
    const cost=Number(row.salary);
    if(!Number.isInteger(cost)||cost<100||cost>50_000) return { error:"invalid_salary" };
    salary+=cost;
  }
  if(salary>50_000) return { error:"salary_cap_exceeded" };
  return { salary };
}

async function ensureProfile(db,user) {
  const metadata=user.user_metadata||{};
  const candidate=String(metadata.display_name||metadata.full_name||user.email?.split("@")[0]||"New member").trim().slice(0,40);
  const displayName=candidate.length>=2?candidate:"New member";
  await db.prepare("INSERT OR IGNORE INTO profiles(id,display_name) VALUES(?,?)").bind(user.id,displayName).run();
}

export async function lockSlate(db, slate) {
  if (!slate || slate.status !== "upcoming" || epoch(slate.lock_at) > Date.now()) return slate?.status === "live";
  const schedule = await db.prepare("SELECT COUNT(*) AS game_count,MIN(kickoff) AS first_kickoff FROM games WHERE slate_id=?").bind(slate.id).first();
  if (!Number(schedule?.game_count) || Math.abs(epoch(schedule.first_kickoff)-epoch(slate.lock_at)) > 1_000) return false;
  const now = new Date().toISOString();
  await db.batch([
    db.prepare("UPDATE slate_players SET locked_at=? WHERE slate_id=? AND locked_at IS NULL").bind(now,slate.id),
    db.prepare(`UPDATE lineups SET locked_at=? WHERE slate_id=? AND locked_at IS NULL AND julianday(submitted_at)<julianday(?)
      AND EXISTS(SELECT 1 FROM league_members m JOIN leagues l ON l.id=m.league_id JOIN slates s ON s.id=lineups.slate_id WHERE m.league_id=lineups.league_id AND m.user_id=lineups.user_id AND l.current_season=s.season)
      AND (SELECT COUNT(*)=9 AND SUM(salary_snapshot)<=50000 FROM lineup_players WHERE lineup_id=lineups.id)`).bind(now,slate.id,slate.lock_at),
    db.prepare(`INSERT OR IGNORE INTO weekly_point_distributions(league_id,slate_id,participant_count,scoring_percentage,maximum_scoring_positions,scoring_positions,tie_policy)
      SELECT l.id,s.id,COUNT(lu.id),l.scoring_percentage,l.maximum_scoring_positions,MIN(COUNT(lu.id),l.maximum_scoring_positions,MAX(3,ROUND(COUNT(lu.id)*l.scoring_percentage))),l.tie_policy
      FROM slates s JOIN leagues l ON l.current_season=s.season
      LEFT JOIN lineups lu ON lu.league_id=l.id AND lu.slate_id=s.id AND lu.locked_at IS NOT NULL
      WHERE s.id=? GROUP BY l.id`).bind(slate.id),
    db.prepare(`INSERT OR IGNORE INTO weekly_participants(league_id,slate_id,user_id,lineup_id)
      SELECT lu.league_id,lu.slate_id,lu.user_id,lu.id FROM lineups lu JOIN leagues l ON l.id=lu.league_id JOIN slates s ON s.id=lu.slate_id
      WHERE lu.slate_id=? AND lu.locked_at IS NOT NULL AND l.current_season=s.season`).bind(slate.id),
    db.prepare("UPDATE slates SET status='live' WHERE id=? AND status='upcoming' AND julianday(lock_at)<=julianday(?)").bind(slate.id,now),
  ]);
  const current = await db.prepare("SELECT status FROM slates WHERE id=?").bind(slate.id).first();
  return current?.status === "live";
}

async function lockDueSlates(db) {
  const due = await db.prepare("SELECT id,lock_at,status FROM slates WHERE status='upcoming' AND lock_at<=? ORDER BY lock_at LIMIT 100").bind(new Date().toISOString()).all();
  for (const slate of due.results || []) await lockSlate(db,slate);
}

async function getContest(db,leagueId,slateId,userId) {
  const authorization=await member(db,leagueId,userId);
  if(!authorization) return null;
  const [league,slate,games,players,lineups]=await Promise.all([
    db.prepare("SELECT id,name,current_season,scoring_percentage,maximum_scoring_positions,tie_policy FROM leagues WHERE id=?").bind(leagueId).first(),
    db.prepare("SELECT id,season,week,name,lock_at,status,stats_version FROM slates WHERE id=?").bind(slateId).first(),
    db.prepare("SELECT id,provider_id,slate_id,home_team,away_team,kickoff,status,clock,home_score,away_score,provider,schedule_game_id FROM games WHERE slate_id=? ORDER BY kickoff").bind(slateId).all(),
    db.prepare(`SELECT p.id,p.provider_id,p.name,p.position,p.team_id,p.injury_status,p.provider,p.jersey_number,p.active,w.game_id,w.salary,w.expected_fantasy_points,w.pricing_detail,sp.availability_status,sp.available_for_game,g.kickoff,g.status game_status
      FROM weekly_player_salaries w JOIN nfl_players p ON p.id=w.player_id JOIN games g ON g.id=w.game_id AND g.slate_id=w.slate_id
      LEFT JOIN slate_players sp ON sp.slate_id=w.slate_id AND sp.player_id=w.player_id WHERE w.slate_id=?`).bind(slateId).all(),
    db.prepare("SELECT id,league_id,slate_id,user_id,submitted_at,locked_at FROM lineups WHERE league_id=? AND slate_id=?").bind(leagueId,slateId).all(),
  ]);
  if(!league||!slate||slate.season!==league.current_season) return null;
  const visible=[];
  for(const lineup of lineups.results||[]) {
    if(lineup.user_id!==userId && epoch(slate.lock_at)>Date.now()) continue;
    const pickRows=await db.prepare(`SELECT lp.slot,lp.player_id,lp.salary_snapshot,p.position,p.name,g.kickoff,g.status game_status
      FROM lineup_players lp JOIN nfl_players p ON p.id=lp.player_id JOIN weekly_player_salaries w ON w.slate_id=? AND w.player_id=lp.player_id
      JOIN games g ON g.id=w.game_id WHERE lp.lineup_id=? ORDER BY lp.slot`).bind(slateId,lineup.id).all();
    const picks=(pickRows.results||[]).filter(p=>lineup.user_id===userId || (Number.isFinite(epoch(p.kickoff))&&epoch(p.kickoff)<=Date.now()));
    visible.push({ ...lineup, picks });
  }
  return { league,slate,games:games.results||[],players:players.results||[],lineups:visible };
}

export async function submitLineup(request,env,user,leagueId) {
  const input=await bodyJson(request);
  const slateId=String(input.slateId||"");
  const picks=input.playerIds;
  if(!slateId||!Array.isArray(picks)||picks.length!==9||picks.some(x=>typeof x!=="string")||new Set(picks).size!==9) return fail("invalid_lineup",400,cors(request,env));
  const db=env.PODIUM_DB;
  const access=await member(db,leagueId,user.id);
  if(!access) return fail("forbidden",403,cors(request,env));
  const [league,slate,existing]=await Promise.all([
    db.prepare("SELECT current_season FROM leagues WHERE id=?").bind(leagueId).first(),
    db.prepare("SELECT id,season,status,lock_at,stats_version FROM slates WHERE id=?").bind(slateId).first(),
    db.prepare("SELECT id,locked_at,submitted_at FROM lineups WHERE league_id=? AND slate_id=? AND user_id=?").bind(leagueId,slateId,user.id).first(),
  ]);
  if(!league||!slate||league.current_season!==slate.season||!['upcoming','live'].includes(slate.status)) return fail("slate_locked",409,cors(request,env));
  if(slate.status==="upcoming"&&epoch(slate.lock_at)<=Date.now()&&!(await lockSlate(db,slate))) return fail("slate_schedule_unverified",409,cors(request,env));
  const slateNow=await db.prepare("SELECT id,season,status,lock_at,stats_version FROM slates WHERE id=?").bind(slateId).first();
  if(!slateNow||slateNow.status==="final") return fail("slate_locked",409,cors(request,env));
  const unstarted=await db.prepare("SELECT COUNT(*) AS n FROM games WHERE slate_id=? AND julianday(kickoff)>julianday('now') AND status='upcoming'").bind(slateId).first();
  if(!Number(unstarted?.n)) return fail("no_unstarted_games_remain",409,cors(request,env));
  const distribution=await db.prepare("SELECT finalized_at FROM weekly_point_distributions WHERE league_id=? AND slate_id=?").bind(leagueId,slateId).first();
  if(distribution?.finalized_at) return fail("contest_final",409,cors(request,env));
  const all=await db.prepare(`SELECT w.player_id,w.salary,w.game_id,p.position,p.team_id,p.name,sp.available_for_game,g.kickoff,g.status game_status,g.home_team,g.away_team
    FROM weekly_player_salaries w JOIN nfl_players p ON p.id=w.player_id JOIN games g ON g.id=w.game_id AND g.slate_id=w.slate_id
    LEFT JOIN slate_players sp ON sp.slate_id=w.slate_id AND sp.player_id=w.player_id WHERE w.slate_id=?`).bind(slateId).all();
  const byId=new Map((all.results||[]).map(row=>[row.player_id,row]));
  const oldPicks=existing?await db.prepare(`SELECT lp.slot,lp.player_id,g.kickoff,g.status game_status FROM lineup_players lp JOIN weekly_player_salaries w ON w.slate_id=? AND w.player_id=lp.player_id JOIN games g ON g.id=w.game_id WHERE lp.lineup_id=?`).bind(slateId,existing.id).all():{results:[]};
  const oldBySlot=new Map((oldPicks.results||[]).map(row=>[Number(row.slot),row]));
  const validation=validateLineupPicks(picks,byId,oldBySlot,Date.now());
  if(validation.error) return fail(validation.error,validation.error.includes("locked")||validation.error.includes("started")?409:400,cors(request,env));
  const salary=validation.salary;
  // Recheck just before the atomic D1 batch. Batches serialize mutations and roll back on any statement error.
  const fresh=await db.prepare("SELECT p.id,g.kickoff,g.status AS game_status FROM weekly_player_salaries w JOIN nfl_players p ON p.id=w.player_id JOIN games g ON g.id=w.game_id WHERE w.slate_id=? AND w.player_id IN (?,?,?,?,?,?,?,?,?)").bind(slateId,...picks).all();
  if((fresh.results||[]).length!==9) return fail("lineup_changed_during_validation",409,cors(request,env));
  for(const row of fresh.results) {
    const slot=picks.indexOf(row.id)+1;
    if(slot<1) continue;
    if((epoch(row.kickoff)<=Date.now()||row.game_status!=="upcoming")&&oldBySlot.get(slot)?.player_id!==row.id) return fail("player_game_started",409,cors(request,env));
  }
  const freshRemaining=await db.prepare("SELECT COUNT(*) AS n FROM games WHERE slate_id=? AND julianday(kickoff)>julianday('now') AND status='upcoming'").bind(slateId).first();
  if(!Number(freshRemaining?.n)) return fail("no_unstarted_games_remain",409,cors(request,env));
  const isLate=epoch(slateNow.lock_at)<=Date.now();
  const lineupId=existing?.id||newId();
  const guardId=newId();
  const proposed=picks.map((id,index)=>({id,slot:index+1,salary:byId.get(id).salary}));
  const statements=[
    db.prepare(`WITH state AS (
        SELECT s.id, s.lock_at, l.id AS league_id, m.user_id, lu.id AS lineup_id, lu.submitted_at
        FROM slates s JOIN leagues l ON l.current_season=s.season JOIN league_members m ON m.league_id=l.id
        LEFT JOIN lineups lu ON lu.league_id=l.id AND lu.slate_id=s.id AND lu.user_id=m.user_id
        WHERE s.id=? AND l.id=? AND m.user_id=? AND s.status IN ('upcoming','live')
      )
      INSERT INTO podium_lineup_write_guards(id,allowed)
      SELECT ?, EXISTS(
        SELECT 1 FROM state s WHERE s.lineup_id IS ? AND s.submitted_at IS ?
        AND (julianday(s.lock_at)<=julianday('now'))=?
        AND EXISTS(SELECT 1 FROM games g WHERE g.slate_id=s.id AND g.status='upcoming' AND julianday(g.kickoff)>julianday('now'))
        AND NOT EXISTS(SELECT 1 FROM weekly_point_distributions d WHERE d.league_id=s.league_id AND d.slate_id=s.id AND d.finalized_at IS NOT NULL)
        AND 9=(SELECT COUNT(*) FROM json_each(?) j
          JOIN weekly_player_salaries w ON w.slate_id=s.id AND w.player_id=json_extract(j.value,'$.id')
          JOIN games g ON g.id=w.game_id AND g.slate_id=s.id
          LEFT JOIN slate_players sp ON sp.slate_id=s.id AND sp.player_id=w.player_id
          LEFT JOIN lineup_players lp ON lp.lineup_id=s.lineup_id AND lp.slot=json_extract(j.value,'$.slot')
          LEFT JOIN weekly_player_salaries prev ON prev.slate_id=s.id AND prev.player_id=lp.player_id
          LEFT JOIN games old_game ON old_game.id=prev.game_id
          WHERE w.salary=json_extract(j.value,'$.salary')
            AND (COALESCE(sp.available_for_game,1)=1 OR
              (lp.player_id=w.player_id AND (g.status<>'upcoming' OR julianday(g.kickoff)<=julianday('now'))))
            AND (lp.player_id=w.player_id OR (
              g.status='upcoming' AND julianday(g.kickoff)>julianday('now')
              AND (lp.player_id IS NULL OR (old_game.status='upcoming' AND julianday(old_game.kickoff)>julianday('now')))
            ))
        )
      )`).bind(slateId,leagueId,user.id,guardId,existing?.id??null,existing?.submitted_at??null,Number(isLate),JSON.stringify(proposed)),
    db.prepare(`INSERT INTO lineups(id,league_id,slate_id,user_id,submitted_at,locked_at) VALUES(?,?,?,?,?,?)
      ON CONFLICT(league_id,slate_id,user_id) DO UPDATE SET submitted_at=excluded.submitted_at,locked_at=COALESCE(lineups.locked_at,excluded.locked_at)`)
      .bind(lineupId,leagueId,slateId,user.id,new Date().toISOString(),isLate?new Date().toISOString():null),
    db.prepare("DELETE FROM lineup_players WHERE lineup_id=?").bind(lineupId),
  ];
  for(let i=0;i<picks.length;i++) statements.push(db.prepare("INSERT INTO lineup_players(lineup_id,slot,player_id,salary_snapshot) VALUES(?,?,?,?)").bind(lineupId,i+1,picks[i],Number(byId.get(picks[i]).salary)));
  if(isLate) {
    statements.push(db.prepare(`INSERT OR IGNORE INTO weekly_point_distributions(league_id,slate_id,participant_count,scoring_percentage,maximum_scoring_positions,scoring_positions,tie_policy)
      SELECT id,?,0,scoring_percentage,maximum_scoring_positions,0,tie_policy FROM leagues WHERE id=?`).bind(slateId,leagueId));
    statements.push(db.prepare("INSERT OR IGNORE INTO weekly_participants(league_id,slate_id,user_id,lineup_id) VALUES(?,?,?,?)").bind(leagueId,slateId,user.id,lineupId));
    statements.push(db.prepare("UPDATE slates SET stats_version=stats_version+1 WHERE id=?").bind(slateId));
    statements.push(db.prepare(`UPDATE weekly_point_distributions SET participant_count=(SELECT COUNT(*) FROM weekly_participants WHERE league_id=? AND slate_id=?),
      scoring_positions=MIN(maximum_scoring_positions,(SELECT MIN(COUNT(*),MAX(3,ROUND(COUNT(*)*scoring_percentage))) FROM weekly_participants WHERE league_id=? AND slate_id=?))
      WHERE league_id=? AND slate_id=? AND finalized_at IS NULL`).bind(leagueId,slateId,leagueId,slateId,leagueId,slateId));
  }
  statements.push(db.prepare("INSERT INTO scoring_audit(league_id,slate_id,actor_id,action,detail) VALUES(?,?,?,?,?)").bind(leagueId,slateId,user.id,"lineup_submitted",JSON.stringify({lineup_id:lineupId,player_ids:picks,salary})));
  statements.push(db.prepare("DELETE FROM podium_lineup_write_guards WHERE id=?").bind(guardId));
  try {
    await db.batch(statements);
  } catch (error) {
    if (String(error?.message).includes("podium_lineup_write_allowed")) return fail("lineup_changed_during_validation",409,cors(request,env));
    throw error;
  }
  return json({ id:lineupId,salary,playerIds:picks },201,cors(request,env));
}

async function proxyFootball(request,env) {
  const url=new URL(request.url), path=url.pathname;
  if(request.method!="GET") return fail("method_not_allowed",405,cors(request,env));
  const valid=/^\/v1\/football\/(?:games(?:\/[A-Za-z0-9._~-]+(?:\/(?:plays|player-stats|team-stats))?)?|changes|ids\/resolve)$/.test(path);
  if(!valid) return fail("not_found",404,cors(request,env));
  if(!env.NFL_DATA_API_URL||!env.NFL_DATA_API_KEY) return fail("nfl_service_unavailable",503,cors(request,env));
  const upstream=new URL(path.replace(/^\/v1\/football/,"/v1"),env.NFL_DATA_API_URL);
  upstream.search=url.search;
  const response=await fetch(upstream,{headers:{authorization:`Bearer ${env.NFL_DATA_API_KEY}`,accept:"application/json"},signal:AbortSignal.timeout(8_000)});
  const text=await response.text();
  if(!response.ok) return fail(response.status===404?"nfl_data_not_found":"nfl_service_error",response.status===404?404:502,cors(request,env));
  return new Response(text,{status:200,headers:{...JSON_HEADERS,...cors(request,env)}});
}

async function route(request,env,user) {
  const url=new URL(request.url), path=url.pathname, h=cors(request,env), db=env.PODIUM_DB;
  await ensureProfile(db,user);
  if(path.startsWith("/v1/football/")) return proxyFootball(request,env);
  if(path==="/v1/me"&&request.method==="GET") {
    const profile=await db.prepare("SELECT id,display_name,avatar_url,updated_at FROM profiles WHERE id=?").bind(user.id).first();
    return json({user:{id:user.id,email:user.email||null},profile},200,h);
  }
  if(path==="/v1/leagues"&&request.method==="GET") {
    const rows=await db.prepare(`SELECT l.id,l.name,l.commissioner_id,l.current_season,l.scoring_percentage,l.maximum_scoring_positions,l.tie_policy,l.created_at,m.role
      FROM league_members m JOIN leagues l ON l.id=m.league_id WHERE m.user_id=? ORDER BY l.created_at DESC`).bind(user.id).all();
    return json({data:rows.results||[]},200,h);
  }
  if(path==="/v1/leagues"&&request.method==="POST") {
    const input=await bodyJson(request); const name=String(input.name||"").trim();
    if(name.length<2||name.length>60) return fail("invalid_league_name",400,h);
    const rules=await db.prepare("SELECT id FROM fantasy_scoring_rules ORDER BY version DESC LIMIT 1").first();
    if(!rules) return fail("scoring_rules_not_migrated",503,h);
    const leagueId=newId(), code=inviteCode();
    const statements=[
      db.prepare("INSERT INTO leagues(id,name,commissioner_id,current_season,scoring_percentage,maximum_scoring_positions,tie_policy) VALUES(?,?,?,?,?,?,?)").bind(leagueId,name,user.id,new Date().getUTCFullYear(),0.6,10,"earliest_submission"),
      db.prepare("INSERT INTO league_members(league_id,user_id,role) VALUES(?,?,?)").bind(leagueId,user.id,"commissioner"),
      db.prepare("INSERT INTO league_invites(league_id,code,expires_at) VALUES(?,?,?)").bind(leagueId,code,new Date(Date.now()+30*86400000).toISOString()),
    ];
    await db.batch(statements);
    return json({id:leagueId,name,inviteCode:code},201,h);
  }
  if(path==="/v1/leagues/join"&&request.method==="POST") {
    const input=await bodyJson(request); const code=String(input.code||"").trim();
    const invite=await db.prepare("SELECT i.league_id,i.expires_at,l.current_season FROM league_invites i JOIN leagues l ON l.id=i.league_id WHERE i.code=?").bind(code).first();
    if(!invite||epoch(invite.expires_at)<=Date.now()) return fail("invite_invalid_or_expired",404,h);
    await db.prepare("INSERT OR IGNORE INTO league_members(league_id,user_id,role) VALUES(?,?, 'member')").bind(invite.league_id,user.id).run();
    return json({leagueId:invite.league_id},200,h);
  }
  const leaguePath=path.match(/^\/v1\/leagues\/([^/]+)(?:\/(.*))?$/);
  if(!leaguePath) return fail("not_found",404,h);
  const leagueId=decodeURIComponent(leaguePath[1]), action=leaguePath[2]||"";
  const access=await member(db,leagueId,user.id);
  if(!access) return fail("forbidden",403,h);
  if(!action&&request.method==="GET") {
    const [league,members]=await Promise.all([
      db.prepare("SELECT id,name,commissioner_id,current_season,scoring_percentage,maximum_scoring_positions,tie_policy,created_at FROM leagues WHERE id=?").bind(leagueId).first(),
      db.prepare("SELECT m.user_id,m.role,m.joined_at,p.display_name FROM league_members m JOIN profiles p ON p.id=m.user_id WHERE m.league_id=? ORDER BY m.joined_at").bind(leagueId).all(),
    ]);
    return json({league,members:members.results||[]},200,h);
  }
  if(action==="invite"&&request.method==="POST") {
    if(access.role!=="commissioner") return fail("commissioner_required",403,h);
    const code=inviteCode(), expires=new Date(Date.now()+30*86400000).toISOString();
    await db.prepare("INSERT INTO league_invites(league_id,code,expires_at) VALUES(?,?,?) ON CONFLICT(league_id) DO UPDATE SET code=excluded.code,expires_at=excluded.expires_at").bind(leagueId,code,expires).run();
    return json({code,expiresAt:expires},201,h);
  }
  if(action.startsWith("members/")&&request.method==="DELETE") {
    if(access.role!=="commissioner") return fail("commissioner_required",403,h);
    const target=decodeURIComponent(action.slice("members/".length));
    if(target===user.id) return fail("commissioner_cannot_remove_self",409,h);
    await db.prepare("DELETE FROM league_members WHERE league_id=? AND user_id=? AND role<>'commissioner'").bind(leagueId,target).run();
    return json({removed:target},200,h);
  }
  if(action==="standings"&&request.method==="GET") {
    const season=Number(url.searchParams.get("season")||new Date().getUTCFullYear());
    const rows=await db.prepare("SELECT * FROM season_standings WHERE league_id=? AND season=? ORDER BY league_points DESC,total_fantasy_points DESC,user_id").bind(leagueId,season).all();
    return json({data:rows.results||[]},200,h);
  }
  if(action==="contest"&&request.method==="GET") {
    const slateId=url.searchParams.get("slate"); if(!slateId) return fail("slate_required",400,h);
    const contest=await getContest(db,leagueId,slateId,user.id);
    return contest?json(contest,200,h):fail("contest_not_found",404,h);
  }
  if(action==="lineups"&&request.method==="POST") return submitLineup(request,env,user,leagueId);
  return fail("not_found",404,h);
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url), h=cors(request,env);
    if(request.method==="OPTIONS") return new Response(null,{status:204,headers:h});
    if(url.pathname==="/health"&&request.method==="GET") {
      try {
        const migration=await env.PODIUM_DB.prepare("SELECT version,applied_at FROM podium_schema_migrations ORDER BY version DESC LIMIT 1").first();
        const tables=await env.PODIUM_DB.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'_cf_KV'").first();
        return json({service:"podium-api",ok:true,auth:env.PODIUM_AUTH_URL?"cloudflare":"supabase",database:"connected",schema:migration?.version||null,tableCount:tables?.n||0},200,h);
      } catch { return fail("database_unavailable",503,h); }
    }
    try {
      let user;
      if (env.PODIUM_AUTH_URL) {
        if (!env.PODIUM_AUTH_SECRET) return fail("authentication_unavailable",503,h);
        const origin = new URL(env.PODIUM_AUTH_URL).origin;
        if (request.method !== "GET" && request.headers.get("origin") !== origin) {
          return fail("forbidden",403,h);
        }
        const auth = createPodiumAuth(env.PODIUM_DB, {
          baseURL: origin,
          secret: env.PODIUM_AUTH_SECRET,
        });
        if (url.pathname.startsWith("/api/podium-auth/")) return await handlePodiumAuth(request,auth);
        const session = await auth.api.getSession({ headers: request.headers });
        user = session?.user;
      } else {
        user = await authenticate(request,env);
      }
      if(!user) return fail("unauthorized",401,h);
      return await route(request,env,user);
    } catch (e) {
      const status=e?.message==="payload_too_large"?413:400;
      if(status===413) return fail("payload_too_large",status,h);
      return fail("request_failed",500,h);
    }
  },
  async scheduled(_event,env,ctx) { ctx.waitUntil(lockDueSlates(env.PODIUM_DB)); },
};

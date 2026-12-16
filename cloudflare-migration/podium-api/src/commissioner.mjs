import { sprintRules } from "./championship-sprint.mjs";
import { persistRanking, refreshSprintFinals } from "./live-scoring.mjs";

export async function manageLeague(request,db,user,league) {
  const reply=(value,status=200)=>Response.json(value,{status,headers:{"Cache-Control":"no-store"}});
  if(request.method!=="POST") return reply({error:"Method not allowed."},405);
  if(user.id!==league.commissioner_id) return reply({error:"Commissioner permission required."},403);
  const input=await request.json();
  if(input.leagueId!==league.id) return reply({error:"League not found."},404);
  if(input.action==="invite") {
    const code=crypto.randomUUID().replaceAll("-","").toUpperCase();
    const expires=new Date(Date.now()+30*86400000).toISOString();
    await db.prepare(`INSERT INTO league_invites (league_id,code,expires_at) VALUES (?,?,?)
      ON CONFLICT(league_id) DO UPDATE SET code=excluded.code,expires_at=excluded.expires_at`)
      .bind(league.id,code,expires).run();
    return reply({code});
  }
  if(input.action!=="adjust"&&input.action!=="recalculate") return reply({error:"Unknown commissioner action."},400);
  const slate=input.slateId;
  if(typeof slate!=="string") return reply({error:"Choose a slate."},400);
  const dist=await db.prepare(`SELECT d.finalized_at,d.participant_count,s.season,s.week FROM weekly_point_distributions d
    JOIN slates s ON s.id=d.slate_id WHERE d.league_id=? AND d.slate_id=? AND s.status IN ('live','final')`)
    .bind(league.id,slate).first();
  if(!dist) return reply({error:"No contest results for this week."},404);
  const commands=[];
  const sprint=sprintRules(dist);
  if(input.action==="adjust") {
    if(!dist.finalized_at) return reply({error:"Only finalized weeks can be corrected."},409);
    const reason=typeof input.reason==="string"?input.reason.trim():"";
    if(typeof input.memberId!=="string"||!Number.isFinite(input.delta)||Math.abs(input.delta)>1000||
      reason.length<10||reason.length>500) return reply({error:"Choose a member and enter a valid adjustment and reason."},400);
    const participant=await db.prepare("SELECT 1 FROM weekly_participants WHERE league_id=? AND slate_id=? AND user_id=?")
      .bind(league.id,slate,input.memberId).first();
    if(!participant) return reply({error:"Member did not participate in this contest."},404);
    commands.push(db.prepare(`INSERT INTO scoring_audit(league_id,slate_id,actor_id,action,detail)
      SELECT ?,?,?,'score_adjusted',json_object('member',?,'delta',?,'reason',?,'previous',(
        SELECT json_object('delta',delta,'reason',reason,'actor',actor_id,'updated_at',updated_at)
        FROM score_adjustments WHERE league_id=? AND slate_id=? AND user_id=?))`)
      .bind(league.id,slate,user.id,input.memberId,input.delta,reason,league.id,slate,input.memberId));
    commands.push(db.prepare(`INSERT INTO score_adjustments (league_id,slate_id,user_id,delta,reason,actor_id)
      VALUES (?,?,?,?,?,?) ON CONFLICT(league_id,slate_id,user_id) DO UPDATE SET
        delta=excluded.delta,reason=excluded.reason,actor_id=excluded.actor_id,updated_at=CURRENT_TIMESTAMP`)
      .bind(league.id,slate,input.memberId,input.delta,reason,user.id));
  }
  if (sprint) {
    try {
      if (input.action==="recalculate" && dist.finalized_at && !await refreshSprintFinals(db,slate)) {
        return reply({error:"Final NFL stats are temporarily unavailable. Try again shortly."},503);
      }
      const override=input.action==="adjust"?{user_id:input.memberId,delta:input.delta}:undefined;
      const results=await persistRanking(db,league.id,slate,Boolean(dist.finalized_at),{
        rules:sprint,actorId:user.id,override,before:commands,
      });
      return reply(results?.map(({id,score,rank,points,tied})=>({id,score,rank,points,tied}))??[]);
    } catch (error) {
      if (String(error?.message).includes("podium_lineup_write_allowed")) {
        return reply({error:"Scores changed while recalculating. Try again."},409);
      }
      throw error;
    }
  }
  commands.push(db.prepare("UPDATE slates SET stats_version=stats_version+1 WHERE id=?").bind(slate));
  commands.push(db.prepare("DELETE FROM weekly_results WHERE league_id=? AND slate_id=?").bind(league.id,slate));
  commands.push(db.prepare(`INSERT INTO weekly_results(league_id,slate_id,user_id,fantasy_score,finish,league_points,tied,provisional)
    WITH scored AS (
      SELECT p.league_id,p.slate_id,p.user_id,l.submitted_at,d.tie_policy,d.scoring_positions,d.finalized_at,
        ROUND(COALESCE(SUM(pg.fantasy_points),0)+COALESCE(adj.delta,0),2) AS score
      FROM weekly_participants p JOIN lineups l ON l.id=p.lineup_id
      JOIN weekly_point_distributions d ON d.league_id=p.league_id AND d.slate_id=p.slate_id
      LEFT JOIN lineup_players lp ON lp.lineup_id=l.id
      LEFT JOIN weekly_player_salaries w ON w.slate_id=p.slate_id AND w.player_id=lp.player_id
      LEFT JOIN player_game_stats pg ON pg.game_id=w.game_id AND pg.player_id=lp.player_id
      LEFT JOIN score_adjustments adj ON adj.league_id=p.league_id AND adj.slate_id=p.slate_id AND adj.user_id=p.user_id
      WHERE p.league_id=? AND p.slate_id=? GROUP BY p.user_id
    ), ranked AS (
      SELECT *, ROW_NUMBER() OVER (ORDER BY score DESC,
        CASE WHEN tie_policy='earliest_submission' THEN julianday(submitted_at) END,user_id) AS rank,
        COUNT(*) OVER (PARTITION BY score) AS ties FROM scored
    )
    SELECT league_id,slate_id,user_id,score,rank,MAX(0,scoring_positions-rank+1),ties>1,finalized_at IS NULL FROM ranked`)
    .bind(league.id,slate));
  commands.push(db.prepare(`UPDATE weekly_point_distributions SET revision=revision+1,
    stats_version=(SELECT stats_version FROM slates WHERE id=?) WHERE league_id=? AND slate_id=?`)
    .bind(slate,league.id,slate));
  commands.push(db.prepare(`INSERT INTO scoring_audit(league_id,slate_id,actor_id,action,revision,detail)
    SELECT league_id,slate_id,?,'results_updated',revision,json_object('source','commissioner','stats_version',stats_version)
    FROM weekly_point_distributions WHERE league_id=? AND slate_id=?`).bind(user.id,league.id,slate));
  await db.batch(commands);
  const rows=await db.prepare(`SELECT user_id AS id,fantasy_score AS score,finish AS rank,league_points AS points,tied
    FROM weekly_results WHERE league_id=? AND slate_id=? ORDER BY finish`).bind(league.id,slate).all();
  return reply(rows.results.map(row=>({...row,tied:Boolean(row.tied)})));
}

export async function joinLegends(request,db,user,leagueId) {
  const input=await request.json();
  if(input.action!=="join"||typeof input.code!=="string"||!/^[a-z0-9]{8,64}$/i.test(input.code.trim()))
    return Response.json({error:"Enter a valid Legends invite code."},{status:400});
  const code=input.code.trim().toUpperCase();
  const result=await db.prepare(`INSERT INTO league_members(league_id,user_id,role)
    SELECT league_id,?,'member' FROM league_invites WHERE league_id=? AND upper(code)=?
    AND julianday(expires_at)>julianday('now') AND EXISTS(SELECT 1 FROM profiles WHERE id=?)
    ON CONFLICT(league_id,user_id) DO UPDATE SET role=league_members.role RETURNING league_id`)
    .bind(user.id,leagueId,code,user.id).first();
  return result?Response.json({id:result.league_id}):Response.json({error:"Invite code is invalid or expired."},{status:404});
}

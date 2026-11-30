import { DEFAULT_RULES, fantasyScore, leaguePointEngine } from "../../../lib/domain/scoring.ts";
import { EspnProvider } from "../../../lib/providers/espn-provider.ts";
import { lockSlate } from "./index.mjs";

const all = async (statement) => (await statement.all()).results;

export function scoringEntries(picks, adjustments, distribution) {
  const entries = new Map();
  for (const row of picks) {
    const entry = entries.get(row.user_id) ?? { id: row.user_id, submitted: row.submitted_at, score: 0 };
    entry.score += Number(row.fantasy_points ?? 0);
    entries.set(row.user_id, entry);
  }
  const deltaByUser = new Map(adjustments.map((row) => [row.user_id, Number(row.delta)]));
  const ordered = [...entries.values()].map(({ id, submitted, score }) => ({
    id, submitted, score: Math.round((score + (deltaByUser.get(id) ?? 0)) * 100) / 100,
  })).sort((a, b) => b.score - a.score ||
    (distribution.tie_policy === "earliest_submission" ? Date.parse(a.submitted) - Date.parse(b.submitted) : 0) ||
    a.id.localeCompare(b.id));
  return leaguePointEngine(distribution.participant_count, Number(distribution.scoring_percentage), distribution.maximum_scoring_positions, ordered);
}

export function providerFor(db, scheduledGames) {
  async function mappings(sql, ids) {
    if (!ids.length) return new Map();
    const records = await all(db.prepare(sql).bind(JSON.stringify(ids)));
    return new Map(records.map((row) => [row.external_id, row.internal_id]));
  }
  return new EspnProvider({
    async resolveGames(ids) {
      const wanted = new Set(ids);
      return scheduledGames.filter((row) => wanted.has(row.id) && row.provider === "espn" && row.provider_id)
        .map((row) => ({ gameId: row.id, externalId: row.provider_id, kickoff: row.kickoff,
          homeTeamId: row.home_team, awayTeamId: row.away_team, status: row.status }));
    },
    resolveTeamIds: (ids) => mappings("SELECT external_id,team_id AS internal_id FROM provider_teams WHERE provider_id='espn' AND external_id IN (SELECT value FROM json_each(?))", ids),
    resolvePlayerIds: (ids) => mappings("SELECT provider_id AS external_id,id AS internal_id FROM nfl_players WHERE provider='espn' AND position<>'DST' AND provider_id IN (SELECT value FROM json_each(?))", ids),
    resolveDstPlayerIds: (ids) => mappings("SELECT pt.external_id,p.id AS internal_id FROM provider_teams pt JOIN nfl_players p ON p.team_id=pt.team_id AND p.position='DST' WHERE pt.provider_id='espn' AND pt.external_id IN (SELECT value FROM json_each(?))", ids),
    async recordFetch(record) {
      if (record.parseStatus !== "parsed") console.warn("podium_espn_fetch_failed", record.resourceType, record.parseStatus, record.httpStatus);
    },
  });
}

async function ingest(db, slate, scheduledGames) {
  const provider = providerFor(db, scheduledGames);
  const prior = new Map(scheduledGames.map((game) => [game.id, game]));
  const { games, players, failedGameIds } = await provider.statisticsForSync(scheduledGames.map((game) => game.id));
  const oldStats = await all(db.prepare("SELECT p.* FROM player_game_stats p JOIN games g ON p.game_id=g.id WHERE g.slate_id=?").bind(slate.id));
  const before = new Map(oldStats.map((row) => [row.game_id + ":" + row.player_id, row]));
  const roster = await all(db.prepare("SELECT w.game_id,w.player_id,p.position FROM weekly_player_salaries w JOIN nfl_players p ON p.id=w.player_id WHERE w.slate_id=?").bind(slate.id));
  const eligible = new Map(roster.map((row) => [row.game_id + ":" + row.player_id, row.position]));
  const rule = await db.prepare("SELECT rules FROM fantasy_scoring_rules WHERE id=?").bind(slate.scoring_rules_id).first();
  if (!rule) throw new Error("Missing scoring rules");
  const rules = { ...DEFAULT_RULES, ...JSON.parse(rule.rules) };
  const updates = [];
  for (const g of games) {
    const previous = prior.get(g.id);
    if (previous.status !== g.status || previous.home_score !== g.homeScore || previous.away_score !== g.awayScore || (previous.clock ?? "") !== (g.clock ?? "")) {
      updates.push(db.prepare("UPDATE games SET status=?,home_score=?,away_score=?,clock=? WHERE id=? AND slate_id=?").bind(g.status,g.homeScore,g.awayScore,g.clock??null,g.id,slate.id));
    }
  }
  const newStats = [];
  const events = [];
  for (const row of players) {
    const key = row.gameId + ":" + row.playerId;
    const position = eligible.get(key);
    if (!position) continue;
    const old = before.get(key);
    const previous = old ? JSON.parse(old.stats) : {};
    const stats = { ...previous, ...row.stats };
    const points = fantasyScore(stats, position === "DST", rules);
    if (old && Object.keys(stats).every((field) => stats[field] === previous[field]) && points === old.fantasy_points) continue;
    newStats.push({g:row.gameId,p:row.playerId,s:stats,f:points,t:row.updatedAt});
    const delta = Math.round((points - (old?.fantasy_points ?? 0)) * 100)/100;
    if(delta) events.push({p:row.playerId,d:delta,b:previous,a:stats,t:row.updatedAt});
  }
  if (newStats.length) {
    updates.push(db.prepare(`INSERT INTO player_game_stats (game_id,player_id,stats,fantasy_points,provider_updated_at)
      SELECT json_extract(value,'$.g'),json_extract(value,'$.p'),json_extract(value,'$.s'),json_extract(value,'$.f'),json_extract(value,'$.t') FROM json_each(?) WHERE 1
      ON CONFLICT(game_id,player_id) DO UPDATE SET stats=excluded.stats,fantasy_points=excluded.fantasy_points,provider_updated_at=excluded.provider_updated_at`).bind(JSON.stringify(newStats)));
  }
  if (events.length) updates.push(db.prepare(`INSERT INTO live_events (slate_id,player_id,delta,stats_before,stats_after,created_at)
    SELECT ?,json_extract(value,'$.p'),json_extract(value,'$.d'),json_extract(value,'$.b'),json_extract(value,'$.a'),json_extract(value,'$.t') FROM json_each(?)`).bind(slate.id,JSON.stringify(events)));
  if (updates.length) {
    updates.push(db.prepare("UPDATE slates SET stats_version=stats_version+1,last_synced_at=? WHERE id=?").bind(new Date().toISOString(),slate.id));
    await db.batch(updates);
  }
  const observed = new Map(games.map((game) => [game.id,game.status]));
  return failedGameIds.length===0 && scheduledGames.every((game) => (observed.get(game.id) ?? game.status)==="final");
}

async function persistRanking(db, leagueId, slateId, final) {
  const [slate, distribution, picks, adjustments] = (await db.batch([
    db.prepare("SELECT stats_version FROM slates WHERE id=?").bind(slateId),
    db.prepare("SELECT * FROM weekly_point_distributions WHERE league_id=? AND slate_id=?").bind(leagueId,slateId),
    db.prepare(`SELECT p.user_id,l.submitted_at,pg.fantasy_points
      FROM weekly_participants p JOIN lineups l ON l.id=p.lineup_id
      JOIN lineup_players lp ON lp.lineup_id=l.id LEFT JOIN weekly_player_salaries w ON w.slate_id=p.slate_id AND w.player_id=lp.player_id
      LEFT JOIN player_game_stats pg ON pg.game_id=w.game_id AND pg.player_id=lp.player_id
      WHERE p.league_id=? AND p.slate_id=?`).bind(leagueId,slateId),
    db.prepare("SELECT user_id,delta FROM score_adjustments WHERE league_id=? AND slate_id=?").bind(leagueId,slateId),
  ])).map((result) => result.results);
  const dist = distribution[0];
  if (!dist || dist.finalized_at || (dist.stats_version === slate[0]?.stats_version && !final)) return;
  const version = slate[0].stats_version;
  const results = scoringEntries(picks, adjustments, dist);
  const now = new Date().toISOString();
  const guardId = crypto.randomUUID();
  const commands = [
    db.prepare(`INSERT INTO podium_lineup_write_guards (id,allowed) SELECT ?, EXISTS(
      SELECT 1 FROM slates s JOIN weekly_point_distributions d ON d.slate_id=s.id
      WHERE s.id=? AND d.league_id=? AND s.stats_version=? AND d.finalized_at IS NULL AND d.revision=?
      AND (?=0 OR NOT EXISTS(SELECT 1 FROM games g WHERE g.slate_id=s.id AND g.status<>'final'))
    )`).bind(guardId,slateId,leagueId,version,dist.revision,Number(final)),
    db.prepare("DELETE FROM weekly_results WHERE league_id=? AND slate_id=?").bind(leagueId,slateId),
    db.prepare(`INSERT INTO weekly_results(league_id,slate_id,user_id,fantasy_score,finish,league_points,tied,provisional)
      SELECT ?,?,json_extract(value,'$.id'),json_extract(value,'$.score'),json_extract(value,'$.rank'),json_extract(value,'$.points'),json_extract(value,'$.tied'),? FROM json_each(?)`).bind(leagueId,slateId,Number(!final),JSON.stringify(results)),
    db.prepare("UPDATE weekly_point_distributions SET stats_version=?,revision=revision+1,finalized_at=? WHERE league_id=? AND slate_id=?").bind(version,final?now:null,leagueId,slateId),
    db.prepare("INSERT INTO scoring_audit(league_id,slate_id,action,revision,detail) VALUES(?,?,?,?,?)").bind(leagueId,slateId,final?"results_finalized":"results_updated",dist.revision+1,JSON.stringify({version,results})),
    db.prepare("DELETE FROM podium_lineup_write_guards WHERE id=?").bind(guardId),
  ];
  if (final) commands.push(db.prepare("UPDATE slates SET status='final' WHERE id=?").bind(slateId));
  await db.batch(commands);
}

export async function syncLegends(db, leagueId) {
  const slates = await all(db.prepare(`SELECT s.* FROM slates s JOIN leagues l ON l.current_season=s.season
    WHERE l.id=? AND s.status IN ('upcoming','live') AND julianday(s.lock_at)<=julianday('now') ORDER BY s.lock_at LIMIT 2`).bind(leagueId));
  for (const slate of slates) {
    if (slate.status === "upcoming" && !await lockSlate(db,slate)) continue;
    const leaseUntil = new Date(Date.now()+300_000).toISOString();
    const claim = await db.prepare("UPDATE slates SET lease_until=? WHERE id=? AND status='live' AND (lease_until IS NULL OR julianday(lease_until)<=julianday('now'))").bind(leaseUntil,slate.id).run();
    if (!claim.meta.changes) continue;
    try {
      const games = await all(db.prepare("SELECT * FROM games WHERE slate_id=?").bind(slate.id));
      if (!games.length) continue;
      const final = await ingest(db,slate,games);
      await persistRanking(db,leagueId,slate.id,final);
    } finally {
      await db.prepare("UPDATE slates SET lease_until=NULL WHERE id=? AND lease_until=?").bind(slate.id,leaseUntil).run();
    }
  }
}

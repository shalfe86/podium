import { normalizeEspnAvailability, resolveAvailability } from "../../../lib/domain/availability.ts";

const base = "https://site.api.espn.com/apis/site/v2/sports/football/nfl";
const all = async (statement) => (await statement.all()).results;

async function readEspn(path) {
  const response = await fetch(base + path, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`ESPN availability request failed (${response.status})`);
  return response.json();
}

async function teamRoster(id) {
  const path = "/teams/" + encodeURIComponent(id);
  try {
    return await readEspn(path + "/roster");
  } catch (error) {
    if (!String(error).includes("(404)")) throw error;
    return (await readEspn(path + "?enable=roster")).team;
  }
}

export async function refreshLegendsAvailability(db, leagueId) {
  const slate = await db.prepare(`SELECT s.id,s.season,s.week
    FROM slates s JOIN leagues l ON l.current_season=s.season
    WHERE l.id=? AND s.status IN ('live','upcoming')
      AND EXISTS (SELECT 1 FROM weekly_player_salaries w WHERE w.slate_id=s.id)
    ORDER BY CASE WHEN s.status='live' THEN 0 ELSE 1 END, s.week LIMIT 1`).bind(leagueId).first();
  if (!slate) return;

  const players = await all(db.prepare(`SELECT p.id,p.team_id,p.position,p.provider_id AS athlete_id,
    (SELECT external_id FROM provider_teams WHERE provider_id='espn' AND team_id=p.team_id
      ORDER BY external_id LIMIT 1) AS espn_team_id
    FROM weekly_player_salaries w JOIN nfl_players p ON p.id=w.player_id WHERE w.slate_id=?`).bind(slate.id));
  const teams = new Set(players.filter((p) => p.position !== "DST").map((p) => p.espn_team_id));
  if (teams.has(null)) throw new Error("Missing ESPN team mapping");

  const report = await readEspn("/injuries");
  if (report.season?.year !== slate.season || report.season?.type !== 2 || !Array.isArray(report.injuries))
    throw new Error("ESPN injury report is not for this regular season");
  const injuries = new Map();
  for (const team of report.injuries) {
    if (!team.id || !Array.isArray(team.injuries)) throw new Error("Invalid ESPN team injury report");
    for (const injury of team.injuries) {
      const link = injury.athlete?.links?.find((item) => item.rel?.includes("playercard"));
      const id = injury.athlete?.id ?? link?.href?.match(/\/player\/_\/id\/(\d+)(?:\/|$)/)?.[1];
      if (!id) throw new Error("Missing ESPN injury athlete ID");
      const key = team.id + ":" + id;
      const previous = injuries.get(key);
      if (!previous || Date.parse(injury.date) > Date.parse(previous.date)) injuries.set(key, injury);
    }
  }
  const athletes = new Map();
  const teamIds = [...teams];
  for (let start = 0; start < teamIds.length; start += 6) {
    await Promise.all(teamIds.slice(start, start + 6).map(async (teamId) => {
      const roster = await teamRoster(teamId);
      if (!Array.isArray(roster?.athletes) || !roster.athletes.length)
        throw new Error("Invalid ESPN roster for team " + teamId);
      for (const group of roster.athletes) {
        for (const athlete of group.items ?? [group]) {
          if (athlete.id) athletes.set(teamId + ":" + athlete.id, athlete);
        }
      }
    }));
  }

  const rows = players.map((player) => {
    const key = player.espn_team_id + ":" + player.athlete_id;
    const athlete = athletes.get(key);
    const injury = injuries.get(key);
    const rosterRaw = athlete?.status?.name ?? athlete?.status?.type ?? null;
    const injuryRaw = injury?.status ?? injury?.type?.description ?? null;
    const label = resolveAvailability(null, injuryRaw).label;
    const rosterState = normalizeEspnAvailability(athlete?.status?.type ?? rosterRaw ?? undefined);
    const injuryState = normalizeEspnAvailability(injuryRaw ?? undefined);
    const designation = ["OUT","INACTIVE","DOUBTFUL","QUESTIONABLE","DAY-TO-DAY"].includes(label);
    const state = player.position === "DST" ? { status: "active", available: true }
      : designation ? injuryState
      : !rosterState.available ? rosterState
      : !injuryState.available ? injuryState
      : athlete ? { status: "active", available: true } : { status: "unknown", available: true };
    return { id: player.id, team: player.team_id, status: state.status,
      injury: label === "ACTIVE" ? null : injuryRaw, available: Number(state.available),
      updated: injury?.date && Number.isFinite(Date.parse(injury.date)) ? new Date(injury.date).toISOString() : null,
      metadata: { source: "espn", cloudflare_refresh: true, roster_status: rosterRaw,
        practice_squad: resolveAvailability(rosterRaw).practiceSquad, injury_detail: injury?.details ?? null } };
  });
  const now = new Date().toISOString();
  const statements = [];
  for (let start = 0; start < rows.length; start += 60) {
    statements.push(db.prepare(`INSERT INTO player_availability_snapshots (
      player_id,team_id,season,week,status,injury_status,available_for_game,provider_id,
      provider_updated_at,captured_at,metadata)
      SELECT json_extract(value,'$.id'),json_extract(value,'$.team'),?,?,json_extract(value,'$.status'),
        json_extract(value,'$.injury'),json_extract(value,'$.available'),'espn',
        json_extract(value,'$.updated'),?,json_extract(value,'$.metadata') FROM json_each(?)`)
      .bind(slate.season,slate.week,now,JSON.stringify(rows.slice(start,start+60))));
  }
  if (statements.length) await db.batch(statements);
}

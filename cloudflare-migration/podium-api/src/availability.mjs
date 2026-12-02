import { canonicalTeamId } from "../../../lib/domain/salary.ts";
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

export async function readSlateAvailability(season, players, teamMappings) {
  const mapping = new Map(teamMappings.map((team) => [canonicalTeamId(team.team_id), team.external_id]));
  const teams = new Set(players.filter((p) => p.position !== "DST").map((p) => mapping.get(canonicalTeamId(p.team_id))));
  if (teams.has(undefined)) throw new Error("Missing ESPN team mapping");

  const report = await readEspn("/injuries");
  if (report.season?.year !== season || report.season?.type !== 2 || !Array.isArray(report.injuries))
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

  const capturedAt = new Date().toISOString();
  return players.map((player) => {
    const key = mapping.get(canonicalTeamId(player.team_id)) + ":" + player.provider_id;
    const athlete = athletes.get(key);
    const injury = injuries.get(key);
    const rosterRaw = athlete?.status?.name ?? athlete?.status?.type ?? null;
    const injuryRaw = injury?.status ?? injury?.type?.description ?? null;
    const rosterLabel = resolveAvailability(rosterRaw).label;
    const rosterState = normalizeEspnAvailability(athlete?.status?.type ?? rosterRaw ?? undefined);
    const injuryState = normalizeEspnAvailability(injuryRaw ?? undefined);
    const onRoster = Boolean(athlete && athlete.position?.abbreviation === player.position);
    const state = player.position === "DST" ? { status: "active", available: true }
      : !rosterState.available ? rosterState
      : !injuryState.available ? injuryState
      : !onRoster ? { status: "inactive", available: false }
      : injuryState.status !== "unknown" ? injuryState
      : rosterLabel === "DAY-TO-DAY" ? { status: "questionable", available: true }
      : { status: "active", available: true };
    return {
      player_id: player.id, team_id: player.team_id, status: state.status,
      injury_status: injuryRaw, available_for_game: state.available, captured_at: capturedAt,
      provider_updated_at: injury?.date && Number.isFinite(Date.parse(injury.date))
        ? new Date(injury.date).toISOString() : null,
      metadata: { source: "espn", cloudflare_refresh: true, roster_verified: true,
        on_roster: onRoster, roster_status: rosterRaw, practice_squad: rosterLabel === "PRACTICE SQUAD" },
    };
  });
}

export function availabilityStatements(db, slate, rows) {
  const statements = [];
  for (let start = 0; start < rows.length; start += 60) {
    statements.push(db.prepare(`INSERT INTO player_availability_snapshots (
      player_id,team_id,season,week,status,injury_status,available_for_game,provider_id,
      provider_updated_at,captured_at,metadata)
      SELECT json_extract(value,'$.player_id'),json_extract(value,'$.team_id'),?,?,json_extract(value,'$.status'),
        json_extract(value,'$.injury_status'),json_extract(value,'$.available_for_game'),'espn',
        json_extract(value,'$.provider_updated_at'),json_extract(value,'$.captured_at'),json_extract(value,'$.metadata') FROM json_each(?) WHERE EXISTS(SELECT 1 FROM slates WHERE id=?)`)
      .bind(slate.season,slate.week,JSON.stringify(rows.slice(start,start+60)),slate.id));
  }
  return statements;
}

export async function refreshLegendsAvailability(db, leagueId) {
  const slates = await all(db.prepare(`SELECT s.id,s.season,s.week
    FROM slates s JOIN leagues l ON l.current_season=s.season
    WHERE l.id=? AND s.status IN ('live','upcoming')
      AND EXISTS (SELECT 1 FROM games g WHERE g.slate_id=s.id AND g.status='upcoming'
        AND julianday(g.kickoff)>julianday('now'))`).bind(leagueId));
  for (const slate of slates) {
    const players = await all(db.prepare(`SELECT p.id,p.team_id,p.position,p.provider_id
      FROM weekly_player_salaries w JOIN nfl_players p ON p.id=w.player_id
      JOIN games g ON g.id=w.game_id AND g.slate_id=w.slate_id
      WHERE w.slate_id=? AND g.status='upcoming' AND julianday(g.kickoff)>julianday('now')`).bind(slate.id));
    if (!players.length) continue;
    const teams = await all(db.prepare("SELECT external_id,team_id FROM provider_teams WHERE provider_id='espn'"));
    const observations = await readSlateAvailability(slate.season, players, teams);
    const updates = availabilityStatements(db, slate, observations);
    for (let start = 0; start < observations.length; start += 60) {
      updates.push(db.prepare(`UPDATE slate_players AS sp
        SET availability_status=json_extract(observation.value,'$.status'),
          available_for_game=json_extract(observation.value,'$.available_for_game'),
          catalog_snapshot_at=json_extract(observation.value,'$.captured_at')
        FROM json_each(?) AS observation
        WHERE sp.slate_id=? AND sp.player_id=json_extract(observation.value,'$.player_id')
          AND julianday(sp.catalog_snapshot_at)<=julianday(json_extract(observation.value,'$.captured_at'))
          AND EXISTS (SELECT 1 FROM games g WHERE g.id=sp.game_id AND g.slate_id=sp.slate_id
            AND g.status='upcoming' AND julianday(g.kickoff)>julianday('now'))`)
        .bind(JSON.stringify(observations.slice(start, start + 60)), slate.id));
    }
    await db.batch(updates);
  }
}

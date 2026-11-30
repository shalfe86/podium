export async function ingestCompletedGames(db, leagueId, providerFor, fantasyScore) {
  const games = (await db.prepare(`SELECT s.*, COALESCE(
      CASE WHEN s.provider='espn' THEN s.provider_id END,
      (SELECT external_id FROM provider_schedule_games WHERE provider_id='espn'
        AND schedule_game_id=s.id ORDER BY external_id LIMIT 1)) AS event_id
    FROM nfl_schedule_games s JOIN leagues l ON l.current_season=s.season
    WHERE l.id=? AND s.season_type='regular'
      AND julianday(s.kickoff) BETWEEN julianday('now','-8 days') AND julianday('now','-3 hours')
      AND NOT EXISTS (SELECT 1 FROM historical_team_game_stats h WHERE h.schedule_game_id=s.id
        GROUP BY h.schedule_game_id HAVING count(*)=2)
    ORDER BY CASE WHEN s.status='final' THEN 0 ELSE 1 END,julianday(s.kickoff),s.id LIMIT 3`)
    .bind(leagueId).all()).results;
  const mapped = games.filter(g => /^\d{1,20}$/.test(g.event_id ?? ""))
    .map(g => ({...g,provider:"espn",provider_id:g.event_id}));
  if (!mapped.length) return;
  const provider = providerFor(db,mapped);
  const response = await provider.statisticsForSync(mapped.map(g => g.id),{includeFinal:true,skipScoreboard:true});
  const players = new Map((await db.prepare(`SELECT id,position,team_id FROM nfl_players
    WHERE id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify([...new Set(response.players.map(p=>p.playerId))])).all())
    .results.map(p => [p.id,p]));
  const source = JSON.stringify({source:"espn_game_summary",parser_version:"espn-live-v1"});
  for (const game of mapped) {
    if (!response.games.some(g => g.id===game.id && g.status==="final")) continue;
    const rows = response.players.filter(p=>p.gameId===game.id).flatMap(update=>{
      const p=players.get(update.playerId);
      if (!p || (p.team_id!==game.home_team && p.team_id!==game.away_team)) return [];
      const dst=p.position==="DST";
      return [{id:p.id,team:p.team_id,opponent:p.team_id===game.home_team?game.away_team:game.home_team,
        stats:update.stats,points:fantasyScore(update.stats,dst),observed:update.updatedAt,dst}];
    });
    const defenses=rows.filter(p=>p.dst);
    const offense=rows.filter(p=>!p.dst);
    if (new Set(defenses.map(p=>p.team)).size!==2 || new Set(offense.map(p=>p.team)).size!==2) continue;
    const commands=[];
    for (const [table,key,list] of [["historical_player_game_stats","player_id",offense],["historical_team_game_stats","team_id",defenses]]) {
      const player=key==="player_id";
      for(let start=0;start<list.length;start+=65) {
        commands.push(db.prepare(`INSERT INTO ${table}(schedule_game_id,${player?"player_id,":""}team_id,
          opponent_team_id,season,week,stats,fantasy_points,provider_id,provider_updated_at,source_row)
          SELECT ?,${player?"json_extract(value,'$.id'),":""}json_extract(value,'$.team'),
            json_extract(value,'$.opponent'),?,?,json_extract(value,'$.stats'),json_extract(value,'$.points'),
            'espn',json_extract(value,'$.observed'),? FROM json_each(?) WHERE 1
          ON CONFLICT(schedule_game_id,${key}) DO UPDATE SET stats=excluded.stats,
            fantasy_points=excluded.fantasy_points,provider_updated_at=excluded.provider_updated_at,source_row=excluded.source_row`)
          .bind(game.id,game.season,game.week,source,JSON.stringify(list.slice(start,start+65))));
      }
    }
    commands.push(db.prepare("UPDATE nfl_schedule_games SET status='final',last_synced_at=? WHERE id=?")
      .bind(new Date().toISOString(),game.id));
    await db.batch(commands);
  }
}

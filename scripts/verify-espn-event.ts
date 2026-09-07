import { createClient } from '@supabase/supabase-js';
import { fantasyScore } from '../lib/domain/scoring';
import type { Position } from '../lib/domain/types';
import {
  parseEspnScoreboard,
  parseEspnSummary,
} from '../lib/providers/espn-parser';
import { preparePlayerChanges } from '../lib/server/live-state';

const eventId = process.argv[2];
if (!eventId || !/^\d+$/.test(eventId))
  throw new Error(
    'Pass an ESPN event ID, for example: pnpm verify:espn 401772830',
  );

const base = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/';
async function get(path: string) {
  const response = await fetch(new URL(path, base), {
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
    headers: { Accept: 'application/json' },
  });
  if (!response.ok)
    throw new Error(`ESPN verification request failed (${response.status})`);
  return response.json() as Promise<unknown>;
}

const summaryPayload = await get(`summary?event=${eventId}`);
const summary = parseEspnSummary(summaryPayload);
const date = summary.game.kickoff.slice(0, 10).replaceAll('-', '');
const scoreboard = parseEspnScoreboard(
  await get(`scoreboard?dates=${date}&limit=100`),
);
if (!scoreboard.some((game) => game.externalId === eventId))
  throw new Error('Completed event was not found on its ESPN scoreboard date');

const report: Record<string, unknown> = {
  mode: 'read-only',
  eventId,
  status: summary.game.status,
  playerStatRecords: summary.players.length,
  defenseStatRecords: summary.defenses.length,
  sampleScores: summary.players.slice(0, 5).map((player) => ({
    espnPlayerId: player.externalPlayerId,
    name: player.name,
    podiumFantasyPoints: fantasyScore(player.stats),
  })),
};

const supabaseUrl =
  process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (supabaseUrl && serviceKey) {
  const db = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const providerGame = await db
    .from('provider_games')
    .select('game_id')
    .eq('provider_id', 'espn')
    .eq('external_id', eventId)
    .maybeSingle();
  if (providerGame.error) throw providerGame.error;
  if (providerGame.data) {
    const game = await db
      .from('games')
      .select('id,slate_id,home_team,away_team')
      .eq('id', providerGame.data.game_id)
      .single();
    if (game.error) throw game.error;
    const externalIds = [
      ...summary.players.map((player) => player.externalPlayerId),
      ...summary.defenses.map(
        (defense) => `team:${defense.externalTeamId}:dst`,
      ),
    ];
    const mappings = await db
      .from('provider_players')
      .select('external_id,player_id')
      .eq('provider_id', 'espn')
      .in('external_id', externalIds);
    if (mappings.error) throw mappings.error;
    const ids = new Map(
      (mappings.data ?? []).map((row) => [row.external_id, row.player_id]),
    );
    const incoming = [
      ...summary.players.flatMap((player) => {
        const playerId = ids.get(player.externalPlayerId);
        return playerId
          ? [
              {
                gameId: game.data.id,
                playerId,
                stats: player.stats,
                updatedAt: new Date().toISOString(),
              },
            ]
          : [];
      }),
      ...summary.defenses.flatMap((defense) => {
        const playerId = ids.get(`team:${defense.externalTeamId}:dst`);
        return playerId
          ? [
              {
                gameId: game.data.id,
                playerId,
                stats: defense.stats,
                updatedAt: new Date().toISOString(),
              },
            ]
          : [];
      }),
    ];
    const playerIds = incoming.map((row) => row.playerId);
    const [players, current] = await Promise.all([
      db.from('nfl_players').select('id,position').in('id', playerIds),
      db
        .from('player_game_stats')
        .select('game_id,player_id,stats,fantasy_points')
        .eq('game_id', game.data.id)
        .in('player_id', playerIds),
    ]);
    if (players.error) throw players.error;
    if (current.error) throw current.error;
    const changes = preparePlayerChanges(
      incoming,
      current.data ?? [],
      new Map(
        (players.data ?? []).map((player) => [
          player.id,
          player.position as Position,
        ]),
      ),
    );
    const lineups = changes.length
      ? await db
          .from('lineup_players')
          .select('lineups!inner(league_id,slate_id)')
          .in(
            'player_id',
            changes.map((change) => change.playerId),
          )
          .eq('lineups.slate_id', game.data.slate_id)
      : { data: [], error: null };
    if (lineups.error) throw lineups.error;
    report.databaseMapping = {
      podiumGameId: game.data.id,
      slateId: game.data.slate_id,
      teams: `${game.data.away_team} at ${game.data.home_team}`,
      mappedPlayerRecords: incoming.length,
      currentRows: current.data?.length ?? 0,
      changedRows: changes.length,
      affectedLineups: lineups.data?.length ?? 0,
    };
  } else {
    report.databaseMapping =
      'No Podium game mapping exists for this ESPN event';
  }
}

console.log(JSON.stringify(report, null, 2));

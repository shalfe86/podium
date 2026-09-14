import 'server-only';
import { createHash } from 'node:crypto';
import { adminClient } from '../supabase/server';
import type {
  EspnFetchRecord,
  EspnGameMapping,
  EspnProviderStore,
} from './espn-provider';

type DatabaseClient = ReturnType<typeof adminClient>;

function throwIf(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

function liveGameStatus(status: string): EspnGameMapping['status'] {
  return status === 'live' || status === 'halftime' || status === 'final'
    ? status
    : 'upcoming';
}

export function createEspnStore(
  db: DatabaseClient = adminClient(),
): EspnProviderStore {
  return {
    async resolveGames(gameIds) {
      if (!gameIds.length) return [];
      const { data: games, error } = await db
        .from('games')
        .select('id,provider,provider_id,kickoff,home_team,away_team,status')
        .in('id', gameIds);
      throwIf(error);
      const unresolved = (games ?? []).filter(
        (game) => game.provider !== 'espn' || !game.provider_id,
      );
      const fallback = new Map<string, string>();
      if (unresolved.length) {
        const { data, error: mappingError } = await db
          .from('provider_games')
          .select('game_id,external_id')
          .eq('provider_id', 'espn')
          .in(
            'game_id',
            unresolved.map((game) => game.id),
          );
        throwIf(mappingError);
        for (const row of data ?? [])
          fallback.set(row.game_id, row.external_id);
      }
      return (games ?? []).flatMap((game): EspnGameMapping[] => {
        const externalId =
          game.provider === 'espn' && game.provider_id
            ? game.provider_id
            : fallback.get(game.id);
        return externalId
          ? [
              {
                gameId: game.id,
                externalId,
                kickoff: game.kickoff,
                homeTeamId: game.home_team,
                awayTeamId: game.away_team,
                status: game.status,
              },
            ]
          : [];
      });
    },

    async resolvePlayerIds(externalIds) {
      if (!externalIds.length) return new Map();
      const { data, error } = await db
        .from('provider_players')
        .select('external_id,player_id')
        .eq('provider_id', 'espn')
        .in('external_id', externalIds);
      throwIf(error);
      return new Map(
        (data ?? []).map((row) => [row.external_id, row.player_id]),
      );
    },

    async resolveTeamIds(externalIds) {
      if (!externalIds.length) return new Map();
      const { data, error } = await db
        .from('provider_teams')
        .select('external_id,team_id')
        .eq('provider_id', 'espn')
        .in('external_id', externalIds);
      throwIf(error);
      return new Map((data ?? []).map((row) => [row.external_id, row.team_id]));
    },

    async resolveDstPlayerIds(externalTeamIds) {
      if (!externalTeamIds.length) return new Map();
      const externalIds = externalTeamIds.map((id) => `team:${id}:dst`);
      const { data, error } = await db
        .from('provider_players')
        .select('external_id,player_id')
        .eq('provider_id', 'espn')
        .in('external_id', externalIds);
      throwIf(error);
      return new Map(
        (data ?? []).map((row) => [
          row.external_id.replace(/^team:|:dst$/g, ''),
          row.player_id,
        ]),
      );
    },

    async recordFetch(record: EspnFetchRecord) {
      const serialized =
        record.payload === null ? '' : JSON.stringify(record.payload);
      const payloadHash = createHash('sha256')
        .update(
          serialized || `${record.httpStatus}:${record.errorMessage ?? ''}`,
        )
        .digest('hex');
      const { error } = await db.from('provider_fetches').upsert(
        {
          provider_id: 'espn',
          resource_type: record.resourceType,
          external_id: record.externalId,
          fetched_at: record.fetchedAt,
          http_status: record.httpStatus,
          payload_hash: payloadHash,
          raw_payload: record.payload,
          parse_status: record.parseStatus,
          error_message: record.errorMessage ?? null,
          parser_version: record.parserVersion,
        },
        { onConflict: 'provider_id,resource_type,external_id,payload_hash' },
      );
      throwIf(error);
    },
  };
}

export function createEspnHistoricalStore(
  db: DatabaseClient = adminClient(),
): EspnProviderStore {
  const store = createEspnStore(db);
  return {
    ...store,
    async resolveGames(scheduleGameIds) {
      if (!scheduleGameIds.length) return [];
      const { data: games, error } = await db
        .from('nfl_schedule_games')
        .select('id,provider,provider_id,kickoff,home_team,away_team,status')
        .in('id', scheduleGameIds);
      throwIf(error);
      const unresolved = (games ?? []).filter(
        (game) => game.provider !== 'espn' || !game.provider_id,
      );
      const fallback = new Map<string, string>();
      if (unresolved.length) {
        const { data, error: mappingError } = await db
          .from('provider_schedule_games')
          .select('schedule_game_id,external_id')
          .eq('provider_id', 'espn')
          .in(
            'schedule_game_id',
            unresolved.map((game) => game.id),
          );
        throwIf(mappingError);
        for (const row of data ?? [])
          fallback.set(row.schedule_game_id, row.external_id);
      }
      return (games ?? []).flatMap((game): EspnGameMapping[] => {
        const externalId =
          game.provider === 'espn' && game.provider_id
            ? game.provider_id
            : fallback.get(game.id);
        return externalId
          ? [
              {
                gameId: game.id,
                externalId,
                kickoff: game.kickoff,
                homeTeamId: game.home_team,
                awayTeamId: game.away_team,
                status: liveGameStatus(game.status),
              },
            ]
          : [];
      });
    },
  };
}

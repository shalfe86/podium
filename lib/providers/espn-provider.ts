import type { Game, Stats } from '../domain/types';
import type { LiveSportsDataProvider, PlayerStatsUpdate } from './sports-data';
import {
  ESPN_PARSER_VERSION,
  parseEspnScoreboard,
  parseEspnSummary,
  type EspnGameState,
  type EspnGameSummary,
} from './espn-parser';

export interface EspnGameMapping {
  gameId: string;
  externalId: string;
  kickoff: string;
  homeTeamId: string;
  awayTeamId: string;
  status: Game['status'];
}

export interface EspnFetchRecord {
  resourceType: 'scoreboard' | 'game_summary';
  externalId: string;
  fetchedAt: string;
  httpStatus: number | null;
  payload: unknown;
  parseStatus: 'parsed' | 'partial' | 'rejected' | 'failed';
  errorMessage?: string;
  parserVersion: string;
}

export interface EspnProviderStore {
  resolveGames(gameIds: string[]): Promise<EspnGameMapping[]>;
  resolvePlayerIds(externalIds: string[]): Promise<Map<string, string>>;
  resolveTeamIds(externalIds: string[]): Promise<Map<string, string>>;
  resolveDstPlayerIds(externalTeamIds: string[]): Promise<Map<string, string>>;
  recordFetch(record: EspnFetchRecord): Promise<void>;
}

type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

interface FetchedSummary {
  parsed: EspnGameSummary;
  fetchedAt: string;
  mapping: EspnGameMapping;
}

const ESPN_BASE = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/';

function easternDate(kickoff: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(kickoff));
  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value;
  return `${value('year')}${value('month')}${value('day')}`;
}

function sameTeams(
  mapping: EspnGameMapping,
  game: EspnGameState,
  teams: Map<string, string>,
) {
  return (
    teams.get(game.home.externalId) === mapping.homeTeamId &&
    teams.get(game.away.externalId) === mapping.awayTeamId
  );
}

function normalizeGame(mapping: EspnGameMapping, game: EspnGameState): Game {
  return {
    id: mapping.gameId,
    home: mapping.homeTeamId,
    away: mapping.awayTeamId,
    kickoff: mapping.kickoff,
    status: game.status,
    homeScore: game.home.score,
    awayScore: game.away.score,
    clock: game.clock,
  };
}

export class EspnProvider implements LiveSportsDataProvider {
  constructor(
    private store: EspnProviderStore,
    private request: FetchLike = (input, init) => fetch(input, init),
    private baseUrl = ESPN_BASE,
  ) {}

  private async save(record: EspnFetchRecord) {
    try {
      await this.store.recordFetch(record);
    } catch {
      console.warn('espn_fetch_audit_failed');
    }
  }

  private async getJson(
    path: string,
    resourceType: EspnFetchRecord['resourceType'],
    externalId: string,
  ) {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const fetchedAt = new Date().toISOString();
      let response: Response;
      try {
        response = await this.request(new URL(path, this.baseUrl).href, {
          signal: AbortSignal.timeout(10_000),
          headers: { Accept: 'application/json' },
        });
      } catch (error) {
        lastError = error;
        if (attempt < 2) continue;
        await this.save({
          resourceType,
          externalId,
          fetchedAt,
          httpStatus: null,
          payload: null,
          parseStatus: 'failed',
          errorMessage: 'ESPN request failed',
          parserVersion: ESPN_PARSER_VERSION,
        });
        throw error;
      }
      let payload: unknown = null;
      try {
        payload = JSON.parse(await response.text());
      } catch (error) {
        await this.save({
          resourceType,
          externalId,
          fetchedAt,
          httpStatus: response.status,
          payload: null,
          parseStatus: 'rejected',
          errorMessage: 'ESPN returned malformed JSON',
          parserVersion: ESPN_PARSER_VERSION,
        });
        throw new Error('ESPN returned malformed JSON', { cause: error });
      }
      if (!response.ok) {
        lastError = new Error(
          `ESPN ${resourceType} failed (${response.status})`,
        );
        if (attempt < 2 && (response.status === 429 || response.status >= 500))
          continue;
        await this.save({
          resourceType,
          externalId,
          fetchedAt,
          httpStatus: response.status,
          payload,
          parseStatus: 'failed',
          errorMessage: (lastError as Error).message,
          parserVersion: ESPN_PARSER_VERSION,
        });
        throw lastError;
      }
      return { payload, fetchedAt, httpStatus: response.status };
    }
    throw lastError instanceof Error
      ? lastError
      : new Error('ESPN request failed');
  }

  private async scoreboard(date: string) {
    const fetched = await this.getJson(
      date === easternDate(new Date().toISOString())
        ? 'scoreboard?limit=100'
        : `scoreboard?dates=${date}&limit=100`,
      'scoreboard',
      date,
    );
    try {
      const parsed = parseEspnScoreboard(fetched.payload);
      await this.save({
        resourceType: 'scoreboard',
        externalId: date,
        fetchedAt: fetched.fetchedAt,
        httpStatus: fetched.httpStatus,
        payload: fetched.payload,
        parseStatus: 'parsed',
        parserVersion: ESPN_PARSER_VERSION,
      });
      return parsed;
    } catch (error) {
      await this.save({
        resourceType: 'scoreboard',
        externalId: date,
        fetchedAt: fetched.fetchedAt,
        httpStatus: fetched.httpStatus,
        payload: fetched.payload,
        parseStatus: 'rejected',
        errorMessage: 'Invalid ESPN scoreboard',
        parserVersion: ESPN_PARSER_VERSION,
      });
      throw error;
    }
  }

  private async summary(mapping: EspnGameMapping): Promise<FetchedSummary> {
    const fetched = await this.getJson(
      `summary?event=${encodeURIComponent(mapping.externalId)}&enable=plays,boxscore`,
      'game_summary',
      mapping.externalId,
    );
    try {
      const parsed = parseEspnSummary(fetched.payload);
      if (parsed.game.externalId !== mapping.externalId)
        throw new Error(
          'ESPN summary event ID does not match the requested game',
        );
      if (parsed.game.status === 'final') {
        const teamsWithStats = new Set(
          parsed.players
            .filter((player) => Object.keys(player.stats).length)
            .map((player) => player.externalTeamId),
        );
        if (
          !teamsWithStats.has(parsed.game.home.externalId) ||
          !teamsWithStats.has(parsed.game.away.externalId)
        )
          throw new Error('ESPN final summary is missing a team boxscore');
      }
      await this.save({
        resourceType: 'game_summary',
        externalId: mapping.externalId,
        fetchedAt: fetched.fetchedAt,
        httpStatus: fetched.httpStatus,
        payload: fetched.payload,
        parseStatus: 'parsed',
        parserVersion: ESPN_PARSER_VERSION,
      });
      return { parsed, fetchedAt: fetched.fetchedAt, mapping };
    } catch (error) {
      await this.save({
        resourceType: 'game_summary',
        externalId: mapping.externalId,
        fetchedAt: fetched.fetchedAt,
        httpStatus: fetched.httpStatus,
        payload: fetched.payload,
        parseStatus: 'rejected',
        errorMessage: 'Invalid ESPN summary',
        parserVersion: ESPN_PARSER_VERSION,
      });
      throw error;
    }
  }

  async statistics(gameIds: string[]) {
    const { games, players } = await this.statisticsForSync(gameIds);
    return { games, players };
  }

  // Only the operator sync path opts into fetching stored final games. Keep
  // statistics()'s public contract and normal final-game exclusion unchanged.
  async statisticsForSync(
    gameIds: string[],
    options: { includeFinal: boolean; skipScoreboard?: boolean } = { includeFinal: false },
  ) {
    if (!gameIds.length) return { games: [], players: [] };
    const mappings = await this.store.resolveGames(gameIds);
    if (mappings.length !== new Set(gameIds).size)
      throw new Error('One or more Podium games have no ESPN event mapping');
    const duplicateEvents = new Set<string>();
    for (const mapping of mappings) {
      if (duplicateEvents.has(mapping.externalId))
        throw new Error(`Duplicate ESPN event mapping ${mapping.externalId}`);
      duplicateEvents.add(mapping.externalId);
    }
    const activeMappings = mappings.filter(
      (mapping) => options.includeFinal || mapping.status !== 'final',
    );
    if (!activeMappings.length) return { games: [], players: [] };

    const dates = [
      ...new Set(activeMappings.map((mapping) => easternDate(mapping.kickoff))),
    ];
    const scoreboards = options.skipScoreboard ? [] : await Promise.all(
      dates.map((date) => this.scoreboard(date)),
    );
    const scoreboard = new Map(
      scoreboards.flat().map((game) => [game.externalId, game]),
    );
    const externalTeamIds = new Set<string>();
    for (const game of scoreboard.values()) {
      externalTeamIds.add(game.home.externalId);
      externalTeamIds.add(game.away.externalId);
    }
    const teamIds = await this.store.resolveTeamIds([...externalTeamIds]);
    const games: Game[] = [];
    const summaries: FetchedSummary[] = [];
    const failedGameIds: string[] = [];

    for (const mapping of activeMappings) {
      const state = scoreboard.get(mapping.externalId);
      if (state && !sameTeams(mapping, state, teamIds))
        throw new Error(
          `ESPN team mapping mismatch for event ${mapping.externalId}`,
        );
      if (
        mapping.status !== 'final' &&
        (state?.status === 'upcoming' || state?.status === 'halftime')
      ) {
        games.push(normalizeGame(mapping, state));
        continue;
      }
      try {
        const summary = await this.summary(mapping);
        const summaryTeams = await this.store.resolveTeamIds([
          summary.parsed.game.home.externalId,
          summary.parsed.game.away.externalId,
        ]);
        if (!sameTeams(mapping, summary.parsed.game, summaryTeams))
          throw new Error(
            `ESPN summary team mismatch for event ${mapping.externalId}`,
          );
        if (
          mapping.status === 'final' &&
          summary.parsed.game.status !== 'final'
        )
          throw new Error('ESPN final correction requires a final summary');
        summaries.push(summary);
        games.push(normalizeGame(mapping, summary.parsed.game));
      } catch {
        failedGameIds.push(mapping.gameId);
        console.error(
          'espn_summary_failed',
          JSON.stringify({
            eventId: mapping.externalId,
            message: 'ESPN summary unavailable or invalid',
          }),
        );
        // A final state is withheld until its final boxscore is safely parsed.
        if (mapping.status !== 'final' && state && state.status !== 'final')
          games.push(normalizeGame(mapping, state));
      }
    }

    const externalPlayers = [
      ...new Set(
        summaries.flatMap(({ parsed }) =>
          parsed.players.map((p) => p.externalPlayerId),
        ),
      ),
    ];
    const summaryTeamIds = [
      ...new Set(
        summaries.flatMap(({ parsed }) =>
          parsed.defenses.map((d) => d.externalTeamId),
        ),
      ),
    ];
    const [playerIds, dstPlayerIds] = await Promise.all([
      this.store.resolvePlayerIds(externalPlayers),
      this.store.resolveDstPlayerIds(summaryTeamIds),
    ]);
    const players: PlayerStatsUpdate[] = [];
    for (const { parsed, fetchedAt, mapping } of summaries) {
      for (const player of parsed.players) {
        const playerId = playerIds.get(player.externalPlayerId);
        if (!playerId || !Object.keys(player.stats).length) continue;
        players.push({
          gameId: mapping.gameId,
          playerId,
          stats: player.stats,
          updatedAt: fetchedAt,
        });
      }
      for (const defense of parsed.defenses) {
        const playerId = dstPlayerIds.get(defense.externalTeamId);
        if (!playerId) continue;
        players.push({
          gameId: mapping.gameId,
          playerId,
          stats: defense.stats satisfies Stats,
          updatedAt: fetchedAt,
        });
      }
    }
    return { games, players, failedGameIds };
  }
}

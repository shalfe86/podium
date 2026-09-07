import 'server-only';
import { z } from 'zod';
import type {
  Game,
  PlayerAvailability,
  Position,
  ScheduleGame,
  Stats,
} from '../domain/types';
import { EspnProvider } from './espn-provider';
import { createEspnStore } from './espn-store';

const availabilityStatuses = [
  'active',
  'questionable',
  'doubtful',
  'out',
  'inactive',
  'injured_reserve',
  'suspended',
  'unknown',
] as const;
export interface PlayerStatsUpdate {
  gameId: string;
  playerId: string;
  stats: Stats;
  updatedAt: string;
}
export interface LiveSportsDataProvider {
  statistics(
    gameIds: string[],
  ): Promise<{ games: Game[]; players: PlayerStatsUpdate[] }>;
}
export interface SportsDataProvider extends LiveSportsDataProvider {
  schedule(season: number, week: number): Promise<ScheduleGame[]>;
  players(): Promise<ProviderPlayer[]>;
  teams(): Promise<ProviderTeam[]>;
  availability(season: number, week: number): Promise<PlayerAvailability[]>;
}
export interface ProviderTeam {
  id: string;
  name: string;
  abbreviation: string | null;
}
export interface ProviderPlayer {
  id: string;
  name: string;
  position: Position;
  teamId: string;
  jerseyNumber: number | null;
  active: boolean;
  injuryStatus: string | null;
}
const statKeys = [
  'passingYards',
  'passingTD',
  'interceptions',
  'rushingYards',
  'rushingTD',
  'receivingYards',
  'receptions',
  'receivingTD',
  'fumblesLost',
  'twoPointConversions',
  'returnTD',
  'sacks',
  'defensiveInterceptions',
  'fumbleRecoveries',
  'defensiveTD',
  'safeties',
  'blockedKicks',
  'pointsAllowed',
] as const;
const stats = z
  .object(
    Object.fromEntries(
      statKeys.map((key) => [
        key,
        (key.endsWith('Yards')
          ? z.number()
          : z.number().nonnegative()
        ).optional(),
      ]),
    ),
  )
  .strict();
const game = z.object({
  id: z.uuid(),
  home: z.string(),
  away: z.string(),
  kickoff: z.iso.datetime(),
  status: z.enum(['upcoming', 'live', 'halftime', 'final']),
  homeScore: z.number().int().nonnegative(),
  awayScore: z.number().int().nonnegative(),
  clock: z.string(),
});
const scheduleGame = z.object({
  id: z.uuid(),
  season: z.number().int(),
  week: z.number().int().min(1).max(22),
  seasonType: z.enum(['preseason', 'regular', 'postseason']),
  provider: z.string(),
  providerId: z.string().nullable(),
  kickoff: z.iso.datetime(),
  status: z.enum([
    'upcoming',
    'live',
    'halftime',
    'final',
    'postponed',
    'delayed',
    'canceled',
  ]),
  homeTeam: z.string(),
  awayTeam: z.string(),
  venue: z.string().nullable(),
  broadcastInfo: z.record(z.string(), z.unknown()),
  podiumEligible: z.boolean(),
});
// Contract adapter for a licensed feed gateway. A vendor-specific adapter can implement
// this interface without changing any application or UI code. Not an API-Sports format.
export class NormalizedHttpProvider implements SportsDataProvider {
  constructor(
    private endpoint: string,
    private key: string,
  ) {
    if (!endpoint.startsWith('https://'))
      throw new Error('Sports feed requires HTTPS');
  }
  private async get(path: string) {
    const r = await fetch(new URL(path, this.endpoint), {
      headers: { Authorization: `Bearer ${this.key}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new Error(`Sports feed failed (${r.status})`);
    return r.json();
  }
  async schedule(season: number, week: number) {
    return z
      .array(scheduleGame)
      .parse(await this.get(`/schedule?season=${season}&week=${week}`));
  }
  async teams() {
    return z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          abbreviation: z.string().nullable(),
        }),
      )
      .parse(await this.get('/teams'));
  }
  async players() {
    return z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          position: z.enum(['QB', 'RB', 'WR', 'TE', 'DST']),
          teamId: z.string(),
          jerseyNumber: z.number().int().min(0).max(99).nullable(),
          active: z.boolean(),
          injuryStatus: z.string().nullable(),
        }),
      )
      .parse(await this.get('/players'));
  }
  async availability(season: number, week: number) {
    return z
      .array(
        z.object({
          playerId: z.uuid(),
          teamId: z.string(),
          season: z.number().int(),
          week: z.number().int().min(1).max(22),
          status: z.enum(availabilityStatuses),
          injuryStatus: z.string().nullable(),
          practiceStatus: z.string().nullable(),
          availableForGame: z.boolean(),
          provider: z.string(),
          providerUpdatedAt: z.iso.datetime().nullable(),
          capturedAt: z.iso.datetime(),
        }),
      )
      .parse(await this.get(`/availability?season=${season}&week=${week}`));
  }
  async statistics(gameIds: string[]) {
    return z
      .object({
        games: z.array(game),
        players: z.array(
          z.object({
            gameId: z.uuid(),
            playerId: z.uuid(),
            stats,
            updatedAt: z.iso.datetime(),
          }),
        ),
      })
      .parse(await this.get(`/statistics?games=${gameIds.join(',')}`)) as {
      games: Game[];
      players: PlayerStatsUpdate[];
    };
  }
}
export function sportsProvider() {
  const selected = process.env.SPORTS_DATA_PROVIDER?.toLowerCase() ?? 'espn';
  if (selected === 'espn') return new EspnProvider(createEspnStore());
  if (selected === 'normalized') {
    if (!process.env.SPORTS_DATA_URL || !process.env.SPORTS_API_KEY)
      throw new Error('Normalized sports data provider is not configured');
    return new NormalizedHttpProvider(
      process.env.SPORTS_DATA_URL,
      process.env.SPORTS_API_KEY,
    );
  }
  throw new Error(`Unsupported sports data provider: ${selected}`);
}

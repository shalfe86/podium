import 'server-only';
import { z } from 'zod';
import type { Game, Player, Stats } from '../domain/types';
export interface PlayerStatsUpdate {
  gameId: string;
  playerId: string;
  stats: Stats;
  updatedAt: string;
}
export interface SportsDataProvider {
  schedule(season: number, week: number): Promise<Game[]>;
  players(): Promise<Player[]>;
  teams(): Promise<{ id: string; name: string }[]>;
  statistics(
    gameIds: string[],
  ): Promise<{ games: Game[]; players: PlayerStatsUpdate[] }>;
  injuries(): Promise<{ playerId: string; status: string }[]>;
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
      .array(game)
      .parse(await this.get(`/schedule?season=${season}&week=${week}`));
  }
  async teams() {
    return z
      .array(z.object({ id: z.string(), name: z.string() }))
      .parse(await this.get('/teams'));
  }
  async players(): Promise<Player[]> {
    throw new Error(
      'Player identity import uses the admin catalog import until a licensed provider adapter is configured',
    );
  }
  async injuries() {
    return z
      .array(z.object({ playerId: z.uuid(), status: z.string() }))
      .parse(await this.get('/injuries'));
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
  if (!process.env.SPORTS_DATA_URL || !process.env.SPORTS_API_KEY)
    throw new Error('Licensed sports data provider is not configured');
  return new NormalizedHttpProvider(
    process.env.SPORTS_DATA_URL,
    process.env.SPORTS_API_KEY,
  );
}

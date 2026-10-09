import type { GameSummary } from '../../contracts/contest';
import type {
  ContestReadScope,
  ContestStableData,
  ContestLiveState,
} from '../../contracts/contest-read-models';
import { matchesContestScope } from '../contest/compose-contest';

/** Compact public game facts; no player, lineup, play or provider payloads. */
export interface SlateScoreboard {
  context: ContestReadScope;
  games: GameSummary[];
}
export interface LiveScoreTickerGame {
  gameId: string;
  scheduleGameId: string | null;
  awayTeam: string;
  homeTeam: string;
  awayScore: number | null;
  homeScore: number | null;
  status: GameSummary['status'] | null;
  clock: string | null;
  kickoff: string;
}
export interface LiveScoreTickerModel {
  scope: ContestReadScope;
  games: LiveScoreTickerGame[];
  visible: boolean;
}

/** Once a slate has started, retain its ribbon through gaps between games. */
export function tickerVisible(games: readonly LiveScoreTickerGame[]): boolean {
  return (
    games.some(
      (game) =>
        game.status === 'live' ||
        game.status === 'halftime' ||
        game.status === 'final',
    ) && games.some((game) => game.status !== 'final')
  );
}
const score = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Selected resources may only supply the ticker when they match the active scope. */
export function toLiveScoreTicker(
  scope: ContestReadScope,
  stable: Pick<ContestStableData, 'context' | 'games'> | null,
  live: Pick<ContestLiveState, 'context' | 'games'> | null,
  activeScoreboard: SlateScoreboard | null = null,
): LiveScoreTickerModel {
  const sameScope =
    stable &&
    live &&
    matchesContestScope(stable.context, scope) &&
    matchesContestScope(live.context, scope);
  const current =
    activeScoreboard && matchesContestScope(activeScoreboard.context, scope)
      ? activeScoreboard
      : null;
  const metadata = sameScope ? stable.games : (current?.games ?? []);
  const updates = new Map(
    (sameScope ? live.games : (current?.games ?? [])).map((game) => [
      game.gameId,
      game,
    ]),
  );
  const games = metadata
    .map((game) => {
      const update = updates.get(game.gameId);
      return {
        gameId: game.gameId,
        scheduleGameId: game.scheduleGameId ?? null,
        awayTeam: game.awayTeam,
        homeTeam: game.homeTeam,
        kickoff: game.kickoff,
        status: update?.status ?? null,
        clock: update?.clock ?? null,
        awayScore:
          update?.status === 'upcoming' ? null : score(update?.awayScore),
        homeScore:
          update?.status === 'upcoming' ? null : score(update?.homeScore),
      };
    })
    .sort(
      (a, b) =>
        a.kickoff.localeCompare(b.kickoff) || a.gameId.localeCompare(b.gameId),
    );
  return { scope, games, visible: tickerVisible(games) };
}

export function tickerGameStatus(game: LiveScoreTickerGame): string {
  if (game.status === 'final') return 'FINAL';
  if (game.status === 'halftime') return 'HALFTIME';
  // Contest clocks already carry the provider's reliable period text, if present.
  if (game.status === 'live') return game.clock || 'LIVE';
  if (game.status === 'upcoming') {
    const date = new Date(game.kickoff);
    return Number.isNaN(date.getTime())
      ? 'UPCOMING'
      : `${date.toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })} ET`;
  }
  return 'Awaiting update';
}

export function tickerGameLabel(game: LiveScoreTickerGame): string {
  return `${game.awayTeam} ${game.awayScore ?? 'score unavailable'}, ${game.homeTeam} ${game.homeScore ?? 'score unavailable'}, ${game.status === 'live' ? 'Live, ' : ''}${tickerGameStatus(game)}`;
}

/** Compare accepted snapshots only; scope changes and first observations never emphasize. */
export function changedTickerScores(
  previous: LiveScoreTickerModel | null,
  next: LiveScoreTickerModel,
): Set<string> {
  const changed = new Set<string>();
  if (!previous || !matchesContestScope(previous.scope, next.scope))
    return changed;
  const before = new Map(previous.games.map((game) => [game.gameId, game]));
  for (const game of next.games) {
    const old = before.get(game.gameId);
    if (!old) continue;
    for (const side of ['awayScore', 'homeScore'] as const) {
      if (old[side] !== null && game[side] !== null && old[side] !== game[side])
        changed.add(`${game.gameId}:${side}`);
    }
  }
  return changed;
}

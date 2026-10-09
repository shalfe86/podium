import type { LeagueView } from '../leagues/league-navigation';
import type { GameSummary } from '../../contracts/contest';

export function isCanonicalId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

/** Only callers with an already-visible player may supply player context. */
export function gameCenterHref(
  game: Pick<GameSummary, 'scheduleGameId'> | null | undefined,
  playerId?: string | null,
  leagueId?: string | null,
  history?: { finished?: boolean; slateId?: string | null; view?: LeagueView },
): string | null {
  if (!isCanonicalId(game?.scheduleGameId)) return null;
  const query = new URLSearchParams();
  if (isCanonicalId(playerId)) query.set('player', playerId);
  if (isCanonicalId(leagueId)) query.set('league', leagueId);
  if (history?.view && returnViews.has(history.view))
    query.set('view', history.view);
  if (history?.finished && isCanonicalId(history.slateId)) {
    query.set('mode', 'finished');
    query.set('slate', history.slateId);
  }
  return `/games/${game.scheduleGameId.toLowerCase()}${query.size ? `?${query}` : ''}`;
}

const returnViews = new Set(['overview', 'lineup', 'live', 'members']);

export function gameCenterReturnHref(
  leagueId: unknown,
  mode?: unknown,
  slateId?: unknown,
  view?: unknown,
): string {
  if (!isCanonicalId(leagueId)) return '/leagues';
  const history =
    mode === 'finished' && isCanonicalId(slateId)
      ? `&mode=finished&slate=${slateId}`
      : '';
  const destination =
    typeof view === 'string' && returnViews.has(view) ? view : 'live';
  return `/leagues/${leagueId}?view=${destination}${destination === 'live' ? history : ''}`;
}

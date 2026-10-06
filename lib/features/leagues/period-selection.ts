import type {
  LeagueSeasonContext,
  LeagueViewContexts,
  SeasonWeek,
  SlateSelectionFacts,
} from '../../contracts/league-context';

/** Keep input order for live ties. Callers own query scope, order and limits. */
function statusPrioritizedLanding<T extends Pick<SlateSelectionFacts, 'status' | 'firstKickoff'>>(
  slates: readonly T[],
  nowMs: number,
): T | null {
  return slates.find(slate => slate.status === 'live') ??
    slates.filter(slate => slate.status === 'upcoming' &&
      new Date(slate.firstKickoff).getTime() >= nowMs)
      .sort((a, b) => new Date(a.firstKickoff).getTime() - new Date(b.firstKickoff).getTime())[0] ??
    slates.filter(slate => new Date(slate.firstKickoff).getTime() < nowMs)
      .sort((a, b) => new Date(b.firstKickoff).getTime() - new Date(a.firstKickoff).getTime())[0] ??
    null;
}

/** /api/leagues: first membership's season across the bounded dashboard list.
 * Null season currently permits candidates from all seasons.
 */
export function resolveDashboardLandingSlate<T extends SlateSelectionFacts & SeasonWeek>(
  slates: readonly T[],
  firstMembershipSeason: number | null,
  nowMs: number,
): T | null {
  return statusPrioritizedLanding(
    slates.filter(slate => firstMembershipSeason === null || slate.season === firstMembershipSeason),
    nowMs,
  );
}

/** /api/league: candidates already scoped to that league's stored season. */
export function resolveLeagueLandingSlate<T extends SlateSelectionFacts>(
  seasonSlates: readonly T[],
  nowMs: number,
): T | null {
  return statusPrioritizedLanding(seasonSlates, nowMs);
}

/** Preserve ConnectedLeague's explicit choice and all existing fallbacks.
 * This does not select a newly enterable week or replace the loaded API identity.
 */
export function resolveLeagueViewContexts(
  league: LeagueSeasonContext | null,
  slates: readonly SlateSelectionFacts[],
  chosenSlateId: string,
  landingSlateId: string | null,
): LeagueViewContexts {
  const selectedId = slates.some(slate => slate.slateId === chosenSlateId)
    ? chosenSlateId
    : landingSlateId || slates.find(slate => slate.status !== 'final')?.slateId ||
      slates[0]?.slateId || '';
  const selected = slates.find(slate => slate.slateId === selectedId);
  const playing = slates.find(slate => slate.status === 'live');
  return {
    selected: league && selectedId ? {
      leagueId: league.leagueId,
      slateId: selectedId,
      season: league.season,
      week: selected?.week ?? null,
      status: selected?.status ?? null,
      firstKickoff: selected?.firstKickoff ?? null,
    } : null,
    playing: league && playing ? {
      leagueId: league.leagueId,
      slateId: playing.slateId,
      season: league.season,
      week: playing.week,
      status: 'live',
      firstKickoff: playing.firstKickoff,
    } : null,
  };
}

/** Selected display phase only; not per-player editability or a live selector. */
export function resolveSelectedSlatePhase<T extends string>(
  selected: { status: T; firstKickoff: string } | undefined,
  now: Date,
): T | 'live' | 'upcoming' {
  return selected?.status === 'upcoming' && new Date(selected.firstKickoff) <= now
    ? 'live' : (selected?.status ?? 'upcoming');
}

/** Finalized history list preserves source records and descending week order. */
export function resolveFinalizedHistorySlates<T extends { status: string; week: number }>(
  slates: readonly T[],
): T[] {
  return slates.filter(slate => slate.status === 'final').sort((a, b) => b.week - a.week);
}

export type LeagueId = string;
export type SlateId = string;

export interface SeasonWeek {
  season: number;
  week: number;
}

export interface LeagueIdentityContext {
  leagueId: LeagueId;
}

/** Stored league season; not the calendar year or an ingestion target. */
export interface LeagueSeasonContext extends LeagueIdentityContext {
  season: number;
}

export interface ContestIdentity extends LeagueIdentityContext {
  slateId: SlateId;
}

/** Identity of the requested/loaded contest. Missing metadata stays nullable. */
export interface SelectedContestContext extends ContestIdentity {
  season: number | null;
  week: number | null;
}

/** Plain selection facts; firstKickoff is the existing slate lock_at value. */
export interface SlateSelectionFacts {
  slateId: SlateId;
  week: number;
  status: string;
  firstKickoff: string;
}

/** Local selection in the stored league season, independent of loaded payloads. */
export interface SelectedLeagueSlateContext extends SelectedContestContext {
  status: string | null;
  firstKickoff: string | null;
}

/** First status-live candidate in the supplied league list, never a past selection. */
export interface PlayingSlateContext extends ContestIdentity, SeasonWeek {
  status: 'live';
  firstKickoff: string;
}

export interface LeagueViewContexts {
  selected: SelectedLeagueSlateContext | null;
  playing: PlayingSlateContext | null;
}

/** Existing /api/leagues currentPeriod projection; dashboard-specific semantics. */
export interface DashboardDisplayPeriod {
  season: number | null;
  week: number | null;
  status: string | null;
  lockAt: string | null;
  lineupsOpen: boolean;
}

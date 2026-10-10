import type {
  ContestResponse,
  GameSummary,
  ContestResult,
} from '../../contracts/contest';
import type { ContestReadScope } from '../../contracts/contest-read-models';
import type { SelectedLeagueSlateContext } from '../../contracts/league-context';
import type { Position, Stats } from '../../domain/types';
import { ROSTER } from '../../domain/scoring';

export interface GameDayMember {
  userId: string;
  name: string;
  avatarSrc?: string | null;
  submitted?: boolean | null;
}

export interface GameDayStanding extends ContestResult {
  name: string;
  avatarSrc?: string | null;
  viewer: boolean;
}

export type GameDayPlayerRow = {
  slot: number;
  label: string;
} & (
  | { visibility: 'empty' | 'hidden' }
  | {
      visibility: 'visible';
      playerId: string;
      name: string;
      position: Position;
      team: string;
      game: GameSummary | null;
      fantasyScore: number | null;
      statistics: { label: string; value: number }[];
    }
);

/** Selected-contest presentation facts only; no draft, transport or animation state. */
export interface GameDayViewModel {
  context: SelectedLeagueSlateContext;
  phase: 'upcoming' | 'live' | 'final';
  historical: boolean;
  viewerId: string;
  viewerName: string;
  viewerResult: GameDayStanding | null;
  submitted: boolean;
  players: GameDayPlayerRow[];
  games: GameSummary[];
  leaderboard: GameDayStanding[];
  remainingStandings: GameDayStanding[];
  memberCount: number;
  members: GameDayMember[];
  distribution: ContestResponse['distribution'];
  recentActivity: {
    id: number;
    name: string;
    delta: number;
    createdAt: string;
  }[];
  allGamesFinal: boolean;
}

const statFields: Record<Position, readonly [keyof Stats, string][]> = {
  QB: [
    ['passingYards', 'Pass yds'],
    ['passingTD', 'Pass TD'],
    ['interceptions', 'INT'],
    ['rushingYards', 'Rush yds'],
  ],
  RB: [
    ['rushingYards', 'Rush yds'],
    ['rushingTD', 'Rush TD'],
    ['receptions', 'Rec'],
    ['receivingYards', 'Rec yds'],
  ],
  WR: [
    ['receptions', 'Rec'],
    ['receivingYards', 'Rec yds'],
    ['receivingTD', 'Rec TD'],
    ['targets', 'Targets'],
  ],
  TE: [
    ['receptions', 'Rec'],
    ['receivingYards', 'Rec yds'],
    ['receivingTD', 'Rec TD'],
    ['targets', 'Targets'],
  ],
  DST: [
    ['sacks', 'Sacks'],
    ['defensiveInterceptions', 'INT'],
    ['fumbleRecoveries', 'FR'],
    ['pointsAllowed', 'PA'],
  ],
};

/** Display conversion only, never fantasy-score calculation or a missing-score fallback. */
export function gameDayScore(
  value: number | string | null | undefined,
): number | null {
  if (value == null) return null;
  const score = Number(value);
  return Number.isFinite(score) ? score : null;
}

export function toGameDayViewModel(
  contest: ContestResponse,
  selected: SelectedLeagueSlateContext,
  phase: GameDayViewModel['phase'],
  viewerId: string,
  members: readonly GameDayMember[],
): GameDayViewModel | null {
  // Loaded identity must match the selected resource, including its private viewer.
  const requested: ContestReadScope = {
    leagueId: selected.leagueId,
    slateId: selected.slateId,
    userId: viewerId,
  };
  if (
    contest.context.leagueId !== requested.leagueId ||
    contest.context.slateId !== requested.slateId ||
    contest.context.userId !== requested.userId
  )
    return null;
  const avatars = new Map(members.map(member => [member.userId, member.avatarSrc]));
  const names = new Map(members.map((member) => [member.userId, member.name]));
  const pool = new Map(
    contest.players.map((player) => [player.playerId, player]),
  );
  const games = new Map(contest.games.map((game) => [game.gameId, game]));
  const scores = new Map(
    (contest.scores ?? [])
      .filter((score) => score.slateId === selected.slateId)
      .map((score) => [score.playerId, score]),
  );
  const submittedUsers = new Set((contest.lineups ?? []).filter(lineup => !!lineup.submittedAt).map(lineup => lineup.userId));
  const ownLineup = contest.lineups?.find(
    (lineup) => lineup.userId === viewerId,
  );
  const slots = new Map(
    ownLineup?.slots.map((slot) => [slot.slot, slot]) ?? [],
  );
  const players: GameDayPlayerRow[] = ROSTER.map((label, index) => {
    // Saved slots retain the existing database/API numbering (1–9).
    const slot = index + 1;
    const pick = slots.get(slot);
    // Never try pool/score/event joins for an opaque slot, even for the viewer.
    if (!pick || pick.visibility !== 'visible')
      return { slot, label, visibility: pick ? 'hidden' : 'empty' };
    const player = pool.get(pick.playerId);
    if (!player) return { slot, label, visibility: 'hidden' };
    const score = scores.get(player.playerId);
    return {
      slot,
      label,
      visibility: 'visible',
      playerId: player.playerId,
      name: player.name,
      position: player.position,
      team: player.team,
      game: games.get(player.gameId) ?? null,
      fantasyScore: gameDayScore(score?.fantasyPoints),
      statistics: statFields[player.position].flatMap(([field, statLabel]) => {
        const value = score?.stats[field];
        return typeof value === 'number' && Number.isFinite(value)
          ? [{ label: statLabel, value }]
          : [];
      }),
    };
  });
  // Keep the server's ordering, finishes, ties and point allocation unchanged.
  const standings = (contest.results ?? [])
    .filter((result) => result.slateId === selected.slateId)
    .map((result) => ({
      ...result,
      name: names.get(result.userId) ?? 'Former member',
      ...(avatars.get(result.userId) !== undefined ? { avatarSrc: avatars.get(result.userId) } : {}),
      viewer: result.userId === viewerId,
    }));
  const viewerResult = standings.find((row) => row.viewer) ?? null;
  return {
    context: { ...selected },
    phase,
    // A finalized selected slate is a past contest, independent of the playing slate.
    historical: selected.status === 'final',
    viewerId,
    viewerName: names.get(viewerId) ?? 'You',
    viewerResult,
    submitted: !!ownLineup,
    players,
    games: contest.games,
    leaderboard: standings,
    remainingStandings: [],
    memberCount: members.length,
    members: members.map(member => ({
      ...member,
      // Boolean readiness only; never derive submission from slots or scores.
      submitted: contest.lineups === null ? null : submittedUsers.has(member.userId),
    })),
    distribution: contest.distribution,
    // Public slate events only; never annotate them with opponent lineup ownership.
    recentActivity: (contest.events ?? []).slice(0, 5).flatMap((event) => {
      const player = pool.get(event.playerId);
      const delta = gameDayScore(event.delta);
      return player && delta !== null
        ? [
            {
              id: event.id,
              name: player.name,
              delta,
              createdAt: event.createdAt,
            },
          ]
        : [];
    }),
    allGamesFinal:
      contest.games.length > 0 &&
      contest.games.every((game) => game.status === 'final'),
  };
}

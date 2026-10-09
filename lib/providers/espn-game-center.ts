import type {
  GameCenterIdentity,
  GameCenterResponse,
  GameDrive,
  GameFieldPosition,
  GamePlay,
} from '../contracts/game-center';
import type { Position } from '../domain/types';
import { normalizeEspnStatus, parseEspnSummary } from './espn-parser';

export const ESPN_GAME_CENTER_PARSER_VERSION = 'espn-game-center-v1';

type Json = Record<string, unknown>;
export interface EspnGameCenterInput {
  identity: GameCenterIdentity;
  summary: unknown;
  status?: unknown;
  situation?: unknown;
  lastPlay?: unknown;
  observedAt: string;
  playerIds?: ReadonlyMap<string, string>;
  playerPositions?: ReadonlyMap<string, Position>;
}

function object(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Json)
    : {};
}
function rows(value: unknown): Json[] {
  return Array.isArray(value)
    ? value.filter(
        (row) => row && typeof row === 'object' && !Array.isArray(row),
      )
    : [];
}
function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
function number(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value.trim()))
    return null;
  return Number(value);
}
function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER) {
  const parsed = number(value);
  return parsed !== null &&
    Number.isInteger(parsed) &&
    parsed >= min &&
    parsed <= max
    ? parsed
    : null;
}
function position(value: unknown): GameFieldPosition | null {
  const yards = number(value);
  return yards !== null && yards >= 0 && yards <= 100
    ? { yardsFromHomeGoalLine: yards }
    : null;
}
function clock(value: unknown) {
  const parsed = text(value);
  return parsed && /^\d{1,2}:[0-5]\d$/.test(parsed) ? parsed : null;
}
function referenceId(value: unknown, kind: 'teams' | 'drives' | 'plays') {
  const ref = text(object(value).$ref);
  if (!ref) return null;
  try {
    const url = new URL(ref);
    if (
      url.hostname !== 'sports.core.api.espn.com' ||
      !['http:', 'https:'].includes(url.protocol) ||
      !url.pathname.includes('/sports/football/leagues/nfl/')
    )
      return null;
    return url.pathname.match(new RegExp(`/${kind}/(\\d+)$`))?.[1] ?? null;
  } catch {
    return null;
  }
}
function sameGameReference(value: unknown, identity: GameCenterIdentity) {
  const ref = text(object(value).$ref);
  if (!ref) return true;
  try {
    const url = new URL(ref);
    return (
      url.hostname === 'sports.core.api.espn.com' &&
      ['http:', 'https:'].includes(url.protocol) &&
      url.pathname.startsWith(
        `/v2/sports/football/leagues/nfl/events/${identity.externalId}/competitions/${identity.externalId}/`,
      )
    );
  } catch {
    return false;
  }
}
function goalToGo(value: unknown): boolean | null {
  const summary = text(object(value).shortDownDistanceText);
  if (!summary) return null;
  if (/^[1-4](?:st|nd|rd|th)\s*&\s*Goal$/i.test(summary)) return true;
  if (/^[1-4](?:st|nd|rd|th)\s*&\s*\d+$/i.test(summary)) return false;
  return null;
}

/** Adapter boundary only: no provider rows, URLs or IDs escape in team/player identity.
 * ESPN yardLine is a fixed home-origin coordinate, not an offensive own-yard line. */
export function normalizeEspnGameCenter(
  input: EspnGameCenterInput,
): GameCenterResponse {
  const { identity, observedAt } = input;
  if (!Number.isFinite(Date.parse(observedAt)))
    throw new Error('Invalid game observation timestamp');
  const summary = object(input.summary);
  const header = object(summary.header);
  const competition = rows(header.competitions)[0];
  if (
    !competition ||
    text(header.id ?? competition.id) !== identity.externalId ||
    (text(competition.id) !== null &&
      text(competition.id) !== identity.externalId)
  )
    throw new Error('NFL summary game identity mismatch');
  const competitors = rows(competition.competitors);
  const home = competitors.find((row) => row.homeAway === 'home');
  const away = competitors.find((row) => row.homeAway === 'away');
  if (
    !home ||
    !away ||
    text(object(home.team).id ?? home.id) !== identity.externalHomeTeamId ||
    text(object(away.team).id ?? away.id) !== identity.externalAwayTeamId
  )
    throw new Error('NFL summary team identity mismatch');
  const teamId = (value: unknown) => {
    const id = text(object(value).id) ?? referenceId(value, 'teams');
    return id === identity.externalHomeTeamId
      ? identity.home.teamId
      : id === identity.externalAwayTeamId
        ? identity.away.teamId
        : null;
  };
  const status = Object.keys(object(input.status)).length
    ? object(input.status)
    : object(competition.status);
  if (!sameGameReference(status, identity))
    throw new Error('NFL status game identity mismatch');
  const summaryStatus = normalizeEspnStatus(competition.status);
  const coreStatus = normalizeEspnStatus(status);
  if (coreStatus === 'final' && summaryStatus !== 'final')
    throw new Error('NFL final status requires a final summary');
  // Independent source reads can straddle a phase transition. Never reopen a
  // final summary, and do not present an active situation while phases disagree.
  const normalizedStatus =
    summaryStatus === 'final' || coreStatus === 'final'
      ? 'final'
      : summaryStatus === 'halftime' || coreStatus === 'halftime'
        ? 'halftime'
        : coreStatus;
  const state =
    normalizedStatus === 'upcoming' &&
    ['postponed', 'delayed', 'canceled'].includes(identity.status)
      ? identity.status
      : normalizedStatus;
  const timeStatus =
    normalizedStatus === coreStatus ? status : object(competition.status);
  const driveRoot = object(summary.drives);
  const rawDrives = [
    ...rows(driveRoot.previous),
    ...(Array.isArray(driveRoot.current)
      ? rows(driveRoot.current)
      : Object.keys(object(driveRoot.current)).length
        ? [object(driveRoot.current)]
        : []),
  ];
  const explicitCurrentDrives = Array.isArray(driveRoot.current)
    ? rows(driveRoot.current)
    : Object.keys(object(driveRoot.current)).length
      ? [object(driveRoot.current)]
      : [];
  const currentDriveIds = new Set(
    explicitCurrentDrives.map((drive) => text(drive.id)),
  );
  const driveById = new Map<string, GameDrive>();
  const rawPlayById = new Map<string, Json>();
  for (const raw of rawDrives) {
    const id = text(raw.id);
    if (!id) continue;
    const start = object(raw.start);
    const end = object(raw.end);
    driveById.set(id, {
      driveId: id,
      scheduleGameId: identity.scheduleGameId,
      teamId: teamId(raw.team),
      description: text(raw.description),
      result: text(raw.displayResult) ?? text(raw.result),
      startPeriod: integer(object(start.period).number, 1, 20),
      startClock: clock(object(start.clock).displayValue),
      startPosition: position(start.yardLine),
      endPeriod: integer(object(end.period).number, 1, 20),
      endClock: clock(object(end.clock).displayValue),
      endPosition: position(end.yardLine),
      yards: number(raw.yards),
      plays: integer(raw.offensivePlays, 0),
      elapsedTime: clock(object(raw.timeElapsed).displayValue),
    });
    for (const play of rows(raw.plays)) {
      const playId = text(play.id);
      if (playId) rawPlayById.set(playId, play);
    }
  }
  const latest = object(input.lastPlay);
  if (Object.keys(latest).length && !sameGameReference(latest, identity))
    throw new Error('NFL play game identity mismatch');
  const latestId = text(latest.id);
  if (latestId && sameGameReference(latest, identity))
    rawPlayById.set(latestId, latest);
  const recentPlays: GamePlay[] = [...rawPlayById.entries()]
    .flatMap(([playId, raw]) => {
      const description = text(raw.text);
      if (!description) return [];
      const start = object(raw.start);
      const end = object(raw.end);
      return [
        {
          playId,
          scheduleGameId: identity.scheduleGameId,
          sequence: integer(raw.sequenceNumber, 0),
          period: integer(object(raw.period).number, 1, 20),
          clock: clock(object(raw.clock).displayValue),
          teamId: teamId(start.team),
          text: description,
          down: integer(start.down, 1, 4),
          distance: integer(start.distance, 0, 100),
          goalToGo: goalToGo(start),
          startPosition: position(start.yardLine),
          endPosition: position(end.yardLine),
          scoringPlay: raw.scoringPlay === true,
          homeScore: integer(raw.homeScore, 0),
          awayScore: integer(raw.awayScore, 0),
          observedAt,
        },
      ];
    })
    .sort(
      (a, b) =>
        (b.sequence ?? -1) - (a.sequence ?? -1) ||
        b.playId.localeCompare(a.playId),
    )
    .slice(0, 25);

  const situation = object(input.situation);
  if (Object.keys(situation).length && !sameGameReference(situation, identity))
    throw new Error('NFL situation game identity mismatch');
  const end = object(latest.end);
  const down = integer(situation.down, 1, 4);
  const distance = integer(situation.distance, 0, 100);
  const ball = position(situation.yardLine);
  const possession = teamId(end.team);
  const linkedLatestId = referenceId(situation.lastPlay, 'plays');
  // A resulting possession is accepted only when the separately reported current
  // situation agrees with that exact structured play end. Never use a scoring team.
  const acceptedSituation =
    state === 'live' &&
    summaryStatus === 'live' &&
    coreStatus === 'live' &&
    down !== null &&
    distance !== null &&
    ball &&
    possession &&
    linkedLatestId === latestId &&
    sameGameReference(situation.lastPlay, identity) &&
    integer(end.down, 1, 4) === down &&
    integer(end.distance, 0, 100) === distance &&
    position(end.yardLine)?.yardsFromHomeGoalLine === ball.yardsFromHomeGoalLine
      ? {
          possessionTeamId: possession,
          down,
          distance,
          position: ball,
          goalToGo: goalToGo(end),
          redZone:
            typeof situation.isRedZone === 'boolean'
              ? situation.isRedZone
              : null,
        }
      : null;
  const currentDriveId =
    acceptedSituation && sameGameReference(latest.drive, identity)
      ? referenceId(latest.drive, 'drives')
      : null;
  const driveCandidate =
    currentDriveId && currentDriveIds.has(currentDriveId)
      ? (driveById.get(currentDriveId) ?? null)
      : null;
  const currentDrive =
    driveCandidate &&
    driveCandidate.teamId === acceptedSituation?.possessionTeamId &&
    !driveCandidate.result &&
    driveCandidate.endPeriod === null &&
    driveCandidate.endClock === null &&
    driveCandidate.endPosition === null
      ? driveCandidate
      : null;
  const box = object(summary.boxscore);
  const boxScore: GameCenterResponse['boxScore'] = { teams: [], players: [] };
  if (
    state !== 'upcoming' &&
    !['postponed', 'delayed', 'canceled'].includes(state)
  ) {
    for (const row of rows(box.teams)) {
      const id = teamId(row.team);
      if (!id) continue;
      const stats = new Map(
        rows(row.statistics).map((value) => [text(value.name), value]),
      );
      const gameStat = (key: string) => {
        const stat = stats.get(key);
        return stat ? (number(stat.value) ?? number(stat.displayValue)) : null;
      };
      if (
        ['totalYards', 'firstDowns', 'turnovers'].some((key) => stats.has(key))
      )
        boxScore.teams.push({
          teamId: id,
          totalYards: gameStat('totalYards'),
          firstDowns: gameStat('firstDowns'),
          turnovers: gameStat('turnovers'),
        });
    }
    // Reuse the existing cumulative stat interpretation; no fantasy points or
    // per-play fantasy impact is recalculated by this read model.
    if (Array.isArray(box.players)) {
      const parsed = parseEspnSummary(summary);
      boxScore.players = parsed.players.flatMap((player) => {
        const id = teamId({ id: player.externalTeamId });
        if (!id || !Object.keys(player.stats).length) return [];
        const playerId = input.playerIds?.get(player.externalPlayerId) ?? null;
        return [
          {
            playerId,
            name: player.name,
            teamId: id,
            position: playerId
              ? (input.playerPositions?.get(playerId) ?? null)
              : null,
            stats: player.stats,
          },
        ];
      });
    }
  }
  return {
    game: {
      scheduleGameId: identity.scheduleGameId,
      season: identity.season,
      week: identity.week,
      kickoff: identity.kickoff,
      status: state,
      home: identity.home,
      away: identity.away,
      homeScore: state === 'upcoming' ? null : integer(home.score, 0),
      awayScore: state === 'upcoming' ? null : integer(away.score, 0),
      period: state === 'upcoming' ? null : integer(timeStatus.period, 1, 20),
      clock: state === 'upcoming' ? null : clock(timeStatus.displayClock),
      observedAt,
    },
    situation: acceptedSituation,
    currentDrive,
    drives: [...driveById.values()].sort((a, b) => {
      const period =
        (a.startPeriod ?? Number.MAX_SAFE_INTEGER) -
        (b.startPeriod ?? Number.MAX_SAFE_INTEGER);
      if (period) return period;
      const seconds = (value: string | null) =>
        value
          ? Number(value.split(':')[0]) * 60 + Number(value.split(':')[1])
          : -1;
      return seconds(b.startClock) - seconds(a.startClock);
    }),
    recentPlays,
    boxScore,
    freshness: 'current',
  };
}

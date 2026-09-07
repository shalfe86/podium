import type { GameStatus, Stats } from '../domain/types';

export const ESPN_PARSER_VERSION = 'espn-live-v1';

type JsonObject = Record<string, unknown>;

export interface EspnTeamRef {
  externalId: string;
  abbreviation: string;
  score: number;
}

export interface EspnGameState {
  externalId: string;
  kickoff: string;
  status: GameStatus;
  clock: string;
  home: EspnTeamRef;
  away: EspnTeamRef;
}

export interface EspnPlayerStats {
  externalPlayerId: string;
  externalTeamId: string;
  name: string;
  stats: Stats;
}

export interface EspnDstStats {
  externalTeamId: string;
  stats: Stats;
}

export interface EspnGameSummary {
  game: EspnGameState;
  players: EspnPlayerStats[];
  defenses: EspnDstStats[];
}

function object(value: unknown, label: string): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`ESPN ${label} is malformed`);
  return value as JsonObject;
}

function objects(value: unknown): JsonObject[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is JsonObject =>
          !!item && typeof item === 'object' && !Array.isArray(item),
      )
    : [];
}

function text(value: unknown) {
  return typeof value === 'string' && value.length ? value : null;
}

function number(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const normalized = value.replaceAll(',', '').trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(normalized)) return null;
  const result = Number(normalized);
  return Number.isFinite(result) ? result : null;
}

function firstNumber(value: unknown): number | null {
  const direct = number(value);
  if (direct !== null) return direct;
  const match = text(value)?.match(/^-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

export function normalizeEspnStatus(value: unknown): GameStatus {
  const status = object(value, 'status');
  const type = object(status.type, 'status type');
  const state = text(type.state)?.toLowerCase();
  const detail = [type.name, type.description, type.detail, type.shortDetail]
    .filter((item): item is string => typeof item === 'string')
    .join(' ')
    .toLowerCase();
  if (type.completed === true || state === 'post' || detail.includes('final'))
    return 'final';
  if (state === 'in')
    return detail.includes('halftime') || detail.includes('half time')
      ? 'halftime'
      : 'live';
  return 'upcoming';
}

function gameClock(statusValue: unknown) {
  const status = object(statusValue, 'status');
  const type = object(status.type, 'status type');
  const state = normalizeEspnStatus(statusValue);
  if (state === 'final') return 'Final';
  if (state === 'halftime') return 'Halftime';
  const detail = text(type.shortDetail) ?? text(type.detail);
  if (detail) return detail;
  const period = number(status.period);
  const displayClock = text(status.displayClock);
  return period && displayClock ? `Q${period} ${displayClock}` : '';
}

function parseCompetitor(value: unknown): EspnTeamRef & { homeAway: string } {
  const competitor = object(value, 'competitor');
  const team = object(competitor.team, 'team');
  const externalId = text(team.id) ?? text(competitor.id);
  const abbreviation = text(team.abbreviation);
  const homeAway = text(competitor.homeAway);
  const score = number(competitor.score);
  if (!externalId || !abbreviation || !homeAway || score === null)
    throw new Error('ESPN competitor is missing identity or score');
  return { externalId, abbreviation, homeAway, score };
}

function parseGame(
  externalId: unknown,
  kickoff: unknown,
  status: unknown,
  competitorsValue: unknown,
): EspnGameState {
  const id = text(externalId);
  const date = text(kickoff);
  if (!id || !date || !Number.isFinite(Date.parse(date)))
    throw new Error('ESPN game is missing its event ID or kickoff');
  const competitors = objects(competitorsValue).map(parseCompetitor);
  const home = competitors.find((team) => team.homeAway === 'home');
  const away = competitors.find((team) => team.homeAway === 'away');
  if (!home || !away) throw new Error(`ESPN event ${id} has no home/away pair`);
  return {
    externalId: id,
    kickoff: new Date(date).toISOString(),
    status: normalizeEspnStatus(status),
    clock: gameClock(status),
    home: {
      externalId: home.externalId,
      abbreviation: home.abbreviation,
      score: home.score,
    },
    away: {
      externalId: away.externalId,
      abbreviation: away.abbreviation,
      score: away.score,
    },
  };
}

export function parseEspnScoreboard(payload: unknown): EspnGameState[] {
  const root = object(payload, 'scoreboard');
  if (!Array.isArray(root.events))
    throw new Error('ESPN scoreboard has no events');
  return objects(root.events).map((event) => {
    const competition = objects(event.competitions)[0];
    if (!competition) throw new Error('ESPN event has no competition');
    return parseGame(
      event.id,
      event.date ?? competition.date,
      event.status ?? competition.status,
      competition.competitors,
    );
  });
}

function statValue(keys: unknown, values: unknown, key: string) {
  if (!Array.isArray(keys) || !Array.isArray(values)) return null;
  const index = keys.indexOf(key);
  return index < 0 ? null : number(values[index]);
}

function addStat(stats: Stats, key: keyof Stats, value: number | null) {
  if (value !== null) stats[key] = value;
}

function parsePlayers(boxscore: JsonObject) {
  if (!Array.isArray(boxscore.players))
    throw new Error('ESPN game summary has no player boxscore');
  const players = new Map<string, EspnPlayerStats>();
  const teamReturnTouchdowns = new Map<string, number>();
  for (const teamBox of objects(boxscore.players)) {
    const team = object(teamBox.team, 'boxscore team');
    const externalTeamId = text(team.id);
    if (!externalTeamId) throw new Error('ESPN player boxscore has no team ID');
    for (const group of objects(teamBox.statistics)) {
      const groupName = text(group.name) ?? '';
      const keys = group.keys;
      for (const row of objects(group.athletes)) {
        const athlete = object(row.athlete, 'athlete');
        const externalPlayerId = text(athlete.id);
        const name = text(athlete.displayName) ?? 'Unknown ESPN player';
        if (!externalPlayerId) continue;
        const existing: EspnPlayerStats = players.get(externalPlayerId) ?? {
          externalPlayerId,
          externalTeamId,
          name,
          stats: {},
        };
        if (existing.externalTeamId !== externalTeamId)
          throw new Error(
            `ESPN player ${externalPlayerId} appears on two teams`,
          );
        if (groupName === 'passing') {
          addStat(
            existing.stats,
            'passingYards',
            statValue(keys, row.stats, 'passingYards'),
          );
          addStat(
            existing.stats,
            'passingTD',
            statValue(keys, row.stats, 'passingTouchdowns'),
          );
          addStat(
            existing.stats,
            'interceptions',
            statValue(keys, row.stats, 'interceptions'),
          );
        } else if (groupName === 'rushing') {
          addStat(
            existing.stats,
            'rushingYards',
            statValue(keys, row.stats, 'rushingYards'),
          );
          addStat(
            existing.stats,
            'rushingTD',
            statValue(keys, row.stats, 'rushingTouchdowns'),
          );
        } else if (groupName === 'receiving') {
          addStat(
            existing.stats,
            'receivingYards',
            statValue(keys, row.stats, 'receivingYards'),
          );
          addStat(
            existing.stats,
            'receptions',
            statValue(keys, row.stats, 'receptions'),
          );
          addStat(
            existing.stats,
            'receivingTD',
            statValue(keys, row.stats, 'receivingTouchdowns'),
          );
        } else if (groupName === 'fumbles') {
          addStat(
            existing.stats,
            'fumblesLost',
            statValue(keys, row.stats, 'fumblesLost'),
          );
        } else if (groupName === 'kickReturns' || groupName === 'puntReturns') {
          const key =
            groupName === 'kickReturns'
              ? 'kickReturnTouchdowns'
              : 'puntReturnTouchdowns';
          const touchdowns = statValue(keys, row.stats, key);
          if (touchdowns !== null) {
            existing.stats.returnTD =
              (existing.stats.returnTD ?? 0) + touchdowns;
            teamReturnTouchdowns.set(
              externalTeamId,
              (teamReturnTouchdowns.get(externalTeamId) ?? 0) + touchdowns,
            );
          }
        }
        const twoPointValues = [
          'twoPointConversions',
          'twoPtPass',
          'twoPtRush',
          'twoPtReception',
        ]
          .map((key) => statValue(keys, row.stats, key))
          .filter((value): value is number => value !== null);
        if (twoPointValues.length)
          existing.stats.twoPointConversions = twoPointValues.reduce(
            (total, value) => total + value,
            0,
          );
        players.set(externalPlayerId, existing);
      }
    }
  }
  return { players: [...players.values()], teamReturnTouchdowns };
}

function parseTeamStats(value: unknown) {
  const result = new Map<string, number | string>();
  for (const stat of objects(value)) {
    const name = text(stat.name);
    if (!name) continue;
    const parsed = number(stat.value) ?? number(stat.displayValue);
    if (parsed !== null) result.set(name, parsed);
    else if (typeof stat.displayValue === 'string')
      result.set(name, stat.displayValue);
  }
  return result;
}

function teamNumber(stats: Map<string, number | string>, key: string) {
  const value = stats.get(key);
  return typeof value === 'number' ? value : number(value);
}

function teamFirstNumber(stats: Map<string, number | string>, key: string) {
  return firstNumber(stats.get(key));
}

function parseDefenses(
  boxscore: JsonObject,
  game: EspnGameState,
  teamReturnTouchdowns: Map<string, number>,
  derived: Map<
    string,
    { safeties: number | null; blockedKicks: number | null }
  >,
): EspnDstStats[] {
  if (!Array.isArray(boxscore.teams))
    throw new Error('ESPN game summary has no team boxscore');
  const teamStats = new Map<string, Map<string, number | string>>();
  for (const row of objects(boxscore.teams)) {
    const team = object(row.team, 'team boxscore identity');
    const id = text(team.id);
    if (id) teamStats.set(id, parseTeamStats(row.statistics));
  }
  return [game.home, game.away].map((team) => {
    const opponent =
      team.externalId === game.home.externalId ? game.away : game.home;
    const own = teamStats.get(team.externalId) ?? new Map();
    const opposing = teamStats.get(opponent.externalId) ?? new Map();
    const stats: Stats = { pointsAllowed: opponent.score };
    addStat(stats, 'sacks', teamFirstNumber(opposing, 'sacksYardsLost'));
    addStat(
      stats,
      'defensiveInterceptions',
      teamNumber(opposing, 'interceptions'),
    );
    addStat(stats, 'fumbleRecoveries', teamNumber(opposing, 'fumblesLost'));
    addStat(
      stats,
      'safeties',
      teamNumber(own, 'safeties') ??
        derived.get(team.externalId)?.safeties ??
        null,
    );
    addStat(
      stats,
      'blockedKicks',
      teamNumber(own, 'blockedKicks') ??
        derived.get(team.externalId)?.blockedKicks ??
        null,
    );
    const returnTD = teamReturnTouchdowns.get(team.externalId);
    if (returnTD !== undefined) stats.returnTD = returnTD;
    const combinedTouchdowns = teamNumber(own, 'defensiveTouchdowns');
    if (combinedTouchdowns !== null)
      stats.defensiveTD = Math.max(0, combinedTouchdowns - (returnTD ?? 0));
    return { externalTeamId: team.externalId, stats };
  });
}

function derivedDefenseStats(root: JsonObject, game: EspnGameState) {
  const hasScoringPlays = Array.isArray(root.scoringPlays);
  const drivesValue = root.drives;
  const hasDrives = !!drivesValue && typeof drivesValue === 'object';
  const result = new Map(
    [game.home.externalId, game.away.externalId].map((id) => [
      id,
      {
        safeties: hasScoringPlays ? 0 : null,
        blockedKicks: hasDrives ? 0 : null,
      },
    ]),
  );
  for (const play of objects(root.scoringPlays)) {
    const type = object(play.type ?? {}, 'scoring play type');
    if (!(text(type.text)?.toLowerCase().includes('safety') ?? false)) continue;
    const teamId = text(object(play.team ?? {}, 'scoring team').id);
    if (teamId && result.has(teamId))
      result.get(teamId)!.safeties = (result.get(teamId)!.safeties ?? 0) + 1;
  }
  const drives = object(root.drives ?? {}, 'drives');
  const currentDrive =
    drives.current &&
    typeof drives.current === 'object' &&
    !Array.isArray(drives.current)
      ? [drives.current as JsonObject]
      : objects(drives.current);
  const driveRows = [...objects(drives.previous), ...currentDrive];
  for (const drive of driveRows) {
    for (const play of objects(drive.plays)) {
      const playText = text(play.text)?.toLowerCase() ?? '';
      const typeText =
        text(object(play.type ?? {}, 'play type').text)?.toLowerCase() ?? '';
      if (
        !playText.includes('blocked') ||
        !['field goal', 'punt', 'extra point'].some((kind) =>
          typeText.includes(kind),
        )
      )
        continue;
      const offense = text(object(play.team ?? {}, 'play team').id);
      const defense =
        offense === game.home.externalId
          ? game.away.externalId
          : offense === game.away.externalId
            ? game.home.externalId
            : null;
      if (defense)
        result.get(defense)!.blockedKicks =
          (result.get(defense)!.blockedKicks ?? 0) + 1;
    }
  }
  return result;
}

export function parseEspnSummary(payload: unknown): EspnGameSummary {
  const root = object(payload, 'game summary');
  const header = object(root.header, 'summary header');
  const competition = objects(header.competitions)[0];
  if (!competition) throw new Error('ESPN summary has no competition');
  const game = parseGame(
    header.id ?? competition.id,
    competition.date,
    competition.status,
    competition.competitors,
  );
  const boxscore = object(root.boxscore, 'boxscore');
  const { players, teamReturnTouchdowns } = parsePlayers(boxscore);
  return {
    game,
    players,
    defenses: parseDefenses(
      boxscore,
      game,
      teamReturnTouchdowns,
      derivedDefenseStats(root, game),
    ),
  };
}

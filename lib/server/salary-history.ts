import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Position } from '../domain/types';
import { canonicalTeamId, playerIdentity, type SalaryV2Game } from '../domain/salary';

type CatalogPlayer = {
  id: string;
  provider: string;
  provider_id: string | null;
  name: string;
  position: Position;
  team_id: string;
};
type HistoryRow = {
  schedule_game_id: string;
  player_id: string;
  season: number;
  week: number;
  team_id: string;
  opponent_team_id: string;
  stats: Record<string, unknown>;
  fantasy_points: number | null;
  provider_id: string;
  provider_updated_at: string | null;
  source_row: Record<string, unknown>;
  created_at: string;
};
type TeamHistoryRow = Omit<HistoryRow, 'player_id'>;
type ScheduleRow = {
  id: string;
  season: number;
  week: number;
  season_type: string;
  status: string;
  kickoff: string;
  home_team: string;
  away_team: string;
};
type Identity = { id: string; position: Position };
export type SalaryHistoryDiagnostics = {
  null_score: number;
  not_completed: number;
  explicit_dnp: number;
  partial_dst: number;
  duplicate_game: number;
  conflicting_duplicate: number;
  missing_position: number;
  missing_matchup_sample: number;
};
export type SalaryOpponentSamples = {
  priorOpponent: number[];
  currentOpponent: number[];
  priorLeague: number[];
  currentLeague: number[];
};

async function paged<T>(
  load: (from: number, to: number) => PromiseLike<{
    data: T[] | null;
    error: { message: string } | null;
  }>,
) {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await load(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return rows;
  }
}

function playedFlag(row: { stats: Record<string, unknown>; source_row: Record<string, unknown> }) {
  const value = row.stats.game_played ?? row.source_row['Game Played'];
  if (value === true || value === 'true' || value === 1) return true;
  if (value === false || value === 'false' || value === 0) return false;
  return null;
}

function validPoints(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function sourceTime(row: { provider_updated_at: string | null; created_at: string }) {
  return row.provider_updated_at ?? row.created_at;
}

function preferred(
  left: HistoryRow,
  right: HistoryRow,
  canonicalId: string,
) {
  const canonical = Number(right.player_id === canonicalId) -
    Number(left.player_id === canonicalId);
  if (canonical) return canonical;
  const updated = (right.provider_updated_at ?? '').localeCompare(left.provider_updated_at ?? '');
  if (updated) return updated;
  const created = right.created_at.localeCompare(left.created_at);
  if (created) return created;
  return left.player_id.localeCompare(right.player_id);
}

function complete(
  row: HistoryRow | TeamHistoryRow,
  schedule: ScheduleRow | undefined,
  cutoffMs: number,
  diagnostics: SalaryHistoryDiagnostics,
  dst: boolean,
) {
  if (row.fantasy_points === null || !validPoints(row.fantasy_points)) {
    diagnostics.null_score++;
    return false;
  }
  if (playedFlag(row) === false) {
    diagnostics.explicit_dnp++;
    return false;
  }
  if (!schedule || schedule.season_type !== 'regular' ||
      schedule.season !== row.season || schedule.week !== row.week ||
      !Number.isFinite(Date.parse(row.created_at)) || Date.parse(row.created_at) > cutoffMs ||
      (row.provider_updated_at !== null &&
        (!Number.isFinite(Date.parse(row.provider_updated_at)) ||
          Date.parse(row.provider_updated_at) > cutoffMs)) ||
      ![schedule.home_team, schedule.away_team].map(canonicalTeamId)
        .includes(canonicalTeamId(row.team_id)) ||
      ![schedule.home_team, schedule.away_team].map(canonicalTeamId)
        .includes(canonicalTeamId(row.opponent_team_id)) ||
      canonicalTeamId(row.team_id) === canonicalTeamId(row.opponent_team_id)) {
    diagnostics.not_completed++;
    return false;
  }
  const researchComplete = row.provider_id === 'research-workbook' &&
    playedFlag(row) === true &&
    Date.parse(schedule.kickoff) < cutoffMs;
  if (schedule.status !== 'final' && !researchComplete) {
    diagnostics.not_completed++;
    return false;
  }
  if (dst) {
    const note = row.source_row['Data Note'] ?? row.stats['Data Note'];
    const allowed = row.stats.pointsAllowed ?? row.stats.points_allowed ?? row.stats['Points Allowed'] ??
      row.source_row['Points Allowed'];
    if ((typeof note === 'string' && /partial/i.test(note)) ||
        allowed === null || allowed === undefined ||
        !Number.isFinite(Number(allowed))) {
      diagnostics.partial_dst++;
      return false;
    }
  }
  return true;
}

function game(row: HistoryRow | TeamHistoryRow, kickoff: string): SalaryV2Game {
  return {
    gameId: row.schedule_game_id,
    season: row.season,
    week: row.week,
    kickoff,
    score: row.fantasy_points as number,
  };
}

/** Read-only salary inputs. No historical row is updated or removed. */
export async function loadSalaryHistory(
  db: SupabaseClient,
  targetSeason: number,
  targetWeek: number,
  sourceCutoff: string,
  players: readonly CatalogPlayer[],
) {
  const [playerRows, teamRows, scheduleRows] = await Promise.all([
    paged<HistoryRow>((from, to) => db.from('historical_player_game_stats')
      .select('schedule_game_id,player_id,season,week,team_id,opponent_team_id,stats,fantasy_points,provider_id,provider_updated_at,source_row,created_at')
      .gte('season', targetSeason - 1).lte('season', targetSeason)
      .lte('created_at', sourceCutoff)
      .order('season').order('week').order('schedule_game_id').order('player_id')
      .range(from, to)),
    paged<TeamHistoryRow>((from, to) => db.from('historical_team_game_stats')
      .select('schedule_game_id,season,week,team_id,opponent_team_id,stats,fantasy_points,provider_id,provider_updated_at,source_row,created_at')
      .gte('season', targetSeason - 1).lte('season', targetSeason)
      .lte('created_at', sourceCutoff)
      .order('season').order('week').order('schedule_game_id').order('team_id')
      .range(from, to)),
    paged<ScheduleRow>((from, to) => db.from('nfl_schedule_games')
      .select('id,season,week,season_type,status,kickoff,home_team,away_team')
      .gte('season', targetSeason - 1).lte('season', targetSeason)
      .order('season').order('week').order('id').range(from, to)),
  ]);
  const relevant = (row: { season: number; week: number }) =>
    row.season === targetSeason - 1 ||
    (row.season === targetSeason && row.week < targetWeek);
  const schedules = new Map(scheduleRows.filter(relevant).map((row) => [row.id, row]));
  const diagnostics: SalaryHistoryDiagnostics = {
    null_score: 0, not_completed: 0, explicit_dnp: 0, partial_dst: 0,
    duplicate_game: 0, conflicting_duplicate: 0, missing_position: 0,
    missing_matchup_sample: 0,
  };
  const identities = new Map<string, Identity>();
  const identityByPlayer = new Map<string, string>();
  const playerById = new Map(players.map((player) => [player.id, player]));
  for (const player of players) {
    const key = playerIdentity(player.team_id, player.position, player.name);
    const existing = identities.get(key);
    if (existing) {
      if (player.provider === 'espn' && player.provider_id &&
          (!playerById.get(existing.id)?.provider_id ||
            playerById.get(existing.id)?.provider !== 'espn'))
        existing.id = player.id;
    } else {
      identities.set(key, { id: player.id, position: player.position });
    }
    identityByPlayer.set(player.id, key);
  }
  const chosen = new Map<string, HistoryRow>();
  for (const row of playerRows) {
    if (!relevant(row)) continue;
    const key = identityByPlayer.get(row.player_id);
    if (!key) {
      diagnostics.missing_position++;
      continue;
    }
    if (!complete(row, schedules.get(row.schedule_game_id), Date.parse(sourceCutoff), diagnostics, false))
      continue;
    const identity = identities.get(key)!;
    const groupGame = `${key}|${row.schedule_game_id}`;
    const previous = chosen.get(groupGame);
    if (previous) {
      diagnostics.duplicate_game++;
      if (previous.fantasy_points !== row.fantasy_points ||
          previous.team_id !== row.team_id || previous.opponent_team_id !== row.opponent_team_id)
        diagnostics.conflicting_duplicate++;
    }
    if (!previous || preferred(row, previous, identity.id) < 0)
      chosen.set(groupGame, row);
  }
  const playerGames = new Map<string, SalaryV2Game[]>();
  const selectedRecords: {
    id: string; team: string; gameId: string; season: number; week: number;
    score: number; timestamp: string;
  }[] = [];
  const samples = new Map<string, number>();
  for (const [, row] of [...chosen].sort(([left], [right]) => left.localeCompare(right))) {
    const key = identityByPlayer.get(row.player_id)!;
    const identity = identities.get(key)!;
    const schedule = schedules.get(row.schedule_game_id)!;
    const games = playerGames.get(key) ?? [];
    games.push(game(row, schedule.kickoff));
    playerGames.set(key, games);
    selectedRecords.push({
      id: identity.id, team: canonicalTeamId(row.team_id),
      gameId: row.schedule_game_id, season: row.season, week: row.week,
      score: row.fantasy_points!, timestamp: sourceTime(row),
    });
    const sampleKey = `${row.season}|${identity.position}|${canonicalTeamId(row.opponent_team_id)}|${row.schedule_game_id}`;
    samples.set(sampleKey, (samples.get(sampleKey) ?? 0) + row.fantasy_points!);
  }
  const teamGames = new Map<string, SalaryV2Game[]>();
  const chosenTeams = new Map<string, TeamHistoryRow>();
  for (const row of teamRows) {
    if (!relevant(row) ||
        !complete(row, schedules.get(row.schedule_game_id), Date.parse(sourceCutoff), diagnostics, true))
      continue;
    const key = `${canonicalTeamId(row.team_id)}|${row.schedule_game_id}`;
    const previous = chosenTeams.get(key);
    if (previous) {
      diagnostics.duplicate_game++;
      if (previous.fantasy_points !== row.fantasy_points)
        diagnostics.conflicting_duplicate++;
    }
    if (!previous || sourceTime(row) > sourceTime(previous) ||
        (sourceTime(row) === sourceTime(previous) && row.created_at > previous.created_at))
      chosenTeams.set(key, row);
  }
  for (const [, row] of [...chosenTeams].sort(([left], [right]) => left.localeCompare(right))) {
    const schedule = schedules.get(row.schedule_game_id)!;
    const team = canonicalTeamId(row.team_id);
    const games = teamGames.get(team) ?? [];
    games.push(game(row, schedule.kickoff));
    teamGames.set(team, games);
    selectedRecords.push({
      id: `DST:${team}`, team, gameId: row.schedule_game_id,
      season: row.season, week: row.week, score: row.fantasy_points!,
      timestamp: sourceTime(row),
    });
    const sampleKey = `${row.season}|DST|${canonicalTeamId(row.opponent_team_id)}|${row.schedule_game_id}`;
    samples.set(sampleKey, row.fantasy_points!);
  }
  selectedRecords.sort((left, right) =>
    left.season - right.season || left.week - right.week ||
    left.gameId.localeCompare(right.gameId) || left.id.localeCompare(right.id) ||
    left.team.localeCompare(right.team) || left.timestamp.localeCompare(right.timestamp),
  );
  const historyInputHash = createHash('sha256')
    .update(JSON.stringify(selectedRecords)).digest('hex');
  const opponentSamples = (position: Position, opponent: string): SalaryOpponentSamples => {
    const selected: SalaryOpponentSamples = {
      priorOpponent: [], currentOpponent: [], priorLeague: [], currentLeague: [],
    };
    for (const [key, score] of samples) {
      const [year, samplePosition, team] = key.split('|');
      if (samplePosition !== position) continue;
      const prior = Number(year) === targetSeason - 1;
      (prior ? selected.priorLeague : selected.currentLeague).push(score);
      if (team === canonicalTeamId(opponent))
        (prior ? selected.priorOpponent : selected.currentOpponent).push(score);
    }
    return selected;
  };
  return {
    playerGames,
    teamGames,
    opponentSamples,
    historyInputHash,
    diagnostics,
  };
}

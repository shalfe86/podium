/** Offline research normalization. No workbook parser, database, clock, or network. */
import { z } from 'zod';

export const RESEARCH_CONTRACT_VERSION = 'podium-research-history-v1';
export const RESEARCH_PROVIDER = 'research-workbook';
const SEASON = 2025;
const POSITIONS = ['QB', 'RB', 'WR', 'TE'] as const;
type OffensePosition = (typeof POSITIONS)[number];
type Position = OffensePosition | 'DST';
type Cell = string | number | boolean | null;
const cellSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const rowSchema = z.object({
  row_number: z.number().int().positive(),
  cells: z.record(z.string(), cellSchema),
  formulas: z
    .record(
      z.string(),
      z.object({
        text: z.string().nullable(),
        attributes: z.record(z.string(), z.string()),
      }),
    )
    .default({}),
  errors: z.record(z.string(), z.string()).default({}),
});
export const researchWorkbookSchema = z.object({
  format: z.literal('podium-workbook-raw-v1'),
  input_file: z.string().min(1),
  workbook_sha256: z.string().regex(/^[a-f0-9]{64}$/),
  date_system: z.enum(['1900', '1904']),
  sheets: z.array(
    z.object({ name: z.string().min(1), rows: z.array(rowSchema) }),
  ),
});
export type ResearchWorkbook = z.infer<typeof researchWorkbookSchema>;
type SourceRow = z.infer<typeof rowSchema> & { sheet: string };
const nullableUuid = z.uuid().nullable();
const timestamp = z.iso.datetime({ offset: true });

/** No name search is performed. Every source identity must be explicitly reviewed. */
export const researchMappingsSchema = z
  .object({
    players: z
      .array(
        z
          .object({
            source_player_key: z.string().min(1),
            player_id: nullableUuid,
            reviewed: z.boolean(),
            review_note: z.string().nullable(),
            provider_id: z.string().min(1).nullable().default(null),
            external_id: z.string().min(1).nullable().default(null),
          })
          .strict(),
      )
      .default([]),
    teams: z
      .array(
        z
          .object({
            source_team: z.string().regex(/^[A-Z]{2,4}$/),
            team_id: z.string().min(1),
          })
          .strict(),
      )
      .default([]),
    games: z
      .array(
        z
          .object({
            source_game_key: z.string().min(1),
            schedule_game_id: nullableUuid,
            season: z.number().int(),
            season_type: z.literal('regular'),
            week: z.number().int().min(1).max(18),
            home_team_id: z.string().min(1).nullable(),
            away_team_id: z.string().min(1).nullable(),
            kickoff: timestamp.nullable(),
          })
          .strict(),
      )
      .default([]),
    exclusions: z
      .array(
        z
          .object({
            sheet: z.string().min(1),
            row_number: z.number().int().positive(),
            reason: z.string().trim().min(1),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();
export type ResearchMappings = z.infer<typeof researchMappingsSchema>;

export interface ResearchIssue {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  sheet: string | null;
  row_number: number | null;
}
export interface HistoricalResearchRow {
  schedule_game_id: string;
  season: number;
  week: number;
  team_id: string;
  opponent_team_id: string;
  stats: Record<string, Cell>;
  fantasy_points: number | null;
  provider_id: string;
  provider_updated_at: null;
  source_row: SourceRow & {
    source_player_key: string | null;
    source_game_key: string;
    identity_review: ResearchMappings['players'][number] | null;
    game_mapping: ResearchMappings['games'][number] | null;
  };
}
export type HistoricalResearchPlayerRow = HistoricalResearchRow & {
  player_id: string;
};
export interface ResearchManifest {
  input_hash: string;
  source_url: string | null;
  retrieved_at: string;
  provider_id: string;
  metadata: Record<string, unknown>;
}
export interface ResearchRpcPayload {
  manifest: ResearchManifest;
  player_rows: HistoricalResearchPlayerRow[];
  team_rows: HistoricalResearchRow[];
}
export interface ResearchGame {
  source_player_key: string | null;
  source_game_key: string;
  source_team: string;
  source_opponent: string;
  player_id: string | null;
  schedule_game_id: string | null;
  team_id: string | null;
  opponent_team_id: string | null;
  season: number;
  season_type: 'regular';
  week: number;
  position: Position;
  kickoff: string | null;
  game_played: true;
  fantasy_points: number | null;
  score_quality: 'missing_fumbles_lost' | 'partial_dst' | 'source_reported';
  unresolved_reasons: string[];
  stats: Record<string, Cell>;
  source_row: HistoricalResearchRow['source_row'];
}

export function sourcePlayerKey(
  name: string,
  position: string,
  historicalTeam: string,
) {
  // This key is an offline source label, never proof of a canonical identity.
  return JSON.stringify([name.trim(), position, historicalTeam]);
}
export function sourceGameKey(
  season: number,
  week: number,
  team: string,
  opponent: string,
) {
  return JSON.stringify([season, 'regular', week, ...[team, opponent].sort()]);
}
export function stableResearchJson(value: unknown): string {
  if (Array.isArray(value))
    return `[${value.map(stableResearchJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableResearchJson(object[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

const OFFENSE_COLUMNS: Record<string, string> = {
  passing_yards: 'Passing Yards',
  passing_td: 'Passing TD',
  interceptions: 'Interceptions',
  rushing_attempts: 'Rushing Attempts',
  rushing_yards: 'Rushing Yards',
  rushing_td: 'Rushing TD',
  targets: 'Targets',
  receptions: 'Receptions',
  receiving_yards: 'Receiving Yards',
  receiving_td: 'Receiving TD',
  fumbles_lost: 'Fumbles Lost',
  snap_count: 'Snap Count',
};
const DST_COLUMNS: Record<string, string> = {
  points_allowed: 'Points Allowed',
  sacks: 'Sacks',
  defensive_interceptions: 'Interceptions',
  fumble_recoveries: 'Fumble Recoveries',
  defensive_td: 'Defensive TD',
  safeties: 'Safeties',
  return_td: 'Kick/Punt Return TD',
};
const MISSING = new Set(['', 'n/a', 'na', 'null', 'none', '-', '—']);
function missing(value: Cell | undefined) {
  return (
    value == null ||
    (typeof value === 'string' && MISSING.has(value.trim().toLowerCase()))
  );
}
export function researchNumber(value: Cell | undefined): number | null {
  if (missing(value)) return null;
  if (typeof value === 'boolean')
    throw new Error('Boolean is not a numeric statistic');
  if (
    typeof value === 'string' &&
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())
  )
    throw new Error(`Invalid numeric statistic: ${value}`);
  const result = Number(value);
  if (!Number.isFinite(result)) throw new Error('Statistic must be finite');
  return result;
}

function uniqueIndex<T>(rows: T[], key: (row: T) => string, label: string) {
  const index = new Map<string, T>();
  for (const row of rows) {
    const id = key(row);
    if (index.has(id)) throw new Error(`Duplicate ${label}: ${id}`);
    index.set(id, row);
  }
  return index;
}

export function normalizeResearchWorkbook(
  input: unknown,
  options: {
    input_hash: string;
    retrieved_at: string;
    source_url?: string | null;
    provider_id?: string;
    mappings?: unknown;
  },
) {
  const workbook = researchWorkbookSchema.parse(input);
  const mappings = researchMappingsSchema.parse(options.mappings ?? {});
  const provider = z
    .string()
    .min(2)
    .max(40)
    .parse(options.provider_id ?? RESEARCH_PROVIDER);
  const retrievedAt = timestamp.parse(options.retrieved_at);
  const inputHash = z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .parse(options.input_hash);
  const sourceUrl = z
    .url()
    .nullable()
    .parse(options.source_url ?? null);
  const sheets = uniqueIndex(workbook.sheets, (sheet) => sheet.name, 'sheet');
  const players = uniqueIndex(
    mappings.players,
    (row) => row.source_player_key,
    'player mapping',
  );
  const teams = uniqueIndex(
    mappings.teams,
    (row) => row.source_team,
    'team mapping',
  );
  const games = uniqueIndex(
    mappings.games,
    (row) => row.source_game_key,
    'game mapping',
  );
  const exclusions = uniqueIndex(
    mappings.exclusions,
    (row) => `${row.sheet}:${row.row_number}`,
    'exclusion',
  );
  uniqueIndex(
    mappings.games.filter((row) => row.schedule_game_id !== null),
    (row) => row.schedule_game_id!,
    'canonical schedule game',
  );
  const issues: ResearchIssue[] = [];
  const issue = (
    severity: ResearchIssue['severity'],
    code: string,
    message: string,
    row?: SourceRow,
  ) => {
    issues.push({
      severity,
      code,
      message,
      sheet: row?.sheet ?? null,
      row_number: row?.row_number ?? null,
    });
  };
  const counts: Record<
    string,
    { source_rows: number; weekly_rows: number; excluded_rows: number }
  > = {};
  for (const sheet of workbook.sheets) {
    uniqueIndex(
      sheet.rows,
      (row) => String(row.row_number),
      `${sheet.name} row number`,
    );
    counts[sheet.name] = {
      source_rows: sheet.rows.length,
      weekly_rows: 0,
      excluded_rows: 0,
    };
  }
  for (const exclusion of mappings.exclusions) {
    if (
      !sheets
        .get(exclusion.sheet)
        ?.rows.some((row) => row.row_number === exclusion.row_number)
    )
      throw new Error(
        `Exclusion references missing row ${exclusion.sheet}:${exclusion.row_number}`,
      );
    if (exclusion.row_number === 1)
      throw new Error('Cannot exclude a sheet header');
  }
  function excluded(row: SourceRow) {
    const entry = exclusions.get(`${row.sheet}:${row.row_number}`);
    if (!entry) return false;
    counts[row.sheet].excluded_rows++;
    issue('info', 'reviewed_exclusion', entry.reason, row);
    return true;
  }
  function table(name: string, required: string[]) {
    const sheet = sheets.get(name);
    if (!sheet) {
      issue('error', 'missing_sheet', `Missing required sheet ${name}`);
      return null;
    }
    const header = sheet.rows.find((row) => row.row_number === 1);
    const columns = new Map<string, string>();
    for (const [column, value] of Object.entries(header?.cells ?? {})) {
      if (typeof value === 'string') {
        if (columns.has(value))
          throw new Error(`Duplicate header ${name}:${value}`);
        columns.set(value, column);
      }
    }
    const absent = required.filter((value) => !columns.has(value));
    if (absent.length) {
      issue('error', 'missing_columns', `${name}: ${absent.join(', ')}`);
      return null;
    }
    return {
      rows: sheet.rows
        .filter((row) => row.row_number > 1)
        .map((row) => ({ ...row, sheet: name })),
      get: (row: SourceRow, column: string) =>
        row.cells[columns.get(column) ?? ''] ?? null,
      numeric: (row: SourceRow, column: string) => {
        const address = columns.get(column);
        if (address && (row.errors[address] || row.formulas[address])) {
          issue(
            'error',
            'unverified_cell',
            `Cannot use Excel error/formula in ${column}; raw cell retained`,
            row,
          );
          return null;
        }
        try {
          return researchNumber(row.cells[address ?? '']);
        } catch (error) {
          issue(
            'error',
            'invalid_number',
            `${column}: ${(error as Error).message}`,
            row,
          );
          return null;
        }
      },
    };
  }
  const text = (value: Cell) =>
    typeof value === 'string' && !missing(value) ? value.trim() : null;
  const teamCode = (value: Cell) => {
    const result = text(value)?.toUpperCase();
    return result && /^[A-Z]{2,4}$/.test(result) ? result : null;
  };
  const validWeek = (value: number | null, row: SourceRow) => {
    if (value === null || !Number.isInteger(value) || value < 1 || value > 18) {
      issue(
        'error',
        'invalid_week',
        'This profile accepts 2025 regular-season weeks 1–18 only',
        row,
      );
      return false;
    }
    return true;
  };

  const schedule: {
    source_game_key: string;
    season: number;
    season_type: 'regular';
    week: number;
    source_away_team: string;
    source_home_team: string;
    source_row: SourceRow;
  }[] = [];
  const scheduleTable = table('2025 Schedule', [
    'Week',
    'Away Team',
    'Home Team',
    'Game Identifier',
  ]);
  if (scheduleTable)
    for (const row of scheduleTable.rows) {
      if (excluded(row) || Object.values(row.cells).every(missing)) continue;
      const week = scheduleTable.numeric(row, 'Week');
      const away = teamCode(scheduleTable.get(row, 'Away Team'));
      const home = teamCode(scheduleTable.get(row, 'Home Team'));
      if (!validWeek(week, row)) continue;
      if (!away || !home || away === home) {
        issue('error', 'invalid_teams', 'Schedule needs distinct teams', row);
        continue;
      }
      const identifier = scheduleTable.get(row, 'Game Identifier');
      if (
        identifier !==
        `${SEASON}_${String(week).padStart(2, '0')}_${away}_${home}`
      ) {
        issue(
          'error',
          'season_game_mismatch',
          'Game Identifier conflicts with explicit 2025 season/week/team fields',
          row,
        );
        continue;
      }
      schedule.push({
        source_game_key: sourceGameKey(SEASON, week!, away, home),
        season: SEASON,
        season_type: 'regular',
        week: week!,
        source_away_team: away,
        source_home_team: home,
        source_row: row,
      });
      counts[row.sheet].weekly_rows++;
    }
  const scheduleByKey = new Map<string, (typeof schedule)[number]>();
  const teamWeeks = new Map<string, string>();
  for (const game of schedule) {
    if (scheduleByKey.has(game.source_game_key))
      issue(
        'error',
        'duplicate_schedule',
        'Duplicate source schedule pair',
        game.source_row,
      );
    scheduleByKey.set(game.source_game_key, game);
    for (const team of [game.source_away_team, game.source_home_team]) {
      const key = `${game.season}:${game.week}:${team}`;
      if (teamWeeks.has(key) && teamWeeks.get(key) !== game.source_game_key)
        issue(
          'error',
          'conflicting_team_week',
          `${team} has multiple schedule opponents in week ${game.week}`,
          game.source_row,
        );
      teamWeeks.set(key, game.source_game_key);
    }
  }
  function resolveGame(
    week: number,
    team: string,
    opponent: string,
    row: SourceRow,
  ) {
    const sourceKey = sourceGameKey(SEASON, week, team, opponent);
    if (!scheduleByKey.has(sourceKey))
      issue(
        'error',
        'missing_schedule_game',
        `Missing 2025 schedule pair ${sourceKey}`,
        row,
      );
    const mapping = games.get(sourceKey) ?? null;
    const teamId = teams.get(team)?.team_id ?? null;
    const opponentId = teams.get(opponent)?.team_id ?? null;
    let verified = false;
    if (mapping?.schedule_game_id) {
      verified =
        mapping.season === SEASON &&
        mapping.week === week &&
        !!mapping.kickoff &&
        !!teamId &&
        !!opponentId &&
        teamId !== opponentId &&
        [mapping.home_team_id, mapping.away_team_id]
          .sort((a, b) => (a ?? '').localeCompare(b ?? ''))
          .join('|') === [teamId, opponentId].sort().join('|');
      if (!verified)
        issue(
          'error',
          'game_mapping_mismatch',
          `Canonical mapping conflicts with season/week/teams or lacks kickoff: ${sourceKey}`,
          row,
        );
    }
    return { sourceKey, mapping, teamId, opponentId, verified };
  }

  const playerGames: ResearchGame[] = [];
  const teamGames: ResearchGame[] = [];
  for (const position of [...POSITIONS, 'DST'] as const) {
    const dst = position === 'DST';
    const numericColumns = dst ? DST_COLUMNS : OFFENSE_COLUMNS;
    const data = table(
      position,
      dst
        ? [
            'Defense',
            'Week',
            'Opponent',
            'DK DST Fantasy Points',
            ...Object.values(DST_COLUMNS),
          ]
        : [
            'Player',
            '2025 Team',
            'Position',
            'Week',
            'Opponent',
            'Game Played',
            'DK Fantasy Points',
            ...Object.values(OFFENSE_COLUMNS),
          ],
    );
    if (!data) continue;
    let projectionSection = false;
    for (const row of data.rows) {
      if (excluded(row) || Object.values(row.cells).every(missing)) continue;
      // Offensive sheets append a second table with a different header/grain.
      if (
        !dst &&
        (Object.values(row.cells).includes('Source 1') ||
          text(row.cells.A ?? null)?.includes('2026 Projection'))
      )
        projectionSection = true;
      if (projectionSection) {
        counts[row.sheet].excluded_rows++;
        issue(
          'info',
          'projection_section',
          '2026 projection/summary section is audit-only',
          row,
        );
        continue;
      }
      const rawWeek = data.get(row, 'Week');
      if (missing(rawWeek)) {
        counts[row.sheet].excluded_rows++;
        issue(
          'info',
          'no_week',
          'Placeholder or summary without a game week is audit-only',
          row,
        );
        continue;
      }
      const week = data.numeric(row, 'Week');
      if (!validWeek(week, row)) continue;
      if (!dst) {
        const played = data.get(row, 'Game Played');
        if (
          ![true, 1, '1', 'TRUE', 'true'].includes(
            played as string | number | boolean,
          )
        ) {
          counts[row.sheet].excluded_rows++;
          issue(
            missing(played) ||
              ![false, 0, '0', 'FALSE', 'false'].includes(
                played as string | number | boolean,
              )
              ? 'error'
              : 'info',
            'not_played',
            'Only explicit Game Played=true rows enter weekly history',
            row,
          );
          continue;
        }
        if (data.get(row, 'Position') !== position) {
          issue(
            'error',
            'position_mismatch',
            'Weekly position must match the historical sheet',
            row,
          );
          continue;
        }
      }
      const team = teamCode(data.get(row, dst ? 'Defense' : '2025 Team'));
      const opponent = teamCode(data.get(row, 'Opponent'));
      const name = dst ? null : text(data.get(row, 'Player'));
      if (!team || !opponent || team === opponent || (!dst && !name)) {
        issue(
          'error',
          'invalid_identity',
          'Requires source name, 2025 team and distinct opponent',
          row,
        );
        continue;
      }
      const sourceKey = dst ? null : sourcePlayerKey(name!, position, team);
      const identity = sourceKey ? (players.get(sourceKey) ?? null) : null;
      const playerId =
        identity?.reviewed && identity.review_note?.trim()
          ? identity.player_id
          : null;
      const resolved = resolveGame(week!, team, opponent, row);
      const stats: Record<string, Cell> = { game_played: true, position };
      for (const [key, column] of Object.entries(numericColumns)) {
        const value = data.numeric(row, column);
        // Yards may be negative; individual defensive sacks may be fractional.
        if (
          value !== null &&
          !key.endsWith('_yards') &&
          (value < 0 || (key !== 'sacks' && !Number.isInteger(value)))
        )
          issue(
            'error',
            'invalid_stat_range',
            `${column} must be a nonnegative ${key === 'sacks' ? 'number' : 'integer'}`,
            row,
          );
        stats[key] = value;
      }
      if (dst) stats.blocked_kicks = null;
      else {
        stats.passing_attempts = null;
        stats.team_snap_count = null;
        stats.dk_bonuses = data.get(row, 'DK Bonuses');
        stats.active_injury_status = data.get(row, 'Active/Injury Status');
      }
      const scoreQuality = dst
        ? 'partial_dst'
        : stats.fumbles_lost === null
          ? 'missing_fumbles_lost'
          : 'source_reported';
      stats.score_quality = scoreQuality;
      stats.fantasy_points_complete = scoreQuality === 'source_reported';
      const game: ResearchGame = {
        source_player_key: sourceKey,
        source_game_key: resolved.sourceKey,
        source_team: team,
        source_opponent: opponent,
        player_id: playerId,
        schedule_game_id: resolved.verified
          ? resolved.mapping!.schedule_game_id
          : null,
        team_id: resolved.teamId,
        opponent_team_id: resolved.opponentId,
        season: SEASON,
        season_type: 'regular',
        week: week!,
        position,
        kickoff: resolved.verified ? resolved.mapping!.kickoff : null,
        game_played: true,
        fantasy_points: data.numeric(
          row,
          dst ? 'DK DST Fantasy Points' : 'DK Fantasy Points',
        ),
        score_quality: scoreQuality,
        unresolved_reasons: [
          ...(!dst && !playerId ? ['reviewed_canonical_player_required'] : []),
          ...(!resolved.teamId || !resolved.opponentId
            ? ['canonical_team_mapping_required']
            : []),
          ...(!resolved.verified
            ? ['verified_season_week_game_mapping_and_kickoff_required']
            : []),
        ],
        stats,
        source_row: {
          ...row,
          source_player_key: sourceKey,
          source_game_key: resolved.sourceKey,
          identity_review: identity,
          game_mapping: resolved.mapping,
        },
      };
      (dst ? teamGames : playerGames).push(game);
      counts[row.sheet].weekly_rows++;
    }
  }
  const seen = new Map<string, SourceRow>();
  const seenWeeks = new Map<string, SourceRow>();
  for (const game of [...playerGames, ...teamGames]) {
    const identity =
      game.position === 'DST'
        ? (game.team_id ?? game.source_team)
        : (game.player_id ?? game.source_player_key);
    const key = JSON.stringify([
      game.position === 'DST' ? 'team' : 'player',
      game.schedule_game_id ?? game.source_game_key,
      identity,
    ]);
    const weekKey = JSON.stringify([
      game.position === 'DST' ? 'team' : 'player',
      game.season,
      game.season_type,
      game.week,
      identity,
    ]);
    if (seen.has(key))
      issue(
        'error',
        'duplicate_history_key',
        `Duplicate historical natural key; first row ${seen.get(key)!.sheet}:${seen.get(key)!.row_number}`,
        game.source_row,
      );
    if (seenWeeks.has(weekKey) && !seen.has(key))
      issue(
        'error',
        'duplicate_player_week',
        `Identity has multiple games in the same season/week`,
        game.source_row,
      );
    seen.set(key, game.source_row);
    seenWeeks.set(weekKey, game.source_row);
  }

  const dvp: {
    season: number;
    week: number;
    position: OffensePosition;
    source_game_key: string;
    defense: string;
    opponent: string;
    fantasy_points_allowed: number | null;
    derived_fantasy_points_allowed: number | null;
    difference: number | null;
    source_row: SourceRow;
  }[] = [];
  for (const position of POSITIONS) {
    const data = table(`DEF vs ${position}`, [
      'Defense',
      'Week',
      'Opponent',
      'DK Fantasy Points Allowed to Position',
    ]);
    if (!data) continue;
    for (const row of data.rows) {
      if (excluded(row) || Object.values(row.cells).every(missing)) continue;
      const week = data.numeric(row, 'Week');
      const defense = teamCode(data.get(row, 'Defense'));
      const opponent = teamCode(data.get(row, 'Opponent'));
      if (
        !validWeek(week, row) ||
        !defense ||
        !opponent ||
        defense === opponent
      )
        continue;
      const key = sourceGameKey(SEASON, week!, defense, opponent);
      const matching = playerGames.filter(
        (game) =>
          game.position === position &&
          game.source_game_key === key &&
          game.source_opponent === defense &&
          game.source_team === opponent,
      );
      const actual = data.numeric(row, 'DK Fantasy Points Allowed to Position');
      const derived =
        matching.length &&
        matching.every((game) => game.fantasy_points !== null)
          ? Math.round(
              matching.reduce((sum, game) => sum + game.fantasy_points!, 0) *
                100,
            ) / 100
          : null;
      const difference =
        actual === null || derived === null
          ? null
          : Math.round((derived - actual) * 100) / 100;
      if (difference !== null && Math.abs(difference) > 0.02)
        issue(
          'warning',
          'dvp_mismatch',
          `Derived ${derived} versus workbook ${actual}; source pool/coverage requires review`,
          row,
        );
      dvp.push({
        season: SEASON,
        week: week!,
        position,
        source_game_key: key,
        defense,
        opponent,
        fantasy_points_allowed: actual,
        derived_fantasy_points_allowed: derived,
        difference,
        source_row: row,
      });
      counts[row.sheet].weekly_rows++;
    }
  }
  const allGames = [...playerGames, ...teamGames];
  const countBy = (values: string[]) =>
    values.reduce<Record<string, number>>((result, key) => {
      result[key] = (result[key] ?? 0) + 1;
      return result;
    }, {});
  const unresolvedPlayers = [
    ...new Set(
      playerGames
        .filter((game) => !game.player_id)
        .map((game) => game.source_player_key!),
    ),
  ].sort();
  const unresolvedGames = [
    ...new Set(
      allGames
        .filter((game) => !game.schedule_game_id)
        .map((game) => game.source_game_key),
    ),
  ].sort();
  const unresolvedTeams = [
    ...new Set(
      allGames.flatMap((game) => [
        ...(!game.team_id ? [game.source_team] : []),
        ...(!game.opponent_team_id ? [game.source_opponent] : []),
      ]),
    ),
  ].sort();
  const errors = issues.filter((item) => item.severity === 'error').length;
  const report = {
    source_rows_by_sheet: counts,
    player_games: playerGames.length,
    team_games: teamGames.length,
    schedule_games: schedule.length,
    unique_source_players: new Set(
      playerGames.map((game) => game.source_player_key),
    ).size,
    rows_by_position_week: countBy(
      allGames.map((game) => `${game.position}:${game.week}`),
    ),
    unresolved_players: unresolvedPlayers,
    unresolved_games: unresolvedGames,
    unresolved_teams: unresolvedTeams,
    missing_fantasy_points: allGames.filter(
      (game) => game.fantasy_points === null,
    ).length,
    missing_fumbles_lost: playerGames.filter(
      (game) => game.stats.fumbles_lost === null,
    ).length,
    partial_dst_rows: teamGames.length,
    missing_kickoffs: allGames.filter((game) => game.kickoff === null).length,
    dvp_rows: dvp.length,
    dvp_mismatches: dvp.filter(
      (row) => row.difference !== null && Math.abs(row.difference) > 0.02,
    ).length,
    issue_counts: countBy(issues.map((item) => item.code)),
    errors,
    missing_source_url: sourceUrl === null,
    unsupported_publish_provider: provider !== RESEARCH_PROVIDER,
    publishable:
      sourceUrl !== null &&
      provider === RESEARCH_PROVIDER &&
      allGames.length > 0 &&
      errors === 0 &&
      !unresolvedPlayers.length &&
      !unresolvedGames.length &&
      !unresolvedTeams.length,
  };
  const manifest: ResearchManifest = {
    input_hash: inputHash,
    provider_id: provider,
    source_url: sourceUrl,
    retrieved_at: retrievedAt,
    metadata: {
      contract_version: RESEARCH_CONTRACT_VERSION,
      profile: '2025-regular-workbook',
      workbook_hash: workbook.workbook_sha256,
      input_file: workbook.input_file,
      state: 'draft',
      source_precedence: 'reject_existing_other_provider',
      report,
      mappings,
      score_limitations: ['offense_missing_fumbles_lost', 'partial_dst'],
      source_cutoff_note:
        'retrieved_at is import availability; kickoff is never inferred from week or retrieval time',
    },
  };
  const toRow = (game: ResearchGame): HistoricalResearchRow => ({
    schedule_game_id: game.schedule_game_id!,
    season: game.season,
    week: game.week,
    team_id: game.team_id!,
    opponent_team_id: game.opponent_team_id!,
    stats: game.stats,
    fantasy_points: game.fantasy_points,
    provider_id: provider,
    provider_updated_at: null,
    source_row: game.source_row,
  });
  // The payload is null until the WHOLE import is valid. Never expose a partial publish set.
  const rpc: ResearchRpcPayload | null = report.publishable
    ? {
        manifest,
        player_rows: playerGames.map((game) => ({
          ...toRow(game),
          player_id: game.player_id!,
        })),
        team_rows: teamGames.map(toRow),
      }
    : null;
  return {
    format: RESEARCH_CONTRACT_VERSION,
    manifest,
    report,
    issues,
    player_games: playerGames,
    team_games: teamGames,
    schedule,
    dvp,
    history: allGames.map((game) => ({
      playerId:
        game.position === 'DST'
          ? `research:dst:${game.team_id ?? game.source_team}`
          : (game.player_id ?? `research:player:${game.source_player_key}`),
      teamId: game.team_id ?? game.source_team,
      opponentTeamId: game.opponent_team_id ?? game.source_opponent,
      gameId: game.schedule_game_id ?? `research:game:${game.source_game_key}`,
      position: game.position,
      season: game.season,
      week: game.week,
      kickoff: game.kickoff,
      availableAt: retrievedAt,
      sourceUpdatedAt: null,
      completedAt: null,
      gamePlayed: true,
      fantasyPoints: game.fantasy_points,
      rushingAttempts: game.stats.rushing_attempts ?? null,
      targets: game.stats.targets ?? null,
      snapCount: game.stats.snap_count ?? null,
      scoreQuality:
        game.score_quality === 'source_reported'
          ? 'complete'
          : game.score_quality,
      sourceRow: {
        sheet: game.source_row.sheet,
        row_number: game.source_row.row_number,
      },
    })),
    source_sheets: workbook.sheets,
    mapping_template: {
      players: [...new Set(playerGames.map((game) => game.source_player_key!))]
        .sort()
        .map(
          (key) =>
            players.get(key) ?? {
              source_player_key: key,
              player_id: null,
              reviewed: false,
              review_note: null,
              provider_id: null,
              external_id: null,
            },
        ),
      teams: [
        ...new Set(
          allGames.flatMap((game) => [game.source_team, game.source_opponent]),
        ),
      ]
        .sort()
        .map((team) => teams.get(team) ?? { source_team: team, team_id: team }),
      games: [
        ...new Map(
          allGames.map((game) => [game.source_game_key, game]),
        ).values(),
      ]
        .sort((a, b) => a.source_game_key.localeCompare(b.source_game_key))
        .map(
          (game) =>
            games.get(game.source_game_key) ?? {
              source_game_key: game.source_game_key,
              schedule_game_id: null,
              season: SEASON,
              season_type: 'regular' as const,
              week: game.week,
              home_team_id: null,
              away_team_id: null,
              kickoff: null,
            },
        ),
      exclusions: mappings.exclusions,
    },
    rpc,
  };
}
export type ResearchImport = ReturnType<typeof normalizeResearchWorkbook>;

export function researchPublishPayload(
  result: ResearchImport,
): ResearchRpcPayload {
  if (!result.report.publishable || !result.rpc)
    throw new Error(
      'Research import is unresolved or invalid. Review report and explicit mappings before publish.',
    );
  return result.rpc;
}

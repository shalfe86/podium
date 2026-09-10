import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  normalizeResearchWorkbook, researchMappingsSchema, researchNumber, researchPublishPayload,
  sourceGameKey, sourcePlayerKey, stableResearchJson,
  type ResearchMappings, type ResearchWorkbook,
} from '../lib/domain/research-data';
import { parseResearchArgs, researchInputHash, runResearchImport } from '../scripts/import-research-data';

const PLAYER = '11111111-1111-4111-8111-111111111111';
const GAME = '22222222-2222-4222-8222-222222222222';
const GAME2 = '33333333-3333-4333-8333-333333333333';
const HASH = 'a'.repeat(64);
const NOW = '2026-09-07T20:00:00Z';
const SOURCE = 'https://example.com/research.xlsx';
const OFFENSE = ['Player', '2026 Team', '2025 Team', 'Position', 'Week', 'Opponent',
  'DK Fantasy Points', 'Passing Yards', 'Passing TD', 'Interceptions', 'Rushing Attempts',
  'Rushing Yards', 'Rushing TD', 'Targets', 'Receptions', 'Receiving Yards', 'Receiving TD',
  'Fumbles Lost', 'DK Bonuses', 'Game Played', 'Active/Injury Status', 'Snap Count',
  '2025 Total FP', '2025 PPG', '2025 Games', '2025 Pos Rank', '2025 Last-4 PPG', '2025 Median'];
const DST = ['Defense', 'Week', 'Opponent', 'Points Allowed', 'Sacks', 'Interceptions',
  'Fumble Recoveries', 'Defensive TD', 'Safeties', 'Kick/Punt Return TD', 'DK DST Fantasy Points'];
type Cells = ResearchWorkbook['sheets'][number]['rows'][number]['cells'];
function column(index: number): string {
  return index < 26 ? String.fromCharCode(65 + index) : `A${String.fromCharCode(65 + index - 26)}`;
}
function rawRow(headers: string[], values: Cells, rowNumber: number) {
  return { row_number: rowNumber, formulas: {}, errors: {},
    cells: Object.fromEntries(headers.map((name, index) => [column(index), values[name] ?? null])) };
}
function sheet(name: string, headers: string[], values: Cells[] = []) {
  return { name, rows: [{ row_number: 1, cells: Object.fromEntries(headers.map((name, index) => [column(index), name])), formulas: {}, errors: {} },
    ...values.map((row, i) => rawRow(headers, row, i + 2))] };
}
function fixture(): ResearchWorkbook {
  return {
    format: 'podium-workbook-raw-v1', input_file: 'fixture.xlsx', workbook_sha256: HASH, date_system: '1900',
    sheets: [
      ...(['QB', 'RB', 'WR', 'TE'] as const).map(position => sheet(position, OFFENSE, position === 'RB' ? [{
        Player: 'Ameer Abdullah', '2026 Team': 'JAX', '2025 Team': 'IND', Position: 'RB', Week: 5, Opponent: 'LV',
        'DK Fantasy Points': 0, 'Rushing Attempts': 0, Targets: null, Receptions: 0, 'Rushing Yards': -2,
        'Game Played': true, 'Snap Count': 5, '2025 Total FP': 37.9, '2025 PPG': 2.92, '2025 Games': 13,
      }] : [])),
      sheet('DST', DST, [{ Defense: 'LV', Week: 5, Opponent: 'IND', Sacks: 1.5, 'DK DST Fantasy Points': 1.5 }]),
      ...(['QB', 'RB', 'WR', 'TE'] as const).map(position => sheet(`DEF vs ${position}`,
        ['Defense', 'Week', 'Opponent', 'DK Fantasy Points Allowed to Position'], position === 'RB'
          ? [{ Defense: 'LV', Week: 5, Opponent: 'IND', 'DK Fantasy Points Allowed to Position': 0 }] : [])),
      sheet('2025 Schedule', ['Week', 'Date', 'Away Team', 'Home Team', 'Game Time', 'Final Score', 'Game Identifier'],
        [{ Week: 5, 'Away Team': 'IND', 'Home Team': 'LV', 'Game Identifier': '2025_05_IND_LV' }]),
    ],
  };
}
function mappings(): ResearchMappings {
  return researchMappingsSchema.parse({
    players: [{ source_player_key: sourcePlayerKey('Ameer Abdullah', 'RB', 'IND'), player_id: PLAYER,
      reviewed: true, review_note: 'Reviewed canonical catalog provider record ESPN:123; historical IND team.' }],
    teams: [{ source_team: 'IND', team_id: 'IND' }, { source_team: 'LV', team_id: 'LV' }],
    games: [{ source_game_key: sourceGameKey(2025, 5, 'IND', 'LV'), schedule_game_id: GAME,
      season: 2025, season_type: 'regular', week: 5, home_team_id: 'IND', away_team_id: 'LV',
      kickoff: '2025-10-05T17:00:00Z' }],
  });
}
function normalize(workbook = fixture(), canonical: unknown = {}) {
  return normalizeResearchWorkbook(workbook, { input_hash: HASH, retrieved_at: NOW, source_url: SOURCE, mappings: canonical });
}
function getSheet(workbook: ResearchWorkbook, name = 'RB') { return workbook.sheets.find(sheet => sheet.name === name)!; }

void test('missing values remain null, genuine zero survives, and invalid numbers fail', () => {
  for (const value of [undefined, null, '', ' ', 'N/A', '-', '—']) assert.equal(researchNumber(value), null);
  assert.equal(researchNumber(0), 0);
  assert.equal(researchNumber('0'), 0);
  assert.equal(researchNumber('-2.5'), -2.5);
  for (const value of [true, false, '12 cats', 'Infinity', '0x10', Number.NaN]) assert.throws(() => researchNumber(value));
  const result = normalize();
  assert.equal(result.player_games[0].fantasy_points, 0);
  assert.equal(result.player_games[0].stats.targets, null);
  assert.equal(result.player_games[0].stats.rushing_attempts, 0);
  assert.equal(result.player_games[0].stats.rushing_yards, -2);
  assert.equal(result.player_games[0].stats.fumbles_lost, null);
});

void test('2025 team and historical position survive while season summaries stay audit-only', () => {
  const original = fixture();
  const snapshot = structuredClone(original);
  const result = normalize(original);
  const row = result.player_games[0];
  assert.equal(row.source_team, 'IND');
  assert.equal(row.season, 2025);
  assert.equal(row.stats.position, 'RB');
  assert.equal(row.stats.game_played, true);
  assert.equal(row.source_row.cells.B, 'JAX');
  assert.equal(row.source_row.cells.W, 37.9);
  assert.equal('2025 Total FP' in row.stats, false);
  assert.equal('2025 PPG' in row.stats, false);
  assert.equal(result.history[0].availableAt, NOW);
  assert.equal(result.history[0].kickoff, null);
  assert.equal(result.history[0].teamId, 'IND');
  assert.deepEqual(original, snapshot);
});

void test('placeholders, did-not-play, and appended projection tables never become weekly history', () => {
  const workbook = fixture();
  const rb = getSheet(workbook);
  rb.rows.push(rawRow(OFFENSE, { Player: 'Rookie', Position: 'RB', '2026 Team': 'IND', 'Game Played': false }, 3));
  rb.rows.push(rawRow(OFFENSE, { Player: 'Ameer Abdullah', Position: 'RB', Week: 6, '2025 Team': 'IND', Opponent: 'LV', 'Game Played': false }, 4));
  rb.rows.push({ row_number: 5, formulas: {}, errors: {}, cells: { A: 'Player', E: 'Source 1' } });
  rb.rows.push(rawRow(OFFENSE, { Player: '2026 Projected', Position: 'RB', Week: 5, '2025 Team': 'IND',
    Opponent: 'LV', 'DK Fantasy Points': 300, 'Game Played': true }, 6));
  const result = normalize(workbook);
  assert.equal(result.player_games.length, 1);
  assert.equal(result.report.source_rows_by_sheet.RB.excluded_rows, 4);
  assert.equal(result.source_sheets.find(sheet => sheet.name === 'RB')!.rows.length, 6);
});

void test('no implicit name-only publication; every unresolved row has an explicit reason', () => {
  const draft = normalize();
  assert.equal(draft.rpc, null);
  assert.equal(draft.report.unresolved_players.length, 1);
  assert.ok(draft.player_games[0].unresolved_reasons.includes('reviewed_canonical_player_required'));
  assert.throws(() => researchPublishPayload(draft), /unresolved/);
  for (const review of [{ reviewed: false, review_note: 'Has a UUID' }, { reviewed: true, review_note: '   ' }]) {
    const canonical = mappings();
    Object.assign(canonical.players[0], review);
    assert.equal(normalize(fixture(), canonical).rpc, null);
  }
  const canonical = mappings();
  canonical.players[0].player_id = 'Ameer Abdullah';
  assert.throws(() => normalize(fixture(), canonical));
});

void test('explicit canonical mapping produces schema-compatible rows and retains complete source evidence', () => {
  const result = normalize(fixture(), mappings());
  const payload = researchPublishPayload(result);
  assert.deepEqual(Object.keys(payload).sort(), ['manifest', 'player_rows', 'team_rows']);
  const row = payload.player_rows[0];
  assert.deepEqual(Object.keys(row).sort(), ['schedule_game_id', 'player_id', 'season', 'week', 'team_id',
    'opponent_team_id', 'stats', 'fantasy_points', 'provider_id', 'provider_updated_at', 'source_row'].sort());
  assert.equal(row.player_id, PLAYER);
  assert.equal(row.schedule_game_id, GAME);
  assert.equal(row.team_id, 'IND');
  assert.equal(row.provider_id, 'research-workbook');
  assert.equal(row.provider_updated_at, null);
  assert.equal(row.source_row.row_number, 2);
  assert.equal(row.source_row.identity_review!.reviewed, true);
  assert.equal(payload.team_rows[0].stats.points_allowed, null);
  assert.equal(payload.team_rows[0].stats.fantasy_points_complete, false);
  assert.equal(result.history[1].scoreQuality, 'partial_dst');
});

void test('season, week, canonical pair, and missing kickoff errors block publication', () => {
  for (const patch of [{ season: 2026 }, { week: 6 }, { home_team_id: 'JAX' }, { kickoff: null }]) {
    const canonical = mappings();
    Object.assign(canonical.games[0], patch);
    const result = normalize(fixture(), canonical);
    assert.equal(result.rpc, null);
    assert.ok(result.issues.some(issue => issue.code === 'game_mapping_mismatch'));
  }
  for (const week of [0, 19, 1.5, '2026 projections']) {
    const workbook = fixture();
    getSheet(workbook).rows[1].cells.E = week;
    assert.equal(normalize(workbook, mappings()).rpc, null);
  }
  const workbook = fixture();
  getSheet(workbook, '2025 Schedule').rows[1].cells.G = '2026_05_IND_LV';
  assert.ok(normalize(workbook).issues.some(issue => issue.code === 'season_game_mismatch'));
});

void test('duplicate source and canonical keys are not silently deduplicated', () => {
  const workbook = fixture();
  getSheet(workbook).rows.push({ ...structuredClone(getSheet(workbook).rows[1]), row_number: 3 });
  const result = normalize(workbook, mappings());
  assert.equal(result.player_games.length, 2);
  assert.equal(result.rpc, null);
  assert.ok(result.issues.some(issue => issue.code === 'duplicate_history_key'));
  const canonical = mappings();
  canonical.players.push({ ...canonical.players[0] });
  assert.throws(() => normalize(fixture(), canonical), /Duplicate player mapping/);
});

void test('different source identities mapping to the same player in the same season/week are rejected', () => {
  const workbook = fixture();
  getSheet(workbook).rows.push(rawRow(OFFENSE, { Player: 'A. Abdullah', '2025 Team': 'JAX', Position: 'RB',
    Week: 5, Opponent: 'LV', 'Game Played': true, 'DK Fantasy Points': 2 }, 3));
  const schedule = getSheet(workbook, '2025 Schedule');
  schedule.rows.push({ row_number: 3, cells: { A: 5, C: 'JAX', D: 'LV', G: '2025_05_JAX_LV' }, formulas: {}, errors: {} });
  const canonical = mappings();
  canonical.players.push({ ...canonical.players[0], source_player_key: sourcePlayerKey('A. Abdullah', 'RB', 'JAX') });
  canonical.teams.push({ source_team: 'JAX', team_id: 'JAX' });
  canonical.games.push({ ...canonical.games[0], source_game_key: sourceGameKey(2025, 5, 'JAX', 'LV'),
    schedule_game_id: GAME2, home_team_id: 'JAX' });
  const result = normalize(workbook, canonical);
  assert.ok(result.issues.some(issue => issue.code === 'duplicate_player_week'));
  assert.equal(result.rpc, null);
});

void test('reviewed exclusions retain source rows and explain corrections', () => {
  const workbook = fixture();
  getSheet(workbook).rows.push({ ...structuredClone(getSheet(workbook).rows[1]), row_number: 3 });
  const canonical = mappings();
  canonical.exclusions.push({ sheet: 'RB', row_number: 3, reason: 'Duplicate source row reviewed against original.' });
  const result = normalize(workbook, canonical);
  assert.equal(result.report.publishable, true);
  assert.equal(result.player_games.length, 1);
  assert.ok(result.issues.some(issue => issue.code === 'reviewed_exclusion'));
  assert.equal(result.source_sheets.find(sheet => sheet.name === 'RB')!.rows.length, 3);
});

void test('numeric formula caches and Excel errors are retained but cannot silently become history stats', () => {
  const workbook = fixture();
  getSheet(workbook).rows[1].formulas = { K: { text: 'SUM(1,2)', attributes: {} } };
  getSheet(workbook).rows[1].errors = { N: '#VALUE!' };
  const result = normalize(workbook, mappings());
  assert.equal(result.player_games[0].stats.rushing_attempts, null);
  assert.equal(result.player_games[0].stats.targets, null);
  assert.equal(result.report.publishable, false);
  assert.equal(result.player_games[0].source_row.formulas.K.text, 'SUM(1,2)');
});

void test('DvP checks use weekly points and preserve missing sums instead of inventing zero', () => {
  const valid = normalize();
  assert.equal(valid.dvp[0].derived_fantasy_points_allowed, 0);
  assert.equal(valid.dvp[0].difference, 0);
  const workbook = fixture();
  getSheet(workbook).rows[1].cells.G = null;
  assert.equal(normalize(workbook).dvp[0].derived_fantasy_points_allowed, null);
  getSheet(workbook).rows[1].cells.G = 3;
  assert.equal(normalize(workbook).report.dvp_mismatches, 1);
});

void test('normalization and row keys are idempotent; hashes include mappings and converted data', () => {
  const workbook = fixture();
  const canonical = mappings();
  assert.deepEqual(normalize(workbook, canonical), normalize(workbook, canonical));
  const hash = researchInputHash(workbook, canonical, SOURCE);
  assert.equal(hash, researchInputHash(structuredClone(workbook), structuredClone(canonical), SOURCE));
  const changed = structuredClone(workbook);
  getSheet(changed).rows[1].cells.G = 1;
  assert.notEqual(hash, researchInputHash(changed, canonical, SOURCE));
  canonical.players[0].review_note = 'Updated evidence';
  assert.notEqual(hash, researchInputHash(workbook, canonical, SOURCE));
  assert.equal(stableResearchJson({ b: 2, a: null }), stableResearchJson({ a: null, b: 2 }));
});

void test('dry-run/validate never invoke RPC; publish invokes exactly one atomic call and surfaces failure', async () => {
  const valid = normalize(fixture(), mappings());
  let calls = 0;
  const client = { rpc: async (name: string, payload: unknown) => {
    calls++;
    assert.equal(name, 'import_research_history');
    assert.equal(payload, valid.rpc);
    return { data: { manifest_id: 1, already_imported: false, players_inserted: 1, teams_inserted: 1 }, error: null };
  } };
  await runResearchImport(valid, undefined, client);
  await runResearchImport(valid, 'validate', client);
  assert.equal(calls, 0);
  await assert.rejects(runResearchImport(normalize(), 'publish', client), /unresolved/);
  assert.equal(calls, 0);
  await runResearchImport(valid, 'publish', client);
  assert.equal(calls, 1);
  await assert.rejects(runResearchImport(valid, 'publish', { rpc: async () => ({ data: null, error: { message: 'Conflict' } }) }), /Atomic research import failed/);
});

void test('CLI defaults to draft and rejects conflicting or misspelled mutation flags', () => {
  assert.equal(parseResearchArgs([]).mode, 'dry-run');
  assert.equal(parseResearchArgs(['--mode', 'publish']).mode, 'publish');
  assert.throws(() => parseResearchArgs(['--publish', '--dry-run']), /one mode/);
  assert.throws(() => parseResearchArgs(['--publsih']), /Unknown/);
  assert.throws(() => parseResearchArgs(['--mappings']), /Missing value/);
  assert.equal(normalizeResearchWorkbook(fixture(), { input_hash: HASH, retrieved_at: NOW, mappings: mappings() }).rpc, null);
});

void test('stdlib workbook reader handles sparse cells, rich strings, booleans, formula caches and errors read-only', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'podium-xlsx-test-'));
  const path = join(directory, 'fixture.xlsx');
  const python = process.env.PODIUM_PYTHON ?? '/Users/stevehalfen/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3';
  const builder = `import sys,zipfile
p=sys.argv[1]
with zipfile.ZipFile(p,'w') as z:
 z.writestr('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Example" sheetId="1" r:id="rId1"/></sheets></workbook>')
 z.writestr('xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')
 z.writestr('xl/sharedStrings.xml','<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><r><t>Josh </t></r><r><t>Allen</t></r></si></sst>')
 z.writestr('xl/worksheets/sheet1.xml','<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>0</v></c><c r="D1" t="b"><v>1</v></c><c r="F1"><f>1+2</f><v>3</v></c><c r="G1" t="e"><v>#N/A</v></c><c r="H1" t="inlineStr"><is><t>inline</t></is></c><c r="I1"/></row></sheetData></worksheet>')
`;
  try {
    execFileSync(python, ['-c', builder, path]);
    const reader = new URL('../scripts/read-research-workbook.py', import.meta.url);
    const read = () => JSON.parse(execFileSync(python, [reader.pathname, path], { encoding: 'utf8' })) as ResearchWorkbook;
    const first = read();
    const row = first.sheets[0].rows[0];
    assert.deepEqual(row.cells, { A: 'Josh Allen', C: 0, D: true, F: 3, G: null, H: 'inline', I: null });
    assert.equal(row.formulas.F.text, '1+2');
    assert.equal(row.errors.G, '#N/A');
    assert.deepEqual(first, read());
  } finally { await rm(directory, { recursive: true, force: true }); }
});

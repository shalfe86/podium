/** Offline by default. Existing populated Podium history must NOT be reimported. */
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  normalizeResearchWorkbook,
  RESEARCH_CONTRACT_VERSION,
  RESEARCH_PROVIDER,
  researchMappingsSchema,
  researchPublishPayload,
  researchWorkbookSchema,
  stableResearchJson,
  type ResearchImport,
  type ResearchRpcPayload,
} from '../lib/domain/research-data';

const run = promisify(execFile);
export type ImportMode = 'validate' | 'dry-run' | 'publish';
export interface ResearchRpcClient {
  rpc(
    name: 'import_research_history',
    payload: ResearchRpcPayload,
  ): PromiseLike<{
    data: unknown;
    error: { message: string } | null;
  }>;
}

/** One RPC only; no retries, fallback upserts, or client creation in draft modes. */
export async function runResearchImport(
  result: ResearchImport,
  mode: ImportMode = 'dry-run',
  client?: ResearchRpcClient,
) {
  if (mode !== 'publish')
    return { mode, report: result.report, published: false };
  const payload = researchPublishPayload(result);
  if (!client)
    throw new Error(
      'Publish requires an explicitly supplied server RPC client',
    );
  const response = await client.rpc('import_research_history', payload);
  if (response.error)
    throw new Error(`Atomic research import failed: ${response.error.message}`);
  return {
    mode,
    report: result.report,
    published: true,
    result: response.data,
  };
}

export function parseResearchArgs(args: string[]): {
  mode: ImportMode;
  values: Map<string, string>;
} {
  const values = new Map<string, string>();
  const valueFlags = new Set([
    '--workbook',
    '--input',
    '--output',
    '--mappings',
    '--write-mapping-template',
    '--source-url',
    '--retrieved-at',
    '--python',
    '--mode',
  ]);
  let mode: ImportMode = 'dry-run';
  let modeSet = false;
  const setMode = (value: string) => {
    if (!['validate', 'dry-run', 'publish'].includes(value))
      throw new Error(`Invalid mode: ${value}`);
    if (modeSet) throw new Error('Specify only one mode');
    mode = value as ImportMode;
    modeSet = true;
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--publish' || arg === '--dry-run' || arg === '--validate') {
      setMode(arg.slice(2));
      continue;
    }
    if (!valueFlags.has(arg)) throw new Error(`Unknown option: ${arg}`);
    const value = args[++i];
    if (!value || value.startsWith('--'))
      throw new Error(`Missing value for ${arg}`);
    if (values.has(arg)) throw new Error(`Repeated option: ${arg}`);
    values.set(arg, value);
    if (arg === '--mode') setMode(value);
  }
  if (values.has('--input') && values.has('--workbook'))
    throw new Error('Use --input or --workbook, not both');
  return { mode, values };
}

export function researchInputHash(
  workbook: unknown,
  mappings: unknown,
  sourceUrl: string | null,
) {
  // Include normalized parser output as well as the XLSX hash: edited intermediate
  // JSON cannot reuse an existing manifest hash. Retrieval time is not input data.
  return createHash('sha256')
    .update(
      stableResearchJson({
        contract_version: RESEARCH_CONTRACT_VERSION,
        workbook,
        mappings,
        provider_id: RESEARCH_PROVIDER,
        source_url: sourceUrl,
      }),
    )
    .digest('hex');
}

export async function main(args = process.argv.slice(2)) {
  if (args.includes('--help')) {
    console.log(`Offline Podium research import (draft/dry-run by default)
  node --import tsx scripts/import-research-data.ts --workbook FILE.xlsx --output FILE.json
  --python PATH                 Python 3 executable (standard library only)
  --input FILE.json             Raw JSON from read-research-workbook.py instead of XLSX
  --mappings FILE.json          Explicit reviewed canonical player/team/game mappings
  --write-mapping-template FILE Write an unresolved template for review
  --source-url URL              Provenance URL, required for publication
  --retrieved-at ISO_TIMESTAMP  Actual import availability timestamp (default: now)
  --mode validate|dry-run|publish (or --validate/--dry-run/--publish)
  --output FILE.json            Auditable normalized JSON; refuses to overwrite a file

Validate reports errors/unresolved mappings with exit code 2. Dry-run never
creates a database client. Only publish can call the atomic server RPC.
Do NOT reimport the currently populated Podium database. Use publication only
for explicitly approved missing history after reviewing source precedence.`);
    return;
  }
  const { mode, values } = parseResearchArgs(args);
  const rawPath = values.get('--input');
  let raw: unknown;
  if (rawPath) raw = JSON.parse(await readFile(resolve(rawPath), 'utf8'));
  else {
    const workbookPath = resolve(
      values.get('--workbook') ?? 'Podium_2026_NFL_Fantasy_Data_Updated.xlsx',
    );
    const { stdout } = await run(
      values.get('--python') ?? process.env.PODIUM_PYTHON ?? 'python3',
      [
        fileURLToPath(new URL('./read-research-workbook.py', import.meta.url)),
        workbookPath,
      ],
      { maxBuffer: 128 * 1024 * 1024 },
    );
    raw = JSON.parse(stdout);
  }
  const workbook = researchWorkbookSchema.parse(raw);
  const mappingPath = values.get('--mappings');
  const mappings = researchMappingsSchema.parse(
    mappingPath ? JSON.parse(await readFile(resolve(mappingPath), 'utf8')) : {},
  );
  const sourceUrl = values.get('--source-url') ?? null;
  const result = normalizeResearchWorkbook(workbook, {
    input_hash: researchInputHash(workbook, mappings, sourceUrl),
    retrieved_at: values.get('--retrieved-at') ?? new Date().toISOString(),
    source_url: sourceUrl,
    mappings,
  });
  // New local files only. Never overwrite the workbook, mapping input or an audit.
  if (values.has('--output'))
    await writeFile(
      resolve(values.get('--output')!),
      JSON.stringify(result, null, 2) + '\n',
      { flag: 'wx' },
    );
  if (values.has('--write-mapping-template'))
    await writeFile(
      resolve(values.get('--write-mapping-template')!),
      JSON.stringify(result.mapping_template, null, 2) + '\n',
      { flag: 'wx' },
    );

  let client: ResearchRpcClient | undefined;
  if (mode === 'publish') {
    researchPublishPayload(result); // Fail before reading credentials or creating any client.
    const url =
      process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key)
      throw new Error('Publish requires Supabase server environment variables');
    const { createClient } = await import('@supabase/supabase-js');
    const db = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    client = { rpc: (name, payload) => db.rpc(name, payload) };
  }
  const outcome = await runResearchImport(result, mode, client);
  console.log(
    JSON.stringify(
      { ...outcome, input_hash: result.manifest.input_hash },
      null,
      2,
    ),
  );
  if (mode === 'validate' && !result.report.publishable) process.exitCode = 2;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main().catch((error) => {
    console.error(
      error instanceof Error ? error.message : 'Research import failed',
    );
    process.exitCode = 1;
  });
}

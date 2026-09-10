/**
 * Operator recovery (server credentials required; no implicit env-file loading):
 * node --conditions=react-server --import tsx scripts/reconcile-slate.ts \
 *   --slate <uuid> --reason "Recover missed final boxscore" --window-hours 48
 *
 * Preview first, then repeat with --apply to write. Add --correct-final only
 * when intentionally fetching/correcting stored final games. The same 55s
 * lease and version-checked scoring apply; a final slate is never reopened.
 * The default 14h lookback may be extended to at most 168h after slate lock.
 *
 * Operational signals: investigate consecutive failed/partial attempts, any
 * attempt_log failure, running attempts older than two minutes, and nonfinal
 * slates within one hour of the normal 14h cutoff. Retry after lease expiry;
 * do not edit versions or statuses to force reconciliation.
 */
import { pathToFileURL } from 'node:url';
import {
  createSyncDependencies,
  MAX_RECONCILE_WINDOW_HOURS,
  sanitizedSyncError,
  syncSlate,
  validateSyncOptions,
  type SyncDependencies,
  type SyncOptions,
} from '../lib/server/sync-service';

export const RECONCILE_USAGE = `Usage: node --conditions=react-server --import tsx scripts/reconcile-slate.ts
  --slate <uuid> --reason <text> [--window-hours <14-${MAX_RECONCILE_WINDOW_HOURS}>]
  [--dry-run | --apply] [--correct-final]

Dry run is the default: no lease, attempt, fetch audit, score, or slate writes.
--apply authorizes writes using the configured server credentials.
--correct-final explicitly includes stored final games; requires complete final summaries.
Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the operator environment.`;

export function parseReconcileArgs(args: string[]) {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  const valueFlags = new Set(['--slate', '--reason', '--window-hours']);
  const booleanFlags = new Set(['--apply', '--dry-run', '--correct-final']);
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (values.has(arg) || flags.has(arg))
      throw new Error('Duplicate reconciliation option');
    if (booleanFlags.has(arg)) {
      flags.add(arg);
      continue;
    }
    if (!valueFlags.has(arg))
      throw new Error('Unknown reconciliation option; use --help');
    const value = args[++index];
    if (!value || value.startsWith('--'))
      throw new Error('Missing reconciliation option value');
    values.set(arg, value);
  }
  const slateId = values.get('--slate');
  if (
    !slateId ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      slateId,
    )
  )
    throw new Error('An explicit slate UUID is required');
  if (flags.has('--apply') && flags.has('--dry-run'))
    throw new Error('Choose --apply or --dry-run, not both');
  const options: Extract<SyncOptions, { mode: 'reconcile' }> = {
    mode: 'reconcile',
    reason: values.get('--reason') ?? '',
    apply: flags.has('--apply'),
    correctFinal: flags.has('--correct-final'),
    ...(values.has('--window-hours')
      ? { windowHours: Number(values.get('--window-hours')) }
      : {}),
  };
  validateSyncOptions(options);
  return { slateId, options };
}

export async function runReconciliation(
  args: string[],
  dependencies: SyncDependencies,
) {
  const { slateId, options } = parseReconcileArgs(args);
  return syncSlate(slateId, dependencies, options);
}

async function main() {
  if (process.argv.slice(2).includes('--help')) {
    console.log(RECONCILE_USAGE);
    return;
  }
  // Validate before initializing privileged dependencies or accessing any data.
  let parsed: ReturnType<typeof parseReconcileArgs>;
  try {
    parsed = parseReconcileArgs(process.argv.slice(2));
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : 'Invalid reconciliation options',
    );
    process.exitCode = 1;
    return;
  }
  try {
    const result = await syncSlate(
      parsed.slateId,
      await createSyncDependencies(),
      parsed.options,
    );
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== 'succeeded') process.exitCode = 1;
  } catch (error) {
    console.error(sanitizedSyncError(error, 'reconciliation_setup'));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  void main();

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Position } from '../domain/types';
import type { DEFAULT_RULES } from '../domain/scoring';
import type { LiveSportsDataProvider } from '../providers/sports-data';
import { prepareGameChanges, preparePlayerChanges } from './live-state';

export const SYNC_WINDOW_HOURS = 14;
export const MAX_RECONCILE_WINDOW_HOURS = 7 * 24;
const LEASE_MS = 55_000;
const SLATE_FIELDS = 'id,status,lock_at,scoring_rules_id,stats_version';

type Statistics = Awaited<ReturnType<LiveSportsDataProvider['statistics']>> & {
  failedGameIds?: string[];
};
export interface SyncProvider extends LiveSportsDataProvider {
  statisticsForSync?(
    gameIds: string[],
    options: { includeFinal: boolean },
  ): Promise<Statistics>;
}
export interface SyncDependencies {
  db: SupabaseClient;
  providerId: string;
  // A dry-run provider must not write fetch audits (or any other data).
  provider: (options: {
    dryRun: boolean;
  }) => SyncProvider | Promise<SyncProvider>;
  calculateContest: (
    league: string,
    slate: string,
    final: boolean,
  ) => Promise<unknown>;
  now?: () => number;
  log?: (record: Record<string, unknown>) => void;
  providerTimeoutMs?: number;
}
export type SyncOptions =
  | { mode?: 'cron' }
  | {
      mode: 'reconcile';
      reason: string;
      apply?: boolean;
      windowHours?: number;
      correctFinal?: boolean;
    };
export type SyncStatus = 'succeeded' | 'partial' | 'failed' | 'skipped';
export interface SyncResult {
  slateId: string;
  status: SyncStatus;
  dryRun: boolean;
  updated: boolean;
  gamesRequested: number;
  gamesUpdated: number;
  playersUpdated: number;
  gamesPlanned: number;
  playersPlanned: number;
  leaguesScored: number;
  finalized: boolean;
  attemptRecorded: boolean;
  error?: string;
  skippedReason?: string;
}

class SyncError extends Error {}

// Never persist arbitrary SDK/provider exception text, URLs, headers, or stacks.
// Stages and these fixed classifications are sufficient to locate the failing step.
export function sanitizedSyncError(error: unknown, stage: string) {
  if (error instanceof SyncError) return error.message;
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : '';
  const code =
    name === 'TimeoutError' || name === 'AbortError'
      ? 'timeout'
      : message === 'Snapshot changed; retry scoring'
        ? 'snapshot changed; retry scoring'
        : 'operation failed';
  return `${stage}: ${code}`;
}

function safeDiagnosticText(value: unknown) {
  if (typeof value !== 'string' || !value) return undefined;
  return value
    .replace(/\bBearer\s+[^\s]+/gi, 'Bearer [REDACTED]')
    .replace(
      /([?&](?:authorization|api[_-]?key|key|password|secret|token)=)[^&\s]+/gi,
      '$1[REDACTED]',
    )
    .replace(/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+\b/g, '[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED]')
    .slice(0, 2_000);
}

function safeIngestError(error: unknown, status?: number) {
  const source =
    error && typeof error === 'object'
      ? (error as Record<string, unknown>)
      : {};
  const diagnostic: Record<string, unknown> = {};
  for (const field of ['name', 'code', 'message', 'details', 'hint', 'stack']) {
    const value = safeDiagnosticText(source[field]);
    if (value) diagnostic[field] = value;
  }
  if (typeof status === 'number') diagnostic.status = status;
  return diagnostic;
}

export function validateSyncOptions(options: SyncOptions) {
  if (options.mode !== 'reconcile')
    return {
      dryRun: false,
      windowHours: SYNC_WINDOW_HOURS,
      correctFinal: false,
      reason: null,
    };
  const reason = options.reason?.trim();
  if (
    !reason ||
    reason.length > 500 ||
    reason
      .split('')
      .some(
        (character) =>
          character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      )
  )
    throw new SyncError(
      'Reconciliation requires a reason of 1–500 characters without control characters',
    );
  const windowHours = options.windowHours ?? SYNC_WINDOW_HOURS;
  if (
    !Number.isInteger(windowHours) ||
    windowHours < SYNC_WINDOW_HOURS ||
    windowHours > MAX_RECONCILE_WINDOW_HOURS
  )
    throw new SyncError(
      `Reconciliation window must be an integer from ${SYNC_WINDOW_HOURS} to ${MAX_RECONCILE_WINDOW_HOURS} hours`,
    );
  return {
    dryRun: options.apply !== true,
    windowHours,
    correctFinal: options.correctFinal === true,
    reason,
  };
}

async function timeout<T>(work: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new SyncError('provider: timeout; retry after the lease expires'),
            ),
          milliseconds,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** One slate, one lease, one terminal operational record. No credentials are
 * loaded by this module until createSyncDependencies() is explicitly called. */
export async function syncSlate(
  slateId: string,
  dependencies: SyncDependencies,
  options: SyncOptions = {},
): Promise<SyncResult> {
  const policy = validateSyncOptions(options);
  const { db } = dependencies;
  const now = dependencies.now ?? Date.now;
  const startedAt = new Date(now()).toISOString();
  const log = (record: Record<string, unknown>) => {
    try {
      (dependencies.log ?? ((entry) => console.info(JSON.stringify(entry))))(
        record,
      );
    } catch {
      /* Diagnostic sinks must not interrupt scoring. */
    }
  };
  const result: SyncResult = {
    slateId,
    status: 'succeeded',
    dryRun: policy.dryRun,
    updated: false,
    gamesRequested: 0,
    gamesUpdated: 0,
    playersUpdated: 0,
    gamesPlanned: 0,
    playersPlanned: 0,
    leaguesScored: 0,
    finalized: false,
    attemptRecorded: false,
  };
  let stage = 'load_slate';
  let attemptId: number | string | undefined;
  let leaseStarted: number | undefined;
  let loggingFailed = false;
  let ingestStatus: number | undefined;
  const metadata = {
    mode: options.mode ?? 'cron',
    window_hours: policy.windowHours,
    correct_final: policy.correctFinal,
  };
  const checkLease = () => {
    if (
      !policy.dryRun &&
      (leaseStarted === undefined || now() - leaseStarted >= LEASE_MS)
    )
      throw new SyncError(
        'lease: expired; retry before further scoring writes',
      );
  };
  const skip = (reason: string) => {
    result.status = 'skipped';
    result.skippedReason = reason;
  };
  try {
    const initial = await db
      .from('slates')
      .select(SLATE_FIELDS)
      .eq('id', slateId)
      .single();
    if (initial.error) throw initial.error;
    let slate = initial.data;
    const age = now() - Date.parse(slate.lock_at);
    if (
      !Number.isFinite(age) ||
      age < 0 ||
      age > policy.windowHours * 3_600_000
    ) {
      skip('outside_sync_window');
      return result;
    }
    if (slate.status === 'final' && !policy.correctFinal) {
      skip('final_correction_requires_explicit_option');
      return result;
    }

    if (!policy.dryRun) {
      stage = 'claim_lease';
      leaseStarted = now();
      if (slate.status === 'final') {
        // claim_sync deliberately excludes final slates. This single conditional
        // UPDATE competes on the same lease column without reopening the slate.
        const claimed = await db
          .from('slates')
          .update({
            lease_until: new Date(leaseStarted + LEASE_MS).toISOString(),
          })
          .eq('id', slateId)
          .eq('status', 'final')
          .lte('lock_at', new Date(leaseStarted).toISOString())
          .or(
            `lease_until.is.null,lease_until.lt.${new Date(leaseStarted).toISOString()}`,
          )
          .select('id')
          .maybeSingle();
        if (claimed.error) throw claimed.error;
        if (!claimed.data) {
          skip('lease_not_acquired');
          return result;
        }
      } else {
        const claimed = await db.rpc('claim_sync', { slate: slateId });
        if (claimed.error) throw claimed.error;
        if (!claimed.data) {
          skip('lease_not_acquired');
          return result;
        }
      }
      try {
        const attempt = await db
          .from('provider_sync_attempts')
          .insert({
            slate_id: slateId,
            provider_id: dependencies.providerId,
            status: 'running',
            started_at: startedAt,
            metadata,
          })
          .select('id')
          .single();
        if (attempt.error) throw attempt.error;
        attemptId = attempt.data.id;
      } catch {
        loggingFailed = true;
        log({
          operation: 'sync_attempt_logging_failed',
          slateId,
          stage: 'start',
        });
      }
      stage = 'reload_slate';
      const fresh = await db
        .from('slates')
        .select(SLATE_FIELDS)
        .eq('id', slateId)
        .single();
      if (fresh.error) throw fresh.error;
      slate = fresh.data;
      if (slate.status === 'final' && !policy.correctFinal) {
        skip('slate_finalized');
        return result;
      }
      if (policy.reason) {
        stage = 'reconciliation_audit';
        const audit = await db.from('scoring_audit').insert({
          slate_id: slateId,
          actor_id: null,
          action: 'slate_reconciliation_requested',
          detail: {
            ...metadata,
            reason: policy.reason,
            attempt_id: attemptId ?? null,
            stats_version: slate.stats_version,
          },
        });
        if (audit.error) throw audit.error;
      }
      if (slate.status === 'upcoming') {
        stage = 'lock_slate';
        checkLease();
        const locked = await db.rpc('lock_slate', { slate: slateId });
        if (locked.error) throw locked.error;
      }
    }

    stage = 'load_games';
    const games = await db
      .from('games')
      .select('id,status,clock,home_score,away_score')
      .eq('slate_id', slateId);
    if (games.error) throw games.error;
    if (!games.data?.length) {
      skip('no_games');
      return result;
    }
    const requested = games.data.filter(
      (game) => policy.correctFinal || game.status !== 'final',
    );
    const allowed = new Set<string>(requested.map((game) => game.id));
    result.gamesRequested = allowed.size;
    stage = 'provider';
    let incoming: Statistics = { games: [], players: [] };
    if (requested.length) {
      const provider = await dependencies.provider({ dryRun: policy.dryRun });
      if (policy.correctFinal && !provider.statisticsForSync)
        throw new SyncError(
          'provider: explicit final correction is not supported',
        );
      incoming = await timeout(
        provider.statisticsForSync
          ? provider.statisticsForSync([...allowed], {
              includeFinal: policy.correctFinal,
            })
          : provider.statistics([...allowed]),
        Math.min(dependencies.providerTimeoutMs ?? 40_000, 40_000),
      );
    }
    if (
      incoming.games.some((game) => !allowed.has(game.id)) ||
      incoming.players.some((player) => !allowed.has(player.gameId)) ||
      incoming.failedGameIds?.some((id) => !allowed.has(id))
    )
      throw new SyncError('provider: returned an unexpected game');
    const returned = new Set(incoming.games.map((game) => game.id));
    const failed = new Set([
      ...(incoming.failedGameIds ?? []),
      ...requested
        .filter((game) => !returned.has(game.id))
        .map((game) => game.id as string),
    ]);
    if (failed.size) {
      result.status = 'partial';
      result.error =
        'provider: incomplete game statistics; prior scores retained';
      // A final correction is applied only after every requested summary succeeds.
      if (policy.correctFinal) return result;
    }
    const storedFinals = new Set(
      games.data
        .filter((game) => game.status === 'final')
        .map((game) => game.id),
    );
    if (
      incoming.games.some(
        (game) => storedFinals.has(game.id) && game.status !== 'final',
      )
    )
      throw new SyncError('provider: cannot reopen a final game');
    stage = 'prepare_stats';
    const gameChanges = prepareGameChanges(
      incoming.games.filter(
        (game) => !(failed.has(game.id) && game.status === 'final'),
      ),
      games.data,
    );
    let playerChanges: ReturnType<typeof preparePlayerChanges> = [];
    const incomingPlayers = incoming.players.filter(
      (player) => !failed.has(player.gameId),
    );
    if (incomingPlayers.length) {
      const ids = [
        ...new Set(incomingPlayers.map((player) => player.playerId)),
      ];
      const [rules, players, current, published] = await Promise.all([
        db
          .from('fantasy_scoring_rules')
          .select('rules')
          .eq('id', slate.scoring_rules_id)
          .single(),
        db.from('nfl_players').select('id,position').in('id', ids),
        db
          .from('player_game_stats')
          .select('game_id,player_id,stats,fantasy_points,provider_updated_at')
          .in('player_id', ids)
          .in('game_id', [...allowed]),
        db
          .from('weekly_player_salaries')
          .select('game_id,player_id')
          .eq('slate_id', slateId)
          .in('player_id', ids)
          .in('game_id', [...allowed]),
      ]);
      for (const response of [rules, players, current, published])
        if (response.error) throw response.error;
      const publishedPairs = new Set(
        (published.data ?? []).map(
          (row) => `${row.game_id}:${row.player_id}`,
        ),
      );
      const skippedOutsideSlate = incomingPlayers.filter(
        (player) =>
          !publishedPairs.has(`${player.gameId}:${player.playerId}`),
      );
      const acceptedPlayers = incomingPlayers.filter((player) =>
        publishedPairs.has(`${player.gameId}:${player.playerId}`),
      );
      log({
        operation: 'live_stats_filtered',
        slateId,
        statsReceived: incomingPlayers.length,
        statsAccepted: acceptedPlayers.length,
        statsSkippedOutsideSlate: skippedOutsideSlate.length,
        skippedOutsideSlate: skippedOutsideSlate.slice(0, 20).map((player) => ({
          gameId: player.gameId,
          playerId: player.playerId,
        })),
      });
      const prior = new Map(
        (current.data ?? []).map((row) => [
          `${row.game_id}:${row.player_id}`,
          row,
        ]),
      );
      const freshPlayers = acceptedPlayers.filter((player) => {
        const timestamp = Date.parse(player.updatedAt);
        if (!Number.isFinite(timestamp))
          throw new SyncError('provider: invalid statistics timestamp');
        const previous = prior.get(`${player.gameId}:${player.playerId}`);
        // Match ingest_stats' timestamp guard before deciding whether to bump
        // stats_version. Replaying an older correction must be a no-op.
        return (
          !previous?.provider_updated_at ||
          timestamp > Date.parse(previous.provider_updated_at)
        );
      });
      playerChanges = preparePlayerChanges(
        freshPlayers,
        current.data ?? [],
        new Map(
          (players.data ?? []).map((player) => [
            player.id,
            player.position as Position,
          ]),
        ),
        (rules.data?.rules ?? {}) as Partial<typeof DEFAULT_RULES>,
      );
    }
    result.gamesPlanned = gameChanges.length;
    result.playersPlanned = playerChanges.length;
    if (policy.dryRun) return result;
    stage = 'ingest_stats';
    if (gameChanges.length || playerChanges.length) {
      checkLease();
      const ingested = await db.rpc('ingest_stats', {
        slate: slateId,
        updates: playerChanges,
        game_updates: gameChanges,
      });
      if (ingested.error) {
        ingestStatus = ingested.status;
        throw ingested.error;
      }
      result.gamesUpdated = gameChanges.length;
      result.playersUpdated = playerChanges.length;
      result.updated = true;
    }
    stage = 'confirm_games';
    const confirmed = await db
      .from('games')
      .select('status')
      .eq('slate_id', slateId);
    if (confirmed.error) throw confirmed.error;
    const allFinal =
      !failed.size &&
      !!confirmed.data?.length &&
      confirmed.data.every((game) => game.status === 'final');
    stage = 'score_contests';
    const distributions = await db
      .from('weekly_point_distributions')
      .select('league_id')
      .eq('slate_id', slateId);
    if (distributions.error) throw distributions.error;
    // Re-score even unchanged snapshots: a prior attempt may have ingested stats
    // successfully and then failed while persisting one league's results.
    // calculateContest still uses persist_results(expected_version, make_final).
    for (const league of new Set<string>(
      (distributions.data ?? []).map((row) => row.league_id),
    )) {
      checkLease();
      await dependencies.calculateContest(league, slateId, allFinal);
      result.leaguesScored++;
    }
    if (allFinal) {
      stage = 'finalize_slate';
      checkLease();
      if (slate.status !== 'final') {
        const finalized = await db
          .from('slates')
          .update({ status: 'final' })
          .eq('id', slateId);
        if (finalized.error) throw finalized.error;
        result.updated = true;
      }
      result.finalized = true;
    }
  } catch (error) {
    if (stage === 'ingest_stats')
      log({
        operation: 'ingest_stats_failed',
        slateId,
        rpc: 'ingest_stats',
        error: safeIngestError(error, ingestStatus),
      });
    result.status = 'failed';
    result.error = sanitizedSyncError(error, stage);
  } finally {
    if (!policy.dryRun) {
      const terminal = {
        status: result.status,
        finished_at: new Date(now()).toISOString(),
        games_requested: result.gamesRequested,
        games_updated: result.gamesUpdated,
        players_updated: result.playersUpdated,
        error_message: result.error ?? null,
        metadata: {
          ...metadata,
          stage,
          skipped_reason: result.skippedReason ?? null,
          leagues_scored: result.leaguesScored,
          finalized: result.finalized,
          logging_recovered: loggingFailed,
        },
      };
      // A transient diagnostic outage must not mask completed scoring. Retry
      // the same terminal UPDATE, and report a persistent outage to the caller.
      for (let retry = 0; retry < 2 && !result.attemptRecorded; retry++) {
        try {
          const saved =
            attemptId === undefined
              ? await db
                  .from('provider_sync_attempts')
                  .insert({
                    ...terminal,
                    slate_id: slateId,
                    provider_id: dependencies.providerId,
                    started_at: startedAt,
                  })
                  .select('id')
                  .single()
              : await db
                  .from('provider_sync_attempts')
                  .update(terminal)
                  .eq('id', attemptId)
                  .select('id')
                  .single();
          if (saved.error)
            log({
              operation: 'sync_attempt_logging_failed',
              slateId,
              stage: 'finish',
            });
          else result.attemptRecorded = true;
        } catch {
          log({
            operation: 'sync_attempt_logging_failed',
            slateId,
            stage: 'finish',
          });
        }
      }
      if (!result.attemptRecorded && result.status !== 'failed') {
        result.status = 'partial';
        result.error = 'attempt_log: terminal record unavailable';
      }
    }
    log({ operation: 'slate_sync_finished', ...result });
  }
  return result;
}

export async function syncSlates(
  slateIds: string[],
  dependencies: SyncDependencies,
) {
  // Independent slates must not queue behind another slate's provider timeout.
  const results = await Promise.all(
    slateIds.map((slateId) => syncSlate(slateId, dependencies)),
  );
  const failed = results.filter((result) => result.status === 'failed').length;
  const partial = results.filter(
    (result) => result.status === 'partial',
  ).length;
  return {
    status:
      failed === results.length && failed > 0
        ? 'failed'
        : failed || partial
          ? 'partial'
          : 'succeeded',
    updated: results.filter((result) => result.updated).length,
    failed,
    partial,
    skipped: results.filter((result) => result.status === 'skipped').length,
    results,
  };
}

/** Runtime-only wiring. CLI callers use node --conditions=react-server so the
 * existing server-only provider store and scoring service remain protected. */
export async function createSyncDependencies(): Promise<SyncDependencies> {
  const [{ adminClient }, { sportsProvider }, { calculateContest }] =
    await Promise.all([
      import('../supabase/server'),
      import('../providers/sports-data'),
      import('./contest-service'),
    ]);
  const db = adminClient();
  const providerId = process.env.SPORTS_DATA_PROVIDER?.toLowerCase() ?? 'espn';
  return {
    db,
    providerId,
    calculateContest,
    async provider({ dryRun }) {
      if (providerId !== 'espn') return sportsProvider();
      const [{ EspnProvider }, { createEspnStore }] = await Promise.all([
        import('../providers/espn-provider'),
        import('../providers/espn-store'),
      ]);
      const store = createEspnStore(db);
      return new EspnProvider(
        dryRun ? { ...store, recordFetch: async () => {} } : store,
      );
    },
  };
}

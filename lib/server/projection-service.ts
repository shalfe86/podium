import type { SupabaseClient } from '@supabase/supabase-js';
import { generateProjectionPool } from '../domain/projection';
import type { ProjectionPoolInput } from '../domain/projection-types';
import {
  runProjectionBacktest,
  projectionBacktestGate,
  type ProjectionBacktestInput,
} from '../domain/projection-backtest';

/** Stable JSON for reproducible hashes regardless of object insertion order. Arrays keep semantic order. */
export function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object')
    return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  return `{${Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`)
    .join(',')}}`;
}
export async function contentHash(value: unknown) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(stableJson(value)),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

export async function prepareProjectionRun(
  input: ProjectionPoolInput,
  options: {
    excludeUnreviewed?: boolean;
    validationInput?: ProjectionBacktestInput;
  } = {},
) {
  const output = generateProjectionPool(input);
  const { timingMode: _timingMode, ...modelParameters } = output.parameters;
  const validation = options.validationInput
    ? runProjectionBacktest(options.validationInput)
    : null;
  const matchingParameters =
    validation !== null &&
    stableJson(validation.parameters) === stableJson(modelParameters);
  const validationBeforeCutoff =
    options.validationInput !== undefined &&
    options.validationInput.folds.every(
      (f) =>
        Date.parse(f.sourceCutoff) < Date.parse(input.sourceCutoff) &&
        f.players.every(
          (p) => Date.parse(p.kickoff) < Date.parse(input.sourceCutoff),
        ),
    );
  const validationPassed = Boolean(
    validation?.validation.validationPassed &&
    matchingParameters &&
    validationBeforeCutoff &&
    output.timingMode === 'strict',
  );
  const excluded = output.projections.filter(
    (p) => p.requiresReview || p.projectedFp === null,
  );
  const selected = options.excludeUnreviewed
    ? output.projections.filter(
        (p) => !p.requiresReview && p.projectedFp !== null,
      )
    : output.projections;
  const positionCounts = Object.fromEntries(
    ['QB', 'RB', 'WR', 'TE', 'DST'].map((position) => [
      position,
      selected.filter(
        (p) => p.position === position && p.eligible && p.projectedFp !== null,
      ).length,
    ]),
  );
  const coveragePassed =
    positionCounts.QB >= 1 &&
    positionCounts.RB >= 2 &&
    positionCounts.WR >= 3 &&
    positionCounts.TE >= 1 &&
    positionCounts.DST >= 1 &&
    positionCounts.RB + positionCounts.WR + positionCounts.TE >= 7;
  const persistable =
    output.timingMode === 'strict' &&
    selected.length > 0 &&
    selected.every((p) => p.projectedFp !== null && !p.requiresReview) &&
    coveragePassed;
  const validationHash = options.validationInput
    ? await contentHash(options.validationInput)
    : null;
  const inputHash = await contentHash({
    input,
    parameters: output.parameters,
    excludeUnreviewed: options.excludeUnreviewed ?? false,
    validationHash,
  });
  return {
    output,
    persistable,
    run: {
      season: input.season,
      week: input.week,
      model_version: output.modelVersion,
      source_cutoff: input.sourceCutoff,
      parameters: output.parameters,
      input_hash: inputHash,
      diagnostics: {
        ...output.diagnostics,
        coverage_passed: coveragePassed,
        position_counts: positionCounts,
        validation_passed: validationPassed,
        validation: validation
          ? projectionBacktestGate(validation)
          : {
              status: 'insufficient_evidence',
              reasons: ['No reproducible backtest input supplied'],
            },
        matching_parameters: matchingParameters,
        validation_before_cutoff: validationBeforeCutoff,
      },
      metadata: {
        validation_input_hash: validationHash,
        excluded_unreviewed: options.excludeUnreviewed
          ? excluded.map((p) => p.playerId)
          : [],
        excluded_count: options.excludeUnreviewed ? excluded.length : 0,
      },
    },
    projections: selected
      .filter((p) => p.projectedFp !== null)
      .map((p) => ({
        player_id: p.playerId,
        projected_fantasy_points: p.projectedFp,
        confidence: p.confidence,
        metadata: {
          schedule_game_id: p.gameId,
          team_id: p.teamId,
          opponent_team_id: p.opponentTeamId,
          position: p.position,
          kickoff: p.kickoff,
          eligible: p.eligible,
          requires_review: p.requiresReview,
          fallback: p.fallback,
          components: p.components,
          is_home: p.isHome,
          diagnostics: p.diagnostics,
        },
      })),
  };
}

export async function persistProjectionRun(
  db: SupabaseClient,
  prepared: Awaited<ReturnType<typeof prepareProjectionRun>>,
) {
  if (!prepared.persistable)
    throw new Error(
      'Projection coverage/review gate failed; review or explicitly exclude unsourced rows',
    );
  if (Date.parse(prepared.run.source_cutoff) > Date.now())
    throw new Error('Source cutoff cannot be in the future');
  const { data, error } = await db.rpc('publish_projection_run', {
    run: prepared.run,
    projections: prepared.projections,
  });
  if (error) throw new Error(error.message);
  return String(data);
}

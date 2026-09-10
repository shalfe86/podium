import { parseArgs } from 'node:util';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  runProjectionBacktest,
  type ProjectionBacktestInput,
  type ProjectionBacktestReport,
} from '../lib/domain/projection-backtest';
import { projectionTimestamp } from '../lib/domain/projection';
import type {
  ProjectionHistoryRow,
  ProjectionPlayer,
  ProjectionTimingMode,
} from '../lib/domain/projection-types';

interface OfflineHistoryInput {
  format?: string;
  history: ProjectionHistoryRow[];
  externalProjections?: ProjectionBacktestInput['externalProjections'];
  projections?: ProjectionBacktestInput['externalProjections'];
  evidence?: ProjectionBacktestInput['evidence'];
}

/** This adapter explicitly labels the box-score-derived candidate universe as retrospective. */
export function backtestInputFromHistory(
  input: OfflineHistoryInput,
  options: {
    timingMode?: ProjectionTimingMode;
    season?: number;
    holdoutWeeks?: number;
  } = {},
): ProjectionBacktestInput {
  const limitations: string[] = [...(input.evidence?.limitations ?? [])];
  const groups = new Map<string, ProjectionHistoryRow[]>();
  let missingKickoffs = 0;
  let invalidIdentity = 0;
  let partialDst = 0;
  const seasons = [...new Set(input.history.map((row) => row.season))].sort(
    (a, b) => a - b,
  );
  const selectedSeason = options.season ?? seasons.at(-1);
  for (const row of input.history) {
    if (row.season !== selectedSeason) continue;
    if (
      projectionTimestamp(row.kickoff) === null ||
      row.kickoffVerified === false
    ) {
      missingKickoffs++;
      continue;
    }
    if (
      !row.position ||
      !['QB', 'RB', 'WR', 'TE', 'DST'].includes(row.position) ||
      !row.playerId ||
      !row.teamId ||
      !row.opponentTeamId ||
      !row.gameId
    ) {
      invalidIdentity++;
      continue;
    }
    if (row.scoreQuality === 'partial_dst') partialDst++;
    const groupKey = `${row.season}-${row.week}`;
    const rows = groups.get(groupKey) ?? [];
    rows.push(row);
    groups.set(groupKey, rows);
  }
  if (missingKickoffs)
    limitations.push(
      `${missingKickoffs} target rows lack reliable schedule kickoff timestamps and were excluded; no dates were invented.`,
    );
  if (invalidIdentity)
    limitations.push(
      `${invalidIdentity} target rows lack identity or historical position snapshots.`,
    );
  if (partialDst)
    limitations.push(
      `${partialDst} partial DST rows cannot supply complete fantasy-point labels.`,
    );
  if (input.format === 'podium-research-history-v1')
    limitations.push(
      'Workbook/source identities require reviewed canonical mappings before publication.',
    );
  limitations.push(
    'Target candidates and active status are reconstructed from observed game rows; nonparticipants and pregame injuries are not represented.',
  );
  const folds = [...groups.values()].map((rows) => {
    const sourceCutoff = new Date(
      Math.min(...rows.map((row) => projectionTimestamp(row.kickoff)!)),
    ).toISOString();
    const seen = new Set<string>();
    const players: ProjectionPlayer[] = [];
    const actuals: ProjectionBacktestInput['folds'][number]['actuals'][number][] =
      [];
    for (const row of rows) {
      if (seen.has(row.playerId))
        throw new Error(
          `Duplicate player/week in offline input: ${row.playerId}, ${row.season}-${row.week}. Supply resolved snapshots.`,
        );
      seen.add(row.playerId);
      players.push({
        playerId: row.playerId,
        teamId: row.teamId,
        opponentTeamId: row.opponentTeamId,
        gameId: row.gameId,
        position: row.position!,
        season: row.season,
        week: row.week,
        kickoff: row.kickoff,
        availabilityStatus: 'active',
        availabilityAvailableAt: sourceCutoff,
        availableForGame: true,
      });
      actuals.push({
        playerId: row.playerId,
        gameId: row.gameId,
        fantasyPoints: row.fantasyPoints,
        gamePlayed: row.gamePlayed,
        scoreQuality: row.scoreQuality,
      });
    }
    return {
      season: rows[0].season,
      week: rows[0].week,
      sourceCutoff,
      players,
      actuals,
    };
  });
  return {
    history: input.history,
    externalProjections: input.externalProjections ?? input.projections ?? [],
    folds,
    timingMode: options.timingMode ?? 'strict',
    holdoutWeeks: folds.length ? options.holdoutWeeks : undefined,
    evidence: {
      identityMapping: input.evidence?.identityMapping ?? 'unknown',
      candidateUniverse: 'observed_participants',
      parameterSelection: 'predeclared',
      limitations,
    },
  };
}

const display = (value: number | null, digits = 3) =>
  value === null ? 'unavailable' : value.toFixed(digits);

export function formatProjectionBacktestReport(
  report: ProjectionBacktestReport,
): string {
  const holdout = report.evaluation.holdout;
  const lines = [
    '# Podium projection backtest',
    '',
    `Model: ${report.modelVersion}. Timing: ${report.timingMode}. Validation: **${report.validation.status}**.`,
    '',
    `Development weeks: ${report.split.developmentWeeks.join(', ') || 'none'}.`,
    `Final holdout weeks: ${report.split.holdoutWeeks.join(', ') || 'none'}.`,
    '',
    `Holdout: ${holdout.metrics.count} scored forecasts / ${holdout.eligiblePlayers} eligible candidates; label coverage ${display(holdout.labelCoverage === null ? null : holdout.labelCoverage * 100, 1)}%.`,
    '',
    '| Holdout metric | Value |',
    '| --- | ---: |',
    ...(['mae', 'rmse', 'meanBias', 'pearson', 'spearman'] as const).map(
      (metric) => `| ${metric} | ${display(holdout.metrics[metric])} |`,
    ),
    '',
    '| Baseline | Scored | MAE | V2 MAE on paired rows |',
    '| --- | ---: | ---: | ---: |',
    ...(['external', 'ppg', 'v1'] as const).map((baseline) => {
      const row = holdout.baselines[baseline];
      return `| ${baseline} (${row.status}) | ${row.metrics.count} | ${display(row.metrics.mae)} | ${display(row.pairedModel.mae)} |`;
    }),
    '',
    'Baselines use only eligible earlier observations. PPG is the raw earlier current/prior mean. V1 is the existing 75/25 blend when timestamped external history exists; its history-only fallback is already represented by PPG.',
    '',
    '| Ablation | MAE | MAE improvement with factor |',
    '| --- | ---: | ---: |',
    ...(['withoutRecent', 'withoutOpportunity', 'withoutMatchup'] as const).map(
      (ablation) => {
        const row = holdout.ablations[ablation];
        return `| ${ablation} | ${display(row.metrics.mae)} | ${display(row.maeImprovement)} |`;
      },
    ),
    '',
    '| Position | Scored | MAE | RMSE | Bias |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...Object.entries(holdout.byPosition).map(
      ([position, metrics]) =>
        `| ${position} | ${metrics.count} | ${display(metrics.mae)} | ${display(metrics.rmse)} | ${display(metrics.meanBias)} |`,
    ),
    '',
    '## Publication gate',
    '',
    ...(report.validation.reasons.length
      ? report.validation.reasons.map((reason) => `- ${reason}`)
      : ['All declared policy checks passed on the final holdout.']),
    '',
    'The JSON report retains development/holdout metrics, forecast decile calibration, position/projected/confidence/weeks-played groups, baseline coverage, paired factor ablations, source diagnostics, and individual predictions. Final observed labels are never winsorized.',
    '',
    'This report does not implement salary evaluation or authorize production changes. An insufficient-evidence or failed result cannot set validation_passed=true.',
    '',
  ];
  return lines.join('\n');
}

async function main() {
  const { values } = parseArgs({
    options: {
      input: { type: 'string' },
      output: { type: 'string' },
      markdown: { type: 'string' },
      season: { type: 'string' },
      'holdout-weeks': { type: 'string' },
      'timing-mode': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log(
      'Usage: node --import tsx scripts/backtest-projections.ts --input <offline.json> [--season 2025] [--timing-mode strict|event_time_assumption] [--holdout-weeks 4] [--output <new-report.json>] [--markdown <new-report.md>]\nReads only local exports. No database, imports, or writes to production. Existing report files are never overwritten.',
    );
    return;
  }
  if (!values.input) throw new Error('--input <offline.json> is required');
  if (
    values['timing-mode'] &&
    !['strict', 'event_time_assumption'].includes(values['timing-mode'])
  )
    throw new Error('Invalid --timing-mode');
  const season = values.season ? Number(values.season) : undefined;
  const holdoutWeeks = values['holdout-weeks']
    ? Number(values['holdout-weeks'])
    : undefined;
  if (
    (season !== undefined && !Number.isInteger(season)) ||
    (holdoutWeeks !== undefined &&
      (!Number.isInteger(holdoutWeeks) || holdoutWeeks < 1))
  )
    throw new Error(
      'Season and holdout week count must be integers; holdout must be positive',
    );
  const raw = JSON.parse(await readFile(resolve(values.input), 'utf8')) as
    | ProjectionBacktestInput
    | OfflineHistoryInput;
  if (!raw || !Array.isArray(raw.history))
    throw new Error('Input must contain a history array');
  const timingMode = values['timing-mode'] as ProjectionTimingMode | undefined;
  const input =
    'folds' in raw && Array.isArray(raw.folds)
      ? {
          ...raw,
          timingMode: timingMode ?? raw.timingMode,
          holdoutWeeks: holdoutWeeks ?? raw.holdoutWeeks,
        }
      : backtestInputFromHistory(raw as OfflineHistoryInput, {
          timingMode,
          season,
          holdoutWeeks,
        });
  const report = runProjectionBacktest(input);
  for (const target of [values.output, values.markdown].filter(
    (value): value is string => Boolean(value),
  ))
    if (resolve(target) === resolve(values.input))
      throw new Error('A report cannot overwrite its input');
  if (
    values.output &&
    values.markdown &&
    resolve(values.output) === resolve(values.markdown)
  )
    throw new Error('JSON and Markdown report paths must differ');
  if (values.output)
    await writeFile(
      resolve(values.output),
      `${JSON.stringify(report, null, 2)}\n`,
      { flag: 'wx' },
    );
  const markdown = formatProjectionBacktestReport(report);
  if (values.markdown)
    await writeFile(resolve(values.markdown), markdown, { flag: 'wx' });
  console.log(markdown);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : 'Backtest failed');
    process.exitCode = 1;
  });

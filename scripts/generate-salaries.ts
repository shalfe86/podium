/** Offline review only: synthetic row IDs explicitly cannot authorize publication. */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { generateProjectionPool } from '../lib/domain/projection';
import type { ProjectionPoolInput } from '../lib/domain/projection-types';
import {
  priceSalaryPool,
  SALARY_V2_SPEC_CONFIG,
  SALARY_V2_PROVISIONAL_REFERENCE_CONFIG,
} from '../lib/domain/salary-v2';
import { flagValue } from './lib/operator';

const args = process.argv.slice(2);
const path = flagValue(args, '--input');
if (!path || args.includes('--publish'))
  throw new Error(
    'Use --input projection-input.json [--pricing reference] [--output report.json]; offline review cannot publish',
  );
const input = JSON.parse(
  await readFile(resolve(path), 'utf8'),
) as ProjectionPoolInput;
const projections = generateProjectionPool(input);
const mode = flagValue(args, '--pricing') ?? 'spec';
if (!['spec', 'reference'].includes(mode))
  throw new Error('Pricing must be spec or reference');
const result = priceSalaryPool(
  projections.projections.map((p, index) => ({
    playerId: p.playerId,
    projectionId: index + 1,
    position: p.position,
    gameId: p.gameId,
    projectedFp: p.projectedFp,
    eligible: p.eligible,
    requiresReview: p.requiresReview,
    confidence: p.confidence,
    sourced: !p.fallback?.startsWith('no_source'),
    opportunityRatioRaw: p.components.opportunityRatioRaw,
    teamChanged: p.components.teamChanged,
    positionChanged: p.components.positionChanged,
  })),
  {
    config:
      mode === 'reference'
        ? SALARY_V2_PROVISIONAL_REFERENCE_CONFIG
        : SALARY_V2_SPEC_CONFIG,
  },
);
const report = {
  mode: 'offline-review',
  projectionIds: 'synthetic-not-persisted',
  season: input.season,
  week: input.week,
  sourceCutoff: input.sourceCutoff,
  previousSalaries: 'not supplied; first-publication economics only',
  result,
};
const output = flagValue(args, '--output');
if (output)
  await writeFile(resolve(output), JSON.stringify(report, null, 2) + '\n', {
    flag: 'wx',
  });
console.log(
  JSON.stringify(
    {
      ...report,
      result: {
        model: result.modelVersion,
        config: result.configVersion,
        publishable: result.publishable,
        distributions: result.distributions,
        calibration: result.diagnostics.calibration,
        failedGates: result.publicationGates.filter((g) => !g.passed),
      },
    },
    null,
    2,
  ),
);

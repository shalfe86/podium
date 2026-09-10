import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  SALARY_V2_SPEC_CONFIG,
  SALARY_V2_PROVISIONAL_REFERENCE_CONFIG,
} from '../lib/domain/salary-v2';
import {
  loadSalarySnapshot,
  prepareSalarySlate,
  publishSalarySlate,
} from '../lib/server/salary-service';
import { flagValue, operatorClient } from './lib/operator';

export async function publishSalariesV2(args: string[]) {
  const season = Number(args[0]),
    week = Number(args[1]);
  const runId = flagValue(args, '--projection-run');
  if (!runId)
    throw new Error(
      'V2 requires --projection-run ID; use generate:salaries for an offline report',
    );
  const mode = flagValue(args, '--pricing') ?? 'spec';
  if (!['spec', 'reference'].includes(mode))
    throw new Error('Pricing must be spec or reference (both provisional)');
  const options = {
    config:
      mode === 'reference'
        ? SALARY_V2_PROVISIONAL_REFERENCE_CONFIG
        : SALARY_V2_SPEC_CONFIG,
  };
  const db = operatorClient();
  const now = new Date().toISOString();
  const prepared = await prepareSalarySlate(
    await loadSalarySnapshot(db, runId, season, week, now),
    options,
    now,
  );
  const output = flagValue(args, '--output');
  if (output)
    await writeFile(resolve(output), JSON.stringify(prepared, null, 2) + '\n', {
      flag: 'wx',
    });
  console.log(
    JSON.stringify(
      {
        mode: args.includes('--publish') ? 'publish' : 'dry-run',
        runId,
        season,
        week,
        model: prepared.pricing.modelVersion,
        config: prepared.pricing.configVersion,
        existingSlateId: prepared.existingSlateId,
        positions: prepared.pricing.distributions,
        calibration: prepared.pricing.diagnostics.calibration,
        publishable: prepared.pricing.publishable,
        failedGates: prepared.pricing.publicationGates.filter((g) => !g.passed),
      },
      null,
      2,
    ),
  );
  if (args.includes('--publish'))
    console.log(
      `Published slate ${await publishSalarySlate(db, prepared, options)}`,
    );
}

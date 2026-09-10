import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadProjectionInputs } from '../lib/server/model-data';
import {
  prepareProjectionRun,
  persistProjectionRun,
} from '../lib/server/projection-service';
import type { ProjectionPoolInput } from '../lib/domain/projection-types';
import type { ProjectionBacktestInput } from '../lib/domain/projection-backtest';
import { operatorClient, flagValue } from './lib/operator';

const args = process.argv.slice(2);
const publish = args.includes('--publish');
const inputFile = flagValue(args, '--input');
const validationFile = flagValue(args, '--validation-input');
const sourceCutoff = flagValue(args, '--cutoff') ?? new Date().toISOString();
const input: ProjectionPoolInput = inputFile
  ? JSON.parse(await readFile(inputFile, 'utf8'))
  : (
      await loadProjectionInputs(
        operatorClient(),
        Number(args[0]),
        Number(args[1]),
        sourceCutoff,
      )
    ).input;
if (
  args.includes('--without-opportunity') ||
  args.includes('--without-matchup') ||
  args.includes('--without-recent')
)
  input.factors = {
    opportunity: !args.includes('--without-opportunity'),
    matchup: !args.includes('--without-matchup'),
    recent: !args.includes('--without-recent'),
  };
const validationInput: ProjectionBacktestInput | undefined = validationFile
  ? JSON.parse(await readFile(validationFile, 'utf8'))
  : undefined;
const prepared = await prepareProjectionRun(input, {
  excludeUnreviewed: args.includes('--exclude-unreviewed'),
  validationInput,
});
const outputFile = flagValue(args, '--output');
if (outputFile) {
  const path = resolve(outputFile);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(prepared, null, 2), 'utf8');
}
const issueCounts = Object.fromEntries(
  [...new Set(prepared.output.diagnostics.issues.map((i) => i.code))]
    .sort()
    .map((code) => [
      code,
      prepared.output.diagnostics.issues
        .filter((i) => i.code === code)
        .reduce((sum, i) => sum + i.count, 0),
    ]),
);
console.log(
  JSON.stringify(
    {
      mode: publish ? 'publish' : 'dry-run',
      model: prepared.output.modelVersion,
      inputHash: prepared.run.input_hash,
      persistable: prepared.persistable,
      positionCounts: prepared.run.diagnostics.position_counts,
      validation: prepared.run.diagnostics.validation,
      issueCounts,
      excludedUnreviewed: prepared.run.metadata.excluded_count,
    },
    null,
    2,
  ),
);
if (publish)
  console.log(
    JSON.stringify({
      projectionRunId: await persistProjectionRun(operatorClient(), prepared),
    }),
  );

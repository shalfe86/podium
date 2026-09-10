/** Read-only, sports data only. Never exports credentials or user/league records. */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { loadProjectionInputs } from '../lib/server/model-data';
import { operatorClient, flagValue } from './lib/operator';
const args = process.argv.slice(2);
const season = Number(args[0]);
const week = Number(args[1]);
const cutoff = flagValue(args, '--cutoff') ?? new Date().toISOString();
const dataset = await loadProjectionInputs(
  operatorClient(),
  season,
  week,
  cutoff,
);
const destination = flagValue(args, '--output');
if (destination) {
  const path = resolve(destination);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(dataset.input, null, 2), 'utf8');
}
console.log(
  JSON.stringify(
    {
      counts: dataset.counts,
      poolPlayers: dataset.input.players.length,
      games: dataset.games.length,
      issues: dataset.issues,
      output: destination ?? null,
    },
    null,
    2,
  ),
);

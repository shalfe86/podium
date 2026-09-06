/** Platform operator import: pnpm exec tsx scripts/import-slate.ts slate.json salaries.csv
 * Requires SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_URL in the environment.
 * JSON contract and CSV columns are documented in README. Never run from a browser.
 */
import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { eligibleGame } from '../lib/domain/scoring';
const input = z
  .object({
    season: z.number().int(),
    week: z.number().int().min(1).max(22),
    teams: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        abbreviation: z.string().optional(),
        provider: z.string().default('manual'),
        provider_id: z.string().optional(),
      }),
    ),
    players: z.array(
      z.object({
        id: z.uuid(),
        provider: z.string().default('manual'),
        provider_id: z.string().optional(),
        name: z.string(),
        position: z.enum(['QB', 'RB', 'WR', 'TE', 'DST']),
        team_id: z.string(),
        injury_status: z.string().optional(),
        jersey_number: z.number().int().min(0).max(99).optional(),
        active: z.boolean().default(true),
        availability_status: z
          .enum([
            'active',
            'questionable',
            'doubtful',
            'out',
            'inactive',
            'injured_reserve',
            'suspended',
            'unknown',
          ])
          .default('unknown'),
        available_for_game: z.boolean().default(true),
      }),
    ),
    games: z
      .array(
        z.object({
          id: z.uuid(),
          provider: z.string().default('manual'),
          provider_id: z.string().optional(),
          schedule_game_id: z.uuid().optional(),
          home_team: z.string(),
          away_team: z.string(),
          kickoff: z.iso.datetime(),
        }),
      )
      .min(1),
  })
  .parse(JSON.parse(await readFile(process.argv[2], 'utf8')));
if (input.games.some((g) => !eligibleGame(g.kickoff)))
  throw new Error('Only eligible Sunday afternoon games may be imported');
// Numeric salary CSV uses internal UUIDs only, so quoting/embedded commas are disallowed.
const csv = (await readFile(process.argv[3], 'utf8')).trim().split(/\r?\n/);
if (csv.shift() !== 'player_id,game_id,salary')
  throw new Error('CSV header must be player_id,game_id,salary');
const salaries = csv.map((line) => {
  const [player_id, game_id, cost, ...extra] = line.split(',');
  if (extra.length) throw new Error('Unexpected CSV columns');
  return z
    .object({
      player_id: z.uuid(),
      game_id: z.uuid(),
      salary: z.number().int().min(100).max(50000),
    })
    .parse({ player_id, game_id, salary: Number(cost) });
});
const url = process.env.NEXT_PUBLIC_SUPABASE_URL,
  key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('Set Supabase server environment variables');
const db = createClient(url, key, { auth: { persistSession: false } });
const { data, error } = await db.rpc('import_slate', {
  catalog: { ...input, salaries },
});
if (error) throw error;
console.info('Slate published:', data);

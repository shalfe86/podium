import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { publishCurrentSalarySlate } from './salary-publisher-core';

export { publishCurrentSalarySlate };

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const season = Number(process.argv[2]);
  const week = Number(process.argv[3]);
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key)
    throw new Error('Set the Supabase server environment variables');
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  void publishCurrentSalarySlate(
    db,
    season,
    week,
    process.argv.includes('--publish'),
    process.argv.includes('--refresh'),
  ).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

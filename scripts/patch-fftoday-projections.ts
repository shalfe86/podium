import { createClient } from '@supabase/supabase-js';

const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !key) {
  throw new Error('Set Supabase server environment variables');
}

const db = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function main() {
  const { data, error } = await db
    .from('player_projections')
    .select('id, projected_fantasy_points, projected_ppg')
    .eq('provider_id', 'fftoday');

  if (error) {
    throw new Error(`Failed to fetch: ${error.message}`);
  }

  if (!data || data.length === 0) {
    console.log('No fftoday projections found.');
    return;
  }

  let patched = 0;
  for (const row of data) {
    // If the projected PPG is unrealistically high (> 60), it's likely a season-long total.
    if (row.projected_ppg !== null && row.projected_ppg > 60) {
      // The appropriate denominator derived from other sources (e.g. FantasyPros) is 17 games
      const newPpg = Math.round((row.projected_fantasy_points / 17) * 100) / 100;
      console.log(`Patching row ${row.id}: ${row.projected_ppg} -> ${newPpg}`);

      const { error: updateError } = await db
        .from('player_projections')
        .update({ projected_ppg: newPpg })
        .eq('id', row.id);

      if (updateError) {
        throw new Error(`Failed to update row ${row.id}: ${updateError.message}`);
      }
      patched++;
    }
  }

  console.log(`Successfully patched ${patched} rows.`);
}

main().catch(console.error);

import { json } from '@/lib/server/http';
import { adminClient } from '@/lib/supabase/server';
import { refreshSlateAvailability } from '@/lib/server/availability-refresh';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: Request) {
  if (!process.env.CRON_SECRET ||
      request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`)
    return json({ error: 'Unauthorized' }, 401);
  try {
    const db = adminClient();
    const { data: league, error: leagueError } = await db
      .from('leagues')
      .select('current_season')
      .order('current_season', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (leagueError) throw leagueError;
    if (!league) return json({ status: 'no_current_open_slate' });
    const { data: slates, error } = await db
      .from('slates')
      .select('id,season,week,status')
      .eq('season', league.current_season)
      .neq('status', 'final')
      .order('week', { ascending: true });
    if (error) throw error;
    const slate = slates?.find((item) => item.status === 'live') ?? slates?.[0];
    if (!slate) return json({ status: 'no_current_open_slate' });
    return json(await refreshSlateAvailability(db, slate));
  } catch (error) {
    console.error(JSON.stringify({ operation: 'availability_refresh_failed',
      message: error instanceof Error ? error.message : 'Unknown error' }));
    return json({ error: 'Availability refresh failed' }, 503);
  }
}

import {
  createSyncDependencies,
  SYNC_WINDOW_HOURS,
  syncSlates,
} from '@/lib/server/sync-service';
import { json } from '@/lib/server/http';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (
    !process.env.CRON_SECRET ||
    request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`
  )
    return json({ error: 'Unauthorized' }, 401);
  try {
    const dependencies = await createSyncDependencies();
    const now = Date.now();
    const { data: slates, error } = await dependencies.db
      .from('slates')
      .select('id')
      .lte('lock_at', new Date(now).toISOString())
      .gte(
        'lock_at',
        new Date(now - SYNC_WINDOW_HOURS * 3_600_000).toISOString(),
      )
      .neq('status', 'final');
    if (error) throw error;
    const summary = await syncSlates(
      (slates ?? []).map((slate) => slate.id),
      dependencies,
    );
    return json(summary, summary.failed || summary.partial ? 503 : 200);
  } catch {
    console.error(
      JSON.stringify({
        operation: 'sports_sync_failed',
        stage: 'setup_or_selection',
      }),
    );
    return json(
      {
        error: 'Sports sync failed; prior scores retained. Check server logs.',
      },
      503,
    );
  }
}

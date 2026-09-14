import { json } from '@/lib/server/http';
import { ingestCurrentNflWeekHistory } from '@/lib/server/historical-ingestion';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (
    !process.env.CRON_SECRET ||
    request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`
  )
    return json({ error: 'Unauthorized' }, 401);
  try {
    return json(await ingestCurrentNflWeekHistory(), 200);
  } catch (error) {
    console.error(
      JSON.stringify({
        operation: 'historical_nfl_ingestion_failed',
        message: error instanceof Error ? error.message : 'Unknown error',
      }),
    );
    return json(
      { error: 'Historical NFL ingestion failed. Check server logs.' },
      503,
    );
  }
}

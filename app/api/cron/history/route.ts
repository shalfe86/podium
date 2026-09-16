import { json } from '@/lib/server/http';
import { ingestCurrentNflWeekHistory } from '@/lib/server/historical-ingestion';
import { rolloverAfterHistoricalSweep } from '@/lib/server/weekly-rollover';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function GET(request: Request) {
  if (
    !process.env.CRON_SECRET ||
    request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`
  )
    return json({ error: 'Unauthorized' }, 401);
  try {
    const historical = await ingestCurrentNflWeekHistory();
    const sweep = new URL(request.url).searchParams.get('sweep');
    const rollover =
      sweep === 'tuesday'
        ? await rolloverAfterHistoricalSweep(historical)
        : null;
    return json({ historical, rollover }, 200);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    console.error(
      JSON.stringify({
        operation: 'historical_nfl_ingestion_failed',
        message,
      }),
    );
    return json(
      { error: 'Historical NFL ingestion failed', message },
      503,
    );
  }
}

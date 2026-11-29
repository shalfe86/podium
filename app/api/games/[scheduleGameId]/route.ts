import { json } from '@/lib/server/http';
import { loadCloudflareGameCenter } from '@/lib/server/game-center-cloudflare';
import { isCanonicalId } from '@/lib/features/game-center/game-center-navigation';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ scheduleGameId: string }> },
) {
  const { scheduleGameId } = await params;
  if (!isCanonicalId(scheduleGameId))
    return json({ error: 'Invalid NFL game identity.' }, 400);

  try {
    const result = await loadCloudflareGameCenter(
      scheduleGameId.toLowerCase(),
      request.headers.get('cookie'),
    );
    if (result instanceof Response) return result;
    return json(result);
  } catch {
    return json({ error: 'Unable to load this NFL game. Please try again.' }, 503);
  }
}

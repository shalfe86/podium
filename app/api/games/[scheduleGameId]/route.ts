import { requireUser, adminClient } from '@/lib/supabase/server';
import { json } from '@/lib/server/http';
import { loadGameCenter, GameCenterReadError } from '@/lib/server/game-center';
import { isCanonicalId } from '@/lib/features/game-center/game-center-navigation';

export const dynamic = 'force-dynamic';

export async function GET(
  _request: Request,
  {
    params,
  }: {
    params: Promise<{ scheduleGameId: string }>;
  },
) {
  try {
    const { db } = await requireUser();
    const { scheduleGameId } = await params;
    if (!isCanonicalId(scheduleGameId))
      return json({ error: 'Invalid NFL game identity.' }, 400);
    return json(
      await loadGameCenter(db, adminClient(), scheduleGameId.toLowerCase()),
    );
  } catch (error) {
    if (error instanceof GameCenterReadError)
      return json({ error: error.message }, error.status);
    if (error instanceof Error && error.message === 'Sign in to continue')
      return json({ error: 'Sign in to continue' }, 401);
    return json(
      { error: 'Unable to load this NFL game. Please try again.' },
      503,
    );
  }
}

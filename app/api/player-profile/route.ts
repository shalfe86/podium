import { z } from 'zod';
import { requireUser } from '@/lib/supabase/server';
import { failure, json } from '@/lib/server/http';
import { loadPlayerGameLog } from '@/lib/server/player-detail';

export async function GET(request: Request) {
  try {
    const { db } = await requireUser();
    const params = new URL(request.url).searchParams;
    const playerId = z.uuid().parse(params.get('player'));
    const season = z.coerce.number().int().min(2000).max(2100)
      .parse(params.get('season'));
    return json(await loadPlayerGameLog(db, playerId, season));
  } catch (error) {
    return failure(error);
  }
}

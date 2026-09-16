import { requireUser, adminClient } from '@/lib/supabase/server';
import { json, failure, sameOrigin } from '@/lib/server/http';
import { z } from 'zod';

const TEMPORARILY_LOCKED_WEEK = 2;
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const { user } = await requireUser();
    const body = z
      .object({
        leagueId: z.uuid(),
        slateId: z.uuid(),
        playerIds: z.array(z.uuid()).length(9),
      })
      .parse(await request.json());
    const { data: slate, error: slateError } = await adminClient()
      .from('slates')
      .select('week')
      .eq('id', body.slateId)
      .single();
    if (slateError) throw slateError;
    if (slate.week === TEMPORARILY_LOCKED_WEEK)
      throw new Error('Lineup entry is temporarily unavailable while Week 2 salaries are being finalized.');
    const { data, error } = await adminClient().rpc('submit_lineup', {
      actor: user.id,
      league: body.leagueId,
      slate: body.slateId,
      picks: body.playerIds,
    });
    if (error) throw error;
    return json({ id: data });
  } catch (e) {
    return failure(e);
  }
}

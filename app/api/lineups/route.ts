import { requireUser, adminClient } from '@/lib/supabase/server';
import { json, failure, sameOrigin } from '@/lib/server/http';
import { z } from 'zod';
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

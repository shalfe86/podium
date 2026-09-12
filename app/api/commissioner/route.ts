import { requireUser, adminClient } from '@/lib/supabase/server';
import { calculateContest } from '@/lib/server/contest-service';
import { json, failure, sameOrigin } from '@/lib/server/http';
import { z } from 'zod';
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const { db, user } = await requireUser();
    const body = z
      .object({
        leagueId: z.uuid(),
        slateId: z.uuid().optional(),
        action: z.enum(['recalculate', 'invite', 'adjust']),
        memberId: z.uuid().optional(),
        delta: z.number().min(-1000).max(1000).optional(),
        reason: z.string().min(10).max(500).optional(),
      })
      .parse(await request.json());
    const { data: league } = await db
      .from('leagues')
      .select('commissioner_id')
      .eq('id', body.leagueId)
      .single();
    if (league?.commissioner_id !== user.id)
      throw new Error('Commissioner permission required');
    if (body.action === 'adjust') {
      if (
        !body.slateId ||
        !body.memberId ||
        body.delta === undefined ||
        !body.reason
      )
        throw new Error('Choose a member, adjustment, and reason');
      const { error } = await adminClient().rpc('adjust_score', {
        actor: user.id,
        league: body.leagueId,
        slate: body.slateId,
        member: body.memberId,
        adjustment: body.delta,
        explanation: body.reason,
      });
      if (error) throw error;
      return json(
        await calculateContest(body.leagueId, body.slateId, true, user.id),
      );
    }
    if (body.action === 'recalculate') {
      if (!body.slateId) throw new Error('Choose a slate');
      return json(
        await calculateContest(body.leagueId, body.slateId, true, user.id),
      );
    }
    const { data, error } = await adminClient()
      .from('league_invites')
      .upsert(
        {
          league_id: body.leagueId,
          code: crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase(),
          expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
        },
        { onConflict: 'league_id' },
      )
      .select('code')
      .single();
    if (error) throw error;
    return json(data);
  } catch (e) {
    return failure(e);
  }
}

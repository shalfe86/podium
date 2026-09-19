import { requireUser, adminClient } from '@/lib/supabase/server';
import { json, failure, sameOrigin } from '@/lib/server/http';
import { z } from 'zod';
export async function GET(request: Request) {
  try {
    const { db, user } = await requireUser();
    const id = z.uuid().parse(new URL(request.url).searchParams.get('id'));
    const { data, error } = await db
      .from('leagues')
      .select(
        'id,name,commissioner_id,current_season,scoring_percentage,maximum_scoring_positions',
      )
      .eq('id', id)
      .single();
    if (error) throw error;
    const [members, results, slates] = await Promise.all([
      db
        .from('league_members')
        .select('user_id,role,profiles(display_name,avatar_url)')
        .eq('league_id', id),
      db
        .from('weekly_results')
        .select(
          'user_id,slate_id,fantasy_score,finish,league_points,provisional,tied',
        )
        .eq('league_id', id),
      db
        .from('slates')
        .select('id,week,status,lock_at')
        .eq('season', data.current_season)
        .order('lock_at', { ascending: false })
        .limit(20),
    ]);
    for (const r of [members, results, slates]) if (r.error) throw r.error;
    const nowMs = Date.now();
    const currentSlate =
      slates.data?.find((item) => item.status === 'live') ??
      slates.data
        ?.filter(
          (item) =>
            item.status === 'upcoming' &&
            new Date(item.lock_at).getTime() >= nowMs,
        )
        .sort(
          (a, b) =>
            new Date(a.lock_at).getTime() - new Date(b.lock_at).getTime(),
        )[0] ??
      slates.data
        ?.filter((item) => new Date(item.lock_at).getTime() < nowMs)
        .sort(
          (a, b) =>
            new Date(b.lock_at).getTime() - new Date(a.lock_at).getTime(),
        )[0] ??
      null;
    const lineupStatuses = currentSlate
      ? await adminClient()
          .from('lineups')
          .select('user_id,submitted_at')
          .eq('league_id', id)
          .eq('slate_id', currentSlate.id)
      : { data: [], error: null };
    if (lineupStatuses.error) throw lineupStatuses.error;
    return json({
      userId: user.id,
      league: data,
      members: members.data,
      results: results.data,
      slates: slates.data,
      activeSlateId: currentSlate?.id ?? null,
      lineupStatuses: lineupStatuses.data ?? [],
    });
  } catch (e) {
    return failure(e);
  }
}
export async function PATCH(request: Request) {
  try {
    sameOrigin(request);
    const { user } = await requireUser();
    const body = z
      .object({
        leagueId: z.uuid(),
        name: z.string().trim().min(2).max(60),
        percentage: z.number().min(0).max(1),
        maximum: z.number().int().min(1).max(100),
      })
      .parse(await request.json());
    const { error } = await adminClient().rpc('configure_league', {
      actor: user.id,
      league: body.leagueId,
      new_name: body.name,
      percentage: body.percentage,
      maximum: body.maximum,
    });
    if (error) throw error;
    return json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
export async function DELETE(request: Request) {
  try {
    sameOrigin(request);
    const { user } = await requireUser();
    const body = z
      .object({ leagueId: z.uuid(), memberId: z.uuid() })
      .parse(await request.json());
    const { error } = await adminClient().rpc('remove_member', {
      actor: user.id,
      league: body.leagueId,
      member: body.memberId,
    });
    if (error) throw error;
    return json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}

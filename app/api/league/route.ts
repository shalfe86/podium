import { requireUser, adminClient } from '@/lib/supabase/server';
import { json, failure, sameOrigin } from '@/lib/server/http';
import { signMemberAvatars, MEMBER_AVATAR_TTL } from '@/lib/server/member-avatars';
import { z } from 'zod';
import { resolveLeagueLandingSlate } from '@/lib/features/leagues/period-selection';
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
    // Untyped PostgREST clients infer joined profiles as arrays; accept either
    // shape while keeping one canonical member identity in the response.
    const leagueMembers = (members.data ?? []).map(member => ({
      ...member,
      profiles: (Array.isArray(member.profiles) ? member.profiles[0] : member.profiles)
        ?? { display_name: 'League member', avatar_url: null },
    }));
    // Reuse the RLS-protected membership read, before any privileged signing.
    if (!leagueMembers.some(member => member.user_id === user.id))
      throw new Error('Membership permission required');
    const nowMs = Date.now();
    const leagueLanding = resolveLeagueLandingSlate(
      (slates.data ?? []).map((slate, sourceIndex) => ({
        slateId: slate.id, week: slate.week, status: slate.status,
        firstKickoff: slate.lock_at, sourceIndex,
      })),
      nowMs,
    );
    const currentSlate = leagueLanding === null ? null : slates.data![leagueLanding.sourceIndex];
    const signedAt = Date.now();
    const [avatarUrls, lineupStatuses] = await Promise.all([
      signMemberAvatars(adminClient().storage, leagueMembers),
      currentSlate
      ? adminClient()
          .from('lineups')
          .select('user_id,submitted_at')
          .eq('league_id', id)
          .eq('slate_id', currentSlate.id)
      : Promise.resolve({ data: [], error: null }),
    ]);
    if (lineupStatuses.error) throw lineupStatuses.error;
    return json({
      userId: user.id,
      league: data,
      members: leagueMembers.map(member => ({
        ...member, avatarSrc: avatarUrls.get(member.profiles?.avatar_url ?? '') ?? null,
      })),
      avatarsExpireAt: signedAt + MEMBER_AVATAR_TTL * 1000,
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

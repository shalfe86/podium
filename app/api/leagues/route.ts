import { requireUser, adminClient } from '@/lib/supabase/server';
import { json, failure, sameOrigin } from '@/lib/server/http';
import { z } from 'zod';
export async function GET() {
  try {
    const { db, user } = await requireUser();
    const now = new Date().toISOString();
    const [memberships, profile, games, slates] = await Promise.all([
      db
        .from('league_members')
        .select(
          'league_id,role,joined_at,leagues(id,name,current_season,commissioner_id)',
        )
        .eq('user_id', user.id)
        .order('joined_at', { ascending: true }),
      db
        .from('profiles')
        .select('display_name,avatar_url')
        .eq('id', user.id)
        .maybeSingle(),
      db
        .from('nfl_schedule_games')
        .select('id,week,kickoff,status,home_team,away_team')
        .gte('kickoff', now)
        .eq('season_type', 'regular')
        .order('kickoff', { ascending: true })
        .limit(6),
      db
        .from('slates')
        .select('id,season,week,status,lock_at')
        .neq('status', 'final')
        .order('lock_at', { ascending: true })
        .limit(1),
    ]);
    for (const response of [memberships, profile, games, slates])
      if (response.error) throw response.error;
    return json({
      user: {
        id: user.id,
        email: user.email ?? '',
        displayName:
          profile.data?.display_name ??
          user.user_metadata.display_name ??
          'Podium member',
      },
      leagues: memberships.data ?? [],
      upcomingGames: games.data ?? [],
      activeSlate: slates.data?.[0] ?? null,
      preparingWeek:
        slates.data?.[0]?.week ?? games.data?.[0]?.week ?? null,
    });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const { user, db: profileDb } = await requireUser();
    const displayName = z
      .string()
      .trim()
      .min(2)
      .max(40)
      .catch('New member')
      .parse(user.user_metadata.display_name);
    const { error: profileError } = await profileDb
      .from('profiles')
      .upsert(
        { id: user.id, display_name: displayName },
        { onConflict: 'id', ignoreDuplicates: true },
      );
    if (profileError) throw profileError;
    const body = z
      .discriminatedUnion('action', [
        z.object({
          action: z.literal('create'),
          name: z.string().trim().min(2).max(60),
        }),
        z.object({
          action: z.literal('join'),
          code: z.string().min(8).max(100),
        }),
      ])
      .parse(await request.json());
    const db = adminClient();
    const { data, error } =
      body.action === 'create'
        ? await db.rpc('create_league', {
            actor: user.id,
            league_name: body.name,
          })
        : await db.rpc('join_league', { actor: user.id, invite: body.code });
    if (error) throw error;
    return json({ id: data }, 201);
  } catch (e) {
    return failure(e);
  }
}

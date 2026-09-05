import { requireUser, adminClient } from '@/lib/supabase/server';
import { json, failure, sameOrigin } from '@/lib/server/http';
import { z } from 'zod';
export async function GET() {
  try {
    const { db, user } = await requireUser();
    const { data, error } = await db
      .from('league_members')
      .select('league_id,role,leagues(id,name,current_season)')
      .eq('user_id', user.id);
    if (error) throw error;
    return json(data);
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

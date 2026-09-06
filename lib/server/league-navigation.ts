import 'server-only';
import { userClient } from '@/lib/supabase/server';

export async function primaryLeaguePath(view: string) {
  const db = await userClient();
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return '/auth';
  const { data, error } = await db
    .from('league_members')
    .select('league_id')
    .eq('user_id', auth.user.id)
    .order('joined_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? `/leagues/${data.league_id}?view=${view}` : '/leagues';
}

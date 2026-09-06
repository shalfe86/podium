import { redirect } from 'next/navigation';
import { userClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function Page() {
  let authenticated = false;
  try {
    const db = await userClient();
    const { data } = await db.auth.getUser();
    authenticated = !!data.user;
  } catch {}
  redirect(authenticated ? '/leagues' : '/auth');
}

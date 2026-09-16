import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';
export async function userClient(response?: NextResponse) {
  const jar = await cookies();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key)
    throw new Error(
      'Supabase is not configured. Set the environment variables to enable real accounts.',
    );
  return createServerClient(url, key, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll: (values) => {
        values.forEach(({ name, value, options }) => {
          try {
            jar.set(name, value, options);
          } catch {
            /* Server components cannot set cookies; proxy refreshes the session. */
          }
          response?.cookies.set(name, value, options);
        });
      },
    },
  });
}
export function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Production database is not configured');
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
export async function requireUser() {
  const db = await userClient();
  const { data, error } = await db.auth.getUser();
  if (error || !data.user) throw new Error('Sign in to continue');
  return { db, user: data.user };
}

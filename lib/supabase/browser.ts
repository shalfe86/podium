'use client';
import { createBrowserClient } from '@supabase/ssr';
export function browserClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key)
    throw new Error(
      'Real accounts are not configured yet. You can explore the demo without signing in.',
    );
  return createBrowserClient(url, key);
}

import { userClient } from '@/lib/supabase/server';
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  if (code) {
    const client = await userClient();
    const { error } = await client.auth.exchangeCodeForSession(code);
    if (!error)
      return Response.redirect(
        new URL(
          url.searchParams.get('type') === 'recovery'
            ? '/auth?recovery=1'
            : '/leagues',
          url.origin,
        ),
      );
  }
  return Response.redirect(new URL('/auth?error=confirmation', url.origin));
}

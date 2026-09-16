import { userClient } from '@/lib/supabase/server';
import { NextResponse, type NextRequest } from 'next/server';
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  if (code) {
    const response = NextResponse.redirect(
      new URL(
        url.searchParams.get('type') === 'recovery'
          ? '/auth?recovery=1'
          : '/leagues',
        url.origin,
      ),
    );
    const client = await userClient(response);
    const { error } = await client.auth.exchangeCodeForSession(code);
    if (!error) return response;
  }
  return NextResponse.redirect(
    new URL('/auth?error=confirmation', url.origin),
  );
}

import { userClient } from '@/lib/supabase/server';
import { NextResponse, type NextRequest } from 'next/server';
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  if (url.searchParams.get('type') === 'recovery') {
    return NextResponse.redirect(new URL('/auth#', url.origin));
  }
  const code = url.searchParams.get('code');
  if (code) {
    const response = NextResponse.redirect(new URL('/leagues', url.origin));
    const client = await userClient(response);
    const { error } = await client.auth.exchangeCodeForSession(code);
    if (!error) return response;
  }
  return NextResponse.redirect(
    new URL('/auth?error=confirmation', url.origin),
  );
}

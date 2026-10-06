import { userClient } from '@/lib/supabase/server';
import { NextResponse, type NextRequest } from 'next/server';

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin)
    return NextResponse.json({ error: 'Invalid request' }, { status: 403 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  if (
    !body ||
    typeof body !== 'object' ||
    !('email' in body) ||
    !('password' in body) ||
    typeof body.email !== 'string' ||
    typeof body.password !== 'string'
  )
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  let stage = 'client initialization';
  try {
    const response = NextResponse.json({ ok: true });
    const client = await userClient(response);
    stage = 'password sign-in';
    const { error } = await client.auth.signInWithPassword({
      email: body.email,
      password: body.password,
    });
    if (error)
      return NextResponse.json({ error: error.message }, { status: 401 });
    return response;
  } catch {
    // Log only the failing stage and configuration presence, never credentials,
    // provider errors, request bodies, cookies or environment-variable values.
    console.error('Sign-in failed', {
      stage,
      hasSupabaseUrl: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL),
      hasSupabasePublishableKey: Boolean(
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
      ),
    });
    return NextResponse.json(
      {
        error: 'Sign-in is temporarily unavailable. Please try again shortly.',
      },
      { status: 500 },
    );
  }
}

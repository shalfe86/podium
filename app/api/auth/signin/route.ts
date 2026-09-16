import { userClient } from '@/lib/supabase/server';
import { NextResponse, type NextRequest } from 'next/server';

export async function POST(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin)
    return NextResponse.json({ error: 'Invalid request' }, { status: 403 });

  let body: { email?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
  }
  if (typeof body.email !== 'string' || typeof body.password !== 'string')
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  const response = NextResponse.json({ ok: true });
  const client = await userClient(response);
  const { error } = await client.auth.signInWithPassword({
    email: body.email,
    password: body.password,
  });
  if (error)
    return NextResponse.json({ error: error.message }, { status: 401 });
  return response;
}

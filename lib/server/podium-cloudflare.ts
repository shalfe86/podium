import 'server-only';
import { headers } from 'next/headers';

export const podiumWorkerOrigin = 'https://podium-legends.halfenst-e68.workers.dev';

export async function podiumRequest(path: string, init: RequestInit = {}) {
  return fetch(new URL(path, podiumWorkerOrigin), {
    ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
}

export async function forwardPodium(request: Request, path: string, signin = false) {
  const incoming = new URL(request.url);
  const writes = request.method !== 'GET';
  if (writes && request.headers.get('origin') !== incoming.origin) {
    return Response.json({ error: 'This request must come from Podium.' }, { status: 403 });
  }
  const outbound = new Headers();
  const cookie = request.headers.get('cookie');
  if (cookie) outbound.set('cookie', cookie);
  if (writes) {
    outbound.set('origin', podiumWorkerOrigin);
    outbound.set('content-type', 'application/json');
  }
  const body = writes ? await request.text() : undefined;
  if (body && body.length > 32_000) {
    return Response.json({ error: 'The request is too large.' }, { status: 413 });
  }
  try {
    const upstream = await podiumRequest(path + incoming.search, { method: request.method, headers: outbound, body });
    const responseHeaders = new Headers({ 'Cache-Control': 'no-store' });
    const content = upstream.headers.get('content-type');
    if (content) responseHeaders.set('content-type', content);
    for (const cookie of upstream.headers.getSetCookie()) responseHeaders.append('set-cookie', cookie);
    if (signin) {
      if (upstream.ok) return Response.json({ ok: true }, { headers: responseHeaders });
      const error = upstream.status === 429 ? 'Too many attempts. Try again in a minute.'
        : upstream.status === 401 ? 'Check your email and password.'
        : 'Sign-in is temporarily unavailable. Please try again shortly.';
      return Response.json({ error }, { status: upstream.status, headers: responseHeaders });
    }
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return Response.json({ error: 'Podium is temporarily unavailable. Please try again shortly.' }, { status: 503 });
  }
}

export async function activePodiumSession() {
  const cookie = (await headers()).get('cookie');
  if (!cookie?.includes('better-auth.session_token=')) return false;
  try {
    const response = await podiumRequest('/api/podium-auth/get-session', { headers: { cookie } });
    return response.ok && Boolean((await response.json())?.user?.id);
  } catch {
    return false;
  }
}

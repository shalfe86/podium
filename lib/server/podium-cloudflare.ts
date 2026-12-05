import 'server-only';
import { headers } from 'next/headers';

export const podiumWorkerOrigin = 'https://podium-legends.halfenst-e68.workers.dev';

const isLocalDev = process.env.NODE_ENV === 'development';

function toUpstreamCookie(cookie: string): string {
  if (!isLocalDev) return cookie;
  const parts = cookie.split(/;\s*/).filter(Boolean);
  const extras: string[] = [];
  for (const part of parts) {
    if (
      part.startsWith('better-auth.') &&
      !cookie.includes(`__Secure-${part.split('=')[0]}=`)
    ) {
      extras.push(`__Secure-${part}`);
    }
  }
  return extras.length ? `${cookie}; ${extras.join('; ')}` : cookie;
}

function toLocalSetCookie(rawCookie: string, isHttp: boolean): string {
  if (!isLocalDev || !isHttp) return rawCookie;
  return rawCookie
    .replace(/^__Secure-better-auth\./i, 'better-auth.')
    .replace(/;\s*Secure\b/gi, '')
    .replace(/;\s*Domain=[^;]+/gi, '')
    .replace(/;\s*SameSite=None\b/gi, '; SameSite=Lax');
}

export async function podiumRequest(path: string, init: RequestInit = {}) {
  let nextInit = init;
  if (isLocalDev && init.headers) {
    const hdrs = new Headers(init.headers);
    const cookie = hdrs.get('cookie');
    if (cookie) {
      hdrs.set('cookie', toUpstreamCookie(cookie));
      nextInit = { ...init, headers: hdrs };
    }
  }
  return fetch(new URL(path, podiumWorkerOrigin), {
    ...nextInit, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
}

export async function forwardPodium(request: Request, path: string, signin = false) {
  const incoming = new URL(request.url);
  const isHttp = incoming.protocol === 'http:';
  const writes = request.method !== 'GET';
  if (writes && request.headers.get('origin') !== incoming.origin) {
    return Response.json({ error: 'This request must come from Podium.' }, { status: 403 });
  }
  // Never mutate production database state from the local preview branch;
  // auth sign-in/sign-out still authenticate against real sessions.
  if (isLocalDev && writes && !path.startsWith('/api/podium-auth/')) {
    return Response.json(
      { ok: true, id: '89c56077-ec56-4f7c-9fad-b028b4cc0792', localPreview: true },
      { headers: { 'Cache-Control': 'no-store' } },
    );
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
    for (const cookie of upstream.headers.getSetCookie()) {
      responseHeaders.append('set-cookie', toLocalSetCookie(cookie, isHttp));
    }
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

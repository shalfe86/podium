import 'server-only';
import { isIP } from 'node:net';
import { podiumRequest, podiumWorkerOrigin } from './podium-cloudflare';

const productionOrigin = 'https://podium-snowy.vercel.app';
const responseHeaders = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' };
const genericConfirmation = 'If an account exists for that email, we’ll send a password reset link.';

export async function forwardRecovery(request: Request, action: 'request-password-reset' | 'reset-password') {
  const url = new URL(request.url);
  const origin = request.headers.get('origin');
  const clientIP = request.headers.get('x-forwarded-for');
  const secret = process.env.PODIUM_RECOVERY_PROXY_SECRET;

  if (origin !== url.origin || url.search) {
    return Response.json({ code: 'INVALID_REQUEST' }, { status: 403, headers: responseHeaders });
  }
  if (url.origin !== productionOrigin || !clientIP || !isIP(clientIP) || !secret) {
    return Response.json({ code: 'RECOVERY_UNAVAILABLE' }, { status: 503, headers: responseHeaders });
  }

  let body: { email?: string; token?: string; newPassword?: string };
  try {
    const text = await request.text();
    if (text.length > 4096) return Response.json({ code: 'INVALID_REQUEST' }, { status: 413, headers: responseHeaders });
    const input = JSON.parse(text);
    if (action === 'request-password-reset') {
      if (typeof input?.email !== 'string' || input.email.length > 254) throw new Error();
      body = { email: input.email.trim().toLowerCase() };
    } else {
      if (typeof input?.token !== 'string' || !/^[A-Za-z0-9]{24}$/.test(input.token)) {
        return Response.json({ code: 'INVALID_TOKEN' }, { status: 400, headers: responseHeaders });
      }
      if (typeof input.newPassword !== 'string') throw new Error();
      body = { token: input.token, newPassword: input.newPassword };
    }
  } catch {
    return Response.json({ code: 'INVALID_REQUEST' }, { status: 400, headers: responseHeaders });
  }

  try {
    const upstream = await podiumRequest(`/api/podium-auth/${action}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'origin': podiumWorkerOrigin,
        'x-podium-client-ip': clientIP,
        'x-podium-recovery-secret': secret,
      },
      body: JSON.stringify(body),
    });
    if (upstream.ok) {
      return Response.json(action === 'request-password-reset'
        ? { ok: true, message: genericConfirmation }
        : { ok: true }, { headers: responseHeaders });
    }
    if (upstream.status === 429) {
      const retryAfter = upstream.headers.get('retry-after');
      return Response.json({ code: 'RATE_LIMITED' }, {
        status: 429,
        headers: { ...responseHeaders, ...(retryAfter && { 'Retry-After': retryAfter }) },
      });
    }
    if (upstream.status === 400) {
      const { code } = await upstream.json();
      const allowed = ['INVALID_TOKEN', 'USER_NOT_FOUND', 'PASSWORD_TOO_SHORT', 'PASSWORD_TOO_LONG'];
      return Response.json({ code: allowed.includes(code) ? code : 'INVALID_REQUEST' }, {
        status: 400, headers: responseHeaders,
      });
    }
  } catch {
    // Return a fixed response. Upstream errors can contain request details.
  }
  return Response.json({ code: 'RECOVERY_UNAVAILABLE' }, { status: 503, headers: responseHeaders });
}

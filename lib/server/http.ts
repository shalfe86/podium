import 'server-only';
export function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}
export function failure(error: unknown) {
  const details =
    error !== null && typeof error === 'object'
      ? (error as { code?: unknown; message?: unknown; status?: unknown })
      : {};
  const message =
    error instanceof Error
      ? error.message
      : typeof details.message === 'string'
        ? details.message
        : 'Request failed';
  const code = typeof details.code === 'string' ? details.code : '';
  const explicitStatus =
    typeof details.status === 'number' ? details.status : null;
  const status =
    explicitStatus ??
    (message.includes('Sign in') ||
    message.toLowerCase().includes('jwt') ||
    ['PGRST301', 'PGRST302'].includes(code)
    ? 401
    : message.includes('permission')
      ? 403
      : message.includes('configured')
        ? 503
        : 400);
  return json({ error: message }, status);
}
export function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin)
    throw new Error('Cross-origin request denied');
}

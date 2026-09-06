import 'server-only';
export function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}
export function failure(error: unknown) {
  const message = error instanceof Error ? error.message : 'Request failed';
  const status = message.includes('Sign in')
    ? 401
    : message.includes('permission')
      ? 403
      : message.includes('configured')
        ? 503
        : 400;
  return json({ error: message }, status);
}
export function sameOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin)
    throw new Error('Cross-origin request denied');
}

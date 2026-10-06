// A failed platform response may be empty or HTML rather than application JSON.
export async function checkSigninResponse(response: Response): Promise<void> {
  let payload: unknown;
  const contentType = response.headers
    .get('content-type')
    ?.split(';')[0]
    .trim();
  if (contentType === 'application/json' || contentType?.endsWith('+json')) {
    try {
      payload = await response.json();
    } catch {
      // Use the same safe fallback for empty and malformed JSON bodies.
    }
  }
  if (payload && typeof payload === 'object') {
    if (response.ok && 'ok' in payload && payload.ok === true) return;
    if (
      !response.ok &&
      'error' in payload &&
      typeof payload.error === 'string' &&
      payload.error
    )
      throw new Error(payload.error);
  }
  throw new Error(
    response.status >= 500
      ? 'Sign-in is temporarily unavailable. Please try again shortly.'
      : 'Unable to sign in. Please try again.',
  );
}

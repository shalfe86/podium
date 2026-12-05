import { forwardPodium, podiumRequest, podiumWorkerOrigin } from '@/lib/server/podium-cloudflare';

export function GET(request: Request) {
  return forwardPodium(request, '/original-ui/profile');
}

export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin)
    return Response.json({ error: 'This request must come from Podium.' }, { status: 403 });
  if (process.env.NODE_ENV === 'development') {
    return Response.json(
      { avatarPath: null, avatarUrl: '', avatarWarning: 'Local preview mode: profile changes are not written to production.' },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  }
  const type = request.headers.get('content-type');
  if (!type?.startsWith('multipart/form-data;'))
    return Response.json({ error: 'Invalid profile submission.' }, { status: 415 });
  const body = await request.arrayBuffer();
  if (body.byteLength > 4_008_192)
    return Response.json({ error: 'Choose a photo under 4 MB.' }, { status: 413 });
  const cookie = request.headers.get('cookie');
  const worker = new URL(podiumWorkerOrigin);
  try {
    const upstream = await podiumRequest('/original-ui/profile', {
      method: 'POST',
      headers: { ...(cookie ? { cookie } : {}), 'content-type': type,
        'content-length': String(body.byteLength), origin: worker.origin },
      body,
    });
    return new Response(upstream.body,{status:upstream.status,headers:{
      'content-type':'application/json','Cache-Control':'no-store',
    }});
  } catch {
    return Response.json({error:'Profile service is unavailable.'},{status:503});
  }
}

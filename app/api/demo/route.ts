import { seedDemo } from '@/lib/demo/seed';
import { demoAction, getDemoView } from '@/lib/server/demo-service';
export const dynamic = 'force-dynamic';
export async function GET() {
  return Response.json(getDemoView(seedDemo()), {
    headers: { 'Cache-Control': 'no-store' },
  });
}
export async function POST(request: Request) {
  try {
    const raw = await request.text();
    if (raw.length > 150000)
      return Response.json({ error: 'Request too large' }, { status: 413 });
    const body = JSON.parse(raw);
    if (
      !body.state ||
      !Array.isArray(body.state.players) ||
      !Array.isArray(body.state.entries) ||
      body.state.entries.length > 100
    )
      throw new Error('Invalid demo state');
    return Response.json(
      getDemoView(demoAction(body.state, body.action, body.payload)),
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    return Response.json(
      {
        error: error instanceof Error ? error.message : 'Unable to update demo',
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}

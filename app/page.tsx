import { redirect } from 'next/navigation';
import { activePodiumSession } from '@/lib/server/podium-cloudflare';

export const dynamic = 'force-dynamic';

export default async function Page() {
  redirect(await activePodiumSession() ? '/leagues' : '/auth');
}

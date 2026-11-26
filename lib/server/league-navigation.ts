import 'server-only';
import { activePodiumSession } from '@/lib/server/podium-cloudflare';

export async function primaryLeaguePath(view: string) {
  if (!await activePodiumSession()) return '/auth';
  return '/leagues/89c56077-ec56-4f7c-9fad-b028b4cc0792?view=' + encodeURIComponent(view);
}

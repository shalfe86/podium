import { forwardPodium } from '@/lib/server/podium-cloudflare';

export function GET(request: Request) {
  return forwardPodium(request, '/original-ui/player-profile');
}

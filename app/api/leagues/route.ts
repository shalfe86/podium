import { forwardPodium } from '@/lib/server/podium-cloudflare';

export function POST(request: Request) {
  return forwardPodium(request, '/original-ui/leagues');
}

export function GET(request: Request) {
  return forwardPodium(request, '/original-ui/leagues');
}

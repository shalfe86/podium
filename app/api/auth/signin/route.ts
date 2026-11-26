import { forwardPodium } from '@/lib/server/podium-cloudflare';

export function POST(request: Request) {
  return forwardPodium(request, '/api/podium-auth/sign-in/email', true);
}

import { forwardRecovery } from '@/lib/server/podium-recovery';

export function POST(request: Request) {
  return forwardRecovery(request, 'request-password-reset');
}

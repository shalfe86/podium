import type { AvailabilityStatus } from '@/lib/domain/types';
import { resolveAvailability } from '@/lib/domain/availability';

export function AvailabilityBadge({ status, rawStatus }: {
  status?: AvailabilityStatus | null;
  rawStatus?: string | null;
}) {
  const { label, tone } = resolveAvailability(status, rawStatus);
  if (!tone) return null;
  return <span className={`availability-badge ${tone}`}>{label}</span>;
}

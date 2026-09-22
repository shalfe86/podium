import type { AvailabilityStatus } from '@/lib/domain/types';
import { availabilityLabel } from '@/lib/domain/availability';

export function AvailabilityBadge({ status, rawStatus }: {
  status?: AvailabilityStatus | null;
  rawStatus?: string | null;
}) {
  const label = availabilityLabel(status, rawStatus);
  if (!label) return null;
  const tone = status === 'questionable' ? 'questionable'
    : status === 'out' ? 'out' : 'doubtful';
  return <span className={`availability-badge ${tone}`}>{label}</span>;
}

import type { AvailabilityStatus } from '@/lib/domain/types';
import { availabilityWarningLabel } from '@/lib/domain/availability';

export function AvailabilityBadge({ status, rawStatus }: {
  status?: AvailabilityStatus | null;
  rawStatus?: string | null;
}) {
  const label = availabilityWarningLabel(status, rawStatus);
  if (!label) return null;
  const tone = status === 'questionable' || label === 'DAY-TO-DAY' ? 'questionable'
    : status === 'out' ? 'out' : 'doubtful';
  return <span className={`availability-badge ${tone}`}>{label}</span>;
}

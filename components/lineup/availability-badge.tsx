import type { AvailabilityStatus } from '@/lib/domain/types';

export function AvailabilityBadge({ status, rawStatus }: {
  status?: AvailabilityStatus | null;
  rawStatus?: string | null;
}) {
  if (!status || status === 'active' || status === 'unknown') return null;
  const label = status === 'injured_reserve'
    ? rawStatus?.toLowerCase().includes('pup') ||
      rawStatus?.toLowerCase().includes('physically unable') ? 'PUP' : 'IR'
    : status.toUpperCase();
  const tone = status === 'questionable' ? 'questionable'
    : status === 'doubtful' ? 'doubtful' : 'out';
  return <span className={`availability-badge ${tone}`}>{label}</span>;
}

import type { AvailabilityStatus } from './types';

export function normalizeEspnAvailability(type?: string) {
  const value = type?.trim().toLowerCase() ?? '';
  if (value === 'active') return { status: 'active' as AvailabilityStatus, available: true };
  if (value === 'out' || value.startsWith('out-') || value.startsWith('out '))
    return { status: 'out' as AvailabilityStatus, available: false };
  if (value === 'ir' || value.startsWith('injured-reserve') ||
      value.startsWith('injured reserve') || value.startsWith('pup') ||
      value.startsWith('physically unable'))
    return { status: 'injured_reserve' as AvailabilityStatus, available: false };
  if (value.startsWith('suspend'))
    return { status: 'suspended' as AvailabilityStatus, available: false };
  if (value === 'inactive' || value === 'practice-squad' || value === 'practice squad')
    return { status: 'inactive' as AvailabilityStatus, available: false };
  if (value.startsWith('questionable'))
    return { status: 'questionable' as AvailabilityStatus, available: true };
  if (value.startsWith('doubtful'))
    return { status: 'doubtful' as AvailabilityStatus, available: true };
  return { status: 'unknown' as AvailabilityStatus, available: true };
}

function usefulRawStatus(rawStatus?: string | null) {
  const raw = rawStatus?.trim();
  if (!raw || ['news', 'unknown', 'n/a', 'none'].includes(raw.toLowerCase()))
    return null;
  return raw.replaceAll(/[-_]/g, ' ').toUpperCase().replace('DAY TO DAY', 'DAY-TO-DAY');
}

export function availabilityDisplayLabel(
  status: AvailabilityStatus | null | undefined,
  rawStatus?: string | null,
) {
  if (!status) return 'STATUS UNAVAILABLE';
  const raw = rawStatus?.trim().toLowerCase();
  const rawLabel = usefulRawStatus(rawStatus);
  if (raw === 'day-to-day' && (status === 'unknown' || status === 'active'))
    return rawLabel!;
  if ((raw === 'practice-squad' || raw === 'practice squad') &&
      (status === 'inactive' || status === 'unknown'))
    return rawLabel!;
  if (status === 'unknown') return rawLabel ?? 'UNKNOWN';
  if (status === 'active') return 'ACTIVE';
  if (status === 'injured_reserve')
    return raw?.includes('pup') || raw?.includes('physically unable') ? 'PUP' : 'IR';
  return status.replaceAll('_', ' ').toUpperCase();
}

export function availabilityWarningLabel(
  status: AvailabilityStatus | null | undefined,
  rawStatus?: string | null,
) {
  const label = availabilityDisplayLabel(status, rawStatus);
  return ['ACTIVE', 'UNKNOWN', 'STATUS UNAVAILABLE'].includes(label) ? null : label;
}

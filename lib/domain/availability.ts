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

export function availabilityDesignation(status: AvailabilityStatus | null | undefined) {
  if (!status || status === 'active' || status === 'unknown') return null;
  return status;
}

export function availabilityLabel(
  status: AvailabilityStatus | null | undefined,
  rawStatus?: string | null,
) {
  const raw = rawStatus?.trim().toLowerCase();
  if (raw === 'day-to-day') return 'DAY-TO-DAY';
  if (raw === 'practice squad') return 'PRACTICE SQUAD';
  if (!status || status === 'active' || status === 'unknown') return null;
  if (status === 'injured_reserve')
    return raw?.includes('pup') || raw?.includes('physically unable') ? 'PUP' : 'IR';
  return status.replaceAll('_', ' ').toUpperCase();
}

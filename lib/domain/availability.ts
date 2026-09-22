import type { AvailabilityStatus } from './types';

export function normalizeEspnAvailability(type?: string) {
  const value = type?.toLowerCase() ?? '';
  if (value === 'active') return { status: 'active' as AvailabilityStatus, available: true };
  if (value.includes('out')) return { status: 'out' as AvailabilityStatus, available: false };
  if (value.includes('injured') || value === 'ir' ||
      value.includes('pup') || value.includes('physically unable'))
    return { status: 'injured_reserve' as AvailabilityStatus, available: false };
  if (value.includes('suspend'))
    return { status: 'suspended' as AvailabilityStatus, available: false };
  if (value.includes('inactive') || value.includes('practice'))
    return { status: 'inactive' as AvailabilityStatus, available: false };
  if (value.includes('question') || value.includes('day-to-day'))
    return { status: 'questionable' as AvailabilityStatus, available: true };
  if (value.includes('doubt'))
    return { status: 'doubtful' as AvailabilityStatus, available: true };
  return { status: 'unknown' as AvailabilityStatus, available: true };
}

export function availabilityDesignation(status: AvailabilityStatus | null | undefined) {
  if (!status || status === 'active' || status === 'unknown') return null;
  return status;
}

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

/** Resolve the two fields from the same current-week snapshot, never catalog status. */
export function resolveAvailability(status?: string | null, injuryStatus?: string | null) {
  const values = [status, injuryStatus].map((value) =>
    value?.trim().toLowerCase().replace(/[-_]+/g, ' ') ?? '',
  );
  const has = (pattern: RegExp) => values.some((value) => pattern.test(value));
  let label: string;
  if (has(/^(practice squad|ps)$/)) label = 'PRACTICE SQUAD';
  else if (has(/^(pup|physically unable)/)) label = 'PUP';
  else if (has(/^(ir|injured reserve)/)) label = 'IR';
  else if (has(/^suspend/)) label = 'SUSPENDED';
  else if (has(/^inactive$/)) label = 'INACTIVE';
  else if (has(/^(out|o)( |$)/)) label = 'OUT';
  else if (has(/^(doubtful|d)( |$)/)) label = 'DOUBTFUL';
  else if (has(/^(questionable|q)( |$)/)) label = 'QUESTIONABLE';
  else if (has(/^(day to day|dtd)$/)) label = 'DAY-TO-DAY';
  else if (has(/^active$/)) label = 'ACTIVE';
  else label = status ? 'UNKNOWN' : 'STATUS UNAVAILABLE';
  const tone = ['QUESTIONABLE', 'DAY-TO-DAY'].includes(label) ? 'questionable'
    : label === 'DOUBTFUL' ? 'doubtful'
    : ['OUT', 'IR', 'PUP', 'SUSPENDED', 'INACTIVE', 'PRACTICE SQUAD'].includes(label) ? 'out'
    : null;
  return { label, tone, practiceSquad: label === 'PRACTICE SQUAD' };
}

export function availabilityDisplayLabel(
  status: AvailabilityStatus | null | undefined,
  rawStatus?: string | null,
) {
  return resolveAvailability(status, rawStatus).label;
}

export function availabilityWarningLabel(
  status: AvailabilityStatus | null | undefined,
  rawStatus?: string | null,
) {
  const label = availabilityDisplayLabel(status, rawStatus);
  return ['ACTIVE', 'UNKNOWN', 'STATUS UNAVAILABLE'].includes(label) ? null : label;
}

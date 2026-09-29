import { CheckCircle2, CircleAlert, Clock3, LockKeyhole } from 'lucide-react';
import styles from './lineup.module.css';

export type SubmissionState =
  | 'not-submitted'
  | 'changes-not-submitted'
  | 'submitting'
  | 'submitted';

const submissionLabels: Record<SubmissionState, string> = {
  'not-submitted': 'Not submitted',
  'changes-not-submitted': 'Changes not submitted',
  submitting: 'Submitting',
  submitted: 'Submitted',
};

export function SubmissionStatus({ state }: { state: SubmissionState }) {
  const Icon = state === 'submitted'
    ? CheckCircle2
    : state === 'submitting'
      ? Clock3
      : CircleAlert;
  return (
    <span className={`${styles.status} ${state === 'submitted' ? styles.submitted : state === 'changes-not-submitted' ? styles.pending : ''}`}>
      <Icon size={15} aria-hidden="true" />
      {submissionLabels[state]}
    </span>
  );
}

export function EditabilityStatus({ lockedCount, rosterSize, allLocked }: {
  lockedCount: number;
  rosterSize: number;
  allLocked: boolean;
}) {
  const label = allLocked
    ? 'All locked'
    : lockedCount
      ? `${lockedCount} locked · ${rosterSize - lockedCount} editable`
      : 'Editable';
  return (
    <span className={`${styles.status} ${styles.editability}`}>
      <LockKeyhole size={15} aria-hidden="true" />
      {label}
    </span>
  );
}

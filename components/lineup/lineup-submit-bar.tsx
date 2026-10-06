import type { SubmissionState } from './lineup-status';
import styles from './lineup.module.css';

/** Presentation only: the Builder retains validation, submission and draft authority. */
export function LineupSubmitBar({
  fullyLocked,
  busy,
  isSubmitting,
  errors,
  submissionState,
  submissionFailed,
  previouslySubmitted,
  rosterCount,
  rosterSize,
  salaryRemaining,
  feedbackId,
  onSubmit,
}: {
  fullyLocked: boolean;
  busy: boolean;
  isSubmitting: boolean;
  errors: readonly string[];
  submissionState: SubmissionState;
  submissionFailed: boolean;
  previouslySubmitted: boolean;
  rosterCount: number;
  rosterSize: number;
  salaryRemaining: number;
  feedbackId?: string;
  onSubmit: () => void;
}) {
  return (
    <footer className={styles.dock} aria-label="Lineup submission">
      <div className={styles.dockSummary}>
        <strong className={salaryRemaining < 0 ? styles.overBudget : undefined}>
          ${salaryRemaining.toLocaleString()} <span>left</span>
        </strong>
        <span className={styles.dockHint} id="lineup-submit-hint">
          {fullyLocked
            ? 'No players can be changed'
            : submissionState === 'submitted'
              ? 'Your entry is confirmed'
              : errors.length
                ? `${rosterCount} of ${rosterSize} selected`
                : 'Ready to submit'}
        </span>
      </div>
      <button
        type="button"
        className={styles.submitButton}
        disabled={
          fullyLocked ||
          busy ||
          isSubmitting ||
          errors.length > 0 ||
          submissionState === 'submitted'
        }
        aria-describedby={`lineup-submit-hint${feedbackId ? ` ${feedbackId}` : ''}`}
        onClick={onSubmit}
      >
        {fullyLocked
          ? 'All locked'
          : isSubmitting
            ? 'Submitting…'
            : submissionState === 'submitted'
              ? 'Submitted'
              : submissionFailed
                ? 'Retry submit'
                : previouslySubmitted
                  ? 'Update lineup'
                  : 'Submit lineup'}
      </button>
    </footer>
  );
}

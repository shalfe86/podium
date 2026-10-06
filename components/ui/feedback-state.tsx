import type { ReactNode } from 'react';
import styles from './feedback-state.module.css';

/** Shared feedback placement; callers retain the operation, wording and retry policy. */
export function FeedbackState({
  children,
  tone = 'info',
  actions,
}: {
  children: ReactNode;
  tone?: 'info' | 'warning' | 'error';
  actions?: ReactNode;
}) {
  return (
    <div
      className={styles.feedback}
      data-tone={tone}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <div className={styles.message}>{children}</div>
      {actions != null && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}

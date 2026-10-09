import Link from 'next/link';
import styles from './lineup.module.css';

export function InlineFeedback({
  id,
  message,
  error,
  errors,
  gameDayHref,
}: {
  id?: string;
  message: string;
  error: boolean;
  errors: string[];
  gameDayHref?: string;
}) {
  if (!message && errors.length === 0) return null;
  const success = message.startsWith('Lineup submitted.');
  return (
    <div
      id={id}
      className={`${styles.feedback} ${error || errors.length ? styles.feedbackError : success ? styles.feedbackSuccess : ''}`}
      role={error ? 'alert' : 'status'}
      aria-live={error ? 'assertive' : 'polite'}
    >
      {message && <span>{message}</span>}
      {errors.length > 0 && (
        <ul>
          {errors.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      )}
      {success && gameDayHref && (
        <Link href={gameDayHref}>View Game Day →</Link>
      )}
    </div>
  );
}

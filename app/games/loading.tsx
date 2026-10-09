import { FeedbackState } from '@/components/ui/feedback-state';
import styles from '@/components/game-center/game-center.module.css';

export default function Loading() {
  return (
    <main className={styles.gameCenter} aria-busy="true">
      <div className={styles.pendingContent}>
        <h1 className={styles.pendingTitle}>NFL Game Center</h1>
        <FeedbackState>Loading game information…</FeedbackState>
      </div>
    </main>
  );
}

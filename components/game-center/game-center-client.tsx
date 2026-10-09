'use client';

import Link from 'next/link';
import { FeedbackState } from '@/components/ui/feedback-state';
import { useGameCenterResource } from '@/lib/features/game-center/use-game-center-resource';
import { GameCenter } from './game-center';
import styles from './game-center.module.css';

export function GameCenterClient({
  scheduleGameId,
  playerId,
  returnHref,
}: {
  scheduleGameId: string;
  playerId?: string | null;
  returnHref: string;
}) {
  const resource = useGameCenterResource(scheduleGameId);
  if (!resource.data)
    return (
      <main
        className={styles.gameCenter}
        aria-busy={resource.refreshing && !resource.error}
      >
        <div className={styles.topbar}>
          <Link className={styles.backLink} href={returnHref}>
            Back to Podium
          </Link>
        </div>
        <div className={styles.pendingContent}>
          <h1 className={styles.pendingTitle}>NFL Game Center</h1>
          <FeedbackState
            tone={resource.error ? 'error' : 'info'}
            actions={
              resource.error ? (
                <button
                  className={styles.retryAction}
                  type="button"
                  onClick={() => void resource.refresh(true)}
                >
                  Try again
                </button>
              ) : undefined
            }
          >
            <strong>
              {resource.error ? 'Unable to load this game' : 'Loading game'}
            </strong>
            <p>{resource.error || 'Fetching NFL game context.'}</p>
          </FeedbackState>
        </div>
      </main>
    );
  return (
    <GameCenter
      model={resource.data}
      playerId={playerId}
      returnHref={returnHref}
      refreshing={resource.refreshing}
      error={resource.error}
      onRetry={() => void resource.refresh(true)}
    />
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import type { Game } from '@/lib/domain/types';
import type { PlayerGameLogData } from '@/lib/domain/player-game-log';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { PlayerDetailHeader } from './player-detail-header';
import { PlayerSummary, PlayerOverview } from './player-summary';
import { PlayerDetailTabs, type PlayerDetailTab } from './player-detail-tabs';
import { PlayerGameLog } from './player-game-log';
import type { LineupPlayer } from './player-profile-format';
import styles from './player-profile.module.css';

export type PlayerProfileAction = {
  label: string;
  disabled: boolean;
  reason?: string;
  onClick: () => void;
};

const HISTORY_RETENTION_MS = 60_000;
const HISTORY_RETENTION_LIMIT = 8;
type RetainedHistory = { data: PlayerGameLogData; acceptedAt: number };

/** The action is optional so the same profile can be opened read-only. */
export function PlayerDetailSheet({ player, game, season, onClose, demo, action }: {
  player: LineupPlayer | null;
  game?: Game;
  season: number;
  onClose: () => void;
  demo: boolean;
  action?: PlayerProfileAction;
}) {
  const [tab, setTab] = useState<PlayerDetailTab>('log');
  const [snapshots, setSnapshots] = useState(() => new Map<string, RetainedHistory>());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Recent public player history stays within this mounted profile workflow.
  // It is never stored globally or persisted across account/page lifecycles.
  const history = useRef(new Map<string, RetainedHistory>());
  const lastAttempt = useRef(attempt);
  const playerId = player?.id;
  const historyKey = playerId ? `${season}:${playerId}` : null;
  const data = !demo && historyKey ? snapshots.get(historyKey)?.data ?? null : null;

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      setTab('log');
      setError(null);
    });
    return () => { active = false; };
  }, [playerId, season]);

  useEffect(() => {
    if (!playerId || demo) return;
    const key = `${season}:${playerId}`;
    const retry = lastAttempt.current !== attempt;
    lastAttempt.current = attempt;
    const now = Date.now();
    for (const [entryKey, entry] of history.current)
      if (now - entry.acceptedAt >= HISTORY_RETENTION_MS)
        history.current.delete(entryKey);
    const retained = history.current.get(key);
    const controller = new AbortController();
    if (retained && !retry) {
      // Refresh recency without extending the correction-aware expiry.
      history.current.delete(key);
      history.current.set(key, retained);
      void Promise.resolve().then(() => {
        if (controller.signal.aborted) return;
        setLoading(false);
        setError(null);
      });
      return () => controller.abort();
    }
    const params = new URLSearchParams({ player: playerId, season: String(season) });
    void Promise.resolve().then(() => {
      if (controller.signal.aborted) return;
      setLoading(true);
      setError(null);
      return fetch(`/api/player-profile?${params}`, { signal: controller.signal });
    })
      .then(async (response) => {
        if (!response) return;
        const body = await response.json();
        if (!response.ok) throw new Error(
          typeof body?.error === 'string' ? body.error : 'Please try again.',
        );
        if (!body || !Array.isArray(body.rows))
          throw new Error('Unexpected game log response.');
        return body as PlayerGameLogData;
      })
      .then((body) => {
        // A completed fetch can finish parsing after close, scope change or retry.
        // Only the still-active request may populate retained/visible history.
        if (controller.signal.aborted || !body) return;
        history.current.delete(key);
        history.current.set(key, { data: body, acceptedAt: Date.now() });
        while (history.current.size > HISTORY_RETENTION_LIMIT) {
          const oldest = history.current.keys().next().value;
          if (oldest === undefined) break;
          history.current.delete(oldest);
        }
        setSnapshots(new Map(history.current));
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : 'Please try again.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [playerId, season, demo, attempt]);

  return (
    <Sheet open={!!player} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="bottom" className={styles.sheet}>
        {player && (
          <>
            <PlayerDetailHeader player={player} game={game} />
            <PlayerSummary player={player} seasonFantasyPoints={data?.seasonFantasyPoints ?? null} />
            <PlayerDetailTabs selected={tab} onSelect={setTab} />
            <div className={styles.body}>
              {tab === 'overview' ? (
                <div role="tabpanel" id="profile-panel-overview" aria-labelledby="profile-tab-overview">
                  <PlayerOverview player={player} game={game} demo={demo} />
                </div>
              ) : (
                <div role="tabpanel" id="profile-panel-log" aria-labelledby="profile-tab-log">
                  <PlayerGameLog
                    position={player.position}
                    data={data}
                    loading={loading}
                    error={error}
                    onRetry={() => setAttempt((current) => current + 1)}
                    demo={demo}
                  />
                </div>
              )}
            </div>
            {action && (
              <div className={styles.footer}>
                <div className={styles.footerPrice}>
                  <strong>${player.salary.toLocaleString()}</strong>
                  <span>{player.position} · Weekly salary</span>
                </div>
                <button
                  type="button"
                  disabled={action.disabled}
                  title={action.reason}
                  aria-label={`${action.label}: ${player.name}`}
                  aria-describedby={action.disabled && action.reason ? 'profile-action-reason' : undefined}
                  onClick={action.onClick}
                >
                  {action.label}
                </button>
                {action.disabled && action.reason &&
                  <span id="profile-action-reason" className={styles.actionReason}>{action.reason}</span>}
              </div>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

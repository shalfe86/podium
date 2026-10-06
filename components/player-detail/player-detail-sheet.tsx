'use client';

import { useEffect, useState } from 'react';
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
  const [data, setData] = useState<PlayerGameLogData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setTab('log');
    setData(null);
    setError(null);
  }, [player?.id]);

  useEffect(() => {
    if (!player || demo) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({ player: player.id, season: String(season) });
    void fetch(`/api/player-profile?${params}`, { signal: controller.signal })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(
          typeof body?.error === 'string' ? body.error : 'Please try again.',
        );
        if (!body || !Array.isArray(body.rows))
          throw new Error('Unexpected game log response.');
        return body as PlayerGameLogData;
      })
      .then((body) => setData(body))
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setError(reason instanceof Error ? reason.message : 'Please try again.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [player?.id, season, demo, attempt]);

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

import { LockKeyhole, Plus, X } from 'lucide-react';
import type { Game, Slot } from '@/lib/domain/types';
import type { LineupPlayer } from '@/components/player-detail/player-profile-format';
import { kickoffLabel } from '@/components/player-detail/player-profile-format';
import { AvailabilityBadge } from './availability-badge';
import styles from './lineup.module.css';

const slotNames: Record<Slot, string> = {
  QB: 'quarterback',
  RB: 'running back',
  WR: 'wide receiver',
  TE: 'tight end',
  DST: 'defense',
  FLEX: 'RB, WR, or TE',
};

export function RosterSlotRow({
  slot,
  player,
  missingPlayer,
  game,
  locked,
  busy,
  onSelect,
  onRemove,
  onDetails,
}: {
  slot: Slot;
  player?: LineupPlayer;
  missingPlayer: boolean;
  game?: Game;
  locked: boolean;
  busy: boolean;
  onSelect: () => void;
  onRemove: () => void;
  onDetails: (player: LineupPlayer) => void;
}) {
  return (
    <div
      className={`${styles.rosterRow} ${locked ? styles.rosterLocked : ''} ${!player && !missingPlayer ? styles.rosterEmpty : ''}`}
    >
      <span className={styles.position}>{slot}</span>
      <div className={styles.rosterIdentity}>
        {player ? (
          <>
            <button
              type="button"
              className={styles.playerName}
              onClick={() => onDetails(player)}
              aria-label={`Details for ${player.name}`}
            >
              {player.name}
            </button>
            <span className={styles.playerMeta}>
              {player.team} vs {player.opponent} · {kickoffLabel(game)}
            </span>
            <span className={styles.rowBadges}>
              <AvailabilityBadge
                status={player.availabilityStatus}
                rawStatus={player.availabilityRawStatus}
              />
              {player.available === false && (
                <span className={styles.unavailable}>Unavailable</span>
              )}
              {locked && (
                <span className={styles.lockLabel}>
                  <LockKeyhole size={12} aria-hidden="true" /> Locked
                </span>
              )}
            </span>
          </>
        ) : missingPlayer ? (
          <span className={styles.missing}>Player no longer in pool</span>
        ) : locked ? (
          <span className={styles.emptyLocked}>No player selected · Locked</span>
        ) : (
          <button
            type="button"
            className={styles.emptyAction}
            disabled={busy}
            onClick={onSelect}
          >
            <span>Choose {slotNames[slot]}</span>
            <span className={styles.selectLabel}>
              <Plus size={14} aria-hidden="true" /> Select player
            </span>
          </button>
        )}
      </div>
      {player && (
        <strong className={styles.salary}>${player.salary.toLocaleString()}</strong>
      )}
      {(player || missingPlayer) && !locked && (
        <button
          type="button"
          className={styles.remove}
          aria-label={`Remove ${player?.name ?? 'unavailable player'}`}
          disabled={busy}
          onClick={onRemove}
        >
          <X size={18} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

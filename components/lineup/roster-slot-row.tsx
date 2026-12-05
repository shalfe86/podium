'use client';

import { m } from 'motion/react';
import { LockKeyhole, Plus, X } from 'lucide-react';
import type { Game, Slot } from '@/lib/domain/types';
import type { LineupPlayer } from '@/components/player-detail/player-profile-format';
import {
  currentSeasonFppg,
  kickoffLabel,
} from '@/components/player-detail/player-profile-format';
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
  slotIndex,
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
  slotIndex: number;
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
    <m.li
      layout="position"
      transition={{ type: 'spring', stiffness: 380, damping: 30 }}
      className={`${styles.rosterRow} ${locked ? styles.rosterLocked : ''} ${!player && !missingPlayer ? styles.rosterEmpty : ''}`}
    >
      <span className={styles.position}>
        {slot}
        {slot === 'FLEX' && player && <small>{player.position}</small>}
      </span>
      <div className={styles.rosterIdentity}>
        {player ? (
          <>
            <button
              type="button"
              className={styles.playerName}
              onClick={() => onDetails(player)}
              aria-label={`Details for ${player.name}, ${slot} slot ${slotIndex + 1}`}
              aria-describedby={
                locked ? `lineup-slot-${slotIndex}-lock` : undefined
              }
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
                <span
                  className={styles.lockLabel}
                  id={`lineup-slot-${slotIndex}-lock`}
                >
                  <LockKeyhole size={12} aria-hidden="true" /> Locked
                </span>
              )}
            </span>
          </>
        ) : missingPlayer ? (
          <span className={styles.missing}>Player no longer in pool</span>
        ) : locked ? (
          <span className={styles.emptyLocked}>
            No player selected · Locked
          </span>
        ) : (
          <button
            type="button"
            className={styles.emptyAction}
            disabled={busy}
            onClick={onSelect}
            aria-label={`Select ${slotNames[slot]} for ${slot} slot ${slotIndex + 1}`}
          >
            <span className={styles.selectLabel}>
              <Plus size={14} aria-hidden="true" /> Select player
            </span>
            <span className={styles.emptyHint}>{slotNames[slot]}</span>
          </button>
        )}
      </div>
      {player && (
        <div className={styles.rosterMetrics}>
          <strong className={styles.salary}>
            ${player.salary.toLocaleString()}
          </strong>
          <span className={styles.metric}>
            FPPG <strong>{currentSeasonFppg(player)}</strong>
          </span>
        </div>
      )}
      {(player || missingPlayer) && !locked && (
        <button
          type="button"
          className={styles.remove}
          aria-label={`Remove ${player?.name ?? 'unavailable player'} from ${slot} slot ${slotIndex + 1}`}
          disabled={busy}
          onClick={onRemove}
        >
          <X size={18} aria-hidden="true" />
        </button>
      )}
    </m.li>
  );
}

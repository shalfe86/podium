'use client';

import { Lock, Plus, X } from 'lucide-react';
import type { Game } from '@/lib/domain/types';
import { resolveAvailability } from '@/lib/domain/availability';
import { FlipCard3D, FlipTriggerButton } from '@/components/motion/flip-card-3d';
import { AvailabilityBadge } from './availability-badge';
import {
  currentSeasonFppg,
  kickoffLabel,
  type LineupPlayer,
} from '@/components/player-detail/player-profile-format';
import styles from './player-select.module.css';

export function opponentRankClass(rank: number | null | undefined) {
  if (rank === null || rank === undefined) return 'opponent-rank neutral';
  if (rank <= 10) return 'opponent-rank tough';
  if (rank <= 22) return 'opponent-rank middle';
  return 'opponent-rank easy';
}

export function PlayerCard({
  player,
  game,
  selected,
  playerLocked,
  reason,
  locked,
  busy,
  onToggle,
  onDetails,
  id,
}: {
  player: LineupPlayer;
  game?: Game;
  selected: boolean;
  playerLocked: boolean;
  reason: string;
  locked: boolean;
  busy: boolean;
  onToggle: () => void;
  onDetails: () => void;
  id?: string;
}) {
  const initials = player.name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  const showStatus =
    selected ||
    !!reason ||
    player.available === false;
  const { tone } = resolveAvailability(player.availabilityStatus, player.availabilityRawStatus);

  const capPct = Number.isFinite(player.salary)
    ? ((player.salary / 50000) * 100).toFixed(1)
    : '0.0';

  return (
    <FlipCard3D
      enableTilt={false}
      front={({ flipped, toggle }) => (
        <article
          id={id}
          aria-label={`${player.name}, ${player.position}, ${player.team}`}
          className={`${styles.row} ${selected ? styles.selected : ''} ${playerLocked ? styles.locked : ''} ${tone ? styles.availabilityWarning : ''}`}
        >
          <div className={styles.identity}>
            <button
              type="button"
              className={styles.avatar}
              onClick={onDetails}
              aria-label={`View details for ${player.name}`}
            >
              <span>{initials || player.position}</span>
              <small>{player.team}</small>
            </button>
            <button
              type="button"
              className={styles.details}
              onClick={onDetails}
              aria-label={`Details for ${player.name}`}
            >
              <strong>{player.name}</strong>
              <span>
                {player.position} · {player.team} vs {player.opponent}
              </span>
              <span>{kickoffLabel(game)}</span>
              <AvailabilityBadge status={player.availabilityStatus} rawStatus={player.availabilityRawStatus} />
            </button>
          </div>
          <dl className={styles.values}>
            <div className={styles.salary}>
              <dt>Salary</dt>
              <dd>${player.salary.toLocaleString()}</dd>
            </div>
            <div>
              <dt>FPPG</dt>
              <dd>{currentSeasonFppg(player)}</dd>
            </div>
          </dl>
          <div className={styles.actions}>
            <button
              type="button"
              className={`${styles.toggle} ${selected ? styles.remove : ''}`}
              disabled={locked || playerLocked || busy || (!selected && !!reason)}
              onClick={onToggle}
              aria-pressed={selected}
              aria-describedby={
                id && (showStatus || playerLocked) ? `${id}-status` : undefined
              }
              aria-label={`${playerLocked ? 'Locked' : selected ? 'Remove' : 'Add'} ${player.name}${reason ? `: ${reason}` : ''}`}
            >
              {playerLocked ? (
                <Lock size={17} aria-hidden="true" />
              ) : selected ? (
                <X size={18} aria-hidden="true" />
              ) : (
                <Plus size={18} aria-hidden="true" />
              )}
              {playerLocked ? 'Locked' : selected ? 'Remove' : 'Add'}
            </button>
            <div className={styles.oprkFlipRow}>
              <dl className={styles.oprk}>
                <div>
                  <dt>OPRK</dt>
                  <dd className={opponentRankClass(player.opponentRank)}>
                    {player.opponentRank ?? '—'}
                  </dd>
                </div>
              </dl>
              <FlipTriggerButton
                flipped={flipped}
                onToggle={toggle}
                frontLabel="↻"
                backLabel="↺"
                ariaLabel={`Flip scouting card for ${player.name}`}
              />
            </div>
          </div>
          {(showStatus || playerLocked) && (
            <div
              className={styles.status}
              id={id ? `${id}-status` : undefined}
            >
              <span
                className={player.available === false ? styles.unavailable : undefined}
              >
                {playerLocked
                  ? 'Locked'
                  : player.available === false
                    ? 'Unavailable'
                    : selected ? 'Selected' : ''}
              </span>
              <span>
                {playerLocked
                  ? 'Game started'
                  : selected
                    ? 'In your lineup'
                    : reason}
              </span>
            </div>
          )}
        </article>
      )}
      back={({ flipped, toggle }) => (
        <article className={`${styles.row} ${styles.rowBack}`}>
          <div className={styles.scoutingHead}>
            <div>
              <strong className={styles.scoutingName}>{player.name}</strong>
              <span className={styles.scoutingMeta}>
                {player.position} · {player.team} vs {player.opponent} · {capPct}% of Cap
              </span>
            </div>
            <FlipTriggerButton
              flipped={flipped}
              onToggle={toggle}
              frontLabel="↻"
              backLabel="↺"
            />
          </div>
          <div className={styles.scoutingGrid}>
            <div>
              <span>Salary</span>
              <strong>${player.salary.toLocaleString()}</strong>
            </div>
            <div>
              <span>Season FPPG</span>
              <strong>{currentSeasonFppg(player)}</strong>
            </div>
            <div>
              <span>Vs Pos Rank</span>
              <strong>{player.opponentRank ? `#${player.opponentRank}` : '—'}</strong>
            </div>
          </div>
          <div className={styles.scoutingActions}>
            <button type="button" className={styles.scoutProfileBtn} onClick={onDetails}>
              Full Game Log →
            </button>
            <button
              type="button"
              className={`${styles.toggle} ${selected ? styles.remove : ''}`}
              disabled={locked || playerLocked || busy || (!selected && !!reason)}
              onClick={onToggle}
            >
              {playerLocked ? 'Locked' : selected ? 'Remove' : 'Draft'}
            </button>
          </div>
        </article>
      )}
    />
  );
}

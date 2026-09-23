'use client';

import { ChevronRight, Lock, Plus, X } from 'lucide-react';
import type { Game } from '@/lib/domain/types';
import { availabilityWarningLabel } from '@/lib/domain/availability';
import { AvailabilityBadge } from './availability-badge';
import {
  currentSeasonFppg,
  kickoffLabel,
  type LineupPlayer,
} from './player-detail-drawer';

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
  const warning = availabilityWarningLabel(player.availabilityStatus, player.availabilityRawStatus);

  return (
    <article
      id={id}
      className={`player-card ${selected ? 'is-selected' : ''} ${
        playerLocked ? 'is-player-locked' : ''
      } ${player.availabilityStatus === 'questionable' || warning === 'DAY-TO-DAY' ? 'has-amber-warning' : ''} ${
        player.availabilityStatus === 'out' ? 'has-out' : ''
      }`}
    >
      <div className="player-card-main">
        <button
          type="button"
          className="player-avatar-placeholder"
          onClick={onDetails}
          aria-label={`View details for ${player.name}`}
        >
          <span>{initials || player.position}</span>
          <small>{player.team}</small>
        </button>
        <button
          type="button"
          className="player-detail-button"
          onClick={onDetails}
          aria-label={`Details for ${player.name}`}
        >
          <strong>{player.name}</strong>
          <span>
            {player.position} · {player.team} vs {player.opponent}
          </span>
          <span>{kickoffLabel(game)}</span>
          <AvailabilityBadge status={player.availabilityStatus} rawStatus={player.availabilityRawStatus} />
          <span className={opponentRankClass(player.opponentRank)}>
            OPRK {player.opponentRank ?? '—'}
          </span>
        </button>
      </div>
      <div className="player-card-values">
        <div>
          <strong>${player.salary.toLocaleString()}</strong>
          <span>Salary</span>
        </div>
        <div>
          <strong>{currentSeasonFppg(player)}</strong>
          <span>FPPG</span>
        </div>
      </div>
      <div className="player-card-actions">
        <button
          type="button"
          className={`player-toggle ${selected ? 'selected' : ''}`}
          disabled={locked || playerLocked || busy || (!selected && !!reason)}
          onClick={onToggle}
          aria-pressed={selected}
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
        <button
          type="button"
          className="player-view-details"
          onClick={onDetails}
        >
          View details <ChevronRight size={15} aria-hidden="true" />
        </button>
      </div>
      {(showStatus || playerLocked) && (
        <div className="player-card-status">
          <span
            className={player.available === false ? 'unavailable' : undefined}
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
  );
}

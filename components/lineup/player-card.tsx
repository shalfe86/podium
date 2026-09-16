'use client';

import { Plus, X } from 'lucide-react';
import type { Game } from '@/lib/domain/types';
import {
  expectedPoints,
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
  reason: string;
  locked: boolean;
  busy: boolean;
  onToggle: () => void;
  onDetails: () => void;
  id?: string;
}) {
  return (
    <article
      id={id}
      className={`player-card ${selected ? 'is-selected' : ''}`}
    >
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
        <span className={opponentRankClass(player.opponentRank)}>
          OPRK {player.opponentRank ?? '—'}
        </span>
        <span>{kickoffLabel(game)}</span>
      </button>
      <div className="player-card-metrics">
        <div>
          <span>Salary</span>
          <strong>${player.salary.toLocaleString()}</strong>
        </div>
        <div>
          <span>Expected FP</span>
          <strong>{expectedPoints(player)}</strong>
        </div>
        <button
          type="button"
          className={`player-toggle ${selected ? 'selected' : ''}`}
          disabled={locked || busy || (!selected && !!reason)}
          onClick={onToggle}
          aria-pressed={selected}
          aria-label={`${selected ? 'Remove' : 'Add'} ${player.name}${!selected && reason ? `: ${reason}` : ''}`}
        >
          {selected ? (
            <X size={18} aria-hidden="true" />
          ) : (
            <Plus size={18} aria-hidden="true" />
          )}
          {selected ? 'Remove' : 'Add'}
        </button>
      </div>
      <div className="player-card-status">
        <span
          className={player.available === false ? 'unavailable' : undefined}
        >
          {player.available === false
            ? 'Unavailable'
            : player.status.replaceAll('_', ' ')}
        </span>
        <span>
          {selected ? 'In your lineup' : reason || 'View details for more'}
        </span>
      </div>
    </article>
  );
}

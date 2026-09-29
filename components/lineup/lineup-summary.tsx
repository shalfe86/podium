'use client';

import { Check, Lock, X } from 'lucide-react';
import { useId } from 'react';
import { ROSTER } from '@/lib/domain/scoring';
import type { LineupPlayer } from '@/components/player-detail/player-profile-format';
import { AvailabilityBadge } from './availability-badge';

export function CompactLineupSummary({
  remaining,
  averageSalary,
  count,
  locked,
  onReview,
}: {
  remaining: number;
  averageSalary: number;
  count: number;
  locked: boolean;
  onReview: () => void;
}) {
  return (
    <div className="compact-lineup-summary">
      <div>
        <span>Salary left</span>
        <strong className={remaining < 0 ? 'unavailable' : 'gold'}>
          ${remaining.toLocaleString()}
        </strong>
      </div>
      <div>
        <span>Avg salary</span>
        <strong>${averageSalary.toLocaleString()}</strong>
      </div>
      <div>
        <span>Roster</span>
        <strong>
          {count}
          <small> / 9</small>
        </strong>
      </div>
      <button className="btn" type="button" onClick={onReview}>
        {locked ? <Lock size={16} aria-hidden="true" /> : null}Review
      </button>
    </div>
  );
}

export function LineupSummary({
  ids,
  players,
  salary,
  averageSalary,
  locked,
  hasLockedPlayers,
  isPlayerLocked,
  busy,
  errors,
  saved,
  dirty,
  onRemove,
  onDetails,
  onSelectSlot,
  onSubmit,
}: {
  ids: string[];
  players: LineupPlayer[];
  salary: number;
  averageSalary: number;
  locked: boolean;
  hasLockedPlayers: boolean;
  isPlayerLocked: (player: LineupPlayer) => boolean;
  busy: boolean;
  errors: string[];
  saved: boolean;
  dirty: boolean;
  onRemove: (index: number) => void;
  onDetails: (player: LineupPlayer) => void;
  onSelectSlot: (index: number) => void;
  onSubmit: () => void;
}) {
  const rosterCount = ids.filter(Boolean).length;
  const validationId = useId();
  return (
    <>
      <div className="panel-heading">
        <h2>Your starting nine</h2>
        <span className="pill">
          {locked
            ? 'LOCKED'
            : hasLockedPlayers
              ? 'LATE SWAP'
              : saved && !dirty
                ? 'SUBMITTED'
                : 'DRAFT'}
        </span>
      </div>
      <div className="salary-head">
        <div>
          <small>Salary remaining</small>
          <strong className={salary > 50000 ? 'unavailable mono' : 'gold mono'}>
            ${(50000 - salary).toLocaleString()}
          </strong>
        </div>
        <div>
          <small>Avg salary</small>
          <strong className="mono">${averageSalary.toLocaleString()}</strong>
        </div>
        <div>
          <small>Roster</small>
          <strong className="mono">
            {rosterCount}
            <small> / 9</small>
          </strong>
        </div>
      </div>
      {ROSTER.map((slot, i) => {
        const p = players.find((player) => player.id === ids[i]);
        const playerLocked = p ? isPlayerLocked(p) : false;
        return (
          <div
            className={`slot-row ${playerLocked ? 'is-player-locked' : ''}`}
            key={i}
          >
            <span className="position">{slot}</span>
            <div className="slot-player">
              {p ? (
                <button
                  type="button"
                  className="player-detail-button"
                  onClick={() => onDetails(p)}
                  aria-label={`Details for ${p.name}`}
                >
                  <strong>{p.name}</strong>
                  <span>
                    {p.team} · ${p.salary.toLocaleString()}
                    {p.available === false ? ' · Unavailable' : ''}
                  </span>
                </button>
              ) : ids[i] ? (
                <span className="empty-slot">Player no longer in pool</span>
              ) : (
                <button
                  type="button"
                  className="empty-slot empty-slot-button"
                  disabled={locked || busy}
                  onClick={() => onSelectSlot(i)}
                  aria-label={`Select ${slot === 'FLEX' ? 'an RB, WR, or TE for FLEX' : `a ${slot}`}`}
                >
                  Select {slot === 'FLEX' ? 'RB, WR, or TE' : `a ${slot}`}
                </button>
              )}
              {p && <AvailabilityBadge status={p.availabilityStatus} rawStatus={p.availabilityRawStatus} />}
              {playerLocked && (
                <span className="slot-lock-status">
                  <Lock size={13} aria-hidden="true" /> Locked at kickoff
                </span>
              )}
            </div>
            {ids[i] && !locked && !playerLocked && (
              <button
                type="button"
                className="player-toggle"
                aria-label={`Remove ${p?.name ?? 'unavailable player'}`}
                disabled={busy}
                onClick={() => onRemove(i)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            )}
          </div>
        );
      })}
      <div className="lineup-submit">
        {!locked && (
          <output id={validationId} className="lineup-validation">
            {errors.length ? (
              errors.map((error) => (
                <span className="validation-line" key={error}>
                  {error}
                </span>
              ))
            ) : (
              <span className="green">
                All nine spots filled. Your lineup fits the salary cap.
              </span>
            )}
          </output>
        )}
        <button
          type="button"
          className="btn primary"
          disabled={locked || busy || errors.length > 0}
          aria-describedby={!locked ? validationId : undefined}
          onClick={onSubmit}
        >
          {locked ? (
            <Lock size={17} aria-hidden="true" />
          ) : (
            <Check size={17} aria-hidden="true" />
          )}
          {locked
            ? 'Lineup locked'
            : busy
              ? 'Submitting…'
              : saved
                ? 'Update lineup'
                : 'Submit lineup'}
        </button>
        <p className="member-sub">
          {locked
            ? 'All games have started. The submitted lineup is frozen.'
            : hasLockedPlayers
              ? 'Started players are locked. Players in later games remain editable.'
              : dirty && saved
                ? 'You have unsaved changes. Submit to update your entry.'
                : 'Nine unique players · $50,000 maximum'}
        </p>
      </div>
    </>
  );
}

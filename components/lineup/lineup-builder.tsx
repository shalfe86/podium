'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import type { DemoState } from '@/lib/domain/types';
import {
  eligibleGame,
  fits,
  ROSTER,
  validateLineup,
} from '@/lib/domain/scoring';
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { PlayerBrowser } from './player-browser';
import { CompactLineupSummary, LineupSummary } from './lineup-summary';
import { PlayerDetailDrawer, type LineupPlayer } from './player-detail-drawer';

// Positional slots are filled first; the remaining cheapest eligible player fills FLEX.
function minimumCompletion(ids: string[], pool: LineupPlayer[]) {
  const assigned = [...ids];
  const flexIndex = ROSTER.indexOf('FLEX');
  const flex = pool.find((p) => p.id === assigned[flexIndex]);
  const baseIndex = flex
    ? ROSTER.findIndex((slot, i) => !assigned[i] && slot === flex.position)
    : -1;
  if (flex && baseIndex !== -1) {
    assigned[baseIndex] = flex.id;
    assigned[flexIndex] = '';
  }
  const remaining = pool
    .filter((p) => !ids.includes(p.id))
    .sort((a, b) => a.salary - b.salary);
  const used = new Set<string>();
  let cost = 0;
  const missing = ROSTER.filter((_, i) => !assigned[i]);
  for (const slot of [
    ...missing.filter((s) => s !== 'FLEX'),
    ...missing.filter((s) => s === 'FLEX'),
  ]) {
    const next = remaining.find(
      (p) => !used.has(p.id) && fits(slot, p.position),
    );
    if (!next) return null;
    used.add(next.id);
    cost += next.salary;
  }
  return cost;
}

function insertPlayer(
  ids: string[],
  player: LineupPlayer,
  players: LineupPlayer[],
) {
  const next = [...ids];
  const index = ROSTER.findIndex(
    (slot, i) => !next[i] && fits(slot, player.position),
  );
  if (index !== -1) {
    next[index] = player.id;
    return next;
  }
  // Moving an existing FLEX starter into an empty positional slot keeps swaps intuitive.
  const flexIndex = ROSTER.indexOf('FLEX');
  const flex = players.find((p) => p.id === next[flexIndex]);
  const baseIndex = flex
    ? ROSTER.findIndex((slot, i) => !next[i] && slot === flex.position)
    : -1;
  if (flex && baseIndex !== -1 && fits('FLEX', player.position)) {
    next[baseIndex] = flex.id;
    next[flexIndex] = player.id;
    return next;
  }
  return null;
}

export function Builder({
  data,
  action,
  busy,
  demo = false,
  lockAt,
  temporarilyLocked = false,
}: {
  data: { state: DemoState };
  action: (name: string, payload?: unknown) => Promise<void>;
  busy: boolean;
  demo?: boolean;
  lockAt?: string;
  temporarilyLocked?: boolean;
}) {
  const { state } = data;
  const [draftIds, setIds] = useState<string[]>(() =>
    ROSTER.map((_, i) => state.draft[i] ?? ''),
  );
  const [message, setMessage] = useState('');
  const [messageError, setMessageError] = useState(false);
  const [submittedIds, setSubmittedIds] = useState<string[] | null>(null);
  const [selected, setSelected] = useState<LineupPlayer | null>(null);
  const [review, setReview] = useState(false);
  const [view, setView] = useState<'lineup' | 'players'>('lineup');
  const [selectionSlot, setSelectionSlot] = useState<number | null>(null);
  const [deadlinePassed, setDeadlinePassed] = useState(
    () => !!lockAt && Date.parse(lockAt) <= Date.now(),
  );
  const submitting = useRef(false);
  const workspace = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!lockAt || !Number.isFinite(Date.parse(lockAt))) return;
    const check = () => setDeadlinePassed(Date.parse(lockAt) <= Date.now());
    const timer = setInterval(check, 1000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [lockAt]);
  const locked = temporarilyLocked || state.phase !== 'upcoming' || deadlinePassed;
  const savedIds = submittedIds ?? ROSTER.map((_, i) => state.draft[i] ?? '');
  const ids = locked ? savedIds : draftIds;
  const eligible = useMemo(
    () =>
      state.players.filter(
        (p) =>
          p.available !== false &&
          Number.isFinite(p.salary) &&
          p.salary >= 0 &&
          state.games.some((g) => g.id === p.gameId && eligibleGame(g.kickoff)),
      ),
    [state.players, state.games],
  );
  const validation = validateLineup(ids, state.players, state.games);
  const eligibleIds = useMemo(
    () => new Set(eligible.map((p) => p.id)),
    [eligible],
  );
  const salary = validation.salary;
  const rosterCount = ids.filter(Boolean).length;
  const positionsRemaining = ROSTER.length - rosterCount;
  const salaryRemaining = 50000 - salary;
  const averageSalary = positionsRemaining
    ? Math.floor(Math.max(0, salaryRemaining) / positionsRemaining)
    : 0;
  const minimum = minimumCompletion(ids, eligible);
  const errors = [...new Set(validation.errors)];
  if (
    ids.some(
      (id) =>
        id && !Number.isFinite(state.players.find((p) => p.id === id)?.salary),
    )
  )
    errors.push('A selected player’s salary is unavailable.');
  if (minimum === null)
    errors.push('Not enough eligible players remain to fill your open slots.');
  else if (salary + minimum > 50000)
    errors.push(
      `Open slots need at least $${minimum.toLocaleString()}. Remove a player to free up salary.`,
    );
  const dirty = ids.some((id, i) => id !== savedIds[i]);
  function reasonFor(player: LineupPlayer) {
    if (ids.includes(player.id)) return '';
    if (locked) return 'Lineup locked';
    if (!eligibleIds.has(player.id)) return 'Unavailable for this slate';
    const targetSlot =
      selectionSlot === null ? undefined : ROSTER[selectionSlot];
    if (targetSlot && !fits(targetSlot, player.position))
      return `Not eligible for ${targetSlot}`;
    const next = insertPlayer(ids, player, state.players);
    if (!next) return 'No eligible slot open';
    if (salary + player.salary > 50000) return 'Over remaining salary';
    return '';
  }
  function toggle(player: LineupPlayer) {
    if (locked || busy || submitting.current) return;
    setMessageError(false);
    if (ids.includes(player.id)) {
      setIds(ids.map((id) => (id === player.id ? '' : id)));
      setMessage(`${player.name} removed.`);
      return;
    }
    const reason = reasonFor(player);
    if (reason) {
      setMessage(reason);
      return;
    }
    const targetSlot =
      selectionSlot === null ? undefined : ROSTER[selectionSlot];
    let next: string[] | null;
    if (selectionSlot !== null && targetSlot && !ids[selectionSlot]) {
      next = [...ids];
      next[selectionSlot] = player.id;
    } else {
      next = insertPlayer(ids, player, state.players);
    }
    if (next) {
      setIds(next);
      setMessage(`${player.name} added.`);
      setSelectionSlot(null);
      setView('lineup');
      requestAnimationFrame(() => workspace.current?.scrollIntoView());
    }
  }
  function selectSlot(index: number) {
    if (locked || busy || ids[index]) return;
    setSelectionSlot(index);
    setReview(false);
    setView('players');
    requestAnimationFrame(() => workspace.current?.scrollIntoView());
  }
  async function submit() {
    if (locked || busy || submitting.current || errors.length) return;
    if (lockAt && Date.parse(lockAt) <= Date.now()) {
      setDeadlinePassed(true);
      return;
    }
    submitting.current = true;
    setMessageError(false);
    setMessage('Submitting your lineup…');
    try {
      await action('draft', ids);
      setSubmittedIds([...ids]);
      setMessage('Lineup submitted. You’re in.');
    } catch (error) {
      setMessageError(true);
      setMessage(
        error instanceof Error
          ? error.message
          : 'Unable to submit. Your draft is still here.',
      );
    } finally {
      submitting.current = false;
    }
  }
  const summaryProps = {
    ids,
    players: state.players,
    salary,
    averageSalary,
    locked,
    busy,
    errors,
    saved: state.saved || submittedIds !== null,
    dirty,
    onRemove: (index: number) => {
      if (!locked && !busy && !submitting.current) {
        setMessageError(false);
        setIds(ids.map((id, i) => (i === index ? '' : id)));
        setMessage('Player removed.');
      }
    },
    onDetails: setSelected,
    onSelectSlot: selectSlot,
    onSubmit: () => void submit(),
  };
  const detailProps = {
    player: selected
      ? (state.players.find((p) => p.id === selected.id) ?? selected)
      : null,
    game: state.games.find((g) => g.id === selected?.gameId),
    onClose: () => setSelected(null),
    demo,
  };
  return (
    <div className="lineup-workspace" ref={workspace}>
      <CompactLineupSummary
        remaining={50000 - salary}
        averageSalary={averageSalary}
        count={rosterCount}
        locked={locked}
        onReview={() => setReview(true)}
      />
      {!locked && minimum !== null && salary + minimum > 50000 && (
        <output className="notice error">
          Your {ids.filter((id) => !id).length} open slots need at least $
          {minimum.toLocaleString()}. Remove a player to free up salary.
        </output>
      )}
      {locked && (
        <div className="notice">
          <Lock size={16} className="inline-icon" />
          {temporarilyLocked
            ? 'Lineup entry is temporarily unavailable while Week 2 salaries are being finalized.'
            : state.phase === 'final'
            ? 'This week is final. Your submitted lineup is preserved.'
            : 'Kickoff has passed. Submitted lineups are locked.'}
          {demo && ' Use Practice lineup below to try a fresh demo roster.'}
          {!state.saved &&
            !submittedIds &&
            ' You did not submit an entry for this week.'}
          {temporarilyLocked && view === 'lineup' && (
            <button
              className="btn"
              type="button"
              onClick={() => {
                setSelectionSlot(null);
                setView('players');
              }}
            >
              Browse players
            </button>
          )}
        </div>
      )}
      {message && (
        <output
          className={messageError ? 'notice error' : 'notice'}
          aria-live={messageError ? 'assertive' : 'polite'}
        >
          {message}
        </output>
      )}
      <div
        className={`builder lineup-builder ${
          view === 'lineup' ? 'lineup-primary-view' : 'player-selection-view'
        }`}
      >
        {view === 'lineup' ? (
          <section className="panel lineup-primary-summary">
            <LineupSummary {...summaryProps} />
          </section>
        ) : (
          <PlayerBrowser
            players={state.players}
            games={state.games}
            ids={ids}
            locked={locked}
            busy={busy}
            reasonFor={reasonFor}
            onToggle={toggle}
            onDetails={setSelected}
            initialPosition={ROSTER[selectionSlot ?? 0] ?? 'QB'}
            onBack={() => {
              setSelectionSlot(null);
              setView('lineup');
              requestAnimationFrame(() => workspace.current?.scrollIntoView());
            }}
            excessSalary={
              minimum !== null ? 50000 - salary - minimum : 50000 - salary
            }
            browseOnly={temporarilyLocked}
          />
        )}
      </div>
      <Sheet
        open={review}
        onOpenChange={(open) => {
          setReview(open);
          if (!open) setSelected(null);
        }}
      >
        <SheetContent
          side="bottom"
          className="podium-sheet lineup-review-sheet"
        >
          <SheetTitle>Review your lineup</SheetTitle>
          <SheetDescription>
            {ids.filter(Boolean).length} of 9 positions · $50,000 salary cap
          </SheetDescription>
          {message && (
            <output
              className={messageError ? 'notice error' : 'notice'}
              aria-live={messageError ? 'assertive' : 'polite'}
            >
              {message}
            </output>
          )}
          <LineupSummary {...summaryProps} />
          <PlayerDetailDrawer
            {...detailProps}
            player={review ? detailProps.player : null}
          />
        </SheetContent>
      </Sheet>
      <PlayerDetailDrawer
        {...detailProps}
        player={review ? null : detailProps.player}
      />
    </div>
  );
}

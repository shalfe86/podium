'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import type { DemoState } from '@/lib/domain/types';
import {
  eligibleGame,
  fits,
  gameHasStarted,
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
import { PlayerDetailSheet } from '@/components/player-detail/player-detail-sheet';
import type { LineupPlayer } from '@/components/player-detail/player-profile-format';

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
  lockedPlayerIds: ReadonlySet<string>,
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
  if (
    flex &&
    baseIndex !== -1 &&
    !lockedPlayerIds.has(flex.id) &&
    fits('FLEX', player.position)
  ) {
    next[baseIndex] = flex.id;
    next[flexIndex] = player.id;
    return next;
  }
  return null;
}

export function Builder({
  data,
  season,
  action,
  busy,
  demo = false,
}: {
  data: { state: DemoState };
  season: number;
  action: (name: string, payload?: unknown) => Promise<void>;
  busy: boolean;
  demo?: boolean;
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
  const [nowMs, setNowMs] = useState(() => Date.now());
  const submitting = useRef(false);
  const workspace = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const check = () => setNowMs(Date.now());
    const timer = setInterval(check, 1000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, []);
  const savedIds = useMemo(
    () => submittedIds ?? ROSTER.map((_, i) => state.draft[i] ?? ''),
    [state.draft, submittedIds],
  );
  const lockedPlayerIds = useMemo(
    () =>
      new Set(
        state.players
          .filter((player) => {
            const game = state.games.find((item) => item.id === player.gameId);
            return !game || gameHasStarted(game, nowMs);
          })
          .map((player) => player.id),
      ),
    [state.games, state.players, nowMs],
  );
  const fullyLocked =
    state.phase === 'final' ||
    !state.games.length ||
    state.games.every((game) => gameHasStarted(game, nowMs));
  const ids = fullyLocked ? savedIds : draftIds;
  const hasLockedPlayers = ids.some((id) => id && lockedPlayerIds.has(id));
  useEffect(() => {
    if (fullyLocked) return;
    setIds((current) => {
      let changed = false;
      const next = current.map((currentId, index) => {
        const savedId = savedIds[index] ?? '';
        const replacement =
          savedId && lockedPlayerIds.has(savedId)
            ? savedId
            : currentId && lockedPlayerIds.has(currentId) && currentId !== savedId
              ? savedId
              : currentId;
        changed ||= replacement !== currentId;
        return replacement;
      });
      return changed ? next : current;
    });
  }, [fullyLocked, lockedPlayerIds, savedIds]);
  const eligible = useMemo(
    () =>
      state.players.filter(
        (p) =>
          p.available !== false &&
          Number.isFinite(p.salary) &&
          p.salary >= 0 &&
          !lockedPlayerIds.has(p.id) &&
          state.games.some((g) => g.id === p.gameId && eligibleGame(g.kickoff)),
      ),
    [lockedPlayerIds, state.players, state.games],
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
    if (lockedPlayerIds.has(player.id)) return 'Game started · locked';
    if (ids.includes(player.id)) return '';
    if (fullyLocked) return 'Lineup locked';
    if (!eligibleIds.has(player.id)) return 'Unavailable for this slate';
    const targetSlot =
      selectionSlot === null ? undefined : ROSTER[selectionSlot];
    if (targetSlot && !fits(targetSlot, player.position))
      return `Not eligible for ${targetSlot}`;
    const next = insertPlayer(ids, player, state.players, lockedPlayerIds);
    if (!next) return 'No eligible slot open';
    if (salary + player.salary > 50000) return 'Over remaining salary';
    return '';
  }
  function toggle(player: LineupPlayer) {
    if (fullyLocked || busy || submitting.current) return;
    setMessageError(false);
    if (lockedPlayerIds.has(player.id)) {
      setMessage(`${player.name} is locked because their game has started.`);
      return;
    }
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
      next = insertPlayer(ids, player, state.players, lockedPlayerIds);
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
    if (fullyLocked || busy || ids[index]) return;
    setSelectionSlot(index);
    setReview(false);
    setView('players');
    requestAnimationFrame(() => workspace.current?.scrollIntoView());
  }
  async function submit() {
    if (fullyLocked || busy || submitting.current || errors.length) return;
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
    locked: fullyLocked,
    hasLockedPlayers,
    isPlayerLocked: (player: LineupPlayer) => lockedPlayerIds.has(player.id),
    busy,
    errors,
    saved: state.saved || submittedIds !== null,
    dirty,
    onRemove: (index: number) => {
      const player = state.players.find((item) => item.id === ids[index]);
      if (
        !fullyLocked &&
        !busy &&
        !submitting.current &&
        (!player || !lockedPlayerIds.has(player.id))
      ) {
        setMessageError(false);
        setIds(ids.map((id, i) => (i === index ? '' : id)));
        setMessage('Player removed.');
      }
    },
    onDetails: setSelected,
    onSelectSlot: selectSlot,
    onSubmit: () => void submit(),
  };
  const detailPlayer = selected
    ? (state.players.find((p) => p.id === selected.id) ?? selected)
    : null;
  const detailReason = detailPlayer ? reasonFor(detailPlayer) : '';
  const detailProps = {
    player: detailPlayer,
    game: state.games.find((g) => g.id === selected?.gameId),
    season,
    onClose: () => setSelected(null),
    demo,
    action: view === 'players' && detailPlayer && !review ? {
      label: ids.includes(detailPlayer.id) ? 'Remove Player' : 'Add Player',
      disabled: fullyLocked || busy || !!detailReason,
      reason: detailReason || undefined,
      onClick: () => {
        toggle(detailPlayer);
        setSelected(null);
      },
    } : undefined,
  };
  return (
    <div
      className={`lineup-workspace ${view === 'players' ? 'player-select-workspace' : ''}`}
      ref={workspace}
    >
      <CompactLineupSummary
        remaining={50000 - salary}
        averageSalary={averageSalary}
        count={rosterCount}
        locked={fullyLocked}
        onReview={() => setReview(true)}
      />
      {!fullyLocked && minimum !== null && salary + minimum > 50000 && (
        <output className="notice error">
          Your {ids.filter((id) => !id).length} open slots need at least $
          {minimum.toLocaleString()}. Remove a player to free up salary.
        </output>
      )}
      {fullyLocked && (
        <div className="notice">
          <Lock size={16} className="inline-icon" />
          {state.phase === 'final'
            ? 'This week is final. Your submitted lineup is preserved.'
            : 'All games have started. Your submitted lineup is locked.'}
          {demo && ' Use Practice lineup below to try a fresh demo roster.'}
          {!state.saved &&
            !submittedIds &&
            ' You did not submit an entry for this week.'}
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
            season={season}
            salaryRemaining={salaryRemaining}
            averageSalary={averageSalary}
            rosterCount={rosterCount}
            rosterSize={ROSTER.length}
            ids={ids}
            locked={fullyLocked}
            isPlayerLocked={(player) => lockedPlayerIds.has(player.id)}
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
          <PlayerDetailSheet
            {...detailProps}
            player={review ? detailProps.player : null}
          />
        </SheetContent>
      </Sheet>
      <PlayerDetailSheet
        {...detailProps}
        player={review ? null : detailProps.player}
      />
    </div>
  );
}

'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Player as LineupPlayer } from '@/lib/domain/types';
import { lineupPlayersForEditing, type LineupViewModel } from '@/lib/features/lineup/lineup-view-model';
import {
  eligibleGame,
  fits,
  gameHasStarted,
  ROSTER,
  validateLineup,
} from '@/lib/domain/scoring';
import { PlayerBrowser } from './player-browser';
import { LineupSummary } from './lineup-summary';
import { BudgetSummary } from './budget-summary';
import {
  SubmissionStatus,
  EditabilityStatus,
  type SubmissionState,
} from './lineup-status';
import { InlineFeedback } from './inline-feedback';
import { PlayerDetailSheet } from '@/components/player-detail/player-detail-sheet';
import styles from './lineup.module.css';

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
  model,
  onSubmit,
  busy,
  demo = false,
  gameDayHref,
}: {
  model: LineupViewModel;
  onSubmit: (playerIds: string[]) => Promise<void>;
  busy: boolean;
  demo?: boolean;
  gameDayHref?: string;
}) {
  const { context, roster, games } = model;
  const { season } = context;
  const players = useMemo(() => lineupPlayersForEditing(model.players), [model.players]);
  const [draftIds, setIds] = useState<string[]>(() =>
    ROSTER.map((_, i) => roster.playerIds[i] ?? ''),
  );
  const [message, setMessage] = useState('');
  const [messageError, setMessageError] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionFailed, setSubmissionFailed] = useState(false);
  const [submittedIds, setSubmittedIds] = useState<string[] | null>(null);
  const [selected, setSelected] = useState<LineupPlayer | null>(null);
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
    () => submittedIds ?? ROSTER.map((_, i) => roster.playerIds[i] ?? ''),
    [roster.playerIds, submittedIds],
  );
  const lockedPlayerIds = useMemo(
    () =>
      new Set(
        players
          .filter((player) => {
            const game = games.find((item) => item.id === player.gameId);
            return !game || gameHasStarted(game, nowMs);
          })
          .map((player) => player.id),
      ),
    [games, players, nowMs],
  );
  const fullyLocked =
    context.phase === 'final' ||
    !games.length ||
    games.every((game) => gameHasStarted(game, nowMs));
  const ids = fullyLocked ? savedIds : draftIds;
  const lockedCount = ids.filter((id) => id && lockedPlayerIds.has(id)).length;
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
      players.filter(
        (p) =>
          p.available !== false &&
          Number.isFinite(p.salary) &&
          p.salary >= 0 &&
          !lockedPlayerIds.has(p.id) &&
          games.some((g) => g.id === p.gameId && eligibleGame(g.kickoff)),
      ),
    [lockedPlayerIds, players, games],
  );
  const validation = validateLineup(ids, players, games);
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
        id && !Number.isFinite(players.find((p) => p.id === id)?.salary),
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
    const next = insertPlayer(ids, player, players, lockedPlayerIds);
    if (!next) return 'No eligible slot open';
    if (salary + player.salary > 50000) return 'Over remaining salary';
    return '';
  }
  function toggle(player: LineupPlayer) {
    if (fullyLocked || busy || submitting.current) return;
    setMessageError(false);
    setSubmissionFailed(false);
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
      next = insertPlayer(ids, player, players, lockedPlayerIds);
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
    setView('players');
    requestAnimationFrame(() => workspace.current?.scrollIntoView());
  }
  async function submit() {
    if (fullyLocked || busy || submitting.current || errors.length) return;
    submitting.current = true;
    setIsSubmitting(true);
    setSubmissionFailed(false);
    setMessageError(false);
    setMessage('');
    try {
      await onSubmit(ids);
      setSubmittedIds([...ids]);
      setMessage('Lineup submitted. You’re in.');
    } catch (error) {
      setMessageError(true);
      setSubmissionFailed(true);
      setMessage(
        error instanceof Error
          ? error.message
          : 'Unable to submit. Your draft is still here.',
      );
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }
  const previouslySubmitted = roster.submitted || submittedIds !== null;
  const submissionState: SubmissionState = isSubmitting
    ? 'submitting'
    : previouslySubmitted
      ? dirty
        ? 'changes-not-submitted'
        : 'submitted'
      : 'not-submitted';
  const summaryProps = {
    ids,
    players: players,
    games: games,
    locked: fullyLocked,
    isPlayerLocked: (player: LineupPlayer) => lockedPlayerIds.has(player.id),
    busy: busy || isSubmitting,
    onRemove: (index: number) => {
      const player = players.find((item) => item.id === ids[index]);
      if (
        !fullyLocked &&
        !busy &&
        !submitting.current &&
        (!player || !lockedPlayerIds.has(player.id))
      ) {
        setMessageError(false);
        setSubmissionFailed(false);
        setIds(ids.map((id, i) => (i === index ? '' : id)));
        setMessage('Player removed.');
      }
    },
    onDetails: setSelected,
    onSelectSlot: selectSlot,
  };
  const detailPlayer = selected
    ? (players.find((p) => p.id === selected.id) ?? selected)
    : null;
  const detailReason = detailPlayer ? reasonFor(detailPlayer) : '';
  const detailProps = {
    player: detailPlayer,
    game: games.find((g) => g.id === selected?.gameId),
    season,
    onClose: () => setSelected(null),
    demo,
    action: view === 'players' && detailPlayer ? {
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
      className={`lineup-workspace ${styles.workspace} ${view === 'players' ? 'player-select-workspace' : styles.lineupView}`}
      ref={workspace}
    >
      {view === 'lineup' && (
        <>
          <div className={styles.header}>
            <div>
              <h2>Lineup</h2>
              <p>{context.leagueName} · Week {context.week}</p>
            </div>
            <span className={styles.contest}>
              {context.phase === 'live' ? 'Live' : context.phase === 'final' ? 'Final' : 'Upcoming'}
            </span>
          </div>
          <BudgetSummary
            remaining={salaryRemaining}
            averageSalary={averageSalary}
            count={rosterCount}
          />
          <div className={styles.statusLine}>
            <SubmissionStatus state={submissionState} />
            <EditabilityStatus
              lockedCount={lockedCount}
              rosterSize={ROSTER.length}
              allLocked={fullyLocked}
            />
          </div>
          <InlineFeedback
            message={message}
            error={messageError}
            errors={
              fullyLocked
                ? []
                : errors.filter((error) => error !== 'Fill all nine roster positions.')
            }
            gameDayHref={gameDayHref}
          />
          {fullyLocked && demo && <p className={styles.dockHint}>Use Practice lineup to try a fresh demo roster.</p>}
        </>
      )}
      {view === 'players' && message && (
        <output className={messageError ? 'notice error' : 'notice'} aria-live={messageError ? 'assertive' : 'polite'}>
          {message}
        </output>
      )}
      <div
        className={`builder lineup-builder ${
          view === 'lineup' ? 'lineup-primary-view' : 'player-selection-view'
        }`}
      >
        {view === 'lineup' ? (
          <LineupSummary {...summaryProps} />
        ) : (
          <PlayerBrowser
            players={players}
            games={games}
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
      {view === 'lineup' && (
        <div className={styles.dock}>
          <span className={styles.dockHint}>
            {fullyLocked
              ? 'No players can be changed'
              : submissionState === 'submitted'
                ? 'Your entry is confirmed'
                : errors.length
                  ? `${rosterCount} of ${ROSTER.length} selected`
                  : 'Ready to submit'}
          </span>
          <button
            type="button"
            className={styles.submitButton}
            disabled={fullyLocked || busy || isSubmitting || errors.length > 0 || submissionState === 'submitted'}
            onClick={() => void submit()}
          >
            {fullyLocked
              ? 'All locked'
              : isSubmitting
                ? 'Submitting…'
                : submissionState === 'submitted'
                  ? 'Submitted'
                  : submissionFailed
                    ? 'Retry submit'
                    : previouslySubmitted
                      ? 'Update lineup'
                      : 'Submit lineup'}
          </button>
        </div>
      )}
      <PlayerDetailSheet {...detailProps} />
    </div>
  );
}

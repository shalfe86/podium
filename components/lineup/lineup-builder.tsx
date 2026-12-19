'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { resolveAvailability } from '@/lib/domain/availability';
import type { Player as LineupPlayer } from '@/lib/domain/types';
import { lineupPlayersForEditing, type LineupViewModel } from '@/lib/features/lineup/lineup-view-model';
import { insertPlayer, minimumCompletion } from '@/lib/features/lineup/lineup-editing';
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
import { LineupSubmitBar } from './lineup-submit-bar';
import {
  SubmissionStatus,
  EditabilityStatus,
  type SubmissionState,
} from './lineup-status';
import { InlineFeedback } from './inline-feedback';
import { PlayerDetailSheet } from '@/components/player-detail/player-detail-sheet';
import styles from './lineup.module.css';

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
    // Time affects this screen only when a game crosses its lock boundary.
    // Keep the existing second/focus checks without rebuilding the player pool
    // while all started states are unchanged.
    const check = () => {
      const next = Date.now();
      setNowMs((previous) =>
        games.some(
          (game) =>
            gameHasStarted(game, previous) !== gameHasStarted(game, next),
        )
          ? next
          : previous,
      );
    };
    check();
    const timer = setInterval(check, 1000);
    window.addEventListener('focus', check);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [games]);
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
  const eligibleGameIds = useMemo(
    () =>
      new Set(
        games.filter((game) => eligibleGame(game.kickoff)).map((game) => game.id),
      ),
    [games],
  );
  // Preserve the complete roster for saved picks and removals.
  type Depth = { team: string; year: number; order: string[][] };
  const [depth, setDepth] = useState<Depth[] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      try {
        const response = await fetch('/api/lineup-quarterbacks', { signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) setDepth(Array.isArray(data) ? data : []);
      } catch {
        if (!controller.signal.aborted) setDepth([]);
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 180000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, []);
  const availablePlayers = useMemo(() => players.filter((player) => {
    if (player.available === false || player.availabilityPracticeSquad) return false;
    const status = player.availabilityStatus ?? player.status;
    return resolveAvailability(status, player.availabilityRawStatus).tone !== 'out';
  }), [players]);
  const starters = useMemo(() => {
    const result = new Set<string>();
    const teamKey = (team: string) => team.toUpperCase().replace(/^WSH$/, 'WAS');
    const nameKey = (name: string) => name.normalize('NFKD').toLowerCase()
      .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, '').replace(/[^a-z]/g, '');
    for (const row of depth ?? []) {
      if (row.year !== Number(season)) continue;
      const pool = players.filter(p => p.position === 'QB' && teamKey(p.team) === teamKey(row.team));
      for (const names of row.order) {
        const keys = names.map(nameKey);
        const matches = pool.filter(p => keys.includes(nameKey(p.name)));
        // An unmatched starter is not proof that his backup will play.
        if (matches.length !== 1) break;
        const qb = matches[0];
        if (availablePlayers.includes(qb)) {
          result.add(qb.id);
          break;
        }
        if (resolveAvailability(qb.availabilityStatus ?? qb.status, qb.availabilityRawStatus).tone !== 'out') break;
      }
    }
    return result;
  }, [depth, season, players, availablePlayers]);
  const selectablePlayers = useMemo(() => availablePlayers.filter(player =>
    player.position !== 'QB' || starters.has(player.id)), [availablePlayers, starters]);
  const eligible = useMemo(
    () =>
      selectablePlayers.filter(
        (p) =>
          p.available !== false &&
          Number.isFinite(p.salary) &&
          p.salary >= 0 &&
          !lockedPlayerIds.has(p.id) &&
          eligibleGameIds.has(p.gameId),
      ),
    [lockedPlayerIds, selectablePlayers, eligibleGameIds],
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
          <div className={styles.entryHeading}>
            <h2>Your entry</h2>
            <span className={styles.contest}>
              {context.phase === 'live' ? 'Live' : context.phase === 'final' ? 'Final' : 'Upcoming'} contest
            </span>
          </div>
          <BudgetSummary
            used={salary}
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
            id="lineup-feedback"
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
      {view === 'players' && starters.size === 0 && (
        <p role="status">{depth === null ? 'Loading starting quarterbacks…' :
          'Starting quarterbacks could not be confirmed. Retrying automatically.'}</p>
      )}
      {view === 'players' && message && (
        <output className={messageError ? 'notice error' : 'notice'} aria-live={messageError ? 'assertive' : 'polite'}>
          {message}
        </output>
      )}
      <div
        className={view === 'lineup' ? styles.rosterLayout : 'builder lineup-builder player-selection-view'}
      >
        {view === 'lineup' ? (
          <LineupSummary {...summaryProps} />
        ) : (
          <PlayerBrowser
            players={selectablePlayers}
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
        <LineupSubmitBar
          fullyLocked={fullyLocked}
          busy={busy}
          isSubmitting={isSubmitting}
          errors={errors}
          submissionState={submissionState}
          submissionFailed={submissionFailed}
          previouslySubmitted={previouslySubmitted}
          rosterCount={rosterCount}
          rosterSize={ROSTER.length}
          salaryRemaining={salaryRemaining}
          feedbackId={message || (!fullyLocked && errors.some(error => error !== 'Fill all nine roster positions.')) ? 'lineup-feedback' : undefined}
          onSubmit={() => void submit()}
        />
      )}
      <PlayerDetailSheet {...detailProps} />
    </div>
  );
}

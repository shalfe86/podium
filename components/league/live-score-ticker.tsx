'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { gameCenterHref } from '@/lib/features/game-center/game-center-navigation';
import type { LeagueView } from '@/lib/features/leagues/league-navigation';
import {
  changedTickerScores,
  tickerGameLabel,
  tickerGameStatus,
  type LiveScoreTickerModel,
} from '@/lib/features/live-score-ticker/ticker-model';
import styles from './live-score-ticker.module.css';

/** No I/O: accepted score snapshots come from the league's single resource owner. */
export function LiveScoreTicker({
  model,
  returnView,
  finishedSlateId,
}: {
  model: LiveScoreTickerModel;
  returnView: LeagueView;
  finishedSlateId?: string;
}) {
  const previous = useRef<LiveScoreTickerModel | null>(null);
  const ribbon = useRef<HTMLElement | null>(null);
  const emphasisTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  useEffect(() => {
    const changed = changedTickerScores(previous.current, model);
    const scopeChanged =
      previous.current &&
      (previous.current.scope.leagueId !== model.scope.leagueId ||
        previous.current.scope.slateId !== model.scope.slateId ||
        previous.current.scope.userId !== model.scope.userId);
    previous.current = model;
    const nodes =
      ribbon.current?.querySelectorAll<HTMLElement>('[data-score-key]');
    if (scopeChanged) {
      clearTimeout(emphasisTimer.current);
      nodes?.forEach((node) => node.classList.remove(styles.changed));
    }
    if (
      !changed.size ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    )
      return;
    clearTimeout(emphasisTimer.current);
    nodes?.forEach((node) => {
      node.classList.remove(styles.changed);
      if (changed.has(node.dataset.scoreKey ?? ''))
        node.classList.add(styles.changed);
    });
    emphasisTimer.current = setTimeout(
      () => nodes?.forEach((node) => node.classList.remove(styles.changed)),
      1600,
    );
  }, [model]);
  useEffect(() => () => clearTimeout(emphasisTimer.current), []);
  if (!model.visible) return null;
  return (
    <nav
      ref={ribbon}
      className={styles.ribbon}
      data-live-score-ticker
      aria-label="Live NFL scores"
    >
      <span className={styles.label}>
        <span aria-hidden="true" />
        NFL
      </span>
      <ul className={styles.games}>
        {model.games.map((game) => {
          const href = gameCenterHref(game, null, model.scope.leagueId, {
            view: returnView,
            finished: !!finishedSlateId,
            slateId: finishedSlateId,
          });
          const content = (
            <>
              <span className={styles.teams}>
                <span>
                  <b>{game.awayTeam}</b>
                  <strong data-score-key={`${game.gameId}:awayScore`}>
                    {game.awayScore ?? '—'}
                  </strong>
                </span>
                <span>
                  <b>{game.homeTeam}</b>
                  <strong data-score-key={`${game.gameId}:homeScore`}>
                    {game.homeScore ?? '—'}
                  </strong>
                </span>
              </span>
              <span
                className={`${styles.status} ${game.status === 'live' || game.status === 'halftime' ? styles.live : ''}`}
              >
                {tickerGameStatus(game)}
              </span>
            </>
          );
          return (
            <li key={game.gameId}>
              {href ? (
                <Link
                  className={styles.game}
                  href={href}
                  prefetch={false}
                  aria-label={`View NFL game: ${tickerGameLabel(game)}`}
                >
                  {content}
                </Link>
              ) : (
                <span
                  className={styles.game}
                  aria-label={tickerGameLabel(game)}
                >
                  {content}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

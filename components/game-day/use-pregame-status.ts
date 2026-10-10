'use client';
import { useEffect, useState } from 'react';
import type { GameDayViewModel } from '@/lib/features/game-day/game-day-view-model';
import { showPregameSubmissionStatus } from '@/lib/features/game-day/pregame-status';

/** A single boundary wake-up, not a ticking clock or another refresh lifecycle. */
export function usePregameStatus(model: GameDayViewModel) {
  const [now, setNow] = useState(() => Date.now());
  const kickoff = model.context.firstKickoff;
  const scope = `${model.context.leagueId}:${model.context.slateId}`;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reconcile = () => {
      clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      const remaining = Date.parse(kickoff ?? '') - current;
      if (remaining > 0)
        timer = setTimeout(reconcile, Math.min(remaining, 2_147_483_647));
    };
    reconcile();
    document.addEventListener('visibilitychange', reconcile);
    window.addEventListener('pageshow', reconcile);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', reconcile);
      window.removeEventListener('pageshow', reconcile);
    };
  }, [kickoff, scope]);
  return showPregameSubmissionStatus(model, now);
}

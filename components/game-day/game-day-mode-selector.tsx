'use client';

import type { GameDayMode } from '@/lib/features/leagues/league-navigation';
import styles from './game-day.module.css';

export function GameDayModeSelector({
  mode,
  onChange,
}: {
  mode: GameDayMode;
  onChange: (mode: GameDayMode) => void;
}) {
  return (
    <fieldset className={styles.modeSelector} aria-label="Game Day view">
      <button
        type="button"
        aria-pressed={mode === 'current'}
        onClick={() => onChange('current')}
      >
        Current Week
      </button>
      <button
        type="button"
        aria-pressed={mode === 'finished'}
        onClick={() => onChange('finished')}
      >
        Finished Weeks
      </button>
    </fieldset>
  );
}

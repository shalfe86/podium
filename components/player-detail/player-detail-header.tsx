import type { Game } from '@/lib/domain/types';
import { resolveAvailability } from '@/lib/domain/availability';
import { SheetDescription, SheetTitle } from '@/components/ui/sheet';
import type { LineupPlayer } from './player-profile-format';
import { kickoffLabel } from './player-profile-format';
import styles from './player-profile.module.css';

export function PlayerDetailHeader({
  player,
  game,
}: {
  player: LineupPlayer;
  game?: Game;
}) {
  const availability = resolveAvailability(
    player.availabilityStatus,
    player.availabilityRawStatus,
  );
  return (
    <header className={styles.header}>
      <div className={styles.avatar} aria-hidden="true">
        {player.name
          .split(/\s+/)
          .filter(Boolean)
          .map((part) => part[0])
          .join('')
          .slice(0, 2)
          .toUpperCase() || player.position}
      </div>
      <div className={styles.identity}>
        <SheetTitle className={styles.title}>{player.name}</SheetTitle>
        <SheetDescription className={styles.description}>
          {player.position} · {player.team}
          {player.number > 0 ? ` · #${player.number}` : ''}
          <span>
            {player.team} vs {player.opponent}
          </span>
          <span>{kickoffLabel(game)}</span>
        </SheetDescription>
        <div className={styles.headerBadges} aria-label="Current availability">
          <span
            className={
              availability.tone
                ? `availability-badge ${availability.tone}`
                : styles.quietStatus
            }
          >
            {availability.label}
          </span>
        </div>
      </div>
    </header>
  );
}

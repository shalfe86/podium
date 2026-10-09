import { ROSTER } from '@/lib/domain/scoring';
import type { Game } from '@/lib/domain/types';
import type { LineupPlayer } from '@/components/player-detail/player-profile-format';
import { RosterSlotRow } from './roster-slot-row';
import styles from './lineup.module.css';

export function LineupSummary({
  ids,
  players,
  games,
  locked,
  isPlayerLocked,
  busy,
  onRemove,
  onDetails,
  onSelectSlot,
}: {
  ids: string[];
  players: LineupPlayer[];
  games: Game[];
  locked: boolean;
  isPlayerLocked: (player: LineupPlayer) => boolean;
  busy: boolean;
  onRemove: (index: number) => void;
  onDetails: (player: LineupPlayer) => void;
  onSelectSlot: (index: number) => void;
}) {
  return (
    <section className={styles.roster} aria-labelledby="lineup-roster-title">
      <div className={styles.rosterHeading}>
        <h2 id="lineup-roster-title">Your starting nine</h2>
        <p>Select a player’s name for details.</p>
      </div>
      <ol className={styles.rosterRows}>
        {ROSTER.map((slot, index) => {
          const id = ids[index];
          const player = players.find((item) => item.id === id);
          return (
            <RosterSlotRow
              key={`${slot}-${index}`}
              slot={slot}
              slotIndex={index}
              player={player}
              missingPlayer={Boolean(id && !player)}
              game={games.find((game) => game.id === player?.gameId)}
              locked={locked || Boolean(player && isPlayerLocked(player))}
              busy={busy}
              onSelect={() => onSelectSlot(index)}
              onRemove={() => onRemove(index)}
              onDetails={onDetails}
            />
          );
        })}
      </ol>
    </section>
  );
}

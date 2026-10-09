import type { Game, Player } from '@/lib/domain/types';

// Compatibility name; the data type belongs to the domain, not formatting code.
export type { Player as LineupPlayer } from '@/lib/domain/types';

export function kickoffLabel(game?: Game) {
  if (!game || !Number.isFinite(Date.parse(game.kickoff)))
    return 'Kickoff pending';
  return `${new Date(game.kickoff).toLocaleString('en-US', {
    timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit',
  })} ET`;
}

export function currentSeasonFppg(player: Player) {
  return typeof player.currentSeasonFppg === 'number' &&
    Number.isFinite(player.currentSeasonFppg)
    ? player.currentSeasonFppg.toFixed(1)
    : '—';
}

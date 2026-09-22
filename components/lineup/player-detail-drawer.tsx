'use client';

import type { Game, Player } from '@/lib/domain/types';
import { availabilityLabel } from '@/lib/domain/availability';
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';

export type LineupPlayer = Player & {
  projectionConfidence?: number | null;
  projectionSummary?: string | null;
};

export function kickoffLabel(game?: Game) {
  if (!game || !Number.isFinite(Date.parse(game.kickoff)))
    return 'Kickoff pending';
  return `${new Date(game.kickoff).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' })} ET`;
}

export function currentSeasonFppg(player: Player) {
  return typeof player.currentSeasonFppg === 'number' &&
    Number.isFinite(player.currentSeasonFppg)
    ? player.currentSeasonFppg.toFixed(1)
    : '—';
}

export function PlayerDetailDrawer({
  player,
  game,
  onClose,
  demo,
}: {
  player: LineupPlayer | null;
  game?: Game;
  onClose: () => void;
  demo: boolean;
}) {
  const confidence = player?.projectionConfidence;
  return (
    <Sheet open={!!player} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="bottom" className="podium-sheet player-detail-sheet">
        <SheetTitle>{player?.name ?? 'Player details'}</SheetTitle>
        <SheetDescription>
          {player?.position} · {player?.team} vs {player?.opponent} ·{' '}
          {kickoffLabel(game)}
        </SheetDescription>
        {player && (
          <>
            <dl className="player-detail-stats">
              <div>
                <dt>Weekly salary</dt>
                <dd>${player.salary.toLocaleString()}</dd>
              </div>
              <div>
                <dt>Current-season FPPG</dt>
                <dd>{currentSeasonFppg(player)}</dd>
              </div>
              <div>
                <dt>Availability</dt>
                <dd>
                  {availabilityLabel(player.availabilityDesignation, player.availabilityRawStatus) ??
                    'No designation'}
                </dd>
              </div>
              <div>
                <dt>Game</dt>
                <dd>
                  {game?.status ?? 'Pending'}
                  {game?.clock ? ` · ${game.clock}` : ''}
                </dd>
              </div>
            </dl>
            {typeof confidence === 'number' &&
              Number.isFinite(confidence) &&
              confidence >= 0 &&
              confidence <= 1 && (
                <p className="notice">
                  Projection confidence: {Math.round(confidence * 100)}%
                </p>
              )}
            {player.projectionSummary && (
              <p className="projection-summary">{player.projectionSummary}</p>
            )}
            <p className="member-sub">
              {demo
                ? 'Illustrative demo salary and season average.'
                : 'FPPG uses completed current-season Podium fantasy results before this slate.'}
            </p>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

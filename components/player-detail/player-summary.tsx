import type { Game } from '@/lib/domain/types';
import { availabilityDisplayLabel } from '@/lib/domain/availability';
import { formatStoredFantasyPoints } from '@/lib/domain/player-game-log';
import type { LineupPlayer } from './player-profile-format';
import { currentSeasonFppg, kickoffLabel } from './player-profile-format';
import styles from './player-profile.module.css';

export function PlayerSummary({ player, seasonFantasyPoints }: {
  player: LineupPlayer;
  seasonFantasyPoints: number | null;
}) {
  return (
    <dl className={styles.summary}>
      <div className={styles.primaryMetric}>
        <dt>Salary</dt>
        <dd>${player.salary.toLocaleString()}</dd>
      </div>
      <div>
        <dt>Season FPPG</dt>
        <dd>{currentSeasonFppg(player)}</dd>
      </div>
      <div>
        <dt>OPRK</dt>
        <dd>{player.opponentRank ?? '—'}</dd>
      </div>
      {seasonFantasyPoints !== null && (
        <div className={styles.seasonTotal}>
          <dt>Season FPTS</dt>
          <dd>{formatStoredFantasyPoints(seasonFantasyPoints)}</dd>
        </div>
      )}
    </dl>
  );
}

export function PlayerOverview({ player, game, demo }: {
  player: LineupPlayer;
  game?: Game;
  demo: boolean;
}) {
  return (
    <div className={styles.overview}>
      <dl className={styles.overviewList}>
        <div><dt>Availability</dt><dd>{availabilityDisplayLabel(player.availabilityStatus, player.availabilityRawStatus)}</dd></div>
        <div><dt>Matchup</dt><dd>{player.team} vs {player.opponent}</dd></div>
        <div><dt>Kickoff</dt><dd>{kickoffLabel(game)}</dd></div>
        <div><dt>Game state</dt><dd>{game?.status ?? 'Pending'}{game?.clock ? ` · ${game.clock}` : ''}</dd></div>
      </dl>
      {typeof player.projectionConfidence === 'number' &&
        Number.isFinite(player.projectionConfidence) &&
        player.projectionConfidence >= 0 &&
        player.projectionConfidence <= 1 && (
          <p className={styles.secondary}>Projection confidence: {Math.round(player.projectionConfidence * 100)}%</p>
        )}
      {player.projectionSummary && <p className={styles.secondary}>{player.projectionSummary}</p>}
      <p className={styles.footnote}>
        {demo
          ? 'Illustrative demo salary and season average.'
          : 'FPPG uses completed current-season Podium fantasy results before this slate.'}
      </p>
    </div>
  );
}

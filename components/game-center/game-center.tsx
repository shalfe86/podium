'use client';

import Link from 'next/link';
import type {
  GameBoxScore,
  GameCenterResponse,
  GameDrive,
  LiveGameState,
} from '@/lib/contracts/game-center';
import type { Stats } from '@/lib/domain/types';
import {
  downDistanceLabel,
  fieldPositionLabel,
} from '@/lib/features/game-center/field-position';
import { FootballField } from './football-field';
import styles from './game-center.module.css';

export interface GameCenterProps {
  model: GameCenterResponse;
  playerId?: string | null;
  returnHref?: string;
  refreshing?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

function periodLabel(period: number | null) {
  if (period === null || !Number.isInteger(period) || period < 1) return null;
  return period <= 4 ? `Q${period}` : period === 5 ? 'OT' : `OT${period - 4}`;
}

function statusLabel(game: LiveGameState) {
  if (game.status === 'live')
    return (
      [periodLabel(game.period), game.clock].filter(Boolean).join(' · ') ||
      'Live'
    );
  if (game.status === 'halftime') return 'Halftime';
  if (game.status === 'final') return 'Final';
  if (game.status === 'upcoming')
    return (
      new Date(game.kickoff).toLocaleString('en-US', {
        timeZone: 'America/New_York',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }) + ' ET'
    );
  return game.status.charAt(0).toUpperCase() + game.status.slice(1);
}

function teamLabel(game: LiveGameState, teamId: string | null) {
  return (
    [game.home, game.away].find((team) => team.teamId === teamId)
      ?.abbreviation ?? null
  );
}

function DriveSummary({
  game,
  drive,
}: {
  game: LiveGameState;
  drive: GameDrive;
}) {
  const facts = [
    drive.plays !== null
      ? `${drive.plays} ${drive.plays === 1 ? 'play' : 'plays'}`
      : null,
    drive.yards !== null ? `${drive.yards} yards` : null,
    drive.elapsedTime,
  ].filter(Boolean);
  const at = fieldPositionLabel(
    drive.endPosition,
    game.home.abbreviation,
    game.away.abbreviation,
  );
  return (
    <div className={styles.driveSummary}>
      <div>
        <strong>
          {teamLabel(game, drive.teamId)
            ? `${teamLabel(game, drive.teamId)} drive`
            : 'Drive'}
        </strong>
        {facts.length > 0 && <p>{facts.join(' · ')}</p>}
        {drive.description && facts.length === 0 && <p>{drive.description}</p>}
      </div>
      {(drive.result || at) && (
        <div className={styles.driveResult}>
          {drive.result && <strong>{drive.result}</strong>}
          {at && <span>{at}</span>}
        </div>
      )}
    </div>
  );
}

type BoxPlayer = GameBoxScore['players'][number];
const groups: { label: string; columns: readonly [keyof Stats, string][] }[] = [
  {
    label: 'Passing',
    columns: [
      ['passingYards', 'YDS'],
      ['passingTD', 'TD'],
      ['interceptions', 'INT'],
    ],
  },
  {
    label: 'Rushing',
    columns: [
      ['rushingAttempts', 'ATT'],
      ['rushingYards', 'YDS'],
      ['rushingTD', 'TD'],
    ],
  },
  {
    label: 'Receiving',
    columns: [
      ['receptions', 'REC'],
      ['receivingYards', 'YDS'],
      ['receivingTD', 'TD'],
    ],
  },
  {
    label: 'Defense',
    columns: [
      ['sacks', 'SACK'],
      ['defensiveInterceptions', 'INT'],
      ['fumbleRecoveries', 'FR'],
    ],
  },
];
const statValue = (player: BoxPlayer, field: keyof Stats) => {
  const value = player.stats[field];
  return typeof value === 'number' && Number.isFinite(value) ? value : '—';
};

function BoxScore({
  model,
  playerId,
}: {
  model: GameCenterResponse;
  playerId?: string | null;
}) {
  const game = model.game;
  const available = groups.filter((group) =>
    model.boxScore.players.some((player) =>
      group.columns.some(([field]) => statValue(player, field) !== '—'),
    ),
  );
  return (
    <section className={styles.boxScore} aria-labelledby="game-box-score-title">
      <div className={styles.sectionHeading}>
        <h2 id="game-box-score-title">Box score</h2>
        <span>Game totals</span>
      </div>
      {model.boxScore.teams.length > 0 && (
        <table className={styles.teamStats}>
          <caption className={styles.srOnly}>NFL team statistics</caption>
          <thead>
            <tr>
              <th scope="col">Team</th>
              <th scope="col">Yards</th>
              <th scope="col">1st downs</th>
              <th scope="col">TO</th>
            </tr>
          </thead>
          <tbody>
            {model.boxScore.teams.map((team) => (
              <tr key={team.teamId}>
                <th scope="row">{teamLabel(game, team.teamId) ?? 'Team'}</th>
                <td>{team.totalYards ?? '—'}</td>
                <td>{team.firstDowns ?? '—'}</td>
                <td>{team.turnovers ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {available.map((group) => (
        <section
          key={group.label}
          className={styles.statGroup}
          aria-label={group.label}
        >
          <h3>{group.label}</h3>
          <table className={styles.playerStats}>
            <caption className={styles.srOnly}>
              {group.label} statistics
            </caption>
            <thead>
              <tr>
                <th scope="col">Player</th>
                {group.columns.map(([field, label]) => (
                  <th key={field} scope="col">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {model.boxScore.players
                .filter((player) =>
                  group.columns.some(
                    ([field]) => statValue(player, field) !== '—',
                  ),
                )
                .map((player, index) => (
                  <tr
                    key={
                      player.playerId ??
                      `${player.teamId}-${player.name}-${index}`
                    }
                    className={
                      player.playerId !== null && player.playerId === playerId
                        ? styles.selectedPlayer
                        : undefined
                    }
                  >
                    <th scope="row">
                      <span>{player.name}</span>
                      <small>
                        {[player.position, teamLabel(game, player.teamId)]
                          .filter(Boolean)
                          .join(' · ')}
                        {player.playerId !== null &&
                        player.playerId === playerId
                          ? ' · Selected player'
                          : ''}
                      </small>
                    </th>
                    {group.columns.map(([field]) => (
                      <td key={field}>{statValue(player, field)}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </section>
      ))}
      {model.boxScore.teams.length === 0 && available.length === 0 && (
        <p className={styles.empty}>
          Box-score statistics are not available yet.
        </p>
      )}
    </section>
  );
}

/** Accepted canonical game snapshots only. Fetching and refresh ownership stay upstream. */
export function GameCenter({
  model,
  playerId,
  returnHref = '/leagues',
  refreshing = false,
  error,
  onRetry,
}: GameCenterProps) {
  const game = model.game;
  const live = game.status === 'live';
  const currentDrive = live ? model.currentDrive : null;
  const plays = model.recentPlays.slice(0, 25);
  return (
    <main className={styles.gameCenter}>
      <div className={styles.topbar}>
        <Link href={returnHref} className={styles.backLink}>
          ← Back to Podium
        </Link>
        <span>NFL Game Center</span>
      </div>
      <header className={styles.scoreboard}>
        <div className={styles.gameContext}>
          <span>
            Week {game.week} · {game.season}
          </span>
          <span className={live ? styles.live : undefined}>
            {live
              ? 'Live'
              : game.status === 'halftime'
                ? 'Halftime'
                : game.status === 'final'
                  ? 'Final'
                  : 'NFL'}
          </span>
        </div>
        <h1 className={styles.srOnly}>
          {game.away.name} at {game.home.name}
        </h1>
        <div className={styles.scoreline}>
          <div className={styles.team}>
            <span className={styles.teamAbbreviation}>
              {game.away.abbreviation}
            </span>
            <span className={styles.teamName}>{game.away.name}</span>
            <strong
              aria-label={`${game.away.name} score: ${game.status === 'upcoming' ? 'not available' : (game.awayScore ?? 'not available')}`}
            >
              {game.status === 'upcoming' ? '—' : (game.awayScore ?? '—')}
            </strong>
          </div>
          <div className={styles.gameStatus}>
            <strong>{statusLabel(game)}</strong>
            <span>
              {game.status === 'upcoming' ? 'Kickoff' : 'Away · Home'}
            </span>
          </div>
          <div className={styles.team}>
            <span className={styles.teamAbbreviation}>
              {game.home.abbreviation}
            </span>
            <span className={styles.teamName}>{game.home.name}</span>
            <strong
              aria-label={`${game.home.name} score: ${game.status === 'upcoming' ? 'not available' : (game.homeScore ?? 'not available')}`}
            >
              {game.status === 'upcoming' ? '—' : (game.homeScore ?? '—')}
            </strong>
          </div>
        </div>
      </header>
      {(error ||
        model.freshness === 'stored' ||
        model.freshness === 'unavailable' ||
        refreshing) && (
        <div className={styles.freshness}>
          <span role={error ? 'alert' : undefined}>
            {error ||
              (refreshing
                ? 'Updating game…'
                : model.freshness === 'stored'
                  ? 'Showing the latest saved game update.'
                  : 'Detailed game information is not available yet.')}
          </span>
          {onRetry && error && (
            <button type="button" onClick={onRetry}>
              Try again
            </button>
          )}
        </div>
      )}
      <div className={styles.layout}>
        <div className={styles.mainColumn}>
          <FootballField game={game} situation={model.situation} />
          <section
            className={styles.section}
            aria-labelledby="current-drive-title"
          >
            <div className={styles.sectionHeading}>
              <h2 id="current-drive-title">
                {live ? 'Current drive' : 'Drive context'}
              </h2>
            </div>
            {currentDrive ? (
              <DriveSummary game={game} drive={currentDrive} />
            ) : (
              <p className={styles.empty}>
                {game.status === 'final'
                  ? 'No active drive. Completed drives are shown below when available.'
                  : game.status === 'halftime'
                    ? 'Play resumes after halftime.'
                    : 'Current drive information is not available.'}
              </p>
            )}
            {model.drives.length > 0 && (
              <details className={styles.driveDetails}>
                <summary>
                  Recent drives <span>{model.drives.length}</span>
                </summary>
                <ol className={styles.driveList}>
                  {model.drives
                    .slice(-4)
                    .reverse()
                    .map((drive) => (
                      <li key={drive.driveId}>
                        <DriveSummary game={game} drive={drive} />
                      </li>
                    ))}
                </ol>
              </details>
            )}
          </section>
          <section
            className={styles.section}
            aria-labelledby="recent-plays-title"
          >
            <div className={styles.sectionHeading}>
              <h2 id="recent-plays-title">Recent plays</h2>
              <span>Newest first</span>
            </div>
            {plays.length > 0 ? (
              <ol className={styles.plays}>
                {plays.map((play) => {
                  const when = [periodLabel(play.period), play.clock]
                    .filter(Boolean)
                    .join(' · ');
                  const down = downDistanceLabel(
                    play.down,
                    play.distance,
                    play.goalToGo,
                  );
                  return (
                    <li
                      key={play.playId}
                      className={
                        play.scoringPlay ? styles.scoringPlay : undefined
                      }
                    >
                      <div className={styles.playMeta}>
                        <strong>{when || 'Clock unavailable'}</strong>
                        {down && <span>{down}</span>}
                        {teamLabel(game, play.teamId) && (
                          <span>{teamLabel(game, play.teamId)}</span>
                        )}
                      </div>
                      <div className={styles.playText}>
                        {play.scoringPlay && (
                          <span className={styles.scoringLabel}>
                            Scoring play
                          </span>
                        )}
                        <p>{play.text}</p>
                        {play.scoringPlay &&
                          play.awayScore !== null &&
                          play.homeScore !== null && (
                            <span className={styles.playScore}>
                              {game.away.abbreviation} {play.awayScore} ·{' '}
                              {game.home.abbreviation} {play.homeScore}
                            </span>
                          )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className={styles.empty}>
                {game.status === 'upcoming'
                  ? 'The play tracker opens once game information is available.'
                  : 'No verified play history is available for this game.'}
              </p>
            )}
          </section>
        </div>
        <aside className={styles.contextColumn} aria-label="Game box score">
          <BoxScore model={model} playerId={playerId} />
        </aside>
      </div>
    </main>
  );
}

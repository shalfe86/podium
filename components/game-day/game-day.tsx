'use client';

import type { GameSummary } from '@/lib/contracts/contest';
import type {
  ContestLiveState,
  ContestReadScope,
} from '@/lib/contracts/contest-read-models';
import type {
  GameDayStanding,
  GameDayViewModel,
} from '@/lib/features/game-day/game-day-view-model';
import { gameDayScore } from '@/lib/features/game-day/game-day-view-model';
import { useFantasyDeltas } from './use-fantasy-deltas';
import styles from './game-day.module.css';

export interface GameDayProps {
  model: GameDayViewModel;
  live: ContestLiveState | null;
  connection: string;
  refreshing: boolean;
  onLineup: () => void;
  onResults: () => void;
  onStandings: () => void;
  onMember: (userId: string) => void;
  onPlayer: (playerId: string) => void;
  onBestLineup: () => void;
}

function kickoffLabel(kickoff: string) {
  return `${new Date(kickoff).toLocaleString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: 'numeric',
    minute: '2-digit',
  })} ET`;
}

function gameStatus(game: GameSummary) {
  if (game.status === 'upcoming') return kickoffLabel(game.kickoff);
  if (game.status === 'final') return 'Final';
  if (game.status === 'halftime') return 'Halftime';
  // The provider's current clock text may already contain quarter context.
  return game.clock ? `Live · ${game.clock}` : 'Live';
}

function FantasyDelta({ value }: { value: number | null | undefined }) {
  if (value == null || value === 0) return null;
  return (
    <span
      className={`${styles.delta} ${value > 0 ? styles.positive : styles.negative}`}
      aria-hidden="true"
    >
      {value > 0 ? '+' : '−'}
      {Math.abs(value).toFixed(2)}
    </span>
  );
}

function Leaderboard({
  rows,
  onMember,
  caption,
}: {
  rows: GameDayStanding[];
  onMember: GameDayProps['onMember'];
  caption: string;
}) {
  return (
    <table className={styles.leaderboard}>
      <caption className={styles.srOnly}>{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Rank</th>
          <th scope="col">Member</th>
          <th scope="col">FPTS</th>
          <th scope="col">
            <abbr title="Podium Points">PP</abbr>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr
            key={row.userId}
            className={row.viewer ? styles.viewerRow : undefined}
          >
            <td>
              #{row.finish}
              {row.tied && <span className={styles.tie}>Tie</span>}
            </td>
            <th scope="row">
              <button
                type="button"
                onClick={() => onMember(row.userId)}
                aria-label={`View ${row.name}'s live roster`}
              >
                {row.name}
                {row.viewer && <span className={styles.you}>You</span>}
              </button>
            </th>
            <td>
              <button
                type="button"
                className={styles.scoreButton}
                onClick={() => onMember(row.userId)}
                aria-label={`View live roster matchup with ${row.name}`}
              >
                {gameDayScore(row.fantasyScore)?.toFixed(2) ?? '—'}
              </button>
            </td>
            <td>
              {row.leaguePoints}
              <small>{row.provisional ? 'Provisional' : 'Final'}</small>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Presentation only. Accepted live snapshots and all refresh ownership stay upstream. */
export function GameDay({
  model,
  live,
  connection,
  refreshing,
  onLineup,
  onResults,
  onStandings,
  onMember,
  onPlayer,
  onBestLineup,
}: GameDayProps) {
  const scope: ContestReadScope = {
    leagueId: model.context.leagueId,
    slateId: model.context.slateId,
    userId: model.viewerId,
  };
  const deltas = useFantasyDeltas(scope, live);
  const result = model.viewerResult;
  const phaseLabel =
    model.phase === 'final'
      ? 'Final'
      : model.phase === 'live'
        ? 'Live'
        : 'Upcoming';
  return (
    <div className={styles.gameDay}>
      <section
        className={styles.scoreboard}
        aria-labelledby="game-day-score-title"
      >
        <div className={styles.scoreHeading}>
          <div>
            <span className={styles.eyebrow}>
              {model.historical ? 'Historical contest' : 'Selected contest'} ·
              Week {model.context.week ?? '—'}
            </span>
            <h2 id="game-day-score-title">
              {model.viewerName}&apos;s Game Day
            </h2>
          </div>
          <span className={model.phase === 'live' ? styles.live : styles.state}>
            {phaseLabel}
          </span>
        </div>
        <dl className={styles.scoreline}>
          <div className={styles.primaryScore}>
            <dt>
              {model.phase === 'final'
                ? 'Final fantasy score'
                : 'Fantasy score'}
            </dt>
            <dd>
              {gameDayScore(result?.fantasyScore)?.toFixed(2) ?? '—'}
              <FantasyDelta value={deltas.viewer} />
            </dd>
          </div>
          <div>
            <dt>{model.phase === 'final' ? 'Final rank' : 'Current rank'}</dt>
            <dd>
              {result ? `#${result.finish}` : '—'}
              {result?.tied && <small>Tied</small>}
            </dd>
          </div>
          <div>
            <dt>Podium Points</dt>
            <dd>{result?.leaguePoints ?? '—'}</dd>
          </div>
        </dl>
        <div className={styles.scoreContext}>
          <span className={model.submitted ? styles.submitted : undefined}>
            {model.submitted ? 'Lineup submitted' : 'No submitted lineup'}
          </span>
          <span>
            {model.distribution
              ? `${model.distribution.participantCount} participants · Top ${model.distribution.scoringPositions} earn points`
              : `${model.memberCount} members · Participation freezes at kickoff`}
          </span>
          {result && (
            <span>
              {result.provisional ? 'Provisional result' : 'Final result'}
            </span>
          )}
        </div>
        {!result && (
          <p className={styles.guidance}>
            {model.phase === 'upcoming'
              ? model.submitted
                ? 'Your entry is ready. Fantasy scores appear when games begin.'
                : 'Submit your starting nine to join this week’s points race.'
              : 'No results have been recorded for your entry yet.'}
          </p>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primaryAction}
            onClick={onLineup}
          >
            {model.phase === 'final'
              ? 'View Lineup'
              : model.submitted
                ? 'View / Edit Lineup'
                : 'Build Lineup'}
          </button>
          {model.phase === 'final' && (
            <button
              type="button"
              className={styles.textAction}
              onClick={onResults}
            >
              Results
            </button>
          )}
          {model.allGamesFinal && (
            <button
              type="button"
              className={styles.textAction}
              onClick={onBestLineup}
            >
              Best Lineup
            </button>
          )}
          <span className={styles.connection}>
            {connection !== 'Connected'
              ? connection
              : refreshing
                ? 'Updating scores…'
                : model.phase === 'live'
                  ? 'Live updates connected'
                  : 'Updates connected'}
          </span>
        </div>
      </section>

      <div className={styles.layout}>
        <div className={styles.mainColumn}>
          <section
            className={styles.section}
            aria-labelledby="live-lineup-title"
          >
            <div className={styles.sectionHeading}>
              <div>
                <h2 id="live-lineup-title">Your lineup</h2>
                <p>
                  Player fantasy points · Selected Week{' '}
                  {model.context.week ?? '—'}
                </p>
              </div>
              <button
                type="button"
                className={styles.textAction}
                onClick={onLineup}
              >
                View Lineup
              </button>
            </div>
            <ol className={styles.roster}>
              {model.players.map((row) => (
                <li key={row.slot} className={styles.playerRow}>
                  <span className={styles.slot}>{row.label}</span>
                  {row.visibility === 'visible' ? (
                    <>
                      <div className={styles.playerInfo}>
                        {row.game && row.game.status !== 'upcoming' ? (
                          <button
                            type="button"
                            className={styles.playerName}
                            onClick={() => onPlayer(row.playerId)}
                            aria-label={`View ${row.name}'s game statistics`}
                          >
                            {row.name}
                          </button>
                        ) : (
                          <strong className={styles.playerName}>
                            {row.name}
                          </strong>
                        )}
                        <p>
                          {row.position} · {row.team}
                          {row.game
                            ? ` · ${row.game.awayTeam} @ ${row.game.homeTeam}`
                            : ''}
                        </p>
                        <p
                          className={
                            row.game?.status === 'live' ||
                            row.game?.status === 'halftime'
                              ? styles.live
                              : undefined
                          }
                        >
                          {row.game
                            ? gameStatus(row.game)
                            : 'Game context unavailable'}
                          {row.game && row.game.status !== 'upcoming'
                            ? ' · Locked'
                            : ''}
                        </p>
                        {row.statistics.length > 0 && (
                          <dl className={styles.playerStats}>
                            {row.statistics.map((stat) => (
                              <div key={stat.label}>
                                <dt>{stat.label}</dt>
                                <dd>{stat.value}</dd>
                              </div>
                            ))}
                          </dl>
                        )}
                      </div>
                      <div className={styles.playerScore}>
                        <strong
                          aria-label={`${row.name}: ${row.fantasyScore?.toFixed(2) ?? 'no recorded'} fantasy points`}
                        >
                          {row.fantasyScore?.toFixed(2) ?? '—'}
                        </strong>
                        <span>FPTS</span>
                        <FantasyDelta value={deltas.players[row.playerId]} />
                      </div>
                    </>
                  ) : (
                    <div className={styles.emptySlot}>
                      <strong>
                        {row.visibility === 'hidden'
                          ? 'Player not visible'
                          : 'No player selected'}
                      </strong>
                      <p>
                        {row.visibility === 'hidden'
                          ? 'Identity remains hidden'
                          : 'Open Lineup to view your entry'}
                      </p>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </section>
        </div>

        <div className={styles.contextColumn}>
          <section
            className={styles.section}
            aria-labelledby="nfl-scoreboard-title"
          >
            <div className={styles.sectionHeading}>
              <div>
                <h2 id="nfl-scoreboard-title">NFL scoreboard</h2>
                <p>
                  Selected slate · {model.games.length}{' '}
                  {model.games.length === 1 ? 'game' : 'games'}
                </p>
              </div>
            </div>
            {model.games.length ? (
              <ul className={styles.games}>
                {model.games.map((game) => (
                  <li key={game.gameId}>
                    <p
                      className={
                        game.status === 'live' || game.status === 'halftime'
                          ? styles.live
                          : styles.secondary
                      }
                    >
                      {gameStatus(game)}
                    </p>
                    <dl aria-label={`${game.awayTeam} at ${game.homeTeam}`}>
                      <div>
                        <dt>
                          {game.awayTeam}
                          <small>Away</small>
                        </dt>
                        <dd aria-label={`${game.awayTeam} score`}>
                          {game.status === 'upcoming' ? '—' : game.awayScore}
                        </dd>
                      </div>
                      <div>
                        <dt>
                          {game.homeTeam}
                          <small>Home</small>
                        </dt>
                        <dd aria-label={`${game.homeTeam} score`}>
                          {game.status === 'upcoming' ? '—' : game.homeScore}
                        </dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.empty}>
                No NFL games are available for this slate yet.
              </p>
            )}
          </section>
          <section
            className={styles.section}
            aria-labelledby="live-leaderboard-title"
          >
            <div className={styles.sectionHeading}>
              <div>
                <h2 id="live-leaderboard-title">
                  {model.phase === 'final'
                    ? 'Final leaderboard'
                    : 'Weekly leaderboard'}
                </h2>
                <p>Fantasy points · Podium Points</p>
              </div>
            </div>
            {model.leaderboard.length ? (
              <>
                <Leaderboard
                  rows={model.leaderboard}
                  onMember={onMember}
                  caption="Weekly fantasy leaderboard"
                />
                {model.remainingStandings.length > 0 && (
                  <details className={styles.moreStandings}>
                    <summary>
                      All{' '}
                      {model.leaderboard.length +
                        model.remainingStandings.length}{' '}
                      participants
                    </summary>
                    <Leaderboard
                      rows={model.remainingStandings}
                      onMember={onMember}
                      caption="Remaining weekly fantasy leaderboard"
                    />
                  </details>
                )}
              </>
            ) : (
              <p className={styles.empty}>
                {model.phase === 'upcoming'
                  ? 'The leaderboard opens at kickoff.'
                  : 'No results have been recorded for this week yet.'}
              </p>
            )}
            <p className={styles.resultNote}>
              {model.phase === 'final'
                ? 'Finalized results. Corrections are versioned.'
                : 'Podium Points remain provisional until all games are final.'}
            </p>
            <button
              type="button"
              className={styles.textAction}
              onClick={onStandings}
            >
              Season Standings
            </button>
          </section>
          <section
            className={styles.section}
            aria-labelledby="fantasy-activity-title"
          >
            <div className={styles.sectionHeading}>
              <div>
                <h2 id="fantasy-activity-title">Recent fantasy activity</h2>
                <p>Recorded stat changes across this slate</p>
              </div>
            </div>
            {model.recentActivity.length ? (
              <ul className={styles.activity}>
                {model.recentActivity.map((event) => (
                  <li key={event.id}>
                    <div>
                      <strong>{event.name}</strong>
                      <time dateTime={event.createdAt}>
                        {new Date(event.createdAt).toLocaleTimeString('en-US', {
                          timeZone: 'America/New_York',
                          hour: 'numeric',
                          minute: '2-digit',
                        })}{' '}
                        ET
                      </time>
                    </div>
                    <span
                      className={
                        event.delta >= 0 ? styles.positive : styles.negative
                      }
                    >
                      {event.delta >= 0 ? '+' : '−'}
                      {Math.abs(event.delta).toFixed(2)}
                      <small>FPTS</small>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.empty}>
                No stat changes recorded for this slate yet.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

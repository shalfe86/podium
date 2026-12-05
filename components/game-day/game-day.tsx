'use client';

import Link from 'next/link';
import { m } from 'motion/react';
import { MemberAvatar } from '@/components/league/member-avatar';
import { AnimatedNumber } from '@/components/motion/animated-number';
import { ScrollHeroStage, ScrollReveal } from '@/components/motion/scroll-motion';
import { usePregameStatus } from './use-pregame-status';
import { gameCenterHref } from '@/lib/features/game-center/game-center-navigation';
import type { GameSummary } from '@/lib/contracts/contest';
import type {
  ContestLiveState,
  ContestReadScope,
} from '@/lib/contracts/contest-read-models';
import type {
  GameDayMember,
  GameDayStanding,
  GameDayViewModel,
} from '@/lib/features/game-day/game-day-view-model';
import { gameDayScore } from '@/lib/features/game-day/game-day-view-model';
import { useFantasyDeltas } from './use-fantasy-deltas';
import styles from './game-day.module.css';

export interface GameDayProps {
  model: GameDayViewModel;
  showNflScoreboard?: boolean;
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
    <m.span
      initial={{ opacity: 0, y: 6, scale: 0.86 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 460, damping: 24 }}
      className={`${styles.delta} ${value > 0 ? styles.positive : styles.negative}`}
      aria-hidden="true"
    >
      {value > 0 ? '+' : '−'}
      {Math.abs(value).toFixed(2)}
    </m.span>
  );
}

function Leaderboard({
  rows,
  onMember,
  caption,
  unranked = [],
  viewerId,
}: {
  rows: GameDayStanding[];
  onMember: GameDayProps['onMember'];
  caption: string;
  unranked?: GameDayMember[];
  viewerId: string;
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
          <m.tr
            layout="position"
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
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
                aria-label={`${row.viewer ? 'View your lineup' : `Compare lineups with ${row.name}`}`}
                title={
                  row.viewer
                    ? 'View your lineup'
                    : `Compare lineups with ${row.name}`
                }
                className={styles.memberButton}
              >
                <span className={styles.memberIdentity}>
                  <MemberAvatar name={row.name} src={row.avatarSrc} />
                  <span className={styles.memberInfo}>
                    <span className={styles.memberName} title={row.name}>{row.name}</span>
                    {row.viewer ? (
                      <span className={styles.you}>You</span>
                    ) : (
                      <span className={styles.compare}>Compare ›</span>
                    )}
                  </span>
                </span>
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
          </m.tr>
        ))}
        {unranked.map((member) => (
          <tr
            key={member.userId}
            className={
              member.userId === viewerId ? styles.viewerRow : undefined
            }
          >
            <td>—</td>
            <th scope="row">
              <button
                type="button"
                className={styles.memberButton}
                onClick={() => onMember(member.userId)}
                aria-label={
                  member.userId === viewerId
                    ? 'View your lineup'
                    : `Compare lineups with ${member.name}`
                }
              >
                <span className={styles.memberIdentity}>
                  <MemberAvatar name={member.name} src={member.avatarSrc} />
                  <span className={styles.memberInfo}>
                    <span className={styles.memberName} title={member.name}>{member.name}</span>
                    {member.userId === viewerId ? (
                      <span className={styles.you}>You</span>
                    ) : (
                      <span className={styles.compare}>Compare ›</span>
                    )}
                  </span>
                </span>
              </button>
            </th>
            <td>—</td>
            <td>—</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Presentation only. Accepted live snapshots and all refresh ownership stay upstream. */
export function GameDay({
  model,
  showNflScoreboard = true,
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
  const pregame = usePregameStatus(model);
  const result = model.viewerResult;
  const phaseLabel =
    model.phase === 'final'
      ? 'Final'
      : model.phase === 'live'
        ? 'Live'
        : 'Upcoming';
  return (
    <div className={styles.gameDay}>
      <ScrollHeroStage>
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
            <h2 id="game-day-score-title" className={styles.srOnly}>
              Your competition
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
              {(() => {
                const score = gameDayScore(result?.fantasyScore);
                return score !== null ? (
                  <AnimatedNumber value={score} decimals={2} />
                ) : (
                  '—'
                );
              })()}
              <FantasyDelta key={result?.fantasyScore} value={deltas.viewer} />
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
            <dt aria-label="Podium Points">
              <abbr title="Podium Points">PP</abbr>
            </dt>
            <dd>{result?.leaguePoints ?? '—'}</dd>
          </div>
        </dl>
        <div className={styles.scoreContext}>
          <span className={model.submitted ? styles.submitted : undefined}>
            {model.submitted ? 'Lineup submitted' : 'No lineup submitted'}
          </span>
          <span>
            {model.distribution
              ? `${model.distribution.participantCount} participants`
              : `${model.memberCount} members`}
          </span>
          {result && (
            <span>
              {result.provisional ? 'Provisional result' : 'Final result'}
            </span>
          )}
        </div>
        {(model.phase === 'final' ||
          model.allGamesFinal ||
          connection !== 'Connected' ||
          refreshing) && (
          <div className={styles.actions}>
            {model.phase === 'final' && (
              <button
                type="button"
                className={styles.textAction}
                onClick={onResults}
              >
                Finished Weeks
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
            {(connection !== 'Connected' || refreshing) && (
              <span className={styles.connection}>
                {connection !== 'Connected' ? connection : 'Updating scores…'}
              </span>
            )}
          </div>
        )}
      </section>
      </ScrollHeroStage>

      <ScrollReveal delay={0.04}>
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
            <p>{pregame ? 'Lineup readiness · Before first kickoff' : 'Fantasy points · Podium Points'}</p>
          </div>
        </div>
        {model.leaderboard.length || model.members.length ? (
          <>
            {pregame ? (
              <table className={styles.pregameTable}>
                <caption className={styles.srOnly}>League lineup readiness before kickoff</caption>
                <thead><tr><th scope="col">Member</th><th scope="col">Lineup</th></tr></thead>
                <tbody>{model.members.map(member => (
                  <tr key={member.userId} className={member.userId === model.viewerId ? styles.viewerRow : undefined}>
                    <th scope="row">
                      <button type="button" className={styles.memberButton} onClick={() => onMember(member.userId)}
                        aria-label={`${member.name}, ${member.submitted === true ? 'lineup submitted' : member.submitted === false ? 'lineup not submitted' : 'lineup status unavailable'}, ${member.userId === model.viewerId ? 'view your lineup' : 'compare lineups'}`}>
                        <span className={styles.memberIdentity}>
                          <MemberAvatar name={member.name} src={member.avatarSrc} />
                          <span className={styles.memberInfo}>
                            <span className={styles.memberName} title={member.name}>{member.name}</span>
                            {member.userId === model.viewerId && <span className={styles.you}>You</span>}
                          </span>
                        </span>
                      </button>
                    </th>
                    <td><span className={member.submitted === true ? styles.ready : styles.waiting}>
                      {member.submitted === true ? '✓ Submitted' : member.submitted === false ? 'Not submitted' : 'Unavailable'}
                    </span></td>
                  </tr>
                ))}</tbody>
              </table>
            ) : <Leaderboard
              rows={model.leaderboard}
              unranked={model.members.filter(
                (member) =>
                  !model.leaderboard.some(
                    (row) => row.userId === member.userId,
                  ),
              )}
              viewerId={model.viewerId}
              onMember={onMember}
              caption="Weekly fantasy leaderboard"
            />}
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
            : pregame ? 'Lineup readiness is shown until first kickoff.' : 'Podium Points remain provisional until all games are final.'}
        </p>
        <button
          type="button"
          className={styles.textAction}
          onClick={onStandings}
        >
          Season Standings
        </button>
      </section>
      </ScrollReveal>

      <div className={`${styles.layout} ${!showNflScoreboard ? styles.withoutScoreboard : ''}`}>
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
            {!model.submitted &&
            model.players.every((row) => row.visibility === 'empty') ? (
              <p className={styles.empty}>No lineup submitted for this week.</p>
            ) : (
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
                          <p
                            className={
                              row.game?.status === 'live' ||
                              row.game?.status === 'halftime'
                                ? styles.live
                                : undefined
                            }
                          >
                            {row.position} · {row.team} ·{' '}
                            {row.game
                              ? gameCenterHref(row.game, row.playerId, model.context.leagueId, { finished: model.historical, slateId: model.context.slateId })
                                ? <Link className={styles.gameLink}
                                    href={gameCenterHref(row.game, row.playerId, model.context.leagueId, { finished: model.historical, slateId: model.context.slateId })!}
                                    aria-label={`View NFL game: ${row.game.awayTeam} at ${row.game.homeTeam} for ${row.name}`}>
                                    {row.game.awayTeam} @ {row.game.homeTeam} · {gameStatus(row.game)}
                                  </Link>
                                : `${row.game.awayTeam} @ ${row.game.homeTeam} · ${gameStatus(row.game)}`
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
                          <FantasyDelta
                            key={row.fantasyScore}
                            value={deltas.players[row.playerId]}
                          />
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
            )}
          </section>
        </div>

        {showNflScoreboard && <div className={styles.contextColumn}>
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
                          <small className={styles.srOnly}>Away</small>
                        </dt>
                        <dd aria-label={`${game.awayTeam} score`}>
                          {game.status === 'upcoming' ? '—' : game.awayScore}
                        </dd>
                      </div>
                      <div>
                        <dt>
                          {game.homeTeam}
                          <small className={styles.srOnly}>Home</small>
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
        </div>}
      </div>
    </div>
  );
}

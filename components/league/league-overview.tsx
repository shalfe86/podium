'use client';

import { MemberAvatar } from './member-avatar';

import { useState } from 'react';
import type { GameSummary } from '@/lib/contracts/contest';
import type { LeagueView } from '@/lib/features/leagues/league-navigation';
import type { OverviewEntrySummary } from '@/lib/features/leagues/overview-entry';
import { FlipCard3D, FlipTriggerButton } from '@/components/motion/flip-card-3d';
import { ScrollHeroStage, ScrollReveal } from '@/components/motion/scroll-motion';
import { LeaguePodium } from './league-podium';
import styles from './league-overview.module.css';

export interface LeagueOverviewProps {
  season: number;
  week: number | null;
  phase: 'upcoming' | 'live' | 'final';
  memberCount: number;
  participantCount: number | null;
  viewerId: string;
  entry: OverviewEntrySummary | null;
  /** Already ranked by the existing season projection; never sorted here. */
  standings: readonly {
    id: string;
    name: string;
    avatarSrc?: string | null;
    rank: number;
    points: number;
    fantasyPoints: number;
  }[];
  games: readonly GameSummary[];
  onNavigate: (view: LeagueView) => void;
  initiallyExpanded?: boolean;
}

function kickoffDay(kickoff: string): string | null {
  const date = new Date(kickoff);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString('en-US', {
        timeZone: 'America/New_York',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
      })
    : null;
}

function kickoffLabel(kickoff: string, timeOnly = false): string {
  const date = new Date(kickoff);
  return Number.isFinite(date.getTime())
    ? `${date.toLocaleString('en-US', {
        timeZone: 'America/New_York',
        ...(!timeOnly && {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
        }),
        hour: 'numeric',
        minute: '2-digit',
      })} ET`
    : 'Kickoff unavailable';
}

export function LeagueOverview({
  season,
  week,
  phase,
  memberCount,
  participantCount,
  viewerId,
  entry,
  standings,
  games,
  onNavigate,
  initiallyExpanded = false,
}: LeagueOverviewProps) {
  const ownStanding = standings.find((standing) => standing.id === viewerId);
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const remaining = standings.filter((standing) => standing.rank > 3);
  const preview = expanded ? remaining : remaining.slice(0, 3);
  const result = entry?.result;
  const upcomingGames = games.filter((game) => game.status === 'upcoming');
  const upcomingDay = upcomingGames.length
    ? kickoffDay(upcomingGames[0].kickoff)
    : null;
  const commonUpcomingDay =
    upcomingDay &&
    upcomingGames.length === games.length &&
    upcomingGames.every((game) => kickoffDay(game.kickoff) === upcomingDay)
      ? upcomingDay
      : null;
  const entryAction =
    phase === 'final' || entry?.editability === 'locked'
      ? 'View lineup'
      : entry?.submitted
        ? 'Edit lineup'
        : 'Build lineup';
  const primaryView =
    phase === 'final' ? 'history' : phase === 'live' && entry?.submitted ? 'live' : 'lineup';
  const primaryLabel =
    phase === 'final'
      ? 'View results'
      : primaryView === 'live'
        ? 'Open Game Day'
        : entryAction;

  return (
    <div className={styles.overview}>
      <div className={styles.contestContext}>
        <p>
          {week === null
            ? 'Waiting for the next published slate'
            : `Week ${week} · ${phase === 'final' ? 'Contest complete' : phase === 'live' ? 'Contest underway' : 'Prepare your entry'}`}
        </p>
        <p>
          {memberCount} {memberCount === 1 ? 'member' : 'members'}
          {participantCount !== null &&
            ` · ${participantCount} ${participantCount === 1 ? 'participant' : 'participants'}`}
        </p>
      </div>

      <ScrollHeroStage>
        <section
          className={styles.podiumSection}
          aria-labelledby="overview-podium-title"
        >
          <h2 id="overview-podium-title" className={styles.srOnlyHeading}>
            Current Podium
          </h2>
          <LeaguePodium
            standings={standings}
            viewerId={viewerId}
            subtitle={
              week !== null
                ? `WEEK ${week} · ${season} SEASON LEADERS`
                : `${season} SEASON LEADERS`
            }
          />
        </section>
      </ScrollHeroStage>

      <ScrollReveal delay={0.04}>
        <section
          className={styles.section}
          aria-labelledby="overview-standings-title"
        >
        <div className={styles.sectionHeading}>
          <div>
            <h2 id="overview-standings-title">The chasing pack</h2>
            <p>{season} · Finalized weeks only</p>
          </div>
          {remaining.length > 3 && (
            <button
              type="button"
              className={styles.textAction}
              aria-expanded={expanded}
              aria-controls="overview-standings-rows"
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? 'Show fewer' : 'Show all standings'}
            </button>
          )}
        </div>
        {preview.length ? (
          <table
            className={styles.standings}
            aria-label={
              expanded
                ? 'Full standings below podium'
                : 'Season standings preview'
            }
          >
            <thead>
              <tr>
                <th scope="col">Rank</th>
                <th scope="col">Member</th>
                <th scope="col">
                  <abbr title="Podium Points">PP</abbr>
                </th>
              </tr>
            </thead>
            <tbody id="overview-standings-rows">
              {preview.map((standing) => (
                <tr
                  key={standing.id}
                  className={
                    standing.id === viewerId ? styles.viewerRow : undefined
                  }
                >
                  <td>#{standing.rank}</td>
                  <th scope="row">
                    <span className={styles.memberIdentity}>
                      <MemberAvatar name={standing.name} src={standing.avatarSrc} />
                      <span className={styles.memberInfo}>
                        <span className={styles.standingName} title={standing.name}>{standing.name}</span>
                        {standing.id === viewerId && <span className={styles.you}>You</span>}
                        <span className={styles.standingFantasy} aria-label={`${standing.fantasyPoints.toFixed(2)} fantasy points`}>
                          {standing.fantasyPoints.toFixed(2)} FP
                        </span>
                      </span>
                    </span>
                  </th>
                  <td>{standing.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className={styles.empty}>
            {standings.length
              ? 'All ranked members are shown on the podium above.'
              : 'Season standings will appear as league members join.'}
          </p>
        )}
        </section>
      </ScrollReveal>
      {ownStanding && (
        <p className={styles.seasonPosition}>
          Your season position: #{ownStanding.rank} · {ownStanding.points}{' '}
          <abbr title="Podium Points">PP</abbr>
        </p>
      )}

      <div className={styles.layout}>
        <div className={styles.mainColumn}>
          <ScrollReveal delay={0.06}>
            <FlipCard3D
              front={({ flipped, toggle }) => (
                <section
                  className={styles.entry}
                  aria-labelledby="overview-entry-title"
                >
                  <div className={styles.sectionHeading}>
                    <h2 id="overview-entry-title">My entry</h2>
                    <div className={styles.entryHeaderMeta}>
                      <span
                        className={
                          entry?.submitted ? styles.submitted : styles.secondary
                        }
                      >
                        {entry === null
                          ? 'Awaiting contest data'
                          : entry.submitted
                            ? 'Submitted'
                            : 'Not submitted'}
                      </span>
                      <FlipTriggerButton
                        flipped={flipped}
                        onToggle={toggle}
                        frontLabel="Ticket ↻"
                        backLabel="Entry ↺"
                        ariaLabel="Flip weekly entry ticket"
                      />
                    </div>
                  </div>
            {result ? (
              <>
                <dl className={styles.scoreline}>
                  <div>
                    <dt>Week rank</dt>
                    <dd>
                      #{result.rank}
                      {result.tied && (
                        <span className={styles.tie}> · Tied</span>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt>Fantasy points</dt>
                    <dd>{result.score.toFixed(2)}</dd>
                  </div>
                  <div>
                    <dt>Podium Points</dt>
                    <dd>{result.points}</dd>
                  </div>
                </dl>
                <p className={styles.certainty}>
                  {result.provisional
                    ? 'Provisional result'
                    : 'Finalized result'}
                </p>
              </>
            ) : week === null || entry === null || phase !== 'upcoming' ? (
              <p className={styles.entryMessage}>
                {week === null
                  ? 'Your entry will be available when the next slate is published.'
                  : entry === null
                    ? 'Loading your saved entry…'
                    : 'No weekly result recorded.'}
              </p>
            ) : null}
            {entry && (
              <dl className={styles.entryDetails}>
                <div>
                  <dt>Roster</dt>
                  <dd>
                    {entry.filledSlots} / {entry.rosterSize} filled
                  </dd>
                </div>
                <div>
                  <dt>Lineup salary</dt>
                  <dd>
                    ${entry.salary.toLocaleString('en-US')}
                    <span className={styles.salaryCap}> / $50K</span>
                  </dd>
                </div>
                <div>
                  <dt>Editability</dt>
                  <dd>
                    {entry.editability === 'locked'
                      ? 'Fully locked'
                      : entry.editability === 'partial'
                        ? `Partially locked · ${entry.lockedPlayers} ${entry.lockedPlayers === 1 ? 'player' : 'players'}`
                        : entry.editability === 'editable'
                          ? 'Editable'
                          : 'Lock state unavailable'}
                  </dd>
                </div>
              </dl>
            )}
            <div className={styles.actions}>
              <button
                className={styles.primaryAction}
                type="button"
                onClick={() => onNavigate(primaryView)}
              >
                {primaryLabel}
              </button>
              {primaryView !== 'lineup' && (
                <button
                  className={styles.textAction}
                  type="button"
                  onClick={() => onNavigate('lineup')}
                >
                  View lineup
                </button>
              )}
              {phase === 'upcoming' && (
                <button
                  className={styles.textAction}
                  type="button"
                  onClick={() => onNavigate('live')}
                >
                  View Game Day
                </button>
              )}
            </div>
                </section>
              )}
              back={({ flipped, toggle }) => (
                <section className={`${styles.entry} ${styles.entryBack}`}>
                  <div className={styles.sectionHeading}>
                    <h2>Contest Rules &amp; Cap</h2>
                    <FlipTriggerButton
                      flipped={flipped}
                      onToggle={toggle}
                      frontLabel="Ticket ↻"
                      backLabel="Entry ↺"
                    />
                  </div>
                  <div className={styles.ticketBackBody}>
                    <p>
                      <strong>$50,000 Cap · 9 Starters:</strong> QB, 2 RB, 3 WR, TE, FLEX, and D/ST across Sunday afternoon games.
                    </p>
                    <p>
                      <strong>Individual Kickoff Locks:</strong> Unlocked future-game slots stay editable even after early Sunday kickoffs.
                    </p>
                  </div>
                  <div className={styles.actions}>
                    <button
                      className={styles.primaryAction}
                      type="button"
                      onClick={() => onNavigate(primaryView)}
                    >
                      {primaryLabel}
                    </button>
                  </div>
                </section>
              )}
            />
          </ScrollReveal>
        </div>

        <aside
          className={styles.contextColumn}
          aria-label="Selected slate context"
        >
          <section
            className={styles.section}
            aria-labelledby="overview-games-title"
          >
            <div className={styles.sectionHeading}>
              <div>
                <h2 id="overview-games-title">NFL matchups</h2>
                <p>
                  {week === null ? 'Selected slate' : `Week ${week} schedule`}
                  {commonUpcomingDay && ` · ${commonUpcomingDay}`}
                </p>
              </div>
            </div>
            {games.length ? (
              <ul className={styles.games}>
                {games.map((game) => (
                  <li key={game.gameId} className={styles.gameCardItem}>
                    <FlipCard3D
                      enableTilt={false}
                      front={({ flipped, toggle }) => (
                        <div className={styles.gameFlipFace}>
                          <div className={styles.matchup}>
                            <strong>
                              {game.awayTeam}{' '}
                              <span className={styles.secondary}>at</span>{' '}
                              {game.homeTeam}
                            </strong>
                            {game.status !== 'upcoming' && (
                              <span
                                className={styles.gameScore}
                                aria-label={`${game.awayTeam} ${game.awayScore}, ${game.homeTeam} ${game.homeScore}`}
                              >
                                {game.awayScore} – {game.homeScore}
                              </span>
                            )}
                          </div>
                          <div className={styles.gameSubRow}>
                            <p>
                              {game.status === 'upcoming'
                                ? kickoffLabel(
                                    game.kickoff,
                                    commonUpcomingDay !== null,
                                  )
                                : game.status === 'final'
                                  ? 'Final'
                                  : game.status === 'halftime'
                                    ? 'Halftime'
                                    : `Live${game.clock ? ` · ${game.clock}` : ''}`}
                            </p>
                            <FlipTriggerButton
                              flipped={flipped}
                              onToggle={toggle}
                              frontLabel="Info ↻"
                              backLabel="Score ↺"
                              ariaLabel={`Flip ${game.awayTeam} at ${game.homeTeam} card`}
                            />
                          </div>
                        </div>
                      )}
                      back={({ flipped, toggle }) => (
                        <div className={`${styles.gameFlipFace} ${styles.gameFlipBack}`}>
                          <div className={styles.matchup}>
                            <strong>
                              {game.awayTeam} @ {game.homeTeam}
                            </strong>
                            <span className={styles.submitted}>Sunday Slate</span>
                          </div>
                          <div className={styles.gameSubRow}>
                            <p>{kickoffLabel(game.kickoff, false)}</p>
                            <FlipTriggerButton
                              flipped={flipped}
                              onToggle={toggle}
                              frontLabel="Info ↻"
                              backLabel="Score ↺"
                            />
                          </div>
                        </div>
                      )}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.empty}>
                {week === null
                  ? 'Matchups will appear when a slate is published.'
                  : 'Waiting for the selected slate’s matchups.'}
              </p>
            )}
          </section>
          <section
            className={styles.section}
            aria-labelledby="overview-next-title"
          >
            <h2 id="overview-next-title">Around the league</h2>
            <p className={styles.leagueNote}>
              {phase === 'final'
                ? 'Review past weeks and finalized results.'
                : phase === 'live'
                  ? 'Follow the weekly leaderboard and stat changes in Game Day.'
                  : 'Check the league’s entries and get ready for kickoff.'}
            </p>
            <div className={styles.linkRows}>
              <button type="button" onClick={() => onNavigate('history')}>
                Finished weeks <span aria-hidden="true">→</span>
              </button>
              <button type="button" onClick={() => onNavigate('members')}>
                League members <span aria-hidden="true">→</span>
              </button>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}

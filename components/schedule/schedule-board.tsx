'use client';

import Link from 'next/link';
import { FlipCard3D, FlipTriggerButton } from '@/components/motion/flip-card-3d';
import { ScrollReveal } from '@/components/motion/scroll-motion';
import styles from './schedule-board.module.css';

export interface ScheduleGameItem {
  id: string;
  week: number;
  kickoff: string;
  status: string;
  podiumEligible: boolean;
  homeTeam: { abbreviation: string; name?: string };
  awayTeam: { abbreviation: string; name?: string };
}

function formatKickoff(kickoff: string) {
  return new Date(kickoff).toLocaleString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
}

export function ScheduleBoard({
  games,
  leagueId,
}: {
  games: readonly ScheduleGameItem[];
  leagueId: string | null;
}) {
  return (
    <div className={styles.grid}>
      {games.map((game, index) => (
        <ScrollReveal key={game.id} delay={Math.min(0.24, (index % 8) * 0.03)}>
          <FlipCard3D
            front={({ flipped, toggle }) => (
              <article
                className={`${styles.card}${game.podiumEligible ? ` ${styles.podiumCard}` : ''}`}
              >
                <div className={styles.top}>
                  <span className={styles.weekTag}>
                    Week {game.week} · {game.status.replace('_', ' ')}
                  </span>
                  {game.podiumEligible && (
                    <span className={styles.eligiblePill}>Podium Slate</span>
                  )}
                </div>

                <div className={styles.matchup}>
                  <span>{game.awayTeam.abbreviation}</span>
                  <span className={styles.at}>@</span>
                  <span>{game.homeTeam.abbreviation}</span>
                </div>

                <div className={styles.bottom}>
                  <span>{formatKickoff(game.kickoff)}</span>
                  <FlipTriggerButton
                    flipped={flipped}
                    onToggle={toggle}
                    frontLabel="Pass ↻"
                    backLabel="Front ↺"
                    ariaLabel={`Flip ${game.awayTeam.abbreviation} at ${game.homeTeam.abbreviation}`}
                  />
                </div>
              </article>
            )}
            back={({ flipped, toggle }) => (
              <article className={`${styles.card} ${styles.cardBack}`}>
                <div className={styles.top}>
                  <span className={styles.weekTag}>
                    {game.podiumEligible
                      ? 'Sunday Afternoon Eligible'
                      : 'Outside Sunday Window'}
                  </span>
                  <FlipTriggerButton
                    flipped={flipped}
                    onToggle={toggle}
                    frontLabel="Pass ↻"
                    backLabel="Front ↺"
                  />
                </div>
                <div style={{ fontSize: 13, color: '#d7d3c8', lineHeight: 1.45 }}>
                  <strong>
                    {game.awayTeam.name ?? game.awayTeam.abbreviation} at{' '}
                    {game.homeTeam.name ?? game.homeTeam.abbreviation}
                  </strong>
                  <div style={{ color: '#9ba3b4', marginTop: 4 }}>
                    {formatKickoff(game.kickoff)}
                  </div>
                </div>
                <div className={styles.bottom}>
                  <span>Week {game.week}</span>
                  <Link
                    className={styles.gameLink}
                    href={`/games/${game.id}${leagueId ? `?league=${leagueId}` : ''}`}
                  >
                    3D Game Center →
                  </Link>
                </div>
              </article>
            )}
          />
        </ScrollReveal>
      ))}
    </div>
  );
}

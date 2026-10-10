'use client';

import { MemberAvatar } from './member-avatar';

import { Crown } from 'lucide-react';
import styles from './league-podium.module.css';

export interface PodiumStanding {
  id: string;
  name: string;
  avatarSrc?: string | null;
  rank: number;
  points: number;
}

/** Existing season projection in its original 2 / 1 / 3 podium placement. */
export function LeaguePodium({
  standings,
  viewerId,
}: {
  standings: readonly PodiumStanding[];
  viewerId: string;
}) {
  const leaders = [2, 1, 3].flatMap((rank) => {
    const standing = standings.find((row) => row.rank === rank);
    return standing ? [standing] : [];
  });
  return leaders.length ? (
    <ol className={styles.stage} aria-label="Season podium leaders">
      {leaders.map((standing) => (
        <li
          key={standing.id}
          className={`${styles.place} ${styles[`place${standing.rank}`]}`}
          data-viewer={standing.id === viewerId ? 'true' : undefined}
        >
          <span className={styles.marker}>
            {standing.rank === 1 && (
              <Crown className={styles.crown} size={28} aria-hidden="true" />
            )}
            <span className={styles.rank}>
              {standing.rank === 1
                ? '1st'
                : standing.rank === 2
                  ? '2nd'
                  : '3rd'}
              <span className={styles.srOnly}> place</span>
            </span>
          </span>
          <svg
            className={styles.geometry}
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
            focusable="false"
          >
            <defs>
              <linearGradient
                id={`overview-podium-front-${standing.rank}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0" stopColor="var(--podium-front-top)" />
                <stop offset="0.3" stopColor="var(--podium-front-mid)" />
                <stop offset="1" stopColor="var(--podium-front-bottom)" />
              </linearGradient>
              <linearGradient
                id={`overview-podium-top-${standing.rank}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0" stopColor="var(--podium-top-highlight)" />
                <stop offset="1" stopColor="var(--podium-top-shadow)" />
              </linearGradient>
              <linearGradient
                id={`overview-podium-reflection-${standing.rank}`}
                x1="0"
                y1="0"
                x2="1"
                y2="1"
              >
                <stop offset="0" stopColor="#ffffff20" />
                <stop offset="0.42" stopColor="#ffffff05" />
                <stop offset="0.72" stopColor="#ffffff00" />
              </linearGradient>
              <linearGradient
                id={`overview-podium-side-${standing.rank}`}
                x1="0"
                y1="0"
                x2="1"
                y2="1"
              >
                <stop offset="0" stopColor="var(--podium-top-shadow)" />
                <stop offset="1" stopColor="var(--podium-front-bottom)" />
              </linearGradient>
            </defs>
            <path
              className={styles.front}
              d="M2 13 H91 V98 H2 Z"
              fill={`url(#overview-podium-front-${standing.rank})`}
            />
            <path
              className={styles.side}
              d="M91 13 L99 6 V90 L91 98 Z"
              fill={`url(#overview-podium-side-${standing.rank})`}
            />
            <path
              className={styles.reflection}
              d="M3 14 H31 L19 97 H3 Z"
              fill={`url(#overview-podium-reflection-${standing.rank})`}
            />
            <path
              className={styles.top}
              d="M2 13 L10 5 H99 L91 13 Z"
              fill={`url(#overview-podium-top-${standing.rank})`}
            />
            <path className={styles.topEdge} d="M2 13 H91 L99 5" />
            <path className={styles.sideEdge} d="M91 13 V98" />
          </svg>
          <span className={styles.identity}>
            <MemberAvatar name={standing.name} src={standing.avatarSrc} className={styles.avatar} />
            <strong title={standing.name}>{standing.name}</strong>
            <span className={styles.points}>
              {standing.points} <abbr title="Podium Points">PP</abbr>
            </span>
            {standing.id === viewerId && (
              <span className={styles.you}>You</span>
            )}
          </span>
        </li>
      ))}
      <li className={styles.base} aria-hidden="true" />
    </ol>
  ) : (
    <p className={styles.empty}>
      Season standings will appear here as league members join.
    </p>
  );
}

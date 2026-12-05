'use client';

import type { MouseEvent } from 'react';
import { m } from 'motion/react';
import { MemberAvatar } from './member-avatar';
import styles from './league-podium.module.css';

export interface PodiumStanding {
  id: string;
  name: string;
  avatarSrc?: string | null;
  rank: number;
  points: number;
  fantasyPoints?: number;
}

const BUST_SRC: Record<1 | 2 | 3, string> = {
  1: '/podium/bust-gold.webp',
  2: '/podium/bust-silver.webp',
  3: '/podium/bust-bronze.webp',
};

const CONFETTI = [
  { left: '6%', top: '16%', delay: '0s', dur: '5.4s', rot: '-22deg' },
  { left: '15%', top: '34%', delay: '1.1s', dur: '6.2s', rot: '18deg' },
  { left: '24%', top: '12%', delay: '0.5s', dur: '5.8s', rot: '-35deg' },
  { left: '34%', top: '26%', delay: '1.8s', dur: '6.5s', rot: '28deg' },
  { left: '66%', top: '24%', delay: '0.3s', dur: '5.9s', rot: '-18deg' },
  { left: '76%', top: '14%', delay: '1.4s', dur: '6.1s', rot: '32deg' },
  { left: '86%', top: '30%', delay: '0.8s', dur: '5.6s', rot: '-26deg' },
  { left: '93%', top: '18%', delay: '2.0s', dur: '6.4s', rot: '15deg' },
];

function LaurelBranch({ flip = false }: { flip?: boolean }) {
  return (
    <svg
      className={`${styles.laurel} ${flip ? styles.laurelRight : ''}`}
      viewBox="0 0 64 96"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={flip ? 'laurel-gold-r' : 'laurel-gold-l'} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fff0ad" />
          <stop offset="48%" stopColor="#e5b84b" />
          <stop offset="100%" stopColor="#8c5e12" />
        </linearGradient>
      </defs>
      <g fill={`url(#${flip ? 'laurel-gold-r' : 'laurel-gold-l'})`}>
        <path
          d="M44 88 C22 72, 14 48, 22 14 C24 14, 25 16, 24 18 C17 48, 25 70, 46 85 Z"
          opacity="0.9"
        />
        <ellipse cx="36" cy="80" rx="9" ry="4.2" transform="rotate(-28 36 80)" />
        <ellipse cx="27" cy="68" rx="9.5" ry="4.2" transform="rotate(-38 27 68)" />
        <ellipse cx="21" cy="54" rx="9.5" ry="4.2" transform="rotate(-52 21 54)" />
        <ellipse cx="19" cy="39" rx="9" ry="4" transform="rotate(-68 19 39)" />
        <ellipse cx="21" cy="25" rx="8.5" ry="3.8" transform="rotate(-80 21 25)" />
        <ellipse cx="26" cy="13" rx="7.5" ry="3.4" transform="rotate(-48 26 13)" />
        <ellipse cx="44" cy="73" rx="8" ry="3.6" transform="rotate(14 44 73)" />
        <ellipse cx="36" cy="60" rx="8.5" ry="3.6" transform="rotate(6 36 60)" />
        <ellipse cx="30" cy="46" rx="8.5" ry="3.6" transform="rotate(-6 30 46)" />
        <ellipse cx="28" cy="32" rx="8" ry="3.4" transform="rotate(-18 28 32)" />
      </g>
    </svg>
  );
}

function NeonCrown() {
  return (
    <svg
      className={styles.neonCrown}
      viewBox="0 0 88 54"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="neon-crown-stroke" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fff7c2" />
          <stop offset="55%" stopColor="#ffd257" />
          <stop offset="100%" stopColor="#d9961a" />
        </linearGradient>
      </defs>
      <path
        d="M12 42 L6 16 L27 29 L44 7 L61 29 L82 16 L76 42 Z"
        fill="rgba(255, 210, 87, 0.14)"
        stroke="url(#neon-crown-stroke)"
        strokeWidth="3.4"
        strokeLinejoin="round"
      />
      <line
        x1="14"
        y1="47"
        x2="74"
        y2="47"
        stroke="#ffe694"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Championship Season Podium Stage (2 / 1 / 3 placement) with metallic player busts,
 * brushed shield-crest cylindrical pedestals, and beveled dual-metric plaques.
 */
export function LeaguePodium({
  standings,
  viewerId,
  subtitle,
}: {
  standings: readonly PodiumStanding[];
  viewerId: string;
  subtitle?: string;
}) {
  const leaders = [2, 1, 3].flatMap((rank) => {
    const standing = standings.find((row) => row.rank === rank);
    return standing ? [standing] : [];
  });

  function handlePointerMove(event: MouseEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    event.currentTarget.style.setProperty('--tilt-y', `${(x * 7).toFixed(2)}deg`);
    event.currentTarget.style.setProperty('--tilt-x', `${(-y * 4.5).toFixed(2)}deg`);
    event.currentTarget.style.setProperty('--sheen-x', `${(50 + x * 28).toFixed(1)}%`);
  }

  function handlePointerLeave(event: MouseEvent<HTMLDivElement>) {
    event.currentTarget.style.setProperty('--tilt-y', '0deg');
    event.currentTarget.style.setProperty('--tilt-x', '0deg');
    event.currentTarget.style.setProperty('--sheen-x', '50%');
  }

  if (!leaders.length) {
    return (
      <p className={styles.empty}>
        Season standings will appear here as league members join.
      </p>
    );
  }

  return (
    <div
      className={styles.arena}
      onMouseMove={handlePointerMove}
      onMouseLeave={handlePointerLeave}
    >
      {/* Stadium volumetric spotlight rays + floating metallic gold confetti */}
      <div className={styles.rays} aria-hidden="true" />
      <div className={styles.centerGlow} aria-hidden="true" />
      <div className={styles.confettiField} aria-hidden="true">
        {CONFETTI.map((flake, index) => (
          <span
            key={index}
            className={styles.confetti}
            style={{
              left: flake.left,
              top: flake.top,
              animationDelay: flake.delay,
              animationDuration: flake.dur,
              transform: `rotate(${flake.rot})`,
            }}
          />
        ))}
      </div>

      {/* Championship Laurel Crest Header */}
      <div className={styles.crestHeader} aria-hidden="true">
        <LaurelBranch />
        <div className={styles.crestCopy}>
          <span className={styles.crestThe}>THE</span>
          <span className={styles.crestTitle}>PODIUM</span>
          <span className={styles.crestSubtitle}>
            {subtitle ?? 'SEASON LEAGUE LEADERS'}
          </span>
        </div>
        <LaurelBranch flip />
      </div>

      {/* 3D Interactive 2 / 1 / 3 Podium Stage */}
      <ol className={styles.stage} aria-label="Season podium leaders">
        {leaders.map((standing) => {
          const rank = (standing.rank === 1 || standing.rank === 2 ? standing.rank : 3) as 1 | 2 | 3;
          const isViewer = standing.id === viewerId;
          const fantasyPts = Number.isFinite(standing.fantasyPoints)
            ? Number(standing.fantasyPoints).toFixed(1)
            : '0.0';
          const entranceDelay = rank === 3 ? 0.04 : rank === 2 ? 0.12 : 0.2;

          return (
            <m.li
              key={standing.id}
              initial={{ opacity: 0, y: 34 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                type: 'spring',
                stiffness: 210,
                damping: 24,
                delay: entranceDelay,
              }}
              className={`${styles.place} ${styles[`place${rank}`]}`}
              data-viewer={isViewer ? 'true' : undefined}
            >
              {/* Heroic Metallic Football Player Bust + #1 Neon Crown */}
              <div className={styles.statueWrap} aria-hidden="true">
                {rank === 1 && <NeonCrown />}
                <span
                  className={styles.bustImg}
                  style={{ backgroundImage: `url(${BUST_SRC[rank]})` }}
                />
              </div>

              {/* Brushed-Metal Cylindrical Shield-Crest Pedestal */}
              <div className={styles.pedestal}>
                <div className={styles.barrel}>
                  <svg
                    className={styles.crestRimSvg}
                    viewBox="0 0 200 44"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                    focusable="false"
                  >
                    <path
                      d="M2 34 Q52 16 100 3 Q148 16 198 34"
                      fill="none"
                      stroke="var(--rim-bright)"
                      strokeWidth="3.2"
                    />
                    <path
                      d="M2 37 Q52 19 100 6 Q148 19 198 37"
                      fill="none"
                      stroke="rgba(0,0,0,0.55)"
                      strokeWidth="1.5"
                    />
                  </svg>

                  <span className={styles.rank}>
                    {rank}
                    <span className={styles.srOnly}>
                      {rank === 1
                        ? 'st place'
                        : rank === 2
                          ? 'nd place'
                          : 'rd place'}
                    </span>
                  </span>
                </div>

                {/* Beveled Obsidian & Metallic Nameplate Plaque */}
                <div className={styles.plaque}>
                  <div className={styles.nameRow}>
                    <MemberAvatar
                      name={standing.name}
                      src={standing.avatarSrc}
                      className={styles.avatar}
                    />
                    <strong className={styles.memberName} title={standing.name}>
                      {standing.name}
                    </strong>
                    {isViewer && <span className={styles.you}>You</span>}
                  </div>

                  <div className={styles.statsStack}>
                    <span className={styles.leaguePts}>
                      {standing.points} <span>League Pts</span>
                    </span>
                    <span className={styles.fantasyPts}>
                      {fantasyPts} <abbr title="Total Fantasy Points">FPTS</abbr>
                    </span>
                  </div>
                </div>

                {rank === 1 && (
                  <div className={styles.championBase} aria-hidden="true" />
                )}
              </div>
            </m.li>
          );
        })}
      </ol>
    </div>
  );
}

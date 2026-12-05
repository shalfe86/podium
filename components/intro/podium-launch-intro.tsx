'use client';

import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { use3DCapability } from '@/components/motion/use-3d-capability';
import { resolveIntroTheme } from '@/lib/config/app-icon';
import styles from './podium-launch-intro.module.css';

const INTRO_STORAGE_KEY = 'podium:launch-intro:v1';

export function triggerPodiumIntroReplay() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('podium:replay-intro'));
  }
}

/** Battle-forged angular gold warrior crown with faceted iron diamond gems (matches rugged main icon). */
function RuggedWarriorCrown() {
  return (
    <svg
      className={styles.crown}
      viewBox="0 0 120 76"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="rwc-gold-main" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fff4b8" />
          <stop offset="32%" stopColor="#eab63e" />
          <stop offset="68%" stopColor="#b97b14" />
          <stop offset="100%" stopColor="#5e3a04" />
        </linearGradient>
        <linearGradient id="rwc-gold-back" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#a97214" />
          <stop offset="100%" stopColor="#3c2303" />
        </linearGradient>
        <linearGradient id="rwc-gold-rim" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#6b4205" />
          <stop offset="28%" stopColor="#f8d26c" />
          <stop offset="52%" stopColor="#fff3b5" />
          <stop offset="78%" stopColor="#c4861c" />
          <stop offset="100%" stopColor="#4f2f03" />
        </linearGradient>
        <linearGradient id="rwc-iron-gem" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#697585" />
          <stop offset="45%" stopColor="#262c35" />
          <stop offset="100%" stopColor="#0a0c10" />
        </linearGradient>
      </defs>

      {/* Recessed rear crown spikes for 3D depth */}
      <path
        d="M28 52 L39 22 L49 42 L60 18 L71 42 L81 22 L92 52 Z"
        fill="url(#rwc-gold-back)"
        stroke="#2b1802"
        strokeWidth="1.4"
        strokeLinejoin="miter"
      />

      {/* Front forged gold angular spikes */}
      <path
        d="M19 56 L8 14 L32 36 L44 19 L50 31 L60 5 L70 31 L76 19 L88 36 L112 14 L101 56 Z"
        fill="url(#rwc-gold-main)"
        stroke="#ffe9a1"
        strokeWidth="1.8"
        strokeLinejoin="miter"
      />

      {/* Battle-worn highlight facets along spikes */}
      <path
        d="M60 5 L60 49 L47 36 Z"
        fill="rgba(255, 249, 210, 0.24)"
      />
      <path
        d="M8 14 L31 53 L19 56 Z"
        fill="rgba(255, 245, 198, 0.2)"
      />
      <path
        d="M112 14 L101 56 L89 53 Z"
        fill="rgba(45, 26, 2, 0.35)"
      />

      {/* Dark faceted obsidian/iron diamond gems */}
      {/* Center diamond */}
      <polygon
        points="60,21 69,36 60,50 51,36"
        fill="url(#rwc-iron-gem)"
        stroke="#ffe18c"
        strokeWidth="1.6"
      />
      <polygon points="60,21 60,50 51,36" fill="rgba(255,255,255,0.22)" />

      {/* Left diamond */}
      <polygon
        points="35,34 41,43 35,51 29,43"
        fill="url(#rwc-iron-gem)"
        stroke="#f3c65d"
        strokeWidth="1.3"
      />
      <polygon points="35,34 35,51 29,43" fill="rgba(255,255,255,0.2)" />

      {/* Right diamond */}
      <polygon
        points="85,34 91,43 85,51 79,43"
        fill="url(#rwc-iron-gem)"
        stroke="#f3c65d"
        strokeWidth="1.3"
      />
      <polygon points="85,34 85,51 79,43" fill="rgba(255,255,255,0.18)" />

      {/* Heavy beveled elliptical base band */}
      <ellipse
        cx="60"
        cy="61"
        rx="41"
        ry="8.5"
        fill="#241502"
        stroke="url(#rwc-gold-rim)"
        strokeWidth="4.2"
      />
      <path
        d="M21 57 Q60 66 99 57"
        fill="none"
        stroke="#fff3b5"
        strokeWidth="1.4"
        opacity="0.85"
      />
    </svg>
  );
}

/** Textured crimson knit Santa hat with shearling trim, pom-pom & forged-gold holly pin (matches rugged Christmas icon). */
function RuggedSantaHat() {
  return (
    <svg
      className={styles.santaHat}
      viewBox="0 0 156 106"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="rsh-crimson" x1="0.1" y1="0" x2="0.9" y2="1">
          <stop offset="0%" stopColor="#d92638" />
          <stop offset="46%" stopColor="#9e0e20" />
          <stop offset="85%" stopColor="#5e0512" />
          <stop offset="100%" stopColor="#3a020a" />
        </linearGradient>
        <linearGradient id="rsh-fur" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="55%" stopColor="#dfe7f0" />
          <stop offset="100%" stopColor="#9aa7b8" />
        </linearGradient>
        <radialGradient id="rsh-pom" cx="38%" cy="34%" r="65%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="62%" stopColor="#d9e2ec" />
          <stop offset="100%" stopColor="#8b99ab" />
        </radialGradient>
        <linearGradient id="rsh-holly" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#fff4b0" />
          <stop offset="48%" stopColor="#e5b138" />
          <stop offset="100%" stopColor="#7a4c08" />
        </linearGradient>
      </defs>

      {/* Slouching deep-crimson knit hat body */}
      <path
        d="M24 68 C28 32, 54 11, 82 12 C108 13, 124 34, 132 62 L117 65 C109 47, 98 38, 88 38 C98 46, 102 58, 103 68 Z"
        fill="url(#rsh-crimson)"
        stroke="#360209"
        strokeWidth="1.6"
      />

      {/* Chunky knit rib texture lines across crimson body */}
      <g stroke="rgba(255, 196, 204, 0.22)" strokeWidth="2.1" fill="none" strokeLinecap="round">
        <path d="M36 62 C41 42, 55 28, 72 24" />
        <path d="M48 62 C53 43, 66 30, 82 27" />
        <path d="M60 63 C65 46, 76 35, 90 33" />
        <path d="M73 63 C77 50, 85 41, 96 40" />
      </g>
      <g stroke="rgba(34, 2, 8, 0.42)" strokeWidth="2" fill="none" strokeLinecap="round">
        <path d="M42 63 C47 43, 61 29, 77 25" />
        <path d="M54 63 C59 44, 71 32, 86 29" />
        <path d="M66 64 C71 48, 80 38, 93 36" />
        <path d="M79 64 C83 52, 89 45, 98 44" />
      </g>

      {/* Subtle frost dusting on top crest */}
      <path
        d="M52 19 C65 12, 82 11, 97 18 C90 19, 76 17, 63 22 Z"
        fill="rgba(255, 255, 255, 0.65)"
      />

      {/* Hanging fluffy white shearling pom-pom */}
      <circle
        cx="132"
        cy="71"
        r="14.5"
        fill="url(#rsh-pom)"
        stroke="#8d9bad"
        strokeWidth="1.2"
      />
      <circle cx="127" cy="65" r="4.5" fill="rgba(255,255,255,0.65)" />

      {/* Thick white shearling fur trim cuff */}
      <path
        d="M14 78 C11 66, 22 57, 36 58 C47 54, 62 54, 74 58 C88 55, 104 58, 112 66 C118 73, 117 85, 108 90 C94 95, 76 92, 62 93 C44 95, 24 93, 16 86 Z"
        fill="url(#rsh-fur)"
        stroke="#8c9aae"
        strokeWidth="1.4"
      />
      <path
        d="M22 65 C44 59, 82 60, 104 68"
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.6"
        strokeLinecap="round"
        opacity="0.85"
      />

      {/* Forged-gold holly leaves & 3 berries pin */}
      <g transform="translate(76 61)">
        {/* Left holly leaf */}
        <path
          d="M13 15 C5 13, 0 7, 1 1 C7 3, 12 6, 15 11 Z"
          fill="url(#rsh-holly)"
          stroke="#472a04"
          strokeWidth="1.1"
        />
        {/* Upper holly leaf */}
        <path
          d="M16 12 C16 4, 21 -1, 27 -2 C26 5, 24 10, 18 14 Z"
          fill="url(#rsh-holly)"
          stroke="#472a04"
          strokeWidth="1.1"
        />
        {/* Right holly leaf */}
        <path
          d="M17 16 C24 14, 30 16, 33 21 C26 23, 20 22, 16 18 Z"
          fill="url(#rsh-holly)"
          stroke="#472a04"
          strokeWidth="1.1"
        />
        {/* Three forged gold berries */}
        <circle cx="15" cy="14" r="2.9" fill="#ffe794" stroke="#593505" strokeWidth="1" />
        <circle cx="19.5" cy="16.5" r="2.7" fill="#e5b138" stroke="#593505" strokeWidth="1" />
        <circle cx="13.5" cy="18.2" r="2.6" fill="#d49a24" stroke="#593505" strokeWidth="1" />
      </g>
    </svg>
  );
}

/** Layered snow drift & jagged icicles draping over the top of each armored pedestal. */
function SnowIcicleCap({ rank }: { rank: 1 | 2 | 3 }) {
  const path =
    rank === 1
      ? 'M0 8 C14 2, 32 1, 52 5 C72 2, 92 2, 112 7 C118 9, 120 14, 118 20 L114 40 L108 18 L101 28 L96 15 L84 22 L76 14 L64 26 L56 14 L44 21 L34 15 L25 34 L18 17 L9 32 L4 18 L0 26 Z'
      : rank === 2
        ? 'M0 10 C16 2, 38 3, 62 7 C84 5, 102 6, 120 11 L120 20 L110 17 L102 32 L95 16 L80 22 L70 15 L56 27 L48 16 L34 36 L26 18 L15 44 L9 20 L2 32 Z'
        : 'M0 10 C20 5, 44 6, 68 8 C90 4, 108 4, 120 10 L120 34 L112 18 L104 42 L97 19 L84 28 L76 16 L60 22 L50 15 L36 26 L28 16 L14 28 L6 18 L0 24 Z';

  return (
    <svg
      className={styles.snowCap}
      viewBox="0 0 120 48"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={`snow-grad-${rank}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="48%" stopColor="#e2edf8" />
          <stop offset="100%" stopColor="#9eb6cf" />
        </linearGradient>
      </defs>
      <path
        d={path}
        fill={`url(#snow-grad-${rank})`}
        stroke="rgba(130, 158, 188, 0.55)"
        strokeWidth="1.2"
      />
    </svg>
  );
}

const PEDESTALS = [
  // Visual left-to-right order is 2 / 1 / 3; slam order is 3 -> 2 -> 1
  { rank: 2 as const, delay: 0.74, impactAt: 0.96, className: 'podium2' },
  { rank: 1 as const, delay: 1.28, impactAt: 1.5, className: 'podium1' },
  { rank: 3 as const, delay: 0.22, impactAt: 0.44, className: 'podium3' },
];

const SPARK_VECTORS = [
  { x: -46, y: -28, rot: -38 },
  { x: -24, y: -42, rot: -18 },
  { x: 26, y: -40, rot: 22 },
  { x: 48, y: -26, rot: 42 },
];

const SNOWFLAKES = [
  { left: '8%', size: 4, delay: 0.1, duration: 5.2, drift: 14, opacity: 0.75 },
  { left: '16%', size: 3, delay: 1.4, duration: 6.1, drift: -12, opacity: 0.55 },
  { left: '24%', size: 5, delay: 0.6, duration: 4.8, drift: 18, opacity: 0.85 },
  { left: '33%', size: 3, delay: 2.1, duration: 5.9, drift: -15, opacity: 0.6 },
  { left: '42%', size: 4, delay: 0.3, duration: 5.4, drift: 10, opacity: 0.7 },
  { left: '53%', size: 5, delay: 1.7, duration: 4.6, drift: -16, opacity: 0.85 },
  { left: '62%', size: 3, delay: 0.9, duration: 6.4, drift: 14, opacity: 0.55 },
  { left: '71%', size: 4, delay: 2.4, duration: 5.1, drift: -10, opacity: 0.75 },
  { left: '80%', size: 5, delay: 0.4, duration: 4.9, drift: 16, opacity: 0.8 },
  { left: '89%', size: 3, delay: 1.2, duration: 5.8, drift: -14, opacity: 0.65 },
  { left: '94%', size: 4, delay: 1.9, duration: 5.3, drift: -18, opacity: 0.7 },
  { left: '12%', size: 3, delay: 2.8, duration: 6.0, drift: 12, opacity: 0.5 },
];

export function PodiumLaunchIntro() {
  const { reducedMotion } = use3DCapability();
  const [visible, setVisible] = useState(false);
  const [runId, setRunId] = useState(0);

  const theme = resolveIntroTheme();
  const isChristmas = theme === 'christmas';

  const dismiss = useCallback(() => {
    try {
      sessionStorage.setItem(INTRO_STORAGE_KEY, '1');
    } catch {
      // Ignore storage errors in private browsing
    }
    delete document.documentElement.dataset.podiumIntro;
    setVisible(false);
  }, []);

  useEffect(() => {
    let raf: number | undefined;
    try {
      const seen = sessionStorage.getItem(INTRO_STORAGE_KEY);
      if (!seen) {
        raf = requestAnimationFrame(() => {
          setVisible(true);
        });
      } else {
        delete document.documentElement.dataset.podiumIntro;
      }
    } catch {
      delete document.documentElement.dataset.podiumIntro;
    }

    const onReplay = () => {
      setRunId((n) => n + 1);
      setVisible(true);
    };
    window.addEventListener('podium:replay-intro', onReplay);
    return () => {
      if (raf !== undefined) cancelAnimationFrame(raf);
      window.removeEventListener('podium:replay-intro', onReplay);
    };
  }, []);

  useEffect(() => {
    if (!visible) return;
    delete document.documentElement.dataset.podiumIntro;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Enter' ||
        event.key === ' ' ||
        event.key === 'Escape'
      ) {
        event.preventDefault();
        dismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, dismiss]);

  return (
    <AnimatePresence>
      {visible && (
        <m.section
          key={`podium-intro-${runId}`}
          className={`${styles.overlay} ${isChristmas ? styles.christmasOverlay : ''}`}
          aria-label="Launching Podium"
          onClick={dismiss}
          initial={{ opacity: 1 }}
          exit={{
            opacity: 0,
            scale: 1.06,
            filter: 'blur(8px)',
            transition: { duration: 0.45, ease: [0.22, 1, 0.36, 1] },
          }}
        >
          {/* Stadium floodlights & chalked gridiron yard lines */}
          <m.div
            className={styles.floodlights}
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0.25, 0.5, 1, 0.85] }}
            transition={{ duration: 1.85, times: [0, 0.25, 0.55, 0.82, 1] }}
          />
          <div className={styles.gridironFloor} aria-hidden="true" />
          <div className={styles.gritOverlay} aria-hidden="true" />

          {/* Falling winter snowfield when Christmas theme is active */}
          {isChristmas && !reducedMotion && (
            <div className={styles.snowfield} aria-hidden="true">
              {SNOWFLAKES.map((flake, index) => (
                <m.span
                  key={index}
                  className={styles.snowflake}
                  style={{
                    left: flake.left,
                    width: flake.size,
                    height: flake.size,
                  }}
                  initial={{ y: -24, x: 0, opacity: 0 }}
                  animate={{
                    y: ['-5vh', '105vh'],
                    x: [0, flake.drift, -flake.drift * 0.6, flake.drift * 0.4],
                    opacity: [0, flake.opacity, flake.opacity, 0],
                  }}
                  transition={{
                    delay: flake.delay,
                    duration: flake.duration,
                    repeat: Infinity,
                    ease: 'linear',
                  }}
                />
              ))}
            </div>
          )}

          <button
            type="button"
            className={styles.skipButton}
            onClick={(event) => {
              event.stopPropagation();
              dismiss();
            }}
          >
            Skip ↗
          </button>

          {/* Heavy trench-impact camera shake on 3 -> 2 -> 1 -> PODIUM slam */}
          <m.div
            className={styles.cameraRig}
            animate={
              reducedMotion
                ? undefined
                : {
                    y: [0, 0, 7, -3, 1, 0, 0, 9, -4, 1, 0, 0, 13, -6, 3, 0, 0, 10, -4, 1, 0],
                  }
            }
            transition={{
              duration: 2.55,
              times: [
                0,
                0.16, 0.18, 0.21, 0.23, 0.26, // Slam #3 (~0.44s)
                0.36, 0.38, 0.41, 0.43, 0.46, // Slam #2 (~0.96s)
                0.57, 0.59, 0.62, 0.65, 0.68, // Slam #1 (~1.50s)
                0.82, 0.85, 0.89, 0.94, 1, // Wordmark Slam (~2.14s)
              ],
              ease: 'easeOut',
            }}
          >
            {/* 3-2-1 Battle-Forged Riveted Armor Podiums */}
            <div className={styles.podiumStage} aria-hidden="true">
              {PEDESTALS.map(({ rank, delay, impactAt, className }) => (
                <div
                  key={rank}
                  className={`${styles.column} ${styles[className]}`}
                >
                  {rank === 1 && (
                    <m.div
                      className={
                        isChristmas ? styles.santaHatWrap : styles.crownWrap
                      }
                      initial={{ opacity: 0, y: -48, scale: 1.38 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{
                        delay: delay + 0.24,
                        type: 'spring',
                        stiffness: 390,
                        damping: 22,
                      }}
                    >
                      {isChristmas ? (
                        <RuggedSantaHat />
                      ) : (
                        <RuggedWarriorCrown />
                      )}
                    </m.div>
                  )}

                  {/* Heavy Forged Battle-Worn Armor Monolith slamming up & locking down */}
                  <m.div
                    className={styles.monolith}
                    initial={{ y: 280, scaleY: 1.22, scaleX: 0.92, opacity: 0 }}
                    animate={{
                      y: [280, -20, 6, 0],
                      scaleY: [1.22, 1.06, 0.92, 1],
                      scaleX: [0.92, 0.97, 1.06, 1],
                      opacity: [0, 1, 1, 1],
                    }}
                    transition={{
                      delay,
                      duration: 0.34,
                      times: [0, 0.5, 0.78, 1],
                      ease: [0.18, 1, 0.3, 1],
                    }}
                  >
                    {isChristmas && <SnowIcicleCap rank={rank} />}

                    {/* Heavy Octagonal Beveled Armor Cap */}
                    <span className={styles.armorCap}>
                      <i className={styles.capBevelTop} />
                      <i className={styles.capNotch} />
                    </span>

                    {/* Recessed Hammered-Metal Frame with 4 Corner Bolts */}
                    <div className={styles.armorBody}>
                      <span className={`${styles.bolt} ${styles.boltTL}`} />
                      <span className={`${styles.bolt} ${styles.boltTR}`} />
                      <span className={`${styles.bolt} ${styles.boltBL}`} />
                      <span className={`${styles.bolt} ${styles.boltBR}`} />

                      <div className={styles.hammeredPanel}>
                        <span className={styles.numeral}>{rank}</span>
                      </div>
                    </div>
                  </m.div>

                  {/* Sharp Horizontal Ground Impact Flash (starts strictly at opacity 0) */}
                  <m.span
                    className={styles.impactStreak}
                    initial={{ scaleX: 0.2, opacity: 0 }}
                    animate={{ scaleX: [0.2, 1.55, 1.9], opacity: [0, 1, 0] }}
                    transition={{
                      delay: impactAt,
                      duration: 0.42,
                      times: [0, 0.22, 1],
                      ease: 'easeOut',
                    }}
                  />

                  {/* Flying Metallic Sparks / Turf Debris on Slam */}
                  {!reducedMotion &&
                    SPARK_VECTORS.map((spark, i) => (
                      <m.span
                        key={i}
                        className={styles.spark}
                        initial={{ x: 0, y: 0, opacity: 0, scale: 0.5 }}
                        animate={{
                          x: [0, spark.x],
                          y: [0, spark.y, spark.y + 18],
                          opacity: [0, 1, 0],
                          scale: [0.6, 1.1, 0.2],
                          rotate: spark.rot,
                        }}
                        transition={{
                          delay: impactAt,
                          duration: 0.52,
                          times: [0, 0.25, 1],
                          ease: 'easeOut',
                        }}
                      />
                    ))}
                </div>
              ))}

              {/* Heavy Steel Yard-Line Goal Bar */}
              <div className={styles.yardBar} />
            </div>

            {/* Heavy Gridiron Wordmark SLAM + Blinding Light Flash Across */}
            <div className={styles.wordmarkStage}>
              <m.div
                className={styles.wordmarkSlam}
                initial={{ opacity: 0, scale: 2.4, y: -28 }}
                animate={{
                  opacity: [0, 1, 1],
                  scale: [2.4, 0.93, 1],
                  y: [-28, 5, 0],
                }}
                transition={{
                  delay: 1.96,
                  duration: 0.34,
                  times: [0, 0.72, 1],
                  ease: [0.16, 1, 0.3, 1],
                }}
              >
                <div className={styles.theRow}>
                  <i />
                  <span className={styles.theLabel}>THE</span>
                  <i />
                </div>

                <div className={styles.wordmarkClip}>
                  <span className={styles.wordmarkText}>
                    PODIUM<span className={styles.dot}>.</span>
                  </span>
                  <m.span
                    className={styles.lightFlashBeam}
                    aria-hidden="true"
                    initial={{ x: '-145%', opacity: 0 }}
                    animate={{
                      x: ['-145%', '195%'],
                      opacity: [0, 1, 1, 0],
                    }}
                    transition={{
                      delay: 2.4,
                      duration: 0.72,
                      times: [0, 0.14, 0.82, 1],
                      ease: [0.22, 1, 0.36, 1],
                    }}
                  />
                </div>
              </m.div>

              <m.div
                className={styles.anamorphicFlash}
                aria-hidden="true"
                initial={{ x: '-120%', opacity: 0, scaleY: 0.5 }}
                animate={{
                  x: ['-120%', '140%'],
                  opacity: [0, 1, 0],
                  scaleY: [0.5, 1.35, 0.4],
                }}
                transition={{
                  delay: 2.42,
                  duration: 0.68,
                  ease: [0.22, 1, 0.36, 1],
                }}
              />

              <m.p
                className={styles.tagline}
                initial={{ opacity: 0, y: 8, letterSpacing: '0.32em' }}
                animate={{ opacity: 1, y: 0, letterSpacing: '0.18em' }}
                transition={{ delay: 2.66, duration: 0.48, ease: 'easeOut' }}
              >
                {isChristmas
                  ? 'HOLIDAY EDITION · OWN SUNDAY'
                  : 'EARN EVERY YARD · OWN SUNDAY'}
              </m.p>

              <m.span
                className={styles.enterPrompt}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: [0, 0.95, 0.55, 0.95], y: 0 }}
                transition={{
                  delay: 2.95,
                  duration: 2.2,
                  repeat: Infinity,
                  repeatType: 'mirror',
                  ease: 'easeInOut',
                }}
              >
                Tap anywhere to enter
              </m.span>
            </div>
          </m.div>
        </m.section>
      )}
    </AnimatePresence>
  );
}

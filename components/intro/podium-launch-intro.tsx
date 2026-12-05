'use client';

import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { use3DCapability } from '@/components/motion/use-3d-capability';
import styles from './podium-launch-intro.module.css';

const INTRO_STORAGE_KEY = 'podium:launch-intro:v1';

export function triggerPodiumIntroReplay() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('podium:replay-intro'));
  }
}

function RuggedCrown() {
  return (
    <svg
      className={styles.crown}
      viewBox="0 0 88 54"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="rugged-crown-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fff3b0" />
          <stop offset="50%" stopColor="#e5a928" />
          <stop offset="100%" stopColor="#7a4c08" />
        </linearGradient>
      </defs>
      <path
        d="M12 42 L5 15 L27 28 L44 6 L61 28 L83 15 L76 42 Z"
        fill="url(#rugged-crown-grad)"
        stroke="#fff6cc"
        strokeWidth="2.2"
        strokeLinejoin="miter"
      />
      <rect x="12" y="45" width="64" height="4.5" fill="#e5b84b" />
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

export function PodiumLaunchIntro() {
  const { reducedMotion } = use3DCapability();
  const [visible, setVisible] = useState(false);
  const [runId, setRunId] = useState(0);

  const dismiss = useCallback(() => {
    try {
      sessionStorage.setItem(INTRO_STORAGE_KEY, '1');
    } catch {
      // Ignore storage errors in private browsing
    }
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
      }
    } catch {
      // Skip auto-open if storage blocked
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
          className={styles.overlay}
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
            {/* 3-2-1 Forged Gridiron Armor Podiums */}
            <div className={styles.podiumStage} aria-hidden="true">
              {PEDESTALS.map(({ rank, delay, impactAt, className }) => (
                <div
                  key={rank}
                  className={`${styles.column} ${styles[className]}`}
                >
                  {rank === 1 && (
                    <m.div
                      className={styles.crownWrap}
                      initial={{ opacity: 0, y: -44, scale: 1.4 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{
                        delay: delay + 0.24,
                        type: 'spring',
                        stiffness: 400,
                        damping: 22,
                      }}
                    >
                      <RuggedCrown />
                    </m.div>
                  )}

                  {/* Heavy Forged Steel-Plate Monolith slamming up & locking down */}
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
                    <span className={styles.armorCap} />
                    <span className={styles.rivetRow}>
                      <i />
                      <i />
                    </span>
                    <span className={styles.numeral}>{rank}</span>
                    <span className={styles.treadLines} />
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
                EARN EVERY YARD · OWN SUNDAY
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

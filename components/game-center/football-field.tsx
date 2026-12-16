'use client';

import { useState } from 'react';
import dynamic from 'next/dynamic';
import type { GameSituation, LiveGameState } from '@/lib/contracts/game-center';
import {
  downDistanceLabel,
  fieldPositionLabel,
  fieldPositionPercent,
} from '@/lib/features/game-center/field-position';
import { use3DCapability } from '@/components/motion/use-3d-capability';
import { WebGLErrorBoundary } from '@/components/motion/webgl-error-boundary';
import styles from './game-center.module.css';

const FootballField3D = dynamic(
  () => import('./football-field-3d').then((mod) => mod.FootballField3D),
  { ssr: false },
);

export function FootballField({
  game,
  situation,
}: {
  game: LiveGameState;
  situation: GameSituation | null;
}) {
  const { canRender3D } = use3DCapability();
  const [prefer3D, setPrefer3D] = useState(true);
  const show3D = canRender3D && prefer3D;
  const active = game.status === 'live';
  const percent = active
    ? fieldPositionPercent(situation?.position ?? null)
    : null;
  const possessing = active
    ? [game.home, game.away].find(
        (team) => team.teamId === situation?.possessionTeamId,
      )
    : undefined;
  const downDistance =
    active && situation
      ? downDistanceLabel(
          situation.down,
          situation.distance,
          situation.goalToGo,
        )
      : null;
  const position =
    percent !== null
      ? fieldPositionLabel(
          situation?.position ?? null,
          game.home.name,
          game.away.name,
        )
      : null;
  const ballX = percent === null ? null : 100 + percent * 10;
  const direction = possessing?.teamId === game.home.teamId ? 1 : -1;
  const unavailable =
    game.status === 'halftime'
      ? 'Halftime · No active field situation'
      : game.status === 'final'
        ? 'Final · Field situation complete'
        : game.status === 'upcoming'
          ? 'Kickoff ahead · Field situation not available yet'
          : 'Field position unavailable';
  return (
    <section
      className={styles.fieldSection}
      aria-labelledby="field-situation-title"
    >
      <div className={styles.fieldHeading}>
        <h2 id="field-situation-title">On the field</h2>
        <div className={styles.fieldHeadingActions}>
          {possessing && (
            <span className={styles.possession}>
              {possessing.abbreviation} ball
            </span>
          )}
          {canRender3D && (
            <button
              type="button"
              className={styles.fieldModeToggle}
              onClick={() => setPrefer3D((v) => !v)}
              aria-pressed={show3D}
            >
              {show3D ? '3D Broadcast' : '2D Schematic'}
            </button>
          )}
        </div>
      </div>
      <div className={styles.fieldFrame}>
        {show3D ? (
          <div className={styles.field3DStage} aria-hidden="true">
            <span className={styles.endZoneBadgeLeft}>
              {game.home.abbreviation}
            </span>
            <span className={styles.endZoneBadgeRight}>
              {game.away.abbreviation}
            </span>
            <WebGLErrorBoundary fallback={null}>
              <FootballField3D
                percent={percent}
                direction={direction}
                distance={situation?.distance ?? null}
                redZone={Boolean(situation?.redZone)}
                active={active}
              />
            </WebGLErrorBoundary>
          </div>
        ) : (
        <svg
          className={styles.field}
          viewBox="0 0 1200 380"
          aria-hidden="true"
          focusable="false"
        >
          <rect
            x="24"
            y="38"
            width="1152"
            height="304"
            rx="8"
            className={styles.fieldEdge}
          />
          <rect
            x="100"
            y="54"
            width="1000"
            height="272"
            className={styles.turf}
          />
          {Array.from({ length: 10 }, (_, index) => (
            <rect
              key={`stripe-${index}`}
              x={100 + index * 100}
              y="54"
              width="50"
              height="272"
              className={styles.turfStripe}
            />
          ))}
          <rect
            x="36"
            y="54"
            width="64"
            height="272"
            className={styles.endZone}
          />
          <rect
            x="1100"
            y="54"
            width="64"
            height="272"
            className={styles.endZone}
          />
          <text
            x="68"
            y="190"
            transform="rotate(-90 68 190)"
            className={styles.endZoneText}
          >
            {game.home.abbreviation}
          </text>
          <text
            x="1132"
            y="190"
            transform="rotate(90 1132 190)"
            className={styles.endZoneText}
          >
            {game.away.abbreviation}
          </text>
          {Array.from({ length: 21 }, (_, index) => (
            <line
              key={`yard-${index}`}
              x1={100 + index * 50}
              x2={100 + index * 50}
              y1="54"
              y2="326"
              className={index % 2 ? styles.minorLine : styles.yardLine}
            />
          ))}
          {Array.from({ length: 99 }, (_, index) => (
            <g key={`hash-${index}`} className={styles.hashMark}>
              <line
                x1={110 + index * 10}
                x2={110 + index * 10}
                y1="136"
                y2="143"
              />
              <line
                x1={110 + index * 10}
                x2={110 + index * 10}
                y1="237"
                y2="244"
              />
            </g>
          ))}
          {Array.from({ length: 9 }, (_, index) => {
            const yard = (index + 1) * 10;
            const label = yard <= 50 ? yard : 100 - yard;
            return (
              <g key={`number-${yard}`} className={styles.yardNumber}>
                <text x={100 + yard * 10} y="100">
                  {label}
                </text>
                <text x={100 + yard * 10} y="296">
                  {label}
                </text>
              </g>
            );
          })}
          <circle cx="600" cy="190" r="33" className={styles.midfieldRing} />
          <text x="600" y="197" className={styles.midfieldText}>
            P
          </text>
          {ballX !== null && (
            <g
              className={styles.ballMarker}
              transform={`translate(${ballX} 190)`}
            >
              <line
                x1="0"
                x2="0"
                y1="-132"
                y2="132"
                className={styles.ballLine}
              />
              <circle r="27" className={styles.ballHalo} />
              <ellipse
                rx="16"
                ry="10"
                transform="rotate(-25)"
                className={styles.ball}
              />
              <path
                d="M-6 3 L6 -3 M-3 -1 L-1 3 M0 -3 L2 1 M3 -4 L5 0"
                className={styles.ballLaces}
              />
              {possessing && (
                <path
                  d={`M${direction * 36} -7 L${direction * 46} 0 L${direction * 36} 7`}
                  className={styles.directionArrow}
                />
              )}
            </g>
          )}
        </svg>
        )}
      </div>
      <div className={styles.situation}>
        <strong>
          {downDistance ??
            (active
              ? 'Situation unavailable'
              : game.status === 'halftime'
                ? 'Halftime'
                : game.status === 'final'
                  ? 'Final'
                  : 'Before kickoff')}
        </strong>
        <span>
          {position
            ? `${possessing ? `${possessing.name} ball at ` : 'Ball at '}${position}`
            : unavailable}
        </span>
      </div>
      <p className={styles.fieldNote}>
        Schematic field · Home goal line left, away goal line right
      </p>
    </section>
  );
}

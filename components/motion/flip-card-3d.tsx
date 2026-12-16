'use client';

import { useState, type MouseEvent, type ReactNode } from 'react';
import { m, useMotionValue, useSpring, useTransform } from 'motion/react';
import styles from './flip-card-3d.module.css';

export type FlipRenderApi = {
  flipped: boolean;
  toggle: () => void;
};

export interface FlipCard3DProps {
  front: ReactNode | ((api: FlipRenderApi) => ReactNode);
  back: ReactNode | ((api: FlipRenderApi) => ReactNode);
  flipped?: boolean;
  defaultFlipped?: boolean;
  onFlipChange?: (flipped: boolean) => void;
  className?: string;
  enableTilt?: boolean;
}

function TiltContainer({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const pointerX = useMotionValue(0);
  const pointerY = useMotionValue(0);
  const tiltX = useSpring(useTransform(pointerY, [-0.5, 0.5], [5, -5]), {
    stiffness: 280,
    damping: 26,
  });
  const tiltY = useSpring(useTransform(pointerX, [-0.5, 0.5], [-6, 6]), {
    stiffness: 280,
    damping: 26,
  });

  function handleMouseMove(event: MouseEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointerX.set((event.clientX - rect.left) / rect.width - 0.5);
    pointerY.set((event.clientY - rect.top) / rect.height - 0.5);
  }

  function handleMouseLeave() {
    pointerX.set(0);
    pointerY.set(0);
  }

  return (
    <div
      className={`${styles.perspective}${className ? ` ${className}` : ''}`}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
    >
      <m.div
        className={styles.tiltStage}
        style={{ rotateX: tiltX, rotateY: tiltY }}
      >
        {children}
      </m.div>
    </div>
  );
}

/**
 * Mobile-first physical 3D card with spring 180° Y-axis flip.
 * Tilt spring hooks and back-face DOM are mounted only when needed so large
 * lists (e.g. 80+ player rows) stay fast on mobile.
 */
export function FlipCard3D({
  front,
  back,
  flipped: controlledFlipped,
  defaultFlipped = false,
  onFlipChange,
  className,
  enableTilt = true,
}: FlipCard3DProps) {
  const [internalFlipped, setInternalFlipped] = useState(defaultFlipped);
  const [hasFlipped, setHasFlipped] = useState(
    Boolean(controlledFlipped ?? defaultFlipped),
  );
  const isFlipped = controlledFlipped ?? internalFlipped;

  const toggle = () => {
    const next = !isFlipped;
    if (next && !hasFlipped) setHasFlipped(true);
    if (controlledFlipped === undefined) setInternalFlipped(next);
    onFlipChange?.(next);
  };

  const api: FlipRenderApi = { flipped: isFlipped, toggle };
  const frontContent = typeof front === 'function' ? front(api) : front;
  const backContent =
    hasFlipped || isFlipped
      ? typeof back === 'function'
        ? back(api)
        : back
      : null;

  const inner = (
    <m.div
      className={styles.flipInner}
      initial={false}
      animate={{ rotateY: isFlipped ? 180 : 0 }}
      transition={{
        type: 'spring',
        stiffness: 230,
        damping: 24,
        mass: 0.85,
      }}
    >
      <div
        className={`${styles.face} ${styles.front}`}
        data-active={!isFlipped ? 'true' : 'false'}
        aria-hidden={isFlipped || undefined}
        inert={isFlipped}
      >
        {frontContent}
      </div>
      {backContent !== null && (
        <div
          className={`${styles.face} ${styles.back}`}
          data-active={isFlipped ? 'true' : 'false'}
          aria-hidden={!isFlipped || undefined}
          inert={!isFlipped}
        >
          {backContent}
        </div>
      )}
    </m.div>
  );

  if (enableTilt) {
    return <TiltContainer className={className}>{inner}</TiltContainer>;
  }

  return (
    <div className={`${styles.perspective}${className ? ` ${className}` : ''}`}>
      {inner}
    </div>
  );
}

export function FlipTriggerButton({
  flipped,
  onToggle,
  frontLabel = 'Flip ↻',
  backLabel = 'Front ↺',
  ariaLabel,
  className,
}: {
  flipped: boolean;
  onToggle: () => void;
  frontLabel?: string;
  backLabel?: string;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={`${styles.flipButton}${className ? ` ${className}` : ''}`}
      aria-label={ariaLabel ?? (flipped ? backLabel : frontLabel)}
      aria-pressed={flipped}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onToggle();
      }}
    >
      {flipped ? backLabel : frontLabel}
    </button>
  );
}

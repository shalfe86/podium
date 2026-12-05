'use client';

import { useRef, type ReactNode } from 'react';
import { m, useScroll, useTransform } from 'motion/react';

/**
 * Scroll-driven 3D depth hero stage: subtly recedes in Z-depth and scale
 * as the user scrolls down on mobile or desktop.
 */
export function ScrollHeroStage({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: ref,
    offset: ['start start', 'end start'],
  });
  const scale = useTransform(scrollYProgress, [0, 1], [1, 0.94]);
  const y = useTransform(scrollYProgress, [0, 1], [0, 22]);
  const opacity = useTransform(scrollYProgress, [0, 0.95], [1, 0.72]);

  return (
    <m.div
      ref={ref}
      className={className}
      style={{
        scale,
        y,
        opacity,
        transformOrigin: 'center top',
        willChange: 'transform, opacity',
      }}
    >
      {children}
    </m.div>
  );
}

/**
 * Viewport-triggered 3D card/section entrance as the user scrolls.
 */
export function ScrollReveal({
  children,
  delay = 0,
  className,
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  return (
    <m.div
      className={className}
      initial={{ opacity: 0, y: 20, scale: 0.985 }}
      whileInView={{ opacity: 1, y: 0, scale: 1 }}
      viewport={{ once: true, amount: 0.12 }}
      transition={{
        type: 'spring',
        stiffness: 260,
        damping: 26,
        delay,
      }}
    >
      {children}
    </m.div>
  );
}

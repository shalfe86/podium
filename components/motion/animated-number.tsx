'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion, useSpring } from 'motion/react';

export interface AnimatedNumberProps {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  locale?: boolean;
  className?: string;
}

function formatNumber(
  value: number,
  decimals: number,
  locale: boolean,
): string {
  if (!Number.isFinite(value)) return '—';
  if (locale) {
    return value.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }
  return value.toFixed(decimals);
}

/**
 * Spring-interpolated numeric readout for live scores, salary cap, and stats.
 * Falls back to immediate updates when prefers-reduced-motion is enabled.
 */
export function AnimatedNumber({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  locale = false,
  className,
}: AnimatedNumberProps) {
  const prefersReduced = useReducedMotion();
  const [display, setDisplay] = useState(() =>
    formatNumber(value, decimals, locale),
  );
  const spring = useSpring(value, {
    stiffness: 170,
    damping: 26,
    mass: 0.8,
  });
  const mounted = useRef(false);

  useEffect(() => {
    if (prefersReduced) {
      spring.jump(value);
      return;
    }
    if (!mounted.current) {
      mounted.current = true;
      spring.jump(value);
      return;
    }
    spring.set(value);
  }, [value, prefersReduced, spring]);

  useEffect(() => {
    if (prefersReduced) return;
    return spring.on('change', (latest) => {
      const rounded =
        decimals === 0 ? Math.round(latest) : Number(latest.toFixed(decimals));
      setDisplay(formatNumber(rounded, decimals, locale));
    });
  }, [decimals, locale, prefersReduced, spring]);

  const rendered = prefersReduced
    ? formatNumber(value, decimals, locale)
    : display;

  return (
    <span className={className}>
      {prefix}
      {rendered}
      {suffix}
    </span>
  );
}

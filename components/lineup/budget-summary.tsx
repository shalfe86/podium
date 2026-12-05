'use client';

import { m } from 'motion/react';
import { ROSTER } from '@/lib/domain/scoring';
import { AnimatedNumber } from '@/components/motion/animated-number';
import styles from './lineup.module.css';

const SALARY_CAP = 50000;

export function BudgetSummary({
  used,
  remaining,
  averageSalary,
  count,
}: {
  used: number;
  remaining: number;
  averageSalary: number;
  count: number;
}) {
  const ratio = Math.min(1, Math.max(0, used / SALARY_CAP));
  const tone =
    remaining < 0
      ? styles.gaugeDanger
      : ratio >= 0.85
        ? styles.gaugeTight
        : styles.gaugeNormal;

  return (
    <section className={styles.budget} aria-label="Lineup budget">
      <p className={styles.budgetCaption}>
        Salary cap <strong>$50,000</strong>
      </p>
      <div className={styles.budgetGaugeTrack} aria-hidden="true">
        <m.div
          className={`${styles.budgetGaugeFill} ${tone}`}
          initial={false}
          animate={{ scaleX: ratio }}
          transition={{ type: 'spring', stiffness: 260, damping: 28 }}
        />
      </div>
      <dl className={styles.budgetValues}>
        <div className={styles.budgetPrimary}>
          <dt>Salary remaining</dt>
          <dd className={remaining < 0 ? styles.overBudget : undefined}>
            <AnimatedNumber value={remaining} prefix="$" locale />
          </dd>
        </div>
        <div>
          <dt>Salary used</dt>
          <dd>
            <AnimatedNumber value={used} prefix="$" locale />
          </dd>
        </div>
        <div>
          <dt>Average / open slot</dt>
          <dd>
            <AnimatedNumber value={averageSalary} prefix="$" locale />
          </dd>
        </div>
        <div>
          <dt>Roster filled</dt>
          <dd>
            {count} <small>/ {ROSTER.length}</small>
          </dd>
        </div>
      </dl>
    </section>
  );
}

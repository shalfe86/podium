import { ROSTER } from '@/lib/domain/scoring';
import styles from './lineup.module.css';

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
  return (
    <section className={styles.budget} aria-label="Lineup budget">
      <p className={styles.budgetCaption}>
        Salary cap <strong>$50,000</strong>
      </p>
      <dl className={styles.budgetValues}>
        <div className={styles.budgetPrimary}>
          <dt>Salary remaining</dt>
          <dd className={remaining < 0 ? styles.overBudget : undefined}>
            ${remaining.toLocaleString()}
          </dd>
        </div>
        <div>
          <dt>Salary used</dt>
          <dd>${used.toLocaleString()}</dd>
        </div>
        <div>
          <dt>Average / open slot</dt>
          <dd>${averageSalary.toLocaleString()}</dd>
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

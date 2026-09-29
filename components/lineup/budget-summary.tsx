import { ROSTER } from '@/lib/domain/scoring';
import styles from './lineup.module.css';

export function BudgetSummary({ remaining, averageSalary, count }: {
  remaining: number;
  averageSalary: number;
  count: number;
}) {
  return (
    <section className={styles.budget} aria-label="Lineup budget">
      <div className={styles.budgetPrimary}>
        <span>Salary left</span>
        <strong className={remaining < 0 ? styles.overBudget : undefined}>
          ${remaining.toLocaleString()}
        </strong>
      </div>
      <div>
        <span>Avg / slot</span>
        <strong>${averageSalary.toLocaleString()}</strong>
      </div>
      <div>
        <span>Roster</span>
        <strong>{count} <small>/ {ROSTER.length}</small></strong>
      </div>
    </section>
  );
}

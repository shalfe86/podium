import type { Position } from '@/lib/domain/types';
import {
  formatStoredFantasyPoints,
  playerGameLogColumns,
  type PlayerGameLogData,
} from '@/lib/domain/player-game-log';
import styles from './player-profile.module.css';

export function PlayerGameLog({
  position,
  data,
  loading,
  error,
  onRetry,
  demo,
}: {
  position: Position;
  data: PlayerGameLogData | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  demo: boolean;
}) {
  if (demo)
    return (
      <p className={styles.empty}>
        Game logs are unavailable in practice mode.
      </p>
    );
  if (loading)
    return (
      <output className={styles.loading} aria-label="Loading game log">
        <span>Loading game log…</span>
        {[0, 1, 2].map((row) => (
          <span key={row} className={styles.skeletonRow} />
        ))}
      </output>
    );
  if (error)
    return (
      <div className={styles.localError} role="alert">
        <span>Game Log could not be loaded. {error}</span>
        <button type="button" onClick={onRetry}>
          Retry
        </button>
      </div>
    );
  if (!data?.rows.length)
    return <p className={styles.empty}>No completed games yet this season.</p>;
  const columns = playerGameLogColumns(position, data.rows);
  return (
    <section
      className={styles.tableScroll}
      aria-label="Completed game log"
      tabIndex={0}
    >
      {/* Retain table semantics when the mobile CSS changes its display. */}
      {/* oxlint-disable-next-line jsx-a11y/no-redundant-roles */}
      <table className={styles.table} role="table">
        <caption className={styles.logCaption}>Completed games</caption>
        <thead>
          <tr>
            <th scope="col">
              <abbr title="Week">WK</abbr>
            </th>
            <th scope="col">
              <abbr title="Fantasy points">FPTS</abbr>
            </th>
            <th scope="col">SALARY</th>
            <th scope="col">MATCHUP</th>
            <th scope="col">RESULT</th>
            {columns.map((column) => (
              <th key={column.key} scope="col">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row) => (
            <tr key={row.gameId}>
              <th scope="row" className={styles.logWeek}>
                <span className={styles.mobileLabel}>Week</span>
                {row.week}
              </th>
              <td className={styles.fpts}>
                <span className={styles.mobileLabel}>FPTS</span>
                {formatStoredFantasyPoints(row.fantasyPoints)}
              </td>
              <td className={styles.logSalary}>
                <span className={styles.mobileLabel}>Salary</span>
                {row.salary === null ? '—' : `$${row.salary.toLocaleString()}`}
              </td>
              <td className={styles.logMatchup}>
                <span className={styles.mobileLabel}>Matchup</span>
                {row.matchup}
              </td>
              <td
                className={`${styles.logResult} ${row.resultTone ? styles[row.resultTone] : ''}`}
              >
                <span className={styles.mobileLabel}>Result</span>
                {row.result ?? '—'}
              </td>
              {columns.map((column) => (
                <td key={column.key} className={styles.logStat}>
                  <span className={styles.mobileLabel}>{column.label}</span>
                  {row.stats[column.key] ?? '—'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

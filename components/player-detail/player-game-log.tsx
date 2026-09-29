import type { Position } from '@/lib/domain/types';
import { formatStoredFantasyPoints, playerGameLogColumns, type PlayerGameLogData } from '@/lib/domain/player-game-log';
import styles from './player-profile.module.css';

export function PlayerGameLog({ position, data, loading, error, onRetry, demo }: {
  position: Position;
  data: PlayerGameLogData | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  demo: boolean;
}) {
  if (demo)
    return <p className={styles.empty}>Game logs are unavailable in practice mode.</p>;
  if (loading)
    return (
      <div className={styles.loading} aria-label="Loading game log" role="status">
        <span>Loading game log…</span>
        {[0, 1, 2].map((row) => <div key={row} className={styles.skeletonRow} />)}
      </div>
    );
  if (error)
    return (
      <div className={styles.localError} role="alert">
        <span>Game Log could not be loaded. {error}</span>
        <button type="button" onClick={onRetry}>Retry</button>
      </div>
    );
  if (!data?.rows.length)
    return <p className={styles.empty}>No completed games yet this season.</p>;
  const columns = playerGameLogColumns(position, data.rows);
  return (
    <div className={styles.tableScroll} role="region" aria-label="Completed game log" tabIndex={0}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">WK</th>
            <th scope="col">FPTS</th>
            <th scope="col">SALARY</th>
            <th scope="col">MATCHUP</th>
            <th scope="col">RESULT</th>
            {columns.map((column) => <th key={column.key} scope="col">{column.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((row) => (
            <tr key={row.gameId}>
              <td>{row.week}</td>
              <td className={styles.fpts}>{formatStoredFantasyPoints(row.fantasyPoints)}</td>
              <td>{row.salary === null ? '—' : `$${row.salary.toLocaleString()}`}</td>
              <td>{row.matchup}</td>
              <td className={row.resultTone ? styles[row.resultTone] : undefined}>
                {row.result ?? '—'}
              </td>
              {columns.map((column) => (
                <td key={column.key}>{row.stats[column.key] ?? '—'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

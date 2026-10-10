'use client';

import { MemberAvatar } from './member-avatar';

import type { ContestResult } from '@/lib/contracts/contest';
import styles from './week-results.module.css';

export interface WeekResultsProps {
  week: number;
  slateId: string;
  viewerId: string;
  members: readonly { userId: string; name: string; avatarSrc?: string | null }[];
  results: readonly ContestResult[];
  loaded: boolean;
  onBack?: () => void;
  onCompare: (userId: string) => void;
}

/** Historical result presentation; finishes, scores and order remain server-owned. */
export function WeekResults({
  week,
  slateId,
  viewerId,
  members,
  results,
  loaded,
  onBack,
  onCompare,
}: WeekResultsProps) {
  const rows = results.filter(
    (row) => row.slateId === slateId && !row.provisional,
  );
  const viewer = rows.find((row) => row.userId === viewerId);
  const avatars = new Map(members.map(member => [member.userId, member.avatarSrc]));
  const names = new Map(members.map((member) => [member.userId, member.name]));
  return (
    <section className={styles.detail} aria-labelledby="week-results-title">
      <div className={styles.heading}>
        <h2 id="week-results-title">Week {week} Results</h2>
        <span className={styles.final}>Final</span>
      </div>
      {onBack && (
        <button className={styles.back} type="button" onClick={onBack}>
          ← Back to weekly history
        </button>
      )}
      {!loaded ? (
        <output className={styles.empty}>Loading Week {week} results…</output>
      ) : (
        <>
          <dl className={styles.summary} aria-label="Your weekly result">
            <div>
              <dt>Your finish</dt>
              <dd>
                {viewer
                  ? `#${viewer.finish}${viewer.tied ? ' · Tie' : ''}`
                  : 'Did not enter'}
              </dd>
            </div>
            <div>
              <dt>Fantasy points</dt>
              <dd>{viewer ? Number(viewer.fantasyScore).toFixed(2) : '—'}</dd>
            </div>
            <div>
              <dt>Podium Points</dt>
              <dd>{viewer?.leaguePoints ?? '—'}</dd>
            </div>
            <div>
              <dt>Participants</dt>
              <dd>{rows.length}</dd>
            </div>
          </dl>
          {rows.length ? (
            <table className={styles.leaderboard}>
              <caption className={styles.srOnly}>
                Week {week} final leaderboard
              </caption>
              <thead>
                <tr>
                  <th scope="col">Rank</th>
                  <th scope="col">Member</th>
                  <th scope="col">FPTS</th>
                  <th scope="col">
                    <abbr title="Podium Points">PP</abbr>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.userId}
                    data-viewer={row.userId === viewerId ? 'true' : undefined}
                  >
                    <td>
                      #{row.finish}
                      {row.tied && <span className={styles.tie}>Tie</span>}
                    </td>
                    <th scope="row">
                      <button
                        type="button"
                        onClick={() => onCompare(row.userId)}
                        aria-label={
                          row.userId === viewerId
                            ? 'View your Week ' + week + ' lineup'
                            : `Compare Week ${week} lineups with ${names.get(row.userId) ?? 'Former member'}`
                        }
                      >
                        <span className={styles.memberIdentity}>
                          <MemberAvatar name={names.get(row.userId) ?? 'Former member'} src={avatars.get(row.userId)} />
                          <span className={styles.memberInfo}>
                            <span className={styles.memberName} title={names.get(row.userId) ?? 'Former member'}>{names.get(row.userId) ?? 'Former member'}</span>
                            <span className={styles.compare}>
                              {row.userId === viewerId ? 'You' : 'Compare ›'}
                            </span>
                          </span>
                        </span>
                      </button>
                    </th>
                    <td>{Number(row.fantasyScore).toFixed(2)}</td>
                    <td className={styles.points}>{row.leaguePoints}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className={styles.empty}>
              No finalized results are available for this week.
            </p>
          )}
        </>
      )}
    </section>
  );
}

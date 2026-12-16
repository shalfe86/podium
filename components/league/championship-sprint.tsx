'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Trophy } from 'lucide-react';
import Link from 'next/link';
import Image from 'next/image';
import type { ChampionshipSprint } from '@/lib/contracts/championship-sprint';
import styles from './championship-sprint.module.css';

type Standing = { name: string; rank: number; points: number };
type Leader = ChampionshipSprint['leaderboard'][number]['players'][number];

function PlayerImage({ player }: { player: Leader }) {
  const [failed, setFailed] = useState(false);
  const team = /^[a-z0-9]{2,4}$/i.test(player.team) ? player.team.toLowerCase() : null;
  const image = player.espnId && /^\d+$/.test(player.espnId)
    ? `https://a.espncdn.com/i/headshots/nfl/players/full/${player.espnId}.png`
    : team ? `https://a.espncdn.com/i/teamlogos/nfl/500/${team}.png` : null;
  return !image || failed
    ? <span className={styles.imageFallback} aria-hidden="true">{player.team}</span>
    : <Image className={styles.playerImage} src={image} alt="" width={36} height={36} loading="lazy" unoptimized
        referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

export function SprintPanel({ sprint, viewer, standingsHref, projectedRank, lineupOnly, showLeaderboard }: {
  sprint: ChampionshipSprint;
  viewer: Standing | undefined;
  standingsHref: string;
  projectedRank: number | null;
  lineupOnly: boolean;
  showLeaderboard: boolean;
}) {
  const { breakdown } = sprint;
  const projected = sprint.status === 'projected';
  const previous = useRef<{ sprint: ChampionshipSprint; rank: number | null } | null>(null);
  const [update, setUpdate] = useState({ id: 0, message: '' });

  useEffect(() => {
    const prior = previous.current;
    previous.current = { sprint, rank: projectedRank };
    if (!prior || !projected || lineupOnly) return;
    const changes: string[] = [];
    for (const { position, players } of sprint.leaderboard) {
      const before = prior.sprint.leaderboard.find(row => row.position === position)?.players ?? [];
      const newLeaders = players.filter(player => player.selected &&
        !before.some(old => old.playerId === player.playerId && old.selected));
      if (newLeaders.length) changes.push(`${newLeaders.map(player => player.name).join(' and ')} lead at ${position}.`);
      if (prior.sprint.breakdown?.positional.includes(position) && !breakdown?.positional.includes(position)) {
        changes.push(`Projected ${position} bonus lost.`);
      }
      if (breakdown?.loneWolf.includes(position) && !prior.sprint.breakdown?.loneWolf.includes(position)) {
        changes.push(`Lone Wolf at ${position}.`);
      } else if (prior.sprint.breakdown?.loneWolf.includes(position) && !breakdown?.loneWolf.includes(position)) {
        changes.push(`Projected ${position} Lone Wolf bonus lost.`);
      }
    }
    if (breakdown?.perfect && !prior.sprint.breakdown?.perfect) changes.push('Projected Perfect Lineup.');
    if (prior.sprint.breakdown?.perfect && !breakdown?.perfect) changes.push('Projected Perfect Lineup bonus lost.');
    if (projectedRank !== null && prior.rank !== null && projectedRank < prior.rank) {
      changes.push(`Up to #${projectedRank} in projected league standings.`);
    }
    if (changes.length) {
      const frame = requestAnimationFrame(() => setUpdate(last => ({ id: last.id + 1, message: changes.join(' ') })));
      return () => cancelAnimationFrame(frame);
    }
  }, [sprint, breakdown, projected, projectedRank, lineupOnly]);

  const bonusCount = (list: string[]) => list.length ? `+${list.length} · ${list.join(', ')}` : '0';
  return (
    <section className={styles.panel} aria-label="Championship Sprint">
      <div className={styles.banner}>
        <Trophy size={20} aria-hidden="true" />
        <div>
          <h2>Final Sprint</h2>
          <p>Week {sprint.week} of 18</p>
        </div>
        <strong className={styles.multiplier}>{sprint.multiplier}× <span>placement</span></strong>
      </div>
      {sprint.status !== 'final' && (
        <p className={styles.note}>Weeks 15–18 · It’s still anyone’s game.</p>
      )}
      <details className={styles.guide}>
        <summary>How scoring works <ChevronDown size={18} aria-hidden="true" /></summary>
        <div>
          <h3>Weekly placement</h3>
          <p>Double your usual placement points in Weeks 15–17 and triple them in Week 18. Only placement points multiply. Player fantasy scores and bonuses stay the same.</p>
          <p className={styles.example}>If your finish normally earns 3 points, you get 6 in Weeks 15–17 or 9 in Week 18.</p>
          <h3>Position leaders · +1 each</h3>
          <p>Start the highest-scoring player at a position to earn 1 standings point. Only starters in valid lineups in your league that week count.</p>
          <ul>
            <li><b>QB</b> Quarterback</li>
            <li><b>RB</b> Running back</li>
            <li><b>WR</b> Wide receiver</li>
            <li><b>TE</b> Tight end</li>
            <li><b>D/ST</b> Defense &amp; special teams</li>
          </ul>
          <p className={styles.example}>Say your QB scores 24 and the other QBs started in your league score 21 and 18. You earn +1, even if an unpicked QB scores 35.</p>
          <p>Everyone who starts the winner or a tied leader earns the point. Multiple slots still earn at most 1 leader point per position. FLEX counts at the player’s listed position.</p>
          <h3>Lone Wolf · +1 each</h3>
          <p>If you’re the only one who started that winning QB, you get another point. If two of you started him, you each get the leader point only. This applies once per position, even with tied leaders.</p>
          <h3>Perfect Lineup · +2</h3>
          <p>Earn all {sprint.positions.length} position leader points in one week for 2 more points. Shared wins count.</p>
          <p className={styles.example}>Up to {sprint.maxBonus} bonus points each week · {sprint.positions.length} leaders + {sprint.positions.length} Lone Wolf + 2 for a Perfect Lineup. You can earn bonuses even with zero placement points.</p>
        </div>
      </details>
      {!lineupOnly && (
        <>
          <div className={styles.summary}>
            <span><strong>+{sprint.maxBonus}</strong> bonus pts available</span>
            {viewer && <Link className={styles.standingsLink} href={standingsHref}><strong>#{viewer.rank} · {viewer.points} pts</strong> in standings</Link>}
            {projectedRank !== null && <span><strong>#{projectedRank}</strong> projected season rank</span>}
          </div>
          <output aria-atomic="true">
            {projected && update.message && <span key={update.id} className={styles.update}>{update.message}</span>}
          </output>
          {breakdown && (
            <div className={styles.body}>
              <h3>{projected ? 'Your projected points' : 'Your final points'}</h3>
              <dl className={styles.breakdown}>
                <div><dt>Placement</dt><dd>{breakdown.placement} × {sprint.multiplier} = {breakdown.multipliedPlacement}</dd></div>
                <div><dt>Position leaders</dt><dd>{bonusCount(breakdown.positional)}</dd></div>
                <div><dt>Lone Wolf</dt><dd>{bonusCount(breakdown.loneWolf)}</dd></div>
                <div><dt>Perfect Lineup</dt><dd>{breakdown.perfect ? `+${breakdown.perfect}` : '0'}</dd></div>
                <div className={styles.total}><dt>Total standings points</dt><dd>{breakdown.total}</dd></div>
              </dl>
            </div>
          )}
          {showLeaderboard && (
            <div className={styles.body}>
              <h3>{sprint.status === 'final' ? 'Final position leaders' : 'Live position leaders'}</h3>
              <ul className={styles.positions}>
                {sprint.leaderboard.map(({ position, players }) => (
                  <li key={position}>
                    <div className={styles.position}>
                      <strong>{position}</strong>
                      {players.length > 1 && <span>Tied</span>}
                    </div>
                    {players.length ? players.map(player => (
                      <div key={player.playerId} className={styles.player}>
                        <PlayerImage player={player} />
                        <div className={styles.identity}>
                          <strong>{player.name}</strong>
                          <span>{player.team}{player.selected ? ' · Your pick' : ''}</span>
                        </div>
                        <strong className={styles.fantasy}>{player.fantasyPoints.toFixed(2)} FP</strong>
                      </div>
                    )) : <p className={styles.empty}>Waiting for eligible starters</p>}
                    {breakdown?.positional.includes(position) && (
                      <p className={styles.bonus}>
                        {projected ? 'Projected ' : ''}+1 position
                        {breakdown.loneWolf.includes(position) && ' · +1 Lone Wolf'}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}

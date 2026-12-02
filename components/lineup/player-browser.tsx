'use client';

import { useMemo, useState, useEffect, useRef } from 'react';
import { Search } from 'lucide-react';
import type { Game, Position, Slot } from '@/lib/domain/types';
import { PlayerCard } from './player-card';
import { resolveAvailability } from '@/lib/domain/availability';
import type { LineupPlayer } from '@/components/player-detail/player-profile-format';
import styles from './player-select.module.css';

const positionSubtitles: Record<Position | 'FLEX', string> = {
  QB: 'Choose your quarterback',
  RB: 'Choose your running back',
  WR: 'Choose your wide receiver',
  TE: 'Choose your tight end',
  DST: 'Choose your defense',
  FLEX: 'RB · WR · TE eligible',
};

export function PlayerBrowser({
  players,
  games,
  season,
  salaryRemaining,
  averageSalary,
  rosterCount,
  rosterSize,
  ids,
  locked,
  isPlayerLocked,
  busy,
  reasonFor,
  onToggle,
  onDetails,
  initialPosition = 'QB',
  onBack,
  excessSalary,
}: {
  players: LineupPlayer[];
  games: Game[];
  season: number;
  salaryRemaining: number;
  averageSalary: number;
  rosterCount: number;
  rosterSize: number;
  ids: string[];
  locked: boolean;
  isPlayerLocked: (player: LineupPlayer) => boolean;
  busy: boolean;
  reasonFor: (player: LineupPlayer) => string;
  onToggle: (player: LineupPlayer) => void;
  onDetails: (player: LineupPlayer) => void;
  initialPosition?: Slot;
  onBack?: () => void;
  excessSalary?: number;
}) {
  const [query, setQuery] = useState('');
  const [team, setTeam] = useState('ALL');
  const [sort, setSort] = useState('salary');
  const position = initialPosition;
  useEffect(() => {
    setTeam('ALL');
  }, [initialPosition]);
  const positionPlayers = useMemo(
    () =>
      players.filter((player) =>
        player.available !== false &&
        !player.availabilityPracticeSquad &&
        !resolveAvailability(player.availabilityStatus, player.availabilityRawStatus).practiceSquad && (
        position === 'FLEX'
          ? player.position === 'RB' ||
            player.position === 'WR' ||
            player.position === 'TE'
          : player.position === position),
      ),
    [players, position],
  );
  const pool = useMemo(
    () =>
      positionPlayers
        .filter(
          (p) =>
            (team === 'ALL' || p.team === team) &&
            p.name.toLowerCase().includes(query.trim().toLowerCase()),
        )
        .sort((a, b) => {
          const fppg = (p: LineupPlayer) =>
            Number.isFinite(p.currentSeasonFppg)
              ? p.currentSeasonFppg ?? null
              : null;
          const oprk = (p: LineupPlayer) =>
            Number.isFinite(p.opponentRank) ? p.opponentRank ?? null : null;
          const compareOptional = (
            left: number | null,
            right: number | null,
            descending: boolean,
          ) => {
            if (left === null && right === null) return 0;
            if (left === null) return 1;
            if (right === null) return -1;
            return descending ? right - left : left - right;
          };
          return (
            (sort === 'salary'
              ? b.salary - a.salary
              : sort === 'salary-asc'
                ? a.salary - b.salary
                : sort === 'fppg'
                  ? compareOptional(fppg(a), fppg(b), true)
                  : sort === 'fppg-asc'
                    ? compareOptional(fppg(a), fppg(b), false)
                    : sort === 'oprk'
                      ? compareOptional(oprk(a), oprk(b), true)
                      : compareOptional(oprk(a), oprk(b), false)) ||
            a.name.localeCompare(b.name)
          );
        }),
    [positionPlayers, team, query, sort],
  );

  const prevTrigger = useRef(`${position}-${ids.join(',')}`);
  
  useEffect(() => {
    const trigger = `${position}-${ids.join(',')}`;
    if (trigger === prevTrigger.current) return;
    prevTrigger.current = trigger;
    
    if (sort !== 'salary' || excessSalary === undefined || !pool.length) return;
    
    const cheapest = pool[pool.length - 1]?.salary ?? 0;
    const maxAffordable = excessSalary + cheapest;
    
    if (pool[0].salary <= maxAffordable) return;
    
    const targetIndex = pool.findIndex(p => p.salary <= maxAffordable);
    if (targetIndex === -1) return;
    
    const targetPlayer = pool[targetIndex];
    const desktopEl = document.getElementById(`player-row-desktop-${targetPlayer.id}`);
    const mobileEl = document.getElementById(`player-row-mobile-${targetPlayer.id}`);
    
    if (desktopEl && window.getComputedStyle(desktopEl).display !== 'none') {
      desktopEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (mobileEl && window.getComputedStyle(mobileEl).display !== 'none') {
      mobileEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [position, ids, pool, sort, excessSalary]);

  return (
    <section className={styles.browser} aria-label="Player pool">
      <header className={styles.header}>
        <div>
          <span className={styles.eyebrow}>{season} season</span>
          <h2>Select {position}</h2>
          <p>{positionSubtitles[position]}</p>
        </div>
        {onBack && (
          <button className={styles.back} type="button" onClick={onBack}>
            Back to lineup
          </button>
        )}
      </header>

      <div
        className={styles.utility}
        aria-label="Selection context and lineup budget"
      >
        <fieldset
          className={styles.positionContext}
          aria-label="Active player pool"
        >
          <strong>{position}</strong>
          <span>{position === 'FLEX' ? 'RB · WR · TE' : 'Player pool'}</span>
        </fieldset>
        <dl className={styles.budget}>
          <div>
            <dt>Salary left</dt>
            <dd className={salaryRemaining < 0 ? styles.overBudget : undefined}>
              ${salaryRemaining.toLocaleString()}
            </dd>
          </div>
          <div>
            <dt aria-label="Average salary per open slot">Avg / slot</dt>
            <dd>${averageSalary.toLocaleString()}</dd>
          </div>
          <div>
            <dt aria-label="Roster filled">Filled</dt>
            <dd>{rosterCount} <small>/ {rosterSize}</small></dd>
          </div>
        </dl>
      </div>

      <div className={styles.filters}>
        <label className={styles.search}>
          <span className="sr-only">Search players</span>
          <Search size={18} aria-hidden="true" />
          <input
            className={styles.control}
            type="search"
            placeholder="Find a player..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label>
          Team
          <select
            className={styles.control}
            value={team}
            onChange={(e) => setTeam(e.target.value)}
          >
            <option value="ALL">All teams</option>
            {[...new Set(positionPlayers.map((p) => p.team))].sort().map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          Sort by
          <select
            className={styles.control}
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="salary">Salary: high to low</option>
            <option value="salary-asc">Salary: low to high</option>
            <option value="fppg">FPPG: high to low</option>
            <option value="fppg-asc">FPPG: low to high</option>
            <option value="oprk">OPRK: high to low</option>
            <option value="oprk-asc">OPRK: low to high</option>
          </select>
        </label>
      </div>
      <p className={styles.resultCount} aria-live="polite">
        {pool.length} {pool.length === 1 ? 'player' : 'players'} shown
      </p>
      {!pool.length && (
        <div className={styles.empty}>
          <strong>No players found.</strong>
          <p>Try another name or clear your filters.</p>
          <button
            type="button"
            className={styles.back}
            onClick={() => {
              setQuery('');
              setTeam('ALL');
            }}
          >
            Clear filters
          </button>
        </div>
      )}
      <div className={styles.list}>
        {pool.map((p) => (
          <PlayerCard
            key={p.id}
            id={`player-row-mobile-${p.id}`}
            player={p}
            game={games.find((g) => g.id === p.gameId)}
            selected={ids.includes(p.id)}
            playerLocked={isPlayerLocked(p)}
            reason={reasonFor(p)}
            locked={locked}
            busy={busy}
            onToggle={() => onToggle(p)}
            onDetails={() => onDetails(p)}
          />
        ))}
      </div>
    </section>
  );
}

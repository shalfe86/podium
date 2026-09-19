'use client';

import { useMemo, useState, useEffect, useRef } from 'react';
import { Search } from 'lucide-react';
import type { Game, Position, Slot } from '@/lib/domain/types';
import { PlayerCard } from './player-card';
import type { LineupPlayer } from './player-detail-drawer';

const positions: Position[] = ['QB', 'RB', 'WR', 'TE', 'DST'];
const positionSubtitles: Record<Position, string> = {
  QB: 'Choose your quarterback',
  RB: 'Choose your running back',
  WR: 'Choose your wide receiver',
  TE: 'Choose your tight end',
  DST: 'Choose your defense',
};

export function PlayerBrowser({
  players,
  games,
  season,
  salaryRemaining,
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
  const [position, setPosition] = useState<Position>(
    initialPosition === 'FLEX' ? 'RB' : initialPosition,
  );
  const [team, setTeam] = useState('ALL');
  const [sort, setSort] = useState('salary');
  useEffect(() => {
    setPosition(initialPosition === 'FLEX' ? 'RB' : initialPosition);
  }, [initialPosition]);
  const positionPlayers = useMemo(
    () => players.filter((player) => player.position === position),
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
          const projection = (p: LineupPlayer) =>
            Number.isFinite(p.average) ? p.average : -Infinity;
          return (
            (sort === 'salary'
              ? b.salary - a.salary
              : sort === 'salary-asc'
                ? a.salary - b.salary
                : projection(b) - projection(a)) || a.name.localeCompare(b.name)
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
    <section className="player-browser player-select" aria-label="Player pool">
      <header className="player-select-hero">
        <div>
          <span>{season} season</span>
          <h2>Select Players</h2>
          <p>{positionSubtitles[position]}</p>
        </div>
        {onBack && (
          <button className="btn player-select-back" type="button" onClick={onBack}>
            Back to lineup
          </button>
        )}
      </header>

      <div className="player-select-summary" aria-label="Lineup summary">
        <div>
          <span>Salary Remaining</span>
          <strong>${salaryRemaining.toLocaleString()}</strong>
        </div>
        <div>
          <span>Roster</span>
          <strong>{rosterCount} <small>/ {rosterSize}</small></strong>
        </div>
        <div>
          <span>{position} in Pool</span>
          <strong>{positionPlayers.length}</strong>
        </div>
      </div>

      <div className="lineup-filters">
        <label className="filter-input">
          <span className="sr-only">Search players</span>
          <Search size={18} aria-hidden="true" />
          <input
            className="input"
            type="search"
            placeholder="Find a player..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label>
          Team
          <select
            className="input"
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
        <label className="sort-filter">
          Sort by
          <select
            className="input"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="salary">Salary: high to low</option>
            <option value="salary-asc">Salary: low to high</option>
            <option value="projection">Projection: high to low</option>
          </select>
        </label>
      </div>

      <nav className="player-position-tabs" aria-label="Player positions">
        {positions.map((item) => (
          <button
            type="button"
            key={item}
            className={position === item ? 'active' : undefined}
            aria-pressed={position === item}
            onClick={() => {
              setPosition(item);
              setTeam('ALL');
            }}
          >
            {item}
          </button>
        ))}
      </nav>

      <output className="pool-count">
        {pool.length} players
        {query || team !== 'ALL'
          ? ' match your filters'
          : ` in the pool`}
      </output>
      {!pool.length && (
        <div className="dashboard-empty">
          <strong>No players found.</strong>
          <p>Try another name or clear your filters.</p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setQuery('');
              setTeam('ALL');
            }}
          >
            Clear filters
          </button>
        </div>
      )}
      <div className="player-select-list mobile-player-list">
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

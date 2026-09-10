'use client';

import { useMemo, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import type { Game } from '@/lib/domain/types';
import { fits } from '@/lib/domain/scoring';
import { PlayerCard } from './player-card';
import {
  expectedPoints,
  kickoffLabel,
  type LineupPlayer,
} from './player-detail-drawer';

export function PlayerBrowser({
  players,
  games,
  ids,
  locked,
  busy,
  reasonFor,
  onToggle,
  onDetails,
}: {
  players: LineupPlayer[];
  games: Game[];
  ids: string[];
  locked: boolean;
  busy: boolean;
  reasonFor: (player: LineupPlayer) => string;
  onToggle: (player: LineupPlayer) => void;
  onDetails: (player: LineupPlayer) => void;
}) {
  const [query, setQuery] = useState('');
  const [position, setPosition] = useState('ALL');
  const [team, setTeam] = useState('ALL');
  const [sort, setSort] = useState('salary');
  const pool = useMemo(
    () =>
      players
        .filter(
          (p) =>
            (position === 'ALL' ||
              fits(
                position as LineupPlayer['position'] | 'FLEX',
                p.position,
              )) &&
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
    [players, position, team, query, sort],
  );
  return (
    <section className="panel player-browser" aria-label="Player pool">
      <div className="panel-heading">
        <div>
          <h2>Find your next starter.</h2>
          <p>Weekly salary · Expected fantasy points</p>
        </div>
      </div>
      <div className="lineup-filters">
        <label className="filter-input">
          <span className="sr-only">Search players</span>
          <Search size={18} aria-hidden="true" />
          <input
            className="input"
            type="search"
            placeholder="Find a player…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label>
          Position
          <select
            className="input"
            value={position}
            onChange={(e) => setPosition(e.target.value)}
          >
            {['ALL', 'QB', 'RB', 'WR', 'TE', 'FLEX', 'DST'].map((p) => (
              <option key={p} value={p}>
                {p === 'ALL' ? 'All positions' : p}
              </option>
            ))}
          </select>
        </label>
        <label>
          Team
          <select
            className="input"
            value={team}
            onChange={(e) => setTeam(e.target.value)}
          >
            <option value="ALL">All teams</option>
            {[...new Set(players.map((p) => p.team))].sort().map((t) => (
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
            <option value="projection">Expected FP: high to low</option>
          </select>
        </label>
      </div>
      <output className="pool-count">
        {pool.length} players
        {query || position !== 'ALL' || team !== 'ALL'
          ? ' match your filters'
          : ' in the pool'}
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
              setPosition('ALL');
              setTeam('ALL');
            }}
          >
            Clear filters
          </button>
        </div>
      )}
      <div className="mobile-player-list">
        {pool.map((p) => (
          <PlayerCard
            key={p.id}
            player={p}
            game={games.find((g) => g.id === p.gameId)}
            selected={ids.includes(p.id)}
            reason={reasonFor(p)}
            locked={locked}
            busy={busy}
            onToggle={() => onToggle(p)}
            onDetails={() => onDetails(p)}
          />
        ))}
      </div>
      {!!pool.length && (
        <div className="desktop-player-table">
          <table className="standings-table">
            <caption className="sr-only">
              Available players, weekly salary, expected fantasy points, and
              lineup selection
            </caption>
            <thead>
              <tr>
                <th scope="col">PLAYER / MATCHUP</th>
                <th scope="col">SALARY</th>
                <th scope="col">EXPECTED FP</th>
                <th scope="col">LINEUP</th>
              </tr>
            </thead>
            <tbody>
              {pool.map((p) => {
                const selected = ids.includes(p.id);
                const reason = reasonFor(p);
                return (
                  <tr
                    key={p.id}
                    className={selected ? 'is-selected' : undefined}
                  >
                    <td>
                      <button
                        className="player-detail-button"
                        type="button"
                        onClick={() => onDetails(p)}
                        aria-label={`Details for ${p.name}`}
                      >
                        <strong>{p.name}</strong>
                        <span>
                          {p.position} · {p.team} vs {p.opponent}
                        </span>
                        <span>
                          {kickoffLabel(games.find((g) => g.id === p.gameId))} ·{' '}
                          {p.available === false
                            ? 'Unavailable'
                            : p.status.replaceAll('_', ' ')}
                        </span>
                      </button>
                    </td>
                    <td>${p.salary.toLocaleString()}</td>
                    <td>{expectedPoints(p)}</td>
                    <td>
                      <button
                        type="button"
                        className="player-toggle"
                        onClick={() => onToggle(p)}
                        aria-pressed={selected}
                        disabled={locked || busy || (!selected && !!reason)}
                        aria-label={`${selected ? 'Remove' : 'Add'} ${p.name}${!selected && reason ? `: ${reason}` : ''}`}
                      >
                        {selected ? (
                          <X size={18} aria-hidden="true" />
                        ) : (
                          <Plus size={18} aria-hidden="true" />
                        )}
                      </button>
                      {reason && !selected && (
                        <small className="pool-reason">{reason}</small>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

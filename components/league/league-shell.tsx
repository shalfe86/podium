'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  MobileNav,
  NavigationDestination,
  type NavigationItem,
} from '@/components/mobile/mobile-nav';

export function LeagueShell({
  name,
  active,
  items,
  connection,
  pageClassName,
  children,
}: {
  name: string;
  active: string;
  items: NavigationItem[];
  connection: string;
  pageClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className="shell connected-shell">
      <aside className="rail connected-rail">
        <Link
          className="brand"
          href="/leagues"
          aria-label="Podium — your leagues"
        >
          <span className="brand-mark">
            <i />
            <i />
            <i />
          </span>
          <span className="brand-text">
            podium<span className="gold">.</span>
          </span>
        </Link>
        <p className="rail-league-name">{name}</p>
        <nav className="nav" aria-label="League navigation">
          {items.map((item) => (
            <NavigationDestination
              key={item.id}
              item={item}
              active={item.id === active}
            />
          ))}
        </nav>
      </aside>
      <div className="content">
        <header className="topbar">
          <Link
            className="brand mobile-brand"
            href="/leagues"
            aria-label="Podium — your leagues"
          >
            podium<span className="gold">.</span>
          </Link>
          <div className="desktop-crumb">
            Your league / <strong>{name}</strong>
          </div>
          <output className="connection-status">{connection}</output>
        </header>
        <main
          className={`page connected-page${pageClassName ? ` ${pageClassName}` : ''}`}
          id="league-content"
        >
          {children}
        </main>
      </div>
      <MobileNav
        active={active}
        items={items}
        title={name}
        description="Your league, account, and weekly history."
      />
    </div>
  );
}

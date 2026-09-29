'use client';

import { useRef } from 'react';
import styles from './player-profile.module.css';

export type PlayerDetailTab = 'overview' | 'log';

export function PlayerDetailTabs({ selected, onSelect }: {
  selected: PlayerDetailTab;
  onSelect: (tab: PlayerDetailTab) => void;
}) {
  const overview = useRef<HTMLButtonElement>(null);
  const log = useRef<HTMLButtonElement>(null);
  const tabs: { id: PlayerDetailTab; label: string; ref: typeof overview }[] = [
    { id: 'overview', label: 'Overview', ref: overview },
    { id: 'log', label: 'Game Log', ref: log },
  ];
  return (
    <div className={styles.tabs} role="tablist" aria-label="Player profile">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          ref={tab.ref}
          type="button"
          id={`profile-tab-${tab.id}`}
          role="tab"
          aria-selected={selected === tab.id}
          aria-controls={`profile-panel-${tab.id}`}
          tabIndex={selected === tab.id ? 0 : -1}
          className={selected === tab.id ? styles.activeTab : styles.tab}
          onClick={() => onSelect(tab.id)}
          onKeyDown={(event) => {
            const next = event.key === 'ArrowRight'
              ? tabs[selected === 'overview' ? 1 : 0]
              : event.key === 'ArrowLeft'
                ? tabs[selected === 'overview' ? 1 : 0]
                : event.key === 'Home' ? tabs[0]
                  : event.key === 'End' ? tabs[1] : null;
            if (next) {
              event.preventDefault();
              onSelect(next.id);
              next.ref.current?.focus();
            }
          }}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

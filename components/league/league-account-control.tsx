'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { X } from 'lucide-react';
import { browserClient } from '@/lib/supabase/browser';
import { loadProfileAvatar } from '@/lib/features/profile/profile-settings';
import { createLeagueAccountNavigation } from '@/lib/features/leagues/league-navigation';
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetTitle,
  SheetDescription,
  SheetClose,
} from '@/components/ui/sheet';
import { LeagueNavigationDestination } from './league-navigation';
import styles from './league-shell.module.css';

export interface LeagueAccount {
  userId: string;
  name: string;
  avatarPath: string | null;
  avatarSrc?: string | null;
}

export function LeagueAccountControl({
  leagueId,
  account,
  busy,
  onSignOut,
}: {
  leagueId: string;
  account?: LeagueAccount;
  busy?: boolean;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [photo, setPhoto] = useState({ scope: '', url: '' });
  const userId = account?.userId ?? '';
  const path = account?.avatarPath ?? '';
  const scope = `${userId}:${path}`;
  useEffect(() => {
    if (account?.avatarSrc !== undefined) return;
    if (!userId || !path.startsWith(`${userId}/`)) return;
    let active = true;
    Promise.resolve()
      .then(() => loadProfileAvatar(browserClient(), userId, path))
      .then((url) => {
        if (active) setPhoto({ scope, url });
      })
      .catch(() => {
        if (active) setPhoto({ scope, url: '' });
      });
    return () => {
      active = false;
    };
  }, [userId, path, scope, account?.avatarSrc]);
  const resolved = account?.avatarSrc !== undefined ? account.avatarSrc ?? '' : photo.scope === scope ? photo.url : '';
  const [failedUrl, setFailedUrl] = useState('');
  const url = resolved === failedUrl ? '' : resolved;
  const initials =
    account?.name
      .trim()
      .split(/\s+/)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'P';
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        className={styles.accountTrigger}
        aria-label={
          account
            ? `Open account menu for ${account.name}`
            : 'Open account menu'
        }
      >
        {url ? (
          <Image
            unoptimized
            src={url}
            width={36}
            height={36}
            alt=""
            onError={() => setFailedUrl(url)}
          />
        ) : (
          <span aria-hidden="true">{initials}</span>
        )}
      </SheetTrigger>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className={`${styles.moreSheet} ${styles.accountSheet}`}
      >
        <div className={styles.sheetHeading}>
          <div>
            <SheetTitle className={styles.sheetTitle}>Your account</SheetTitle>
            <SheetDescription className={styles.sheetDescription}>
              {account?.name || 'Profile and account options'}
            </SheetDescription>
          </div>
          <SheetClose
            className={styles.sheetClose}
            aria-label="Close account menu"
          >
            <X size={20} aria-hidden="true" />
          </SheetClose>
        </div>
        <nav className={styles.moreDestinations} aria-label="Account options">
          {createLeagueAccountNavigation(leagueId).map((item) => (
            <LeagueNavigationDestination
              key={item.id}
              item={item}
              active="overview"
              busy={busy}
              onSignOut={onSignOut}
              onNavigate={() => setOpen(false)}
            />
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  );
}

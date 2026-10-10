'use client';

import { useState } from 'react';
import Image from 'next/image';
import styles from './member-avatar.module.css';

/** Adjacent member text supplies the accessible name. No row-level fetching. */
export function MemberAvatar({
  name,
  src,
  className = '',
}: {
  name: string;
  src?: string | null;
  className?: string;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const initials =
    name
      .trim()
      .split(/\s+/)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || '?';
  return (
    <span className={`${styles.avatar} ${className}`} aria-hidden="true">
      {src && src !== failedUrl ? (
        <Image
          unoptimized
          src={src}
          width={32}
          height={32}
          alt=""
          onError={() => setFailedUrl(src)}
        />
      ) : (
        initials
      )}
    </span>
  );
}

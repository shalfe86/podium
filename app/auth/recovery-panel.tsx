import Link from 'next/link';
import type { ReactNode } from 'react';

export function RecoveryPanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="page">
      <Link href="/" className="brand">
        <span className="brand-mark"><i /><i /><i /></span>
        podium.
      </Link>
      <div className="auth-page panel">
        <div className="panel-heading">
          <h1 style={{ fontSize: 30 }}>{title}</h1>
        </div>
        {children}
      </div>
    </main>
  );
}

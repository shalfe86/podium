import type { ReactNode } from 'react';
import styles from './page-header.module.css';

export type PageHeaderProps = {
  title: string;
  eyebrow?: ReactNode;
  subtitle?: ReactNode;
  status?: ReactNode;
  actions?: ReactNode;
};

export function PageHeader({
  title,
  eyebrow,
  subtitle,
  status,
  actions,
}: PageHeaderProps) {
  return (
    <header className={styles.header}>
      <div className={styles.identity}>
        {eyebrow != null && <div className={styles.eyebrow}>{eyebrow}</div>}
        <div className={styles.titleRow}>
          <h1 className={styles.title}>{title}</h1>
          {status != null && <div className={styles.status}>{status}</div>}
        </div>
        {subtitle != null && <p className={styles.subtitle}>{subtitle}</p>}
      </div>
      {actions != null && <div className={styles.actions}>{actions}</div>}
    </header>
  );
}

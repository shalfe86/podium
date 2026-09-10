'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Ellipsis, type LucideIcon } from 'lucide-react';
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';

export type NavigationItem = {
  id: string;
  label: string;
  icon: LucideIcon;
  href?: string;
  onSelect?: () => void;
  disabled?: boolean;
};

export function NavigationDestination({
  item,
  active,
  onNavigate,
}: {
  item: NavigationItem;
  active: boolean;
  onNavigate?: () => void;
}) {
  const content = (
    <>
      <item.icon size={20} aria-hidden="true" />
      <span>{item.label}</span>
    </>
  );
  const onClick = () => {
    item.onSelect?.();
    onNavigate?.();
  };
  return item.href ? (
    <Link
      href={item.href}
      onClick={onClick}
      className={active ? 'active' : undefined}
      aria-current={active ? 'page' : undefined}
      aria-label={item.label}
    >
      {content}
    </Link>
  ) : (
    <button
      type="button"
      onClick={onClick}
      disabled={item.disabled}
      className={active ? 'active' : undefined}
      aria-current={active ? 'page' : undefined}
      aria-label={item.label}
    >
      {content}
    </button>
  );
}

export function MobileNav({
  active,
  items,
  title,
  description,
}: {
  active: string;
  items: NavigationItem[];
  title: string;
  description: string;
}) {
  const [open, setOpen] = useState(false);
  const primary = items.slice(0, 3);
  const secondary = items.slice(3);
  const moreActive = secondary.some((item) => item.id === active);
  return (
    <nav className="mobile-nav" aria-label="Mobile league navigation">
      {primary.map((item) => (
        <NavigationDestination
          key={item.id}
          item={item}
          active={active === item.id}
        />
      ))}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger
          className={moreActive ? 'active' : undefined}
          aria-label="More league options"
          aria-current={moreActive ? 'page' : undefined}
        >
          <Ellipsis size={22} aria-hidden="true" />
          <span>More</span>
        </SheetTrigger>
        <SheetContent side="bottom" className="podium-sheet more-sheet">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
          <nav className="more-destinations" aria-label="More league options">
            {secondary.map((item) => (
              <NavigationDestination
                key={item.id}
                item={item}
                active={active === item.id}
                onNavigate={() => setOpen(false)}
              />
            ))}
          </nav>
        </SheetContent>
      </Sheet>
    </nav>
  );
}

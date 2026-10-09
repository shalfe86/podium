'use client';

/** Query-only league destinations already share a mounted, authorized resource owner. */
export function navigateLeagueQuery(href: string): boolean {
  const target = new URL(href, window.location.href);
  if (target.origin !== window.location.origin ||
      target.pathname !== window.location.pathname ||
      !target.pathname.startsWith('/leagues/') ||
      !['overview', 'lineup', 'live', 'history', 'standings', 'members'].includes(target.searchParams.get('view') ?? ''))
    return false;
  window.history.pushState(null, '', `${target.pathname}${target.search}${target.hash}`);
  if (target.hash) document.getElementById(target.hash.slice(1))?.scrollIntoView();
  return true;
}

export function handleLeagueQueryClick(
  event: Pick<MouseEvent, 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'defaultPrevented' | 'preventDefault'>,
  href: string,
) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  if (navigateLeagueQuery(href)) event.preventDefault();
}

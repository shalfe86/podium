import { ConnectedLeague, type LeagueTab } from '@/components/connected-league';

const tabs = new Set<LeagueTab>([
  'live',
  'lineup',
  'standings',
  'history',
  'members',
]);

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const { id } = await params;
  const { view } = await searchParams;
  const initialTab = tabs.has(view as LeagueTab) ? (view as LeagueTab) : 'live';
  return <ConnectedLeague leagueId={id} initialTab={initialTab} />;
}

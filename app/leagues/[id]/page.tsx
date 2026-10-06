import { ConnectedLeague } from '@/components/connected-league';
import { resolveLeagueView } from '@/lib/features/leagues/league-navigation';

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const { id } = await params;
  const { view } = await searchParams;
  const initialTab = resolveLeagueView(view);
  return <ConnectedLeague leagueId={id} initialTab={initialTab} />;
}

import { ConnectedLeague } from '@/components/connected-league';
import { resolveLeagueView } from '@/lib/features/leagues/league-navigation';

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    view?: string;
    mode?: string;
    slate?: string;
    standings?: string;
  }>;
}) {
  const { id } = await params;
  const { view, mode, slate, standings } = await searchParams;
  const initialTab = resolveLeagueView(view);
  return (
    <ConnectedLeague
      leagueId={id}
      initialTab={initialTab}
      initialGameDayMode={mode === 'finished' ? 'finished' : 'current'}
      initialSlateId={slate}
      initiallyExpandedStandings={standings === 'all'}
    />
  );
}

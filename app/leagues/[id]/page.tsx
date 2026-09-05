import { ConnectedLeague } from '@/components/connected-league';
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ConnectedLeague leagueId={id} />;
}

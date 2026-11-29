import { notFound, redirect } from 'next/navigation';
import { GameCenterClient } from '@/components/game-center/game-center-client';
import { headers } from 'next/headers';
import { requestGameCenterContext } from '@/lib/server/game-center-cloudflare';
import {
  gameCenterReturnHref,
  isCanonicalId,
} from '@/lib/features/game-center/game-center-navigation';

export const dynamic = 'force-dynamic';

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ scheduleGameId: string }>;
  searchParams: Promise<{
    player?: string;
    league?: string;
    mode?: string;
    slate?: string;
    view?: string;
  }>;
}) {
  const { scheduleGameId: requestedId } = await params;
  const scheduleGameId = requestedId.toLowerCase();
  if (!isCanonicalId(scheduleGameId)) notFound();
  const cookie = (await headers()).get('cookie');
  const context = await requestGameCenterContext(scheduleGameId, cookie).catch(() => null);
  if (context?.status === 401) redirect('/auth');
  if (context?.status === 404) notFound();
  const query = await searchParams;
  return (
    <GameCenterClient
      scheduleGameId={scheduleGameId}
      playerId={isCanonicalId(query.player) ? query.player : null}
      returnHref={gameCenterReturnHref(
        query.league,
        query.mode,
        query.slate,
        query.view,
      )}
    />
  );
}

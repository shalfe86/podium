import { notFound, redirect } from 'next/navigation';
import { GameCenterClient } from '@/components/game-center/game-center-client';
import { requireUser } from '@/lib/supabase/server';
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
  const { db } = await requireUser().catch((error: unknown) => {
    if (error instanceof Error && error.message === 'Sign in to continue')
      redirect('/auth');
    throw error;
  });
  const { data, error } = await db
    .from('nfl_schedule_games')
    .select('id')
    .eq('id', scheduleGameId)
    .maybeSingle();
  if (error) throw new Error('Unable to look up this NFL game.');
  if (!data) notFound();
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

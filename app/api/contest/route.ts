import { requireUser } from '@/lib/supabase/server';
import { json, failure } from '@/lib/server/http';
import { z } from 'zod';
import { loadContest, loadContestStable, loadContestLive, loadContestAvailability, loadContestGames } from '@/lib/server/contest-query';
import type { ContestResponse } from '@/lib/contracts/contest';
export async function GET(request: Request) {
  try {
    const { db, user } = await requireUser();
    const q = new URL(request.url).searchParams;
    const league = z.uuid().parse(q.get('league'));
    const slate = z.uuid().parse(q.get('slate'));
    const part = z.enum(['stable', 'live', 'availability', 'games']).optional().parse(q.get('part') ?? undefined);
    if (part === 'games') return json(await loadContestGames(db, league, slate, user.id));
    if (part === 'stable') return json(await loadContestStable(db, league, slate, user.id));
    if (part === 'live') return json(await loadContestLive(db, league, slate, user.id));
    if (part === 'availability') return json(await loadContestAvailability(db, league, slate, user.id));
    // Unspecified part preserves the existing combined API for compatibility callers.
    const contest: ContestResponse = await loadContest(db, league, slate, user.id);
    return json(contest);
  } catch (e) {
    return failure(e);
  }
}

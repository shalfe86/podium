import { requireUser } from '@/lib/supabase/server';
import { json, failure } from '@/lib/server/http';
import { z } from 'zod';
import { loadContest } from '@/lib/server/contest-query';
import type { ContestResponse } from '@/lib/contracts/contest';
export async function GET(request: Request) {
  try {
    const { db, user } = await requireUser();
    const q = new URL(request.url).searchParams;
    const league = z.uuid().parse(q.get('league'));
    const slate = z.uuid().parse(q.get('slate'));
    const contest: ContestResponse = await loadContest(db, league, slate, user.id);
    return json(contest);
  } catch (e) {
    return failure(e);
  }
}

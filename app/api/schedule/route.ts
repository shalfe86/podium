import { z } from 'zod';
import { requireUser } from '@/lib/supabase/server';
import { loadSchedule } from '@/lib/server/schedule-service';
import { failure, json } from '@/lib/server/http';

const querySchema = z.object({
  season: z.coerce.number().int().min(2000).max(2100),
  week: z.coerce.number().int().min(1).max(22).optional(),
});

export async function GET(request: Request) {
  try {
    const { db } = await requireUser();
    const params = new URL(request.url).searchParams;
    const query = querySchema.parse({
      season: params.get('season') ?? new Date().getFullYear(),
      week: params.get('week') || undefined,
    });
    return json(await loadSchedule(db, query.season, query.week));
  } catch (error) {
    return failure(error);
  }
}

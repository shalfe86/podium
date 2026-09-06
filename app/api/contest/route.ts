import { requireUser } from '@/lib/supabase/server';
import { json, failure } from '@/lib/server/http';
import { z } from 'zod';
export async function GET(request: Request) {
  try {
    const { db, user } = await requireUser();
    const q = new URL(request.url).searchParams;
    const league = z.uuid().parse(q.get('league'));
    const slate = z.uuid().parse(q.get('slate'));
    const membership = await db
      .from('league_members')
      .select('role')
      .eq('league_id', league)
      .eq('user_id', user.id)
      .single();
    if (membership.error) throw new Error('Membership permission required');
    const responses = await Promise.all([
      db
        .from('weekly_player_salaries')
        .select('*,nfl_players(*),games(*)')
        .eq('slate_id', slate),
      db
        .from('lineups')
        .select('*,lineup_players(*)')
        .eq('league_id', league)
        .eq('slate_id', slate),
      db
        .from('weekly_results')
        .select('*')
        .eq('league_id', league)
        .eq('slate_id', slate)
        .order('finish'),
      db
        .from('weekly_point_distributions')
        .select('*')
        .eq('league_id', league)
        .eq('slate_id', slate),
      db
        .from('player_game_stats')
        .select('*,games!inner(slate_id)')
        .eq('games.slate_id', slate),
      db
        .from('live_events')
        .select('*')
        .eq('slate_id', slate)
        .order('created_at', { ascending: false })
        .limit(20),
      db
        .from('slate_players')
        .select(
          'player_id,game_id,availability_status,available_for_game,catalog_snapshot_at,locked_at',
        )
        .eq('slate_id', slate),
    ]);
    for (const r of responses) if (r.error) throw r.error;
    return json({
      pool: responses[0].data,
      lineups: responses[1].data,
      results: responses[2].data,
      distribution: responses[3].data?.[0] ?? null,
      stats: responses[4].data,
      events: responses[5].data,
      availability: responses[6].data,
      userId: user.id,
    });
  } catch (e) {
    return failure(e);
  }
}

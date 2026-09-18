import { requireUser, adminClient } from '@/lib/supabase/server';
import { json, failure, sameOrigin } from '@/lib/server/http';
import { ROSTER } from '@/lib/domain/scoring';
import { z } from 'zod';
export async function GET() {
  try {
    const { db, user } = await requireUser();
    const now = new Date().toISOString();
    const [memberships, profile, games, slates] = await Promise.all([
      db
        .from('league_members')
        .select(
          'league_id,role,joined_at,leagues(id,name,current_season,commissioner_id)',
        )
        .eq('user_id', user.id)
        .order('joined_at', { ascending: true }),
      db
        .from('profiles')
        .select('display_name,avatar_url')
        .eq('id', user.id)
        .maybeSingle(),
      db
        .from('nfl_schedule_games')
        .select('id,season,week,kickoff,status,home_team,away_team')
        .gte('kickoff', now)
        .eq('season_type', 'regular')
        .order('kickoff', { ascending: true })
        .limit(6),
      db
        .from('slates')
        .select('id,season,week,status,lock_at')
        .neq('status', 'final')
        .order('lock_at', { ascending: true })
        .limit(100),
    ]);
    for (const response of [memberships, profile, games, slates])
      if (response.error) throw response.error;
    const leagueIds = (memberships.data ?? []).map(
      (membership) => membership.league_id,
    );
    const memberSeason =
      memberships.data?.[0]?.leagues?.[0]?.current_season ?? null;
    const seasonSlates = (slates.data ?? []).filter(
      (slate) => memberSeason === null || slate.season === memberSeason,
    );
    const nowMs = Date.now();
    const activeSlate =
      seasonSlates.find((slate) => slate.status === 'live') ??
      seasonSlates
        .filter(
          (slate) =>
            slate.status === 'upcoming' &&
            new Date(slate.lock_at).getTime() >= nowMs,
        )
        .sort(
          (a, b) =>
            new Date(a.lock_at).getTime() - new Date(b.lock_at).getTime(),
        )[0] ??
      seasonSlates
        .filter((slate) => new Date(slate.lock_at).getTime() < nowMs)
        .sort(
          (a, b) =>
            new Date(b.lock_at).getTime() - new Date(a.lock_at).getTime(),
        )[0] ??
      null;
    const [leagueMembers, results, lineups] = leagueIds.length
      ? await Promise.all([
          db
            .from('league_members')
            .select('league_id,user_id')
            .in('league_id', leagueIds),
          db
            .from('weekly_results')
            .select(
              'league_id,user_id,fantasy_score,league_points,provisional',
            )
            .in('league_id', leagueIds),
          activeSlate
            ? db
                .from('lineups')
                .select(
                  'league_id,submitted_at,locked_at,lineup_players(slot)',
                )
                .eq('user_id', user.id)
                .eq('slate_id', activeSlate.id)
                .in('league_id', leagueIds)
            : Promise.resolve({ data: [], error: null }),
        ])
      : [
          { data: [], error: null },
          { data: [], error: null },
          { data: [], error: null },
        ];
    for (const response of [leagueMembers, results, lineups])
      if (response.error) throw response.error;

    const dashboardLeagues = (memberships.data ?? []).map((membership) => {
      const members = (leagueMembers.data ?? []).filter(
        (member) => member.league_id === membership.league_id,
      );
      const standings = members
        .map((member) => {
          const finalized = (results.data ?? []).filter(
            (result) =>
              result.league_id === membership.league_id &&
              result.user_id === member.user_id &&
              !result.provisional,
          );
          return {
            userId: member.user_id,
            podiumPoints: finalized.reduce(
              (total, result) => total + result.league_points,
              0,
            ),
            fantasyPoints: finalized.reduce(
              (total, result) => total + Number(result.fantasy_score),
              0,
            ),
          };
        })
        .sort(
          (a, b) =>
            b.podiumPoints - a.podiumPoints ||
            b.fantasyPoints - a.fantasyPoints,
        );
      const lineup = (lineups.data ?? []).find(
        (candidate) => candidate.league_id === membership.league_id,
      );
      return {
        ...membership,
        memberCount: members.length,
        currentRank:
          standings.findIndex((standing) => standing.userId === user.id) + 1,
        lineup: {
          submitted: Boolean(lineup?.submitted_at),
          submittedAt: lineup?.submitted_at ?? null,
          lockedAt: lineup?.locked_at ?? null,
          playerCount: lineup?.lineup_players?.length ?? 0,
        },
      };
    });
    const currentPeriod = {
      season:
        activeSlate?.season ??
        games.data?.[0]?.season ??
        memberships.data?.[0]?.leagues?.[0]?.current_season ??
        null,
      week: activeSlate?.week ?? games.data?.[0]?.week ?? null,
      status: activeSlate?.status ?? null,
      lockAt: activeSlate?.lock_at ?? null,
      lineupsOpen: Boolean(
        activeSlate?.status === 'upcoming' &&
          new Date(activeSlate.lock_at).getTime() > Date.now(),
      ),
    };
    return json({
      user: {
        id: user.id,
        email: user.email ?? '',
        displayName:
          profile.data?.display_name ??
          user.user_metadata.display_name ??
          'Podium member',
      },
      leagues: dashboardLeagues,
      upcomingGames: games.data ?? [],
      activeSlate,
      preparingWeek:
        activeSlate?.week ?? games.data?.[0]?.week ?? null,
      currentPeriod,
      rosterSize: ROSTER.length,
    });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const { user, db: profileDb } = await requireUser();
    const displayName = z
      .string()
      .trim()
      .min(2)
      .max(40)
      .catch('New member')
      .parse(user.user_metadata.display_name);
    const { error: profileError } = await profileDb
      .from('profiles')
      .upsert(
        { id: user.id, display_name: displayName },
        { onConflict: 'id', ignoreDuplicates: true },
      );
    if (profileError) throw profileError;
    const body = z
      .discriminatedUnion('action', [
        z.object({
          action: z.literal('create'),
          name: z.string().trim().min(2).max(60),
        }),
        z.object({
          action: z.literal('join'),
          code: z.string().min(8).max(100),
        }),
      ])
      .parse(await request.json());
    const db = adminClient();
    const { data, error } =
      body.action === 'create'
        ? await db.rpc('create_league', {
            actor: user.id,
            league_name: body.name,
          })
        : await db.rpc('join_league', { actor: user.id, invite: body.code });
    if (error) throw error;
    return json({ id: data }, 201);
  } catch (e) {
    return failure(e);
  }
}

import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { podiumRequest } from '@/lib/server/podium-cloudflare';
import type { loadSchedule } from '@/lib/server/schedule-service';

export const dynamic = 'force-dynamic';

export default async function SchedulePage({
  searchParams,
}: {
  searchParams: Promise<{ season?: string; week?: string; league?: string }>;
}) {
  const params = await searchParams;
  const rawLeagueId = params.league;
  const leagueId = rawLeagueId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawLeagueId) ? rawLeagueId : null;
  const returnHref = leagueId ? `/leagues/${leagueId}` : '/leagues';
  const seasonValue = Number(params.season ?? new Date().getFullYear());
  const season =
    Number.isInteger(seasonValue) && seasonValue >= 2000 && seasonValue <= 2100
      ? seasonValue
      : new Date().getFullYear();
  const weekValue = params.week ? Number(params.week) : undefined;
  const week =
    weekValue !== undefined &&
    Number.isInteger(weekValue) &&
    weekValue >= 1 &&
    weekValue <= 22
      ? weekValue
      : undefined;
  const cookie = (await headers()).get('cookie');
  const query = new URLSearchParams({ season: String(season) });
  if (week !== undefined) query.set('week', String(week));
  const response = await podiumRequest('/original-ui/schedule?' + query, {
    headers: cookie ? { cookie } : undefined,
  });
  if (response.status === 401) redirect('/auth');
  if (!response.ok) throw new Error('Unable to load the NFL schedule.');
  const schedule: Awaited<ReturnType<typeof loadSchedule>> = await response.json();

  return (
    <main className="page" style={{ maxWidth: 1100 }}>
      <div className="page-heading">
        <Link className="brand" href="/leagues">
          podium<span className="gold">.</span>
        </Link>
        <div className="button-group">
          <Link className="btn" href={returnHref}>
            {leagueId ? 'Return to league' : 'Leagues'}
          </Link>
          <Link className="btn" href={`/profile${leagueId ? `?league=${leagueId}` : ''}`}>
            Profile
          </Link>
        </div>
      </div>
      <div className="page-heading">
        <div>
          <span className="eyebrow">{season} NFL SEASON</span>
          <h1 style={{ marginTop: 12 }}>Full schedule.</h1>
          <p className="heading-sub">
            Every NFL game, with Podium’s Sunday afternoon games highlighted.
          </p>
        </div>
        <form>
          <label className="muted" style={{ fontSize: 13 }}>
            Week{' '}
            <select className="input" name="week" defaultValue={week ?? ''}>
              <option value="">All weeks</option>
              {Array.from({ length: 22 }, (_, index) => index + 1).map(
                (value) => (
                  <option key={value} value={value}>
                    Week {value}
                  </option>
                ),
              )}
            </select>
          </label>
          <input type="hidden" name="season" value={season} />
          {leagueId && <input type="hidden" name="league" value={leagueId} />}
          <button className="btn" type="submit" style={{ marginLeft: 8 }}>
            View
          </button>
        </form>
      </div>
      {schedule.games.length ? (
        <section className="panel">
          <div className="table-wrap">
            <table className="standings-table">
              <thead>
                <tr>
                  <th>WEEK</th>
                  <th>DATE</th>
                  <th>MATCHUP</th>
                  <th>STATUS</th>
                  <th>PODIUM</th>
                </tr>
              </thead>
              <tbody>
                {schedule.games.map((game) => (
                  <tr key={game.id}>
                    <td>{game.week}</td>
                    <td>
                      {new Date(game.kickoff).toLocaleString('en-US', {
                        timeZone: 'America/New_York',
                        weekday: 'short',
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                        timeZoneName: 'short',
                      })}
                    </td>
                    <td>
                      {game.awayTeam.abbreviation} @{' '}
                      {game.homeTeam.abbreviation}
                    </td>
                    <td>{game.status.replace('_', ' ')}</td>
                    <td>
                      {game.podiumEligible ? (
                        <span className="pill">Eligible</span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        <section className="panel panel-heading">
          <div>
            <h2>Schedule not imported yet</h2>
            <p>Games will appear here after the first provider catalog sync.</p>
          </div>
        </section>
      )}
    </main>
  );
}

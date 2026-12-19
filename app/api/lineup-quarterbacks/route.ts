// Return ordered QB depth with current team membership, never salary rank.
const base = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/teams';
const teams = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,33,34];
type Athlete = { id: string; fullName?: string; displayName?: string;
  position?: { abbreviation?: string }; status?: { type?: string; name?: string };
  injuries?: { status?: string }[] };
type Lane = { position?: { abbreviation?: string }; athletes?: Athlete[] };

async function read(id: number, endpoint: string) {
  const response = await fetch(base + '/' + id + '/' + endpoint, {
    next: { revalidate: 180 }, signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error('Roster source unavailable');
  return response.json();
}

async function quarterbacks(id: number) {
  const [report, roster] = await Promise.all([read(id, 'depthcharts'), read(id, 'roster')]);
  if (String(report.team?.id) !== String(id) || String(roster.team?.id) !== String(id) ||
      !roster.team.abbreviation || !report.season?.year) return null;
  const lanes = report.depthchart.flatMap((chart: { positions?: Record<string, Lane> }) =>
    Object.entries(chart.positions ?? {}).filter(([key, lane]) =>
      key.toUpperCase() === 'QB' || lane.position?.abbreviation === 'QB')
      .map(([, lane]) => (lane.athletes ?? []).map(a => String(a.id)))) as string[][];
  if (!lanes[0]?.length || lanes.some(order => order.join() !== lanes[0].join())) return null;
  const members: Athlete[] = roster.athletes.flatMap((group: { items?: Athlete[] }) => group.items ?? []);
  const order = [];
  for (const athleteId of lanes[0]) {
    const player = members.find(a => String(a.id) === athleteId && a.position?.abbreviation === 'QB');
    if (!player) continue;
    const status = player.status?.type ?? player.status?.name;
    if (status && !/^active$/i.test(status)) continue;
    if (player.injuries?.some(i => /^(out\b|ir\b|injured.reserve|inactive|suspended|pup)/i.test(i.status ?? ''))) continue;
    order.push([player.fullName, player.displayName].filter(Boolean));
  }
  return { team: roster.team.abbreviation, year: Number(report.season.year), order };
}

export async function GET() {
  const rows = [];
  for (let i = 0; i < teams.length; i += 8) {
    rows.push(...await Promise.all(teams.slice(i, i + 8).map(id => quarterbacks(id).catch(() => null))));
  }
  return Response.json(rows.filter(Boolean), {
    headers: { 'Cache-Control': 'public, max-age=30, s-maxage=120' },
  });
}

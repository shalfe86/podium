import type { DemoState, Player, Entry, Snapshot } from '../domain/types';
import {
  leaguePointEngine,
  scoringPositions,
  rankEntries,
} from '../domain/scoring';
const raw: [
  string,
  Player['position'],
  string,
  string,
  number,
  number,
  number,
][] = [
  ['Jalen Hurts', 'QB', 'PHI', 'DAL', 7400, 24.8, 1],
  ['Saquon Barkley', 'RB', 'PHI', 'DAL', 7800, 23.2, 26],
  ['Jahmyr Gibbs', 'RB', 'DET', 'GB', 7000, 21.4, 26],
  ['A.J. Brown', 'WR', 'PHI', 'DAL', 7200, 19.8, 11],
  ['Amon-Ra St. Brown', 'WR', 'DET', 'GB', 6800, 20.1, 14],
  ['Jayden Reed', 'WR', 'GB', 'DET', 4800, 13.6, 11],
  ['Sam LaPorta', 'TE', 'DET', 'GB', 4300, 12.4, 87],
  ['Rico Dowdle', 'RB', 'DAL', 'PHI', 4100, 10.2, 23],
  ['Philadelphia', 'DST', 'PHI', 'DAL', 2600, 8.9, 0],
  ['Jordan Love', 'QB', 'GB', 'DET', 6100, 19.3, 10],
  ['Dak Prescott', 'QB', 'DAL', 'PHI', 5800, 18.7, 4],
  ['David Montgomery', 'RB', 'DET', 'GB', 5800, 16.8, 5],
  ['Josh Jacobs', 'RB', 'GB', 'DET', 6700, 20.1, 8],
  ['CeeDee Lamb', 'WR', 'DAL', 'PHI', 7600, 22.1, 88],
  ['Jameson Williams', 'WR', 'DET', 'GB', 5100, 14.2, 9],
  ['Romeo Doubs', 'WR', 'GB', 'DET', 3900, 9.7, 87],
  ['Jake Ferguson', 'TE', 'DAL', 'PHI', 3800, 10.2, 87],
  ['Dallas Goedert', 'TE', 'PHI', 'DAL', 4000, 11.6, 88],
  ['Green Bay', 'DST', 'GB', 'DET', 2400, 7.2, 0],
  ['Detroit', 'DST', 'DET', 'GB', 2800, 8.4, 0],
  ['Jared Goff', 'QB', 'DET', 'GB', 6200, 21.3, 16],
  ['DeVonta Smith', 'WR', 'PHI', 'DAL', 5500, 15.2, 6],
  ['Tucker Kraft', 'TE', 'GB', 'DET', 3600, 9.6, 85],
  ['Dallas', 'DST', 'DAL', 'PHI', 2200, 6.5, 0],
];
export function seedDemo(): DemoState {
  const players: Player[] = raw.map((r, i) => ({
    id: `p${i}`,
    name: r[0],
    position: r[1],
    team: r[2],
    opponent: r[3],
    gameId: ['PHI', 'DAL'].includes(r[2]) ? 'g1' : 'g2',
    salary: r[4],
    average: r[5],
    number: r[6],
    status: i === 15 ? 'Questionable' : 'Healthy',
    stats:
      r[1] === 'QB'
        ? {
            passingYards: 160 + i,
            passingTD: 1,
            rushingYards: 24,
            interceptions: 0,
          }
        : r[1] === 'DST'
          ? { sacks: 2, pointsAllowed: 14 }
          : r[1] === 'RB'
            ? {
                rushingYards: 48 + i,
                rushingTD: i % 2,
                receptions: 2,
                receivingYards: 16,
              }
            : {
                receptions: 3 + (i % 3),
                receivingYards: 32 + i * 2,
                receivingTD: i % 3 === 0 ? 1 : 0,
              },
  }));
  const names = [
    'Steve',
    'Dan',
    'Mike',
    'Chris',
    'Joe',
    'Ryan',
    'Alex',
    'Matt',
    'Nick',
    'James',
    'Ben',
    'Tyler',
    'Josh',
    'Sam',
    'Will',
    'Rob',
    'Luke',
    'Max',
  ];
  const combos = [
    [0, 1, 7, 3, 5, 15, 6, 22, 8],
    [9, 2, 7, 4, 5, 15, 16, 14, 18],
    [20, 11, 7, 4, 14, 15, 6, 5, 19],
    [10, 12, 7, 13, 5, 15, 16, 22, 23],
    [0, 11, 7, 21, 5, 15, 17, 14, 8],
    [9, 2, 7, 3, 5, 15, 22, 16, 18],
    [20, 12, 7, 4, 14, 15, 6, 22, 19],
    [10, 11, 7, 13, 14, 15, 16, 5, 23],
    [0, 12, 7, 21, 5, 15, 22, 16, 8],
    [9, 11, 7, 4, 14, 15, 17, 22, 18],
  ];
  const entries: Entry[] = names.map((name, i) => ({
    id: `m${i}`,
    name,
    teamName: [
      'Hurts So Good',
      'Sunday Specialists',
      'Gibbs Me a Break',
      'Fourth & Thriving',
      'The End Zone',
      'No Punt Intended',
      'Sunday Scaries',
      'All Gas',
      'Red Zone Regulars',
      'The Underdogs',
    ][i % 10],
    color: ['#559ef8', '#82c3fa', '#3979d1', '#6aaaf6', '#2f6fc5'][i % 5],
    playerIds: combos[i % 10].map((n) => `p${n}`),
    submittedAt:
      i < 10
        ? `2025-10-18T${String(10 + Math.floor(i / 6)).padStart(2, '0')}:${String((i % 6) * 10).padStart(2, '0')}:00Z`
        : null,
    locked: i < 10,
  }));
  const history: Snapshot[] = [5, 10, 18].map((count, k) => ({
    week: k + 4,
    participants: count,
    scoringPositions: scoringPositions(count),
    percentage: 0.6,
    maximum: 10,
    results: leaguePointEngine(
      count,
      0.6,
      10,
      Array.from({ length: count }, (_, i) => ({
        id: `m${(i + k) % count}`,
        score: Math.round((164.8 - i * 5.37 + k * 2) * 100) / 100,
      })),
    ),
    revision: 1,
    finalizedAt: '2025-10-13T00:00:00Z',
  }));
  for (const h of history) {
    h.lineups = structuredClone(entries.slice(0, h.participants));
    h.playerSnapshots = structuredClone(players).map((p, i) => ({
      ...p,
      stats: {
        ...p.stats,
        ...(p.position === 'QB'
          ? { passingYards: 240 + i + h.week * 8 }
          : p.position === 'DST'
            ? { sacks: 3, pointsAllowed: 17 }
            : { receivingYards: 60 + i + h.week * 3 }),
      },
    }));
    h.results = rankEntries(h.lineups, h.playerSnapshots, {
      percentage: 0.6,
      maximum: 10,
      tiePolicy: 'earliest_submission',
    });
  }
  for (const p of players) if (p.gameId === 'g2') p.stats = {};
  return {
    phase: 'live',
    tick: 0,
    week: 7,
    leagueName: 'The Sunday Club',
    settings: {
      percentage: 0.6,
      maximum: 10,
      tiePolicy: 'earliest_submission',
    },
    players,
    games: [
      {
        id: 'g1',
        home: 'PHI',
        away: 'DAL',
        kickoff: '2025-10-19T17:00:00Z',
        status: 'live',
        homeScore: 21,
        awayScore: 14,
        clock: 'Q3 · 08:42',
      },
      {
        id: 'g2',
        home: 'DET',
        away: 'GB',
        kickoff: '2025-10-19T20:25:00Z',
        status: 'upcoming',
        homeScore: 0,
        awayScore: 0,
        clock: '4:25 PM ET',
      },
    ],
    entries,
    events: [],
    history,
    draft: entries[0].playerIds,
    saved: true,
  };
}

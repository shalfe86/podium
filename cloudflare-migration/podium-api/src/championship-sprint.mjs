import { fits, ROSTER } from "../../../lib/domain/scoring.ts";

const positions = [...new Set(ROSTER.filter((slot) => slot !== "FLEX"))];
const finalWeek = 18;
const perfectLineupPoints = 2;

export function sprintRules({ season, week }) {
  if (season !== 2026 || week < 15 || week > finalWeek) return null;
  return { week, multiplier: week === finalWeek ? 3 : 2, weeksAfter: finalWeek - week,
    positions, maxBonus: positions.length * 2 + perfectLineupPoints };
}

function validStarters(picks) {
  const byUser = Map.groupBy(picks, (pick) => pick.user_id);
  return [...byUser.values()].filter((lineup) =>
    lineup.length === ROSTER.length &&
    new Set(lineup.map((pick) => pick.slot)).size === ROSTER.length &&
    new Set(lineup.map((pick) => pick.player_id)).size === ROSTER.length &&
    lineup.every((pick) => pick.game_id && pick.eligible_game === 1 &&
      fits(ROSTER[pick.slot - 1], pick.position) && Number.isInteger(pick.salary_snapshot) &&
      pick.salary_snapshot >= 100) &&
    lineup.reduce((total, pick) => total + pick.salary_snapshot, 0) <= 50_000
  ).flat();
}

export function scoreSprint(rules, results, picks, final, now = Date.now()) {
  const starters = validStarters(picks);
  const byPosition = new Map(positions.map((position) => [position, new Map()]));
  for (const pick of starters) {
    // The same kickoff boundary applies to the lineup read. Wait for official game
    // data before using a score for a game whose status is still upcoming.
    if (!final && (!(Date.parse(pick.kickoff) <= now) || pick.game_status === "upcoming")) continue;
    const players = byPosition.get(pick.position);
    let player = players.get(pick.player_id);
    if (!player) {
      player = { playerId: pick.player_id, name: pick.name, team: pick.team_id,
        espnId: pick.espn_id, fantasyPoints: Number(pick.fantasy_points ?? 0), selectedBy: new Set() };
      players.set(player.playerId, player);
    }
    player.selectedBy.add(pick.user_id);
  }

  const leaders = {};
  const awards = new Map(results.map(({ id }) => [id, { positional: [], loneWolf: [] }]));
  for (const [position, players] of byPosition) {
    const highest = Math.max(...[...players.values()].map((player) => player.fantasyPoints));
    const winners = [...players.values()].filter((player) => player.fantasyPoints === highest)
      .sort((a, b) => a.name.localeCompare(b.name) || a.playerId.localeCompare(b.playerId));
    leaders[position] = winners.map(({ selectedBy, ...player }) => {
      for (const id of selectedBy) {
        const award = awards.get(id);
        if (!award.positional.includes(position)) award.positional.push(position);
        if (selectedBy.size === 1 && !award.loneWolf.includes(position)) award.loneWolf.push(position);
      }
      return { ...player, selectedBy: [...selectedBy] };
    });
  }

  const scored = results.map((result) => {
    const { positional, loneWolf } = awards.get(result.id);
    const perfect = positional.length === positions.length ? perfectLineupPoints : 0;
    const multipliedPlacement = result.points * rules.multiplier;
    const total = multipliedPlacement + positional.length + loneWolf.length + perfect;
    return { ...result, points: total,
      breakdown: { placement: result.points, multipliedPlacement, positional, loneWolf, perfect, total } };
  });
  return { leaders, results: scored };
}

export function sprintForViewer(rules, snapshot, userId) {
  return {
    ...rules,
    status: snapshot ? snapshot.final ? "final" : "projected" : "waiting",
    breakdown: snapshot?.results.find((result) => result.id === userId)?.breakdown ?? null,
    leaderboard: positions.map((position) => ({
      position,
      players: (snapshot?.leaders[position] ?? []).map(({ selectedBy, ...player }) => ({
        ...player, selected: selectedBy.includes(userId),
      })),
    })),
  };
}

export function redactLineups(
  rawLineups: { user_id: string; lineup_players: { player_id: string; slot: number }[] }[] | null,
  pool: any[],
  userId: string,
  now = new Date()
) {
  if (!rawLineups) return null;
  const playerKickoffs = new Map<string, string>();
  for (const p of pool) {
    if (typeof p.player_id === 'string' && p.games && typeof (p.games as any).kickoff === 'string') {
      playerKickoffs.set(p.player_id, (p.games as any).kickoff);
    }
  }

  return rawLineups.map(lineup => {
    if (lineup.user_id === userId) return lineup;
    const redactedPlayers = lineup.lineup_players.map(lp => {
      const kickoff = playerKickoffs.get(lp.player_id);
      if (kickoff && new Date(kickoff) > now) {
        return { ...lp, player_id: 'hidden' };
      }
      return lp;
    });
    return { ...lineup, lineup_players: redactedPlayers };
  });
}

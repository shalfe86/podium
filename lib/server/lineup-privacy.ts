export function redactLineups<T extends { user_id: string; lineup_players: { player_id: string; slot: number }[] }>(
  rawLineups: T[] | null,
  pool: unknown[],
  userId: string,
  now = new Date()
) {
  if (!rawLineups) return null;
  const playerKickoffs = new Map<string, string>();
  for (const row of pool) {
    if (!row || typeof row !== 'object') continue;
    const p = row as Record<string, unknown>;
    if (typeof p.player_id !== 'string' || !p.games || typeof p.games !== 'object') continue;
    const { kickoff } = p.games as { kickoff?: unknown };
    if (typeof kickoff === 'string') playerKickoffs.set(p.player_id, kickoff);
  }

  return rawLineups.map(lineup => {
    if (lineup.user_id === userId) return lineup;
    const redactedPlayers = lineup.lineup_players.map(lp => {
      const kickoff = playerKickoffs.get(lp.player_id);
      const kickoffTime = kickoff ? Date.parse(kickoff) : NaN;
      // Unknown reveal eligibility must not expose an opponent's pick.
      if (Number.isFinite(kickoffTime) && kickoffTime <= now.getTime()) return lp;
      return { ...lp, player_id: 'hidden' };
    });
    return { ...lineup, lineup_players: redactedPlayers };
  });
}

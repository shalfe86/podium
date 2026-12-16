import type { Position } from '../domain/types';
import { canonicalTeamId } from '../domain/salary';
import { resolveAvailability } from '../domain/availability';

type QbPlayer = {
  id: string;
  provider_id: string | null;
  team_id: string;
  position: Position;
};
type Availability = {
  player_id: string;
  status: string;
  injury_status?: string | null;
  captured_at: string;
  metadata?: Record<string, unknown> | null;
};
type ProviderTeam = { external_id: string; team_id: string };
type DepthChart = {
  status?: string;
  season?: { year?: number; type?: number };
  team?: { id?: string };
  depthchart?: {
    positions?: Record<string, {
      position?: { abbreviation?: string };
      athletes?: { id?: string }[];
    }>;
  }[];
};
export type SalaryQbRole = {
  status: 'effective_starter' | 'verified_backup' | 'unavailable' | 'unknown';
  adjustment: number;
  source: string;
  capturedAt: string | null;
  depthIds: string[];
  effectiveStarterId: string | null;
  nonparticipatingIds: string[];
  diagnostic: string | null;
};

function unknown(source: string, diagnostic: string): SalaryQbRole {
  return {
    status: 'unknown', adjustment: 1, source, capturedAt: null,
    depthIds: [], effectiveStarterId: null, nonparticipatingIds: [], diagnostic,
  };
}

function quarterbackDepthIds(report: DepthChart, teamId: string, season: number) {
  if (report.status !== 'success' || report.season?.year !== season ||
      report.season.type !== 2 || report.team?.id !== teamId ||
      !Array.isArray(report.depthchart))
    throw new Error('mismatched_or_malformed_depthchart');
  const lists = report.depthchart.flatMap((chart) =>
    Object.entries(chart.positions ?? {})
      .filter(([key, value]) => key.toLowerCase() === 'qb' ||
        value.position?.abbreviation === 'QB')
      .map(([, value]) => value.athletes?.map((athlete) => athlete.id) ?? []),
  );
  if (!lists.length || lists.some((list) =>
    !list.length || list.some((id) => !id || !/^\d+$/.test(id)) ||
    new Set(list).size !== list.length))
    throw new Error('missing_or_invalid_qb_order');
  const first = lists[0].join('|');
  if (lists.some((list) => list.join('|') !== first))
    throw new Error('conflicting_qb_depthcharts');
  return lists[0] as string[];
}

function availabilityState(snapshot: Availability | undefined) {
  if (!snapshot) return 'unknown';
  if (snapshot.metadata?.practice_squad === true) return 'nonparticipating';
  const label = resolveAvailability(snapshot.status, snapshot.injury_status).label;
  if (['OUT', 'INACTIVE', 'IR', 'PUP', 'SUSPENDED', 'PRACTICE SQUAD'].includes(label))
    return 'nonparticipating';
  if (['ACTIVE', 'QUESTIONABLE', 'DOUBTFUL', 'DAY-TO-DAY'].includes(label))
    return 'available';
  return 'unknown';
}

/** Salary-only ESPN offensive role verification; every provider failure is local to its team. */
export async function loadSalaryQbRoles(input: {
  season: number;
  sourceCutoff: string;
  players: readonly QbPlayer[];
  providerTeams: readonly ProviderTeam[];
  availability: readonly Availability[];
}) {
  const qbs = input.players.filter((player) => player.position !== 'DST');
  const byTeam = new Map<string, QbPlayer[]>();
  for (const qb of qbs) {
    const team = canonicalTeamId(qb.team_id);
    const group = byTeam.get(team) ?? [];
    group.push(qb);
    byTeam.set(team, group);
  }
  const teamIds = new Map(input.providerTeams.map((team) => [
    canonicalTeamId(team.team_id), team.external_id,
  ]));
  const latest = new Map<string, Availability>();
  for (const snapshot of input.availability) {
    if (snapshot.captured_at > input.sourceCutoff) continue;
    const previous = latest.get(snapshot.player_id);
    if (!previous || snapshot.captured_at > previous.captured_at)
      latest.set(snapshot.player_id, snapshot);
  }
  const roles = new Map<string, SalaryQbRole>();
  const base = (process.env.ESPN_API_BASE ??
    'https://site.api.espn.com/apis/site/v2/sports/football/nfl').replace(/\/$/, '');
  const teams = [...byTeam].sort(([left], [right]) => left.localeCompare(right));
  for (let start = 0; start < teams.length; start += 4) {
    await Promise.all(teams.slice(start, start + 4).map(async ([team, members]) => {
      const externalId = teamIds.get(team);
      const source = externalId
        ? `${base}/teams/${encodeURIComponent(externalId)}/depthcharts`
        : 'espn_depthchart';
      if (!externalId) {
        for (const member of members)
          roles.set(member.id, unknown(source, 'missing_team_mapping'));
        return;
      }
      let report: DepthChart;
      let capturedAt: string;
      try {
        const response = await fetch(source, {
          cache: 'no-store', signal: AbortSignal.timeout(20_000),
        });
        if (!response.ok) throw new Error(`http_${response.status}`);
        report = await response.json() as DepthChart;
        capturedAt = new Date().toISOString();
      } catch (error) {
        const diagnostic = error instanceof Error ? error.message : 'depthchart_failed';
        for (const member of members)
          roles.set(member.id, unknown(source, diagnostic));
        return;
      }
      const memberByEspnId = new Map(members
        .filter((member) => member.provider_id)
        .map((member) => [member.provider_id!, member]));
      for (const member of members) {
      let depthIds: string[];
      try {
        if (member.position === 'QB') {
          depthIds = quarterbackDepthIds(report, externalId, input.season);
        } else {
          if (report.status !== 'success' || report.season?.year !== input.season ||
              report.season.type !== 2 || report.team?.id !== externalId) continue;
          const lanes = (report.depthchart ?? []).flatMap(chart =>
            Object.entries(chart.positions ?? {}).filter(([key, lane]) =>
              (lane.position?.abbreviation ?? key).toUpperCase().replace(/\d+$/, '') === member.position)
              .map(([, lane]) => (lane.athletes ?? []).map(a => String(a.id ?? ''))))
            .filter(ids => ids.includes(member.provider_id ?? ''));
          if (!lanes.length || lanes.some(ids => ids.join('|') !== lanes[0].join('|') ||
              ids.some(id => !id) || new Set(ids).size !== ids.length)) continue;
          depthIds = lanes[0];
        }
      } catch {
        roles.set(member.id, unknown(source, 'invalid_depth'));
        continue;
      }
      const states = depthIds.map((id) =>
        availabilityState(latest.get(memberByEspnId.get(id)?.id ?? '')));
      const nonparticipatingIds = depthIds.filter((_, index) =>
        states[index] === 'nonparticipating');
      const starterIndex = states.findIndex((state) => state !== 'nonparticipating');
      const starterId = starterIndex < 0 ? null : depthIds[starterIndex];
      {
        const index = depthIds.indexOf(member.provider_id ?? '');
        const state = availabilityState(latest.get(member.id));
        const common = {
          source, capturedAt, depthIds, effectiveStarterId: starterId,
          nonparticipatingIds,
        };
        if (state === 'nonparticipating') {
          roles.set(member.id, {
            ...common, status: 'unavailable', adjustment: 1, diagnostic: null,
          });
        } else if (index < 0 || state === 'unknown' || starterIndex < 0 ||
            states.slice(0, index).some((previous) => previous === 'unknown')) {
          roles.set(member.id, {
            ...common, status: 'unknown', adjustment: 1,
            diagnostic: 'role_unknown',
          });
        } else if (index === starterIndex) {
          roles.set(member.id, {
            ...common, status: 'effective_starter', adjustment: 1,
            diagnostic: null,
          });
        } else if (index > starterIndex && states[starterIndex] === 'available') {
          roles.set(member.id, {
            ...common, status: 'verified_backup', adjustment: member.position === 'QB' ? 0.25 : 0.8,
            diagnostic: null,
          });
        } else {
          roles.set(member.id, {
            ...common, status: 'unknown', adjustment: 1,
            diagnostic: 'role_unknown',
          });
        }
      }
      }
    }));
  }
  return roles;
}

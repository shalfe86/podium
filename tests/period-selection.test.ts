import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ContestContext } from '../lib/contracts/contest';
import type { SeasonWeek, SlateSelectionFacts } from '../lib/contracts/league-context';
import {
  resolveDashboardLandingSlate,
  resolveLeagueLandingSlate,
  resolveLeagueViewContexts,
  resolveSelectedSlatePhase,
  resolveFinalizedHistorySlates,
} from '../lib/features/leagues/period-selection';

const now = new Date('2026-10-06T12:00:00Z'); // Tuesday; no implicit rollover in view selectors.
const league = { leagueId: 'league', season: 2026 };
function slate(slateId: string, week: number, status: string, firstKickoff: string, season = 2026): SlateSelectionFacts & SeasonWeek {
  return { slateId, week, status, firstKickoff, season };
}
const past = slate('past', 4, 'final', '2026-10-04T17:00:00Z');
const next = slate('next', 5, 'upcoming', '2026-10-11T17:00:00Z');
const later = slate('later', 6, 'upcoming', '2026-10-18T17:00:00Z');
const live = slate('playing', 4, 'live', '2026-10-04T17:00:00Z');

void test('landing prioritizes status-live over both future and finalized candidates', () => {
  const candidates = [later, past, next, live];
  assert.equal(resolveLeagueLandingSlate(candidates, now.getTime()), live);
  assert.equal(resolveDashboardLandingSlate(candidates, 2026, now.getTime()), live);
});

void test('without live, landing chooses earliest future upcoming rather than highest week', () => {
  assert.equal(resolveLeagueLandingSlate([later, past, next], now.getTime()), next);
  const sparse = slate('week-8', 8, 'upcoming', '2026-11-01T17:00:00Z');
  assert.equal(resolveLeagueLandingSlate([past, sparse], now.getTime()), sparse);
});

void test('past fallback uses latest kickoff regardless of upcoming/final status', () => {
  const staleUpcoming = slate('stale', 3, 'upcoming', '2026-10-05T17:00:00Z');
  assert.equal(resolveLeagueLandingSlate([past, staleUpcoming], now.getTime()), staleUpcoming);
  assert.equal(resolveLeagueLandingSlate([past], now.getTime()), past);
});

void test('input order determines multiple-live and equal-kickoff ties', () => {
  const otherLive = { ...live, slateId: 'other-live' };
  assert.equal(resolveLeagueLandingSlate([otherLive, live], now.getTime()), otherLive);
  assert.equal(resolveLeagueLandingSlate([live, otherLive], now.getTime()), live);
  const tiedNext = { ...next, slateId: 'tied-next' };
  assert.equal(resolveLeagueLandingSlate([tiedNext, next], now.getTime()), tiedNext);
});

void test('empty, invalid and future-final candidates preserve the no-landing fallback', () => {
  assert.equal(resolveLeagueLandingSlate([], now.getTime()), null);
  assert.equal(resolveLeagueLandingSlate([slate('invalid', 1, 'upcoming', 'invalid')], now.getTime()), null);
  assert.equal(resolveLeagueLandingSlate([{ ...next, status: 'final' }], now.getTime()), null);
  // Status-live priority does not require a valid kickoff in the existing algorithm.
  const invalidLive = { ...live, firstKickoff: 'invalid' };
  assert.equal(resolveLeagueLandingSlate([invalidLive], now.getTime()), invalidLive);
});

void test('dashboard uses first-membership season while null season permits all candidates', () => {
  const prior = slate('prior-season', 18, 'final', '2026-01-04T18:00:00Z', 2025);
  assert.equal(resolveDashboardLandingSlate([live, prior], 2025, now.getTime()), prior);
  assert.equal(resolveDashboardLandingSlate([live, prior], null, now.getTime()), live);
  assert.equal(resolveDashboardLandingSlate([live], 2025, now.getTime()), null);
  const contexts = resolveLeagueViewContexts({ leagueId: 'prior-league', season: 2025 }, [prior], '', prior.slateId);
  assert.equal(contexts.selected?.season, 2025);
  assert.equal(contexts.selected?.week, 18);
});

void test('explicit historical selection remains selected while status-live context stays separate', () => {
  const contexts = resolveLeagueViewContexts(league, [later, live, past], past.slateId, live.slateId);
  assert.equal(contexts.selected?.slateId, past.slateId);
  assert.equal(contexts.selected?.status, 'final');
  assert.equal(contexts.playing?.slateId, live.slateId);
  assert.equal(contexts.playing?.week, 4);
  assert.deepEqual(JSON.parse(JSON.stringify(contexts)), contexts);
  assert.equal(resolveSelectedSlatePhase(past, now), 'final');
});

void test('selected fallbacks retain landing ID, first non-final, first slate, then empty', () => {
  assert.equal(resolveLeagueViewContexts(league, [later, next], 'absent', next.slateId).selected?.slateId, next.slateId);
  assert.equal(resolveLeagueViewContexts(league, [later, next], '', null).selected?.slateId, later.slateId);
  assert.equal(resolveLeagueViewContexts(league, [past], '', null).selected?.slateId, past.slateId);
  assert.equal(resolveLeagueViewContexts(league, [], '', null).selected, null);
  assert.deepEqual(resolveLeagueViewContexts(null, [], '', null), { selected: null, playing: null });
});

void test('stale server landing ID is retained with unknown metadata, not silently repaired', () => {
  const contexts = resolveLeagueViewContexts(league, [next], '', 'missing-landing');
  assert.deepEqual(contexts.selected, {
    leagueId: 'league', slateId: 'missing-landing', season: 2026,
    week: null, status: null, firstKickoff: null,
  });
  assert.equal(contexts.playing, null);
  assert.equal(contexts.selected?.week ?? 1, 1); // Existing Lineup display fallback.
});

void test('selected display phase transitions at first kickoff without implying per-player locking', () => {
  const kickoff = new Date(next.firstKickoff);
  assert.equal(resolveSelectedSlatePhase(next, new Date(kickoff.getTime() - 1)), 'upcoming');
  assert.equal(resolveSelectedSlatePhase(next, kickoff), 'live');
  assert.equal(resolveLeagueLandingSlate([next], kickoff.getTime()), next); // Existing >= selection boundary.
  assert.equal(resolveSelectedSlatePhase({ ...next, firstKickoff: 'invalid' }, now), 'upcoming');
  assert.equal(resolveSelectedSlatePhase(undefined, now), 'upcoming');
  assert.equal(resolveSelectedSlatePhase(live, new Date(0)), 'live');
});

void test('Tuesday-adjacent views reflect published candidates rather than advancing a week themselves', () => {
  assert.equal(resolveLeagueLandingSlate([past], now.getTime()), past);
  assert.equal(resolveLeagueLandingSlate([past, next], now.getTime()), next);
  assert.equal(resolveLeagueViewContexts(league, [past, next], past.slateId, next.slateId).selected?.slateId, past.slateId);
});

void test('history lists only status-final slates, descending by week, without mutating source order', () => {
  const older = { ...past, slateId: 'older', week: 2 };
  const candidates = Object.freeze([older, next, past, live]);
  assert.deepEqual(resolveFinalizedHistorySlates(candidates), [past, older]);
  assert.deepEqual(candidates, [older, next, past, live]);
});

void test('canonical loaded contest context stays wire-compatible and independent of local selection', () => {
  const loaded: ContestContext = { leagueId: 'league', slateId: 'loaded', userId: 'viewer', season: null, week: null };
  const contexts = resolveLeagueViewContexts(league, [past, live], past.slateId, live.slateId);
  assert.equal(contexts.selected?.slateId, 'past');
  assert.deepEqual(JSON.parse(JSON.stringify(loaded)), {
    leagueId: 'league', slateId: 'loaded', userId: 'viewer', season: null, week: null,
  });
});

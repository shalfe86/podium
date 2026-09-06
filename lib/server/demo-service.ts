import { seedDemo } from '../demo/seed';
import {
  fantasyScore,
  participants,
  rankEntries,
  scoringPositions,
  validateLineup,
} from '../domain/scoring';
import type { DemoState, Snapshot } from '../domain/types';
export function getDemoView(state: DemoState) {
  const entries =
    state.phase === 'upcoming'
      ? state.entries.filter(
          (e) =>
            e.submittedAt &&
            validateLineup(e.playerIds, state.players, state.games).valid,
        )
      : participants(state.entries, state.players, state.games);
  const results = rankEntries(entries, state.players, state.settings);
  return {
    state,
    results,
    historicalScores: Object.fromEntries(
      state.history.map((h) => [
        h.week,
        Object.fromEntries(
          (h.playerSnapshots ?? []).map((p) => [
            p.id,
            fantasyScore(p.stats, p.position === 'DST'),
          ]),
        ),
      ]),
    ),
    positions: scoringPositions(
      entries.length,
      state.settings.percentage,
      state.settings.maximum,
    ),
    playerScores: Object.fromEntries(
      state.players.map((p) => [
        p.id,
        fantasyScore(p.stats, p.position === 'DST'),
      ]),
    ),
  };
}
export function finalizeDemo(state: DemoState) {
  if (!state.games.every((g) => g.status === 'final'))
    throw new Error('All eligible games must be confirmed final.');
  const view = getDemoView(state);
  const existing = state.history.find((h) => h.week === state.week);
  const snapshot: Snapshot = {
    week: state.week,
    participants: view.results.length,
    scoringPositions: view.positions,
    percentage: state.settings.percentage,
    maximum: state.settings.maximum,
    results: view.results,
    revision: (existing?.revision ?? 0) + 1,
    finalizedAt: new Date().toISOString(),
    lineups: structuredClone(
      state.entries.filter((e) => view.results.some((r) => r.id === e.id)),
    ),
    playerSnapshots: structuredClone(state.players),
  };
  if (
    existing &&
    JSON.stringify(existing.results) === JSON.stringify(snapshot.results)
  )
    return state;
  return {
    ...state,
    phase: 'final' as const,
    history: [...state.history.filter((h) => h.week !== state.week), snapshot],
  };
}
export function demoAction(
  state: DemoState,
  action: string,
  payload: unknown,
): DemoState {
  if (action === 'reset') return seedDemo();
  if (action === 'view') return state;
  if (action === 'draft') {
    if (state.phase !== 'upcoming')
      throw new Error(
        'This slate is locked. Open a practice week to build a lineup.',
      );
    if (
      !Array.isArray(payload) ||
      payload.length !== 9 ||
      payload.some((p) => typeof p !== 'string')
    )
      throw new Error('Invalid roster');
    const check = validateLineup(payload, state.players, state.games);
    if (!check.valid) throw new Error(check.errors.join(' '));
    state.draft = payload;
    state.saved = true;
    state.entries[0] = {
      ...state.entries[0],
      playerIds: payload,
      submittedAt: new Date().toISOString(),
      locked: false,
    };
  } else if (action === 'practice') {
    state.phase = 'upcoming';
    state.week = 8;
    state.saved = false;
    state.draft = Array(9).fill('');
    state.entries = state.entries.map((e, i) => ({
      ...e,
      locked: false,
      submittedAt: i === 0 ? null : e.submittedAt,
    }));
    state.games = state.games.map((g) => ({
      ...g,
      status: 'upcoming',
      homeScore: 0,
      awayScore: 0,
      clock: g.id === 'g1' ? '1:00 PM ET' : '4:25 PM ET',
    }));
    state.players = state.players.map((p) => ({ ...p, stats: {} }));
    state.events = [];
  } else if (action === 'lock') {
    if (state.phase !== 'upcoming') throw new Error('Slate already locked');
    state.entries = state.entries.map((e) => ({
      ...e,
      locked:
        !!e.submittedAt &&
        validateLineup(e.playerIds, state.players, state.games).valid,
    }));
    state.phase = 'live';
    state.games = state.games.map((g) => ({
      ...g,
      status: 'live',
      clock: 'Q1 · 15:00',
    }));
  } else if (action === 'tick') {
    if (state.phase !== 'live') throw new Error('No live games');
    state.tick++;
    const p = state.players[(state.tick * 7) % state.players.length];
    const before = fantasyScore(p.stats, p.position === 'DST');
    let detail = '';
    if (p.position === 'QB') {
      p.stats.passingYards = (p.stats.passingYards ?? 0) + 25;
      detail = '25 passing yards';
    } else if (p.position === 'DST') {
      p.stats.sacks = (p.stats.sacks ?? 0) + 1;
      detail = '1 sack';
    } else {
      p.stats.receptions = (p.stats.receptions ?? 0) + 1;
      p.stats.receivingYards = (p.stats.receivingYards ?? 0) + 17;
      detail = '1 reception, 17 receiving yards';
    }
    const game = state.games.find((g) => g.id === p.gameId)!;
    game.status = 'live';
    game.clock =
      'Q3 · ' +
      String(8 - (state.tick % 8)).padStart(2, '0') +
      ':' +
      String(59 - (state.tick % 60)).padStart(2, '0');
    state.events = [
      {
        id: `event-${state.tick}`,
        text: `${p.name} · ${detail}`,
        delta:
          Math.round(
            (fantasyScore(p.stats, p.position === 'DST') - before) * 100,
          ) / 100,
        time: new Date().toISOString(),
      },
      ...state.events,
    ].slice(0, 20);
  } else if (action === 'finish') {
    state.games = state.games.map((g) => ({
      ...g,
      status: 'final',
      clock: 'FINAL',
    }));
    return finalizeDemo(state);
  } else if (action === 'settings') {
    if (state.phase !== 'upcoming')
      throw new Error(
        'Scoring settings are frozen for an active or completed week.',
      );
    const p = payload as { name: string; percentage: number; maximum: number };
    if (!p.name?.trim() || p.name.length > 60)
      throw new Error('Enter a league name under 60 characters');
    scoringPositions(10, p.percentage, p.maximum);
    state.leagueName = p.name.trim();
    state.settings = {
      ...state.settings,
      percentage: p.percentage,
      maximum: p.maximum,
    };
  } else if (action !== 'draft') throw new Error('Unknown demo action');
  return state;
}

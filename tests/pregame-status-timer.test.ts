import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { showPregameSubmissionStatus } from '../lib/features/game-day/pregame-status';
import type { GameDayViewModel } from '../lib/features/game-day/game-day-view-model';

void test('one kickoff timer, visibility reconciliation and cleanup; no repeating page clock', () => {
  let now = Date.parse('2026-10-18T16:00:00Z');
  const kickoff = '2026-10-18T17:00:00Z';
  const timers = new Map<number, { callback: () => void; delay: number }>();
  const events = new Map<string, () => void>();
  let nextId = 0;
  let state = now;
  let cleanup: (() => void) | undefined;
  const model = {
    context: {
      leagueId: 'league',
      slateId: 'current',
      firstKickoff: kickoff,
      status: 'upcoming',
    },
    historical: false,
    phase: 'upcoming',
    games: [{ status: 'upcoming' }],
  } as GameDayViewModel;
  const loaded = {
    exports: {} as { usePregameStatus: (model: GameDayViewModel) => boolean },
  };
  const target = {
    addEventListener: (event: string, callback: () => void) =>
      events.set(event, callback),
    removeEventListener: (event: string) => events.delete(event),
  };
  class Clock extends Date {
    static now() {
      return now;
    }
  }
  runInNewContext(
    ts.transpileModule(
      readFileSync(
        new URL(
          '../components/game-day/use-pregame-status.ts',
          import.meta.url,
        ),
        'utf8',
      ),
      {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
      },
    ).outputText,
    {
      module: loaded,
      exports: loaded.exports,
      Date: Clock,
      document: target,
      window: target,
      setTimeout: (callback: () => void, delay: number) => {
        const id = ++nextId;
        timers.set(id, { callback, delay });
        return id;
      },
      clearTimeout: (id: number) => timers.delete(id),
      require: (name: string) => {
        if (name === 'react')
          return {
            useState: () => [
              state,
              (value: number) => {
                state = value;
              },
            ],
            useEffect: (effect: () => () => void) => {
              if (!cleanup) cleanup = effect();
            },
          };
        if (name.endsWith('pregame-status'))
          return { showPregameSubmissionStatus };
        throw Error(`Unexpected timer dependency ${name}`);
      },
    },
  );
  assert.equal(loaded.exports.usePregameStatus(model), true);
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].delay, 3_600_000);
  now = Date.parse(kickoff);
  [...timers.values()][0].callback();
  assert.equal(timers.size, 0);
  assert.equal(loaded.exports.usePregameStatus(model), false);
  events.get('visibilitychange')!();
  assert.equal(timers.size, 0);
  cleanup!();
  assert.equal(events.size, 0);
  assert.equal(timers.size, 0);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  diagnoseSalaryModelEconomics,
  priceSalaryPool,
  SALARY_V2_BANDS,
  SALARY_V2_SPEC_CONFIG,
  SALARY_V2_PROVISIONAL_REFERENCE_CONFIG,
  type SalaryCandidate,
  type SalaryModelConfig,
  type SalaryPoolResult,
  type SalaryPublicationContext,
} from '../lib/domain/salary-v2';
import { salaryFor, SALARY_MODEL_VERSION } from '../lib/domain/salary';
import type {
  Position,
  PlayerProjection,
} from '../lib/domain/projection-types';

const POSITIONS: Position[] = ['QB', 'RB', 'WR', 'TE', 'DST'];
function slate(count = 40): SalaryCandidate[] {
  return POSITIONS.flatMap((position, p) =>
    Array.from({ length: count }, (_, i) => ({
      playerId: `${position}-${i.toString().padStart(3, '0')}`,
      position,
      projectedFp: 2 + (28 * i) / (count - 1),
      projectionId: p * count + i + 1,
      eligible: true,
      requiresReview: false,
      confidence: 0.8,
      gameId: `game-${i % 8}`,
    })),
  );
}
const gate = (result: SalaryPoolResult, code: string, position?: Position) => {
  const found = result.publicationGates.find(
    (g) => g.code === code && g.position === position,
  );
  assert.ok(found, `missing gate ${code} ${position ?? ''}`);
  return found;
};
const one = (overrides: Partial<SalaryCandidate> = {}): SalaryCandidate => ({
  playerId: 'test',
  position: 'RB',
  projectedFp: 22,
  projectionId: 1,
  eligible: true,
  requiresReview: false,
  ...overrides,
});
const contextFor = (pool: SalaryCandidate[]): SalaryPublicationContext => ({
  projectionValidationPassed: true,
  projectionValidationReportId: 'test-projection-validation',
  selectedPublishedProjectionRunId: 'test-published-run',
  publishedProjections: pool.map((p) => ({
    projectionId: p.projectionId,
    playerId: p.playerId,
    gameId: p.gameId!,
  })),
});
const validatedFixtureConfig = (): SalaryModelConfig => ({
  ...SALARY_V2_PROVISIONAL_REFERENCE_CONFIG,
  version: 'test-fixture-only-validated',
  validation: {
    status: 'validated',
    reportId: 'test-only-not-real-validation',
    notes: 'Test fixture only.',
  },
});

void test('literal model diagnostic reproduces infeasibility for every FLEX position', () => {
  const diagnostics = diagnoseSalaryModelEconomics();
  assert.deepEqual(
    diagnostics.map((d) => d.saturatedCost),
    [78_000, 78_000, 76_000],
  );
  assert.deepEqual(
    diagnostics.map((d) => d.roundedCostAtMinimumAlpha),
    [73_200, 73_200, 71_300],
  );
  assert.equal(diagnostics[0].alphaForTarget, 63 / 103);
  assert.equal(diagnostics[2].alphaForTarget, 0.64);
  assert.ok(diagnostics.every((d) => !d.upperCostGateReachable));
});

void test('literal implementation reproduces failed top-cost gate without relaxing alpha', () => {
  const result = priceSalaryPool(slate());
  assert.equal(result.configVersion, SALARY_V2_SPEC_CONFIG.version);
  assert.equal(result.lineups.highestProjected!.totalSalary, 71_300); // best projection uses TE FLEX
  assert.equal(result.diagnostics.calibration.alpha, 0.9);
  assert.equal(
    result.diagnostics.calibration.analyticAlphaBeforeFinalConstraints,
    0.64,
  );
  assert.equal(gate(result, 'top_lineup_cost').passed, false);
  assert.ok(
    result.diagnostics.issues.some(
      (i) => i.code === 'calibration_target_unreachable',
    ),
  );
  assert.equal(result.publishable, false);
});

void test('reference maxima are algebraic, explicit, versioned and always provisional by default', () => {
  const config = SALARY_V2_PROVISIONAL_REFERENCE_CONFIG;
  for (const position of POSITIONS) {
    const band = SALARY_V2_BANDS[position];
    assert.equal(
      config.referenceMaximums[position],
      band.minimum + (63 / 103) * (band.maximum - band.minimum),
    );
  }
  const result = priceSalaryPool(slate(), { config });
  // Equal prices can move several roster slots at once; $58k need not be an
  // attainable point on the $100 grid. Nine independent rounds allow $450.
  assert.ok(
    Math.abs(result.lineups.highestProjected!.totalSalary - 58_000) <= 450,
  );
  assert.equal(gate(result, 'top_lineup_cost').passed, true);
  assert.equal(gate(result, 'salary_configuration_validated').passed, false);
  assert.equal(result.publishable, false);
  assert.equal(result.parameters.config.validation.status, 'provisional');
  assert.match(
    result.parameters.config.validation.notes,
    /NOT empirically calibrated/,
  );
  assert.throws(
    () =>
      priceSalaryPool([], {
        config: { ...config, validation: validatedFixtureConfig().validation },
      }),
    /new configuration version/,
  );
});

void test('literal and provisional reference modes retain gates across multiple slate sizes', () => {
  for (const count of [4, 8, 10, 20, 40, 100]) {
    const pool = slate(count);
    const literal = priceSalaryPool(pool);
    const reference = priceSalaryPool(pool, {
      config: SALARY_V2_PROVISIONAL_REFERENCE_CONFIG,
    });
    for (const result of [literal, reference]) {
      assert.ok(result.lineups.cheapest);
      assert.ok(result.lineups.bestUnderCap);
      assert.ok(
        result.diagnostics.calibration.alpha >= 0.9 &&
          result.diagnostics.calibration.alpha <= 1.1,
      );
      assert.equal(result.publishable, false);
      for (const player of result.players) {
        const band = SALARY_V2_BANDS[player.position];
        assert.ok(
          player.salary >= band.minimum && player.salary <= band.maximum,
        );
        assert.equal(player.salary % 100, 0);
      }
    }
    assert.equal(
      gate(literal, 'top_lineup_cost').passed,
      false,
      `literal count ${count}`,
    );
    assert.equal(
      gate(reference, 'top_lineup_cost').passed,
      true,
      `reference count ${count}`,
    );
  }
});

void test('nonlinear raw salary uses interpolated position P10/P90 without confidence pricing', () => {
  const pool = slate(10);
  const result = priceSalaryPool(pool);
  for (const position of POSITIONS) {
    const group = result.players.filter((p) => p.position === position);
    assert.equal(group[0].anchorSource, 'slate_percentiles');
    assert.ok(Math.abs(group[0].projectionAnchors.low - 4.8) < 1e-12);
    assert.ok(Math.abs(group[0].projectionAnchors.high - 27.2) < 1e-12);
    const p = group[5],
      band = SALARY_V2_BANDS[position];
    const q = (p.projectedFp - 4.8) / 22.4;
    assert.ok(
      Math.abs(
        p.rawSalary -
          (band.minimum +
            (band.maximum - band.minimum) * (0.2 * q + 0.8 * q ** 1.35)),
      ) < 1e-9,
    );
    assert.equal(group[0].rawSalary, band.minimum);
    assert.equal(group[9].rawSalary, band.maximum);
    assert.equal(p.smoothedSalary, p.rawSalary);
    for (let i = 1; i < group.length; i++)
      assert.ok(group[i].salary >= group[i - 1].salary);
  }
  const lowConfidence = priceSalaryPool(
    pool.map((p) => ({ ...p, confidence: 0.1 })),
  );
  assert.deepEqual(
    result.players.map((p) => p.salary),
    lowConfidence.players.map((p) => p.salary),
  );
});

void test('small, flat, and unsourced pools select explicit fallback projection anchors', () => {
  const small = priceSalaryPool(slate(9));
  assert.ok(
    POSITIONS.every(
      (p) => small.distributions[p].fallbackReason === 'fewer_than_ten_sourced',
    ),
  );
  const flat = priceSalaryPool(
    slate(12).map((p) => ({ ...p, projectedFp: 10 })),
  );
  assert.ok(
    POSITIONS.every(
      (p) =>
        flat.distributions[p].fallbackReason === 'projection_spread_below_two',
    ),
  );
  for (const position of POSITIONS) {
    assert.deepEqual(
      flat.distributions[position].projectionAnchors,
      SALARY_V2_SPEC_CONFIG.fallbackProjectionAnchors[position],
    );
    assert.equal(
      new Set(
        flat.players
          .filter((p) => p.position === position)
          .map((p) => p.salary),
      ).size,
      1,
    );
  }
  const unsourced = priceSalaryPool(
    slate(10).map((p) => ({ ...p, sourced: !p.playerId.endsWith('000') })),
  );
  assert.ok(
    POSITIONS.every((p) => unsourced.distributions[p].sourcedCount === 9),
  );
});

void test('ordinary caps survive smoothing, calibration, and final rounding at both edges', () => {
  const rising = priceSalaryPool([one({ previousSalary: 3_300 })]).players[0];
  assert.equal(rising.movement.cap, 660);
  assert.equal(rising.smoothedSalary, 3_960);
  assert.equal(rising.salary, 3_900); // nearest $4,000 would exceed the $660 cap
  assert.equal(rising.movement.roundingConstrained, true);
  const falling = priceSalaryPool([
    one({ previousSalary: 4_200, projectedFp: 0 }),
  ]).players[0];
  assert.equal(falling.smoothedSalary, 3_360);
  assert.equal(falling.salary, 3_400);
  assert.ok(falling.movement.withinCap);
  const fractional = priceSalaryPool([one({ previousSalary: 3_333 })])
    .players[0];
  assert.equal(fractional.salary, 3_900);
  assert.ok(Math.abs(fractional.movement.change!) <= fractional.movement.cap!);
});

void test('ordinary movement respects min($1500,20%) across full slates and repeated weeks', () => {
  let pool = slate().map((p, i) => ({
    ...p,
    previousSalary: SALARY_V2_BANDS[p.position].minimum + (i % 4) * 400,
  }));
  for (let week = 0; week < 4; week++) {
    const result = priceSalaryPool(pool, {
      config: SALARY_V2_PROVISIONAL_REFERENCE_CONFIG,
    });
    assert.equal(gate(result, 'movement_caps').passed, true);
    for (const player of result.players)
      assert.ok(
        Math.abs(player.salary - player.previousSalary!) <=
          Math.min(1_500, player.previousSalary! * 0.2),
      );
    pool = result.players.map((p) => ({
      ...p,
      previousSalary: p.salary,
      projectedFp: 32 - p.projectedFp,
    }));
  }
});

void test('movement exceptions use strict raw-ratio thresholds, never the clamped ratio', () => {
  for (const ratio of [0.7, 0.75, 1, 1.25, 1.3]) {
    const result = priceSalaryPool([
      one({ previousSalary: 4_000, opportunityRatioRaw: ratio }),
    ]);
    assert.equal(result.players[0].movement.cap, 800);
    assert.deepEqual(result.players[0].movement.exceptionReasons, []);
  }
  for (const ratio of [0, 0.6999, 1.3001, 2]) {
    const p = priceSalaryPool([
      one({ previousSalary: 4_000, opportunityRatioRaw: ratio }),
    ]).players[0];
    assert.equal(p.movement.cap, 2_500);
    assert.deepEqual(p.movement.exceptionReasons, [
      ratio < 0.7 ? 'opportunity_decrease' : 'opportunity_increase',
    ]);
    assert.ok(Math.abs(p.salary - 4_000) <= 2_500);
  }
  for (const flag of [
    'teamChanged',
    'positionChanged',
    'returnedFromExcludedStatus',
  ] as const) {
    const p = priceSalaryPool([one({ previousSalary: 4_000, [flag]: true })])
      .players[0];
    assert.equal(p.movement.cap, 2_500);
    assert.equal(p.movement.exceptionReasons.length, 1);
  }
});

void test('impossible movement/band intersections are excluded and block publication', () => {
  const result = priceSalaryPool([
    one({ position: 'DST', previousSalary: 9_500, positionChanged: true }),
  ]);
  assert.equal(result.players.length, 0);
  assert.equal(gate(result, 'movement_caps').passed, false);
  assert.equal(result.diagnostics.excluded[0].reason, 'movement_band_conflict');
});

void test('invalid IDs/numbers are diagnosed and unavailable/review rows never enter optimizers', () => {
  const pool = slate(10);
  const result = priceSalaryPool([
    ...pool,
    one({
      playerId: 'out',
      projectionId: 1_000,
      eligible: false,
      projectedFp: null,
    }),
    one({
      playerId: 'review',
      projectionId: 1_001,
      requiresReview: true,
      projectedFp: 100,
    }),
    one({ playerId: 'bad', projectionId: 1_002, projectedFp: NaN }),
  ]);
  assert.equal(
    result.players.some((p) => p.playerId === 'out'),
    false,
  );
  assert.equal(
    result.players.find((p) => p.playerId === 'review')!.selectable,
    false,
  );
  assert.equal(result.distributions.RB.sourcedCount, 10);
  for (const lineup of [
    result.lineups.cheapest,
    result.lineups.highestProjected,
    result.lineups.bestUnderCap,
  ])
    assert.ok(!lineup!.playerIds.includes('review'));
  assert.equal(gate(result, 'review_resolved').passed, false);
  assert.equal(gate(result, 'valid_inputs').passed, false);
  assert.equal(gate(result, 'eligible_selectable').passed, true);
  const duplicate = priceSalaryPool([one(), one({ position: 'WR' })]);
  assert.equal(duplicate.players.length, 0);
  for (const field of [
    'projectedFp',
    'projectionId',
    'previousSalary',
    'confidence',
    'opportunityRatioRaw',
  ] as const) {
    const bad = priceSalaryPool([one({ [field]: NaN })]);
    assert.equal(gate(bad, 'valid_inputs').passed, false, field);
  }
});

void test('publication requires projection validation and matching canonical projection lineage', () => {
  const pool = slate(20),
    context = contextFor(pool);
  const missing = priceSalaryPool(pool);
  assert.equal(gate(missing, 'projection_validation').passed, false);
  assert.equal(gate(missing, 'published_projection_lineage').passed, false);
  const present = priceSalaryPool(pool, { publicationContext: context });
  assert.equal(gate(present, 'projection_validation').passed, true);
  assert.equal(gate(present, 'published_projection_lineage').passed, true);
  assert.equal(present.publishable, false);
  for (const change of [
    { projectionValidationPassed: false },
    { projectionValidationReportId: '' },
  ])
    assert.equal(
      gate(
        priceSalaryPool(pool, {
          publicationContext: { ...context, ...change },
        }),
        'projection_validation',
      ).passed,
      false,
    );
  const wrongGame = context.publishedProjections.map((p, i) =>
    i ? p : { ...p, gameId: 'wrong-game' },
  );
  assert.equal(
    gate(
      priceSalaryPool(pool, {
        publicationContext: { ...context, publishedProjections: wrongGame },
      }),
      'published_projection_lineage',
    ).passed,
    false,
  );
  assert.equal(
    gate(
      priceSalaryPool(pool, {
        publicationContext: {
          ...context,
          selectedPublishedProjectionRunId: '',
        },
      }),
      'published_projection_lineage',
    ).passed,
    false,
  );
});

void test('only minimum frequency can be waived and its stored reason is returned', () => {
  const pool = slate(10).map((p) => ({ ...p, projectedFp: 0 }));
  const unwaived = priceSalaryPool(pool);
  assert.equal(gate(unwaived, 'minimum_salary_frequency', 'RB').passed, false);
  const waived = priceSalaryPool(pool, {
    minimumFrequencyWaivers: {
      RB: 'Reviewed sparse preseason slate',
      QB: '  ',
    },
  });
  assert.equal(gate(waived, 'minimum_salary_frequency', 'RB').passed, true);
  assert.equal(
    gate(waived, 'minimum_salary_frequency', 'RB').waiverReason,
    'Reviewed sparse preseason slate',
  );
  assert.equal(gate(waived, 'minimum_salary_frequency', 'QB').passed, false);
  assert.equal(gate(waived, 'top_decile_separation', 'RB').passed, false);
  assert.equal(waived.publishable, false);
});

void test('reference model reports remaining separation failures instead of hiding them', () => {
  const pool = slate();
  const result = priceSalaryPool(pool, {
    config: validatedFixtureConfig(),
    publicationContext: contextFor(pool),
  });
  assert.equal(gate(result, 'top_lineup_cost').passed, true);
  assert.equal(gate(result, 'top_decile_separation', 'QB').passed, false);
  assert.equal(result.publishable, false);
  assert.equal(gate(result, 'salary_configuration_validated').passed, true);
});

void test('a whole generated slate can pass unchanged gates with explicit test validation evidence', () => {
  // A generated piecewise-linear population, not a hand-selected lineup. This
  // exercises the success path; it is NOT empirical validation of the model.
  const pool = slate().map((p) => {
    const rank = (p.projectedFp! - 2) / 28;
    return {
      ...p,
      projectedFp:
        2 + 28 * (rank <= 0.5 ? rank * 0.6 : 0.3 + 1.4 * (rank - 0.5)),
    };
  });
  const result = priceSalaryPool(pool, {
    config: validatedFixtureConfig(),
    publicationContext: contextFor(pool),
  });
  assert.equal(result.publishable, true);
  assert.ok(result.publicationGates.every((g) => g.passed));
  assert.ok(result.publicationGates.every((g) => !g.waiverReason));
  assert.equal(result.players.length, pool.length);
  const blocked = priceSalaryPool(pool, {
    config: validatedFixtureConfig(),
    publicationContext: {
      ...contextFor(pool),
      projectionValidationPassed: false,
    },
  });
  assert.equal(blocked.publishable, false);
  assert.deepEqual(
    blocked.publicationGates.filter((g) => !g.passed).map((g) => g.code),
    ['projection_validation'],
  );
});

void test('empty pools produce explicit null diagnostics and fail roster gates', () => {
  const result = priceSalaryPool([]);
  assert.equal(result.lineups.cheapest, null);
  assert.equal(gate(result, 'roster_available').passed, false);
  assert.equal(gate(result, 'top_lineup_cost').passed, false);
  assert.equal(result.distributions.QB.minimumFrequency, null);
  assert.equal(result.diagnostics.calibration.reachableCostRange, null);
  assert.doesNotThrow(() => JSON.stringify(result));
});

void test('output is deterministic, serializable and does not mutate inputs/configuration', () => {
  const pool = slate(10).map((p) => Object.freeze(p));
  Object.freeze(pool);
  const result = priceSalaryPool(pool, {
    config: SALARY_V2_PROVISIONAL_REFERENCE_CONFIG,
  });
  assert.deepEqual(
    result,
    priceSalaryPool([...pool].reverse(), {
      config: SALARY_V2_PROVISIONAL_REFERENCE_CONFIG,
    }),
  );
  assert.deepEqual(result, JSON.parse(JSON.stringify(result)));
  result.parameters.config.fallbackProjectionAnchors = {
    ...result.parameters.config.fallbackProjectionAnchors,
    QB: { low: 0, high: 2 },
  };
  assert.equal(
    SALARY_V2_PROVISIONAL_REFERENCE_CONFIG.fallbackProjectionAnchors.QB.low,
    8,
  );
});

void test('projection contract maps raw movement features and V1 exports remain unchanged', () => {
  const projection = {
    playerId: 'p',
    position: 'RB',
    projectedFp: 12,
    eligible: true,
    requiresReview: false,
    confidence: 0.8,
    gameId: 'g',
    components: {
      opportunityRatioRaw: 1.6,
      opportunityRatio: 1.25,
      teamChanged: false,
      positionChanged: false,
    },
  } satisfies Pick<
    PlayerProjection,
    | 'playerId'
    | 'position'
    | 'projectedFp'
    | 'eligible'
    | 'requiresReview'
    | 'confidence'
    | 'gameId'
  > & {
    components: Pick<
      PlayerProjection['components'],
      | 'opportunityRatioRaw'
      | 'opportunityRatio'
      | 'teamChanged'
      | 'positionChanged'
    >;
  };
  const candidate: SalaryCandidate = {
    ...projection,
    ...projection.components,
    projectionId: 99,
    previousSalary: 4_000,
  };
  assert.equal(priceSalaryPool([candidate]).players[0].movement.cap, 2_500);
  assert.equal(SALARY_MODEL_VERSION, 'podium_projection_v1');
  assert.equal(salaryFor('QB', 20), 7_600);
});

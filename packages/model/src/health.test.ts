import { describe, expect, it } from 'vitest';

import { journeyHealth, metricHealth, stageHealth } from './health.js';
import type { HealthStatus, MetricHealth } from './health.js';
import {
  deepFreeze,
  emptyJourneySnapshot,
  FIXED_AT,
  fixtureId,
  IDS,
  mustApply,
  smallJourneySnapshot,
} from './testing/index.js';
import type { Id, JourneyRecords, JourneySnapshot, Metric, Outcome } from './types.js';

// --- Fixtures ----------------------------------------------------------------------------------

type Point = Metric['series'][number];

/** A time on a given day of October 2026, so `point(2, …)` is earlier than `point(9, …)`. */
const at = (day: number): string => `2026-10-${String(day).padStart(2, '0')}T12:00:00.000Z`;
const point = (day: number, value: number): Point => ({ at: at(day), value });

/** Metric ids sit in their own range, apart from the outcomes' and the journey's. */
const metricId = (n: number): Id => fixtureId(1000 + n);

interface MetricSpec {
  series?: Point[];
  threshold?: Metric['threshold'];
}

function makeMetric(n: number, spec: MetricSpec = {}): Metric {
  const { series = [], threshold } = spec;
  return {
    id: metricId(n),
    name: `Metric ${n}`,
    unit: 'minutes',
    source: 'manual',
    synthetic: true,
    series,
    ...(threshold === undefined ? {} : { threshold }),
  };
}

// Below 3 is on target. These three read the same way whatever their number.
const onTarget = (n: number): Metric =>
  makeMetric(n, { threshold: { op: '<', value: 3 }, series: [point(1, 2)] });
const offTarget = (n: number): Metric =>
  makeMetric(n, { threshold: { op: '<', value: 3 }, series: [point(1, 5)] });
const unknownTarget = (n: number): Metric => makeMetric(n, { series: [point(1, 5)] });

const recordsOf = (...metrics: Metric[]): JourneyRecords => ({
  evidence: {},
  metrics: Object.fromEntries(metrics.map((metric) => [metric.id, metric])),
});

/** Outcomes sit in their own range of ids too. Their order of ids is their order of `n`. */
function makeOutcome(n: number, stageId: Id, metricIds: Id[]): Outcome {
  return {
    id: fixtureId(500 + n),
    stageId,
    level: 'operations',
    statement: `Outcome ${n}`,
    metricIds,
  };
}

/** The small journey with these outcomes added in the order given, through the real command. */
function withOutcomes(...outcomes: Outcome[]): JourneySnapshot {
  let snapshot = smallJourneySnapshot;
  for (const outcome of outcomes) {
    snapshot = mustApply(snapshot, { type: 'addOutcome', outcome }).snapshot;
  }
  return snapshot;
}

const { arrive, assess, goHome } = IDS.stages;

/** What a metric reports, as a quick way to compare lists of them. */
const idsOf = (metrics: MetricHealth[]): Id[] => metrics.map((metric) => metric.metricId);
const statusesOf = (metrics: MetricHealth[]): HealthStatus[] =>
  metrics.map((metric) => metric.status);

// --- metricHealth ------------------------------------------------------------------------------

describe('metricHealth', () => {
  describe('with a threshold', () => {
    it.each<[string, '<' | '>', number, number, HealthStatus]>([
      ['below the limit of "<"', '<', 3, 2.7, 'on-target'],
      ['above the limit of "<"', '<', 3, 3.5, 'off-target'],
      ['equal to the limit of "<"', '<', 3, 3, 'off-target'],
      ['above the limit of ">"', '>', 85, 86, 'on-target'],
      ['below the limit of ">"', '>', 85, 82, 'off-target'],
      ['equal to the limit of ">"', '>', 85, 85, 'off-target'],
      ['zero against ">" 0', '>', 0, 0, 'off-target'],
      ['a negative value against "<" 0', '<', 0, -1, 'on-target'],
      ['a negative value against ">" 0', '>', 0, -1, 'off-target'],
    ])('is judged for %s', (_label, op, value, latest, status) => {
      const metric = makeMetric(1, { threshold: { op, value }, series: [point(1, latest)] });
      expect(metricHealth(metric)).toStrictEqual({
        metricId: metric.id,
        status,
        latest: { at: at(1), value: latest },
      });
    });

    it('reports the metric id', () => {
      expect(metricHealth(onTarget(7)).metricId).toBe(metricId(7));
    });
  });

  describe('which point is the latest', () => {
    const threshold = { op: '<', value: 5 } as const; // below 5 is on target

    it('is the one with the greatest `at`, however the series is ordered', () => {
      const series = [point(5, 1), point(2, 9), point(9, 8), point(3, 9)];
      const metric = makeMetric(1, { threshold, series });
      expect(metricHealth(metric)).toStrictEqual({
        metricId: metric.id,
        status: 'off-target',
        latest: { at: at(9), value: 8 },
      });
    });

    it('is not the last point when an earlier one has a later `at`', () => {
      const metric = makeMetric(1, { threshold, series: [point(9, 1), point(2, 9)] });
      expect(metricHealth(metric)).toStrictEqual({
        metricId: metric.id,
        status: 'on-target',
        latest: { at: at(9), value: 1 },
      });
    });

    it('is not the first point either', () => {
      const metric = makeMetric(1, { threshold, series: [point(2, 1), point(9, 9)] });
      expect(metricHealth(metric).latest).toStrictEqual({ at: at(9), value: 9 });
    });

    it('goes to the later point in the series on a tie', () => {
      const lastWins = makeMetric(1, {
        threshold,
        series: [point(4, 1), point(9, 1), point(9, 9)],
      });
      expect(metricHealth(lastWins)).toStrictEqual({
        metricId: lastWins.id,
        status: 'off-target',
        latest: { at: at(9), value: 9 },
      });

      const other = makeMetric(2, { threshold, series: [point(9, 9), point(9, 1), point(4, 9)] });
      expect(metricHealth(other)).toStrictEqual({
        metricId: other.id,
        status: 'on-target',
        latest: { at: at(9), value: 1 },
      });
    });

    it('compares times as instants, not as text', () => {
      // As text, "…:00Z" sorts after "…:00.500Z", but it is half a second earlier.
      const earlier = { at: '2026-10-17T12:00:00Z', value: 9 };
      const later = { at: '2026-10-17T12:00:00.500Z', value: 1 };
      const metric = makeMetric(1, { threshold, series: [later, earlier] });
      expect(metricHealth(metric).latest).toStrictEqual(later);
      expect(
        metricHealth(makeMetric(1, { threshold, series: [earlier, later] })).latest,
      ).toStrictEqual(later);
    });

    it('treats two spellings of one instant as a tie, so the later one in the series wins', () => {
      const plain = { at: '2026-10-17T12:00:00Z', value: 9 };
      const millis = { at: '2026-10-17T12:00:00.000Z', value: 1 };
      expect(
        metricHealth(makeMetric(1, { threshold, series: [plain, millis] })).latest,
      ).toStrictEqual(millis);
      expect(
        metricHealth(makeMetric(1, { threshold, series: [millis, plain] })).latest,
      ).toStrictEqual(plain);
    });

    it('lets a readable time beat one that cannot be read', () => {
      const readable = point(2, 1);
      const broken = { at: 'not a date', value: 9 };
      expect(
        metricHealth(makeMetric(1, { threshold, series: [readable, broken] })).latest,
      ).toStrictEqual(readable);
      expect(
        metricHealth(makeMetric(1, { threshold, series: [broken, readable] })).latest,
      ).toStrictEqual(readable);
    });

    it('is the only point of a series of one', () => {
      expect(
        metricHealth(makeMetric(1, { threshold, series: [point(6, 4)] })).latest,
      ).toStrictEqual(point(6, 4));
    });
  });

  describe('when it cannot be judged', () => {
    it('is unknown with no threshold, and still reports the latest point', () => {
      const metric = makeMetric(1, { series: [point(2, 1), point(9, 7), point(5, 3)] });
      expect(metricHealth(metric)).toStrictEqual({
        metricId: metric.id,
        status: 'unknown',
        latest: { at: at(9), value: 7 },
      });
    });

    it('is unknown with an empty series, and has no `latest` at all', () => {
      const metric = makeMetric(1, { threshold: { op: '<', value: 3 }, series: [] });
      const health = metricHealth(metric);
      expect(health).toStrictEqual({ metricId: metric.id, status: 'unknown' });
      expect('latest' in health).toBe(false);
    });

    it('is unknown with neither a threshold nor data', () => {
      const metric = makeMetric(1);
      expect(metricHealth(metric)).toStrictEqual({ metricId: metric.id, status: 'unknown' });
    });
  });

  describe('purity', () => {
    it('changes nothing on a deep-frozen metric, repeats itself and shares no objects with it', () => {
      const metric = deepFreeze(
        makeMetric(1, {
          threshold: { op: '<', value: 3 },
          series: [point(9, 2.7), point(2, 4), point(5, 3)],
        }),
      );
      const before = JSON.stringify(metric);
      const first = metricHealth(metric);
      const second = metricHealth(metric);

      expect(first).toStrictEqual(second);
      expect(JSON.stringify(metric)).toBe(before);
      expect(first.latest).toStrictEqual(point(9, 2.7));
      expect(first.latest).not.toBe(metric.series[0]);
      expect(Object.isFrozen(first.latest)).toBe(false);
    });
  });
});

// --- stageHealth -------------------------------------------------------------------------------

describe('stageHealth', () => {
  it('finds a stage’s metrics through its outcomes', () => {
    const snapshot = withOutcomes(
      makeOutcome(1, arrive, [metricId(1)]),
      makeOutcome(2, assess, [metricId(2)]),
    );
    const records = recordsOf(onTarget(1), offTarget(2));

    expect(stageHealth(snapshot, records, arrive)).toStrictEqual({
      stageId: arrive,
      status: 'on-target',
      metrics: [metricHealth(onTarget(1))],
    });
    expect(stageHealth(snapshot, records, assess)).toStrictEqual({
      stageId: assess,
      status: 'off-target',
      metrics: [metricHealth(offTarget(2))],
    });
  });

  it('counts only the stage’s own outcomes, and only metrics that outcomes name', () => {
    const snapshot = withOutcomes(
      makeOutcome(1, arrive, [metricId(1)]),
      makeOutcome(2, assess, [metricId(2)]),
    );
    // Metric 3 is in the records but no outcome names it.
    const records = recordsOf(onTarget(1), offTarget(2), offTarget(3));
    expect(idsOf(stageHealth(snapshot, records, arrive).metrics)).toStrictEqual([metricId(1)]);
  });

  it('counts a metric shared by two outcomes once', () => {
    const snapshot = withOutcomes(
      makeOutcome(1, arrive, [metricId(1), metricId(2)]),
      makeOutcome(2, arrive, [metricId(2), metricId(3)]),
    );
    const records = recordsOf(onTarget(1), offTarget(2), onTarget(3));
    const health = stageHealth(snapshot, records, arrive);
    expect(idsOf(health.metrics)).toStrictEqual([metricId(1), metricId(2), metricId(3)]);
    expect(statusesOf(health.metrics)).toStrictEqual(['on-target', 'off-target', 'on-target']);
  });

  it('counts a metric listed twice by one outcome once', () => {
    // The commands don't allow this, so the snapshot is edited by hand.
    const base = withOutcomes(makeOutcome(1, arrive, []));
    const outcome = makeOutcome(1, arrive, [metricId(1), metricId(1)]);
    const snapshot: JourneySnapshot = { ...base, outcomes: { [outcome.id]: outcome } };
    const health = stageHealth(snapshot, recordsOf(onTarget(1)), arrive);
    expect(idsOf(health.metrics)).toStrictEqual([metricId(1)]);
  });

  it('takes outcomes in id order, then each outcome’s metrics in list order', () => {
    // Added in the opposite order to their ids, so insertion order can't be what sorts them.
    const snapshot = withOutcomes(
      makeOutcome(3, arrive, [metricId(6), metricId(5)]),
      makeOutcome(1, arrive, [metricId(2), metricId(1)]),
      makeOutcome(2, arrive, [metricId(5), metricId(4), metricId(1)]),
    );
    const records = recordsOf(onTarget(1), onTarget(2), onTarget(4), onTarget(5), onTarget(6));
    // Outcome 1: 2, 1. Outcome 2: 5, 4 (1 is already in). Outcome 3: 6 (5 is already in).
    expect(idsOf(stageHealth(snapshot, records, arrive).metrics)).toStrictEqual([
      metricId(2),
      metricId(1),
      metricId(5),
      metricId(4),
      metricId(6),
    ]);
  });

  it('gives the same metrics whatever order the records were built in', () => {
    const outcomes = [
      makeOutcome(1, arrive, [metricId(2), metricId(1)]),
      makeOutcome(2, arrive, [metricId(3)]),
    ];
    const metrics = [onTarget(1), offTarget(2), onTarget(3)];
    const forward = stageHealth(withOutcomes(...outcomes), recordsOf(...metrics), arrive);
    const backward = stageHealth(
      withOutcomes(...outcomes.toReversed()),
      recordsOf(...metrics.toReversed()),
      arrive,
    );
    expect(backward).toStrictEqual(forward);
  });

  it('skips metric ids that are not in the records', () => {
    const snapshot = withOutcomes(
      makeOutcome(1, arrive, [metricId(9), metricId(1), metricId(8)]),
      makeOutcome(2, arrive, [metricId(7)]),
    );
    const health = stageHealth(snapshot, recordsOf(offTarget(1)), arrive);
    expect(health).toStrictEqual({
      stageId: arrive,
      status: 'off-target',
      metrics: [metricHealth(offTarget(1))],
    });
  });

  it('is unknown, with no metrics, when every metric id is unresolved', () => {
    const snapshot = withOutcomes(makeOutcome(1, arrive, [metricId(8), metricId(9)]));
    expect(stageHealth(snapshot, recordsOf(onTarget(1)), arrive)).toStrictEqual({
      stageId: arrive,
      status: 'unknown',
      metrics: [],
    });
  });

  it('does not take a name that only exists on every object as a metric id', () => {
    // The commands only allow ULIDs, so the snapshot is edited by hand.
    const base = withOutcomes(makeOutcome(1, arrive, []));
    const outcome = makeOutcome(1, arrive, ['constructor', '__proto__', 'toString']);
    const snapshot: JourneySnapshot = { ...base, outcomes: { [outcome.id]: outcome } };
    expect(stageHealth(snapshot, recordsOf(), arrive)).toStrictEqual({
      stageId: arrive,
      status: 'unknown',
      metrics: [],
    });
  });

  it('is unknown, with no metrics, for a stage with no outcomes', () => {
    const snapshot = withOutcomes(makeOutcome(1, arrive, [metricId(1)]));
    expect(stageHealth(snapshot, recordsOf(offTarget(1)), goHome)).toStrictEqual({
      stageId: goHome,
      status: 'unknown',
      metrics: [],
    });
  });

  it('is unknown, with no metrics, for an outcome with no metrics', () => {
    const snapshot = withOutcomes(makeOutcome(1, arrive, []));
    expect(stageHealth(snapshot, recordsOf(), arrive)).toStrictEqual({
      stageId: arrive,
      status: 'unknown',
      metrics: [],
    });
  });

  it('is unknown, with no metrics, for a stage that is not in the snapshot', () => {
    const snapshot = withOutcomes(makeOutcome(1, arrive, [metricId(1)]));
    const missing = fixtureId(999);
    expect(stageHealth(snapshot, recordsOf(offTarget(1)), missing)).toStrictEqual({
      stageId: missing,
      status: 'unknown',
      metrics: [],
    });
  });

  describe('the worst status wins', () => {
    const statusOf = (...metrics: Metric[]): HealthStatus => {
      const snapshot = withOutcomes(
        makeOutcome(
          1,
          arrive,
          metrics.map((metric) => metric.id),
        ),
      );
      return stageHealth(snapshot, recordsOf(...metrics), arrive).status;
    };

    it.each<[string, Metric[], HealthStatus]>([
      ['one on target', [onTarget(1)], 'on-target'],
      ['one off target', [offTarget(1)], 'off-target'],
      ['one unknown', [unknownTarget(1)], 'unknown'],
      ['two on target', [onTarget(1), onTarget(2)], 'on-target'],
      ['on target and off target', [onTarget(1), offTarget(2)], 'off-target'],
      ['off target and on target', [offTarget(1), onTarget(2)], 'off-target'],
      ['on target and unknown', [onTarget(1), unknownTarget(2)], 'on-target'],
      ['unknown and off target', [unknownTarget(1), offTarget(2)], 'off-target'],
      ['two unknown', [unknownTarget(1), unknownTarget(2)], 'unknown'],
      ['all three kinds', [unknownTarget(1), onTarget(2), offTarget(3), onTarget(4)], 'off-target'],
    ])('is %s', (_label, metrics, expected) => {
      expect(statusOf(...metrics)).toBe(expected);
    });

    it('looks at every outcome, not just the first', () => {
      const snapshot = withOutcomes(
        makeOutcome(1, arrive, [metricId(1)]),
        makeOutcome(2, arrive, [metricId(2)]),
      );
      expect(stageHealth(snapshot, recordsOf(onTarget(1), offTarget(2)), arrive).status).toBe(
        'off-target',
      );
    });
  });

  it('reports each metric as metricHealth does', () => {
    const rising = makeMetric(1, {
      threshold: { op: '>', value: 85 },
      series: [point(9, 82), point(2, 68)],
    });
    const snapshot = withOutcomes(makeOutcome(1, arrive, [rising.id]));
    expect(stageHealth(snapshot, recordsOf(rising), arrive).metrics).toStrictEqual([
      metricHealth(rising),
    ]);
  });
});

// --- journeyHealth -----------------------------------------------------------------------------

describe('journeyHealth', () => {
  it('has an entry for every stage, each the same as stageHealth gives', () => {
    // Only the first stage has any outcomes; the others still get an entry.
    const snapshot = withOutcomes(makeOutcome(1, arrive, [metricId(1)]));
    const records = recordsOf(onTarget(1));
    const health = journeyHealth(snapshot, records);

    expect(Object.keys(health.stages).toSorted()).toStrictEqual(
      [arrive, assess, goHome].toSorted(),
    );
    for (const stageId of [arrive, assess, goHome]) {
      expect(health.stages[stageId]).toStrictEqual(stageHealth(snapshot, records, stageId));
    }
    expect(health.stages[assess]).toStrictEqual({
      stageId: assess,
      status: 'unknown',
      metrics: [],
    });
  });

  it('has an entry for every stage when there are no outcomes at all', () => {
    const health = journeyHealth(smallJourneySnapshot, recordsOf());
    expect(Object.keys(health.stages)).toHaveLength(3);
    expect(health.status).toBe('unknown');
  });

  it('has no stages, and is unknown, for an empty journey', () => {
    expect(journeyHealth(emptyJourneySnapshot, recordsOf())).toStrictEqual({
      status: 'unknown',
      stages: {},
    });
  });

  it.each<[string, Metric[], HealthStatus]>([
    ['every stage on target', [onTarget(1), onTarget(2), onTarget(3)], 'on-target'],
    ['one stage off target', [onTarget(1), offTarget(2), onTarget(3)], 'off-target'],
    ['one stage on target among unknown ones', [unknownTarget(1), onTarget(2)], 'on-target'],
    ['one stage off target among unknown ones', [unknownTarget(1), offTarget(2)], 'off-target'],
    ['every stage unknown', [unknownTarget(1), unknownTarget(2), unknownTarget(3)], 'unknown'],
  ])('takes the worst of the stages: %s', (_label, metrics, expected) => {
    // Metric n sits on the nth stage.
    const stageIds = [arrive, assess, goHome];
    const outcomes = metrics.map((metric, index) =>
      makeOutcome(index + 1, stageIds[index] ?? arrive, [metric.id]),
    );
    const health = journeyHealth(withOutcomes(...outcomes), recordsOf(...metrics));
    expect(health.status).toBe(expected);
  });

  it('counts a metric shared by outcomes on two stages in both stages', () => {
    const snapshot = withOutcomes(
      makeOutcome(1, arrive, [metricId(1)]),
      makeOutcome(2, goHome, [metricId(1)]),
    );
    const health = journeyHealth(snapshot, recordsOf(offTarget(1)));
    expect(health.stages[arrive]?.status).toBe('off-target');
    expect(health.stages[goHome]?.status).toBe('off-target');
    expect(health.stages[assess]?.status).toBe('unknown');
    expect(health.status).toBe('off-target');
  });

  it('skips metric ids that are not in the records', () => {
    const snapshot = withOutcomes(
      makeOutcome(1, arrive, [metricId(9)]),
      makeOutcome(2, assess, [metricId(1)]),
    );
    const health = journeyHealth(snapshot, recordsOf(onTarget(1)));
    expect(health.stages[arrive]).toStrictEqual({
      stageId: arrive,
      status: 'unknown',
      metrics: [],
    });
    expect(health.status).toBe('on-target');
  });

  it('ignores outcomes on a stage that is not in the journey', () => {
    // A stage was removed; its outcome is left over by hand.
    const base = withOutcomes(makeOutcome(1, arrive, [metricId(1)]));
    const stray = makeOutcome(2, fixtureId(999), [metricId(2)]);
    const snapshot: JourneySnapshot = {
      ...base,
      outcomes: { ...base.outcomes, [stray.id]: stray },
    };
    const health = journeyHealth(snapshot, recordsOf(onTarget(1), offTarget(2)));
    expect(health.status).toBe('on-target');
    expect(Object.keys(health.stages)).toHaveLength(3);
  });
});

// --- The frailty seed's four metrics -----------------------------------------------------------

describe('the frailty seed’s metrics, attached through outcomes', () => {
  // The seed's four metrics: their thresholds and series, with the stage each reaches through
  // its outcomes. Twelve weekly points, the last one at the fixed time.
  const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  const weekly = (values: number[]): Point[] =>
    values.map((value, index) => ({
      at: new Date(Date.parse(FIXED_AT) - (values.length - 1 - index) * WEEK_MS).toISOString(),
      value,
    }));

  const waitBeforeAnswer = {
    ...makeMetric(1, {
      threshold: { op: '<', value: 3 },
      series: weekly([4.2, 4.0, 3.9, 3.7, 3.8, 3.5, 3.3, 3.4, 3.1, 2.9, 2.8, 2.7]),
    }),
    name: 'Wait before a call is answered',
  };
  const feelSafe = {
    ...makeMetric(2, {
      threshold: { op: '>', value: 85 },
      series: weekly([68, 70, 69, 72, 74, 73, 76, 77, 79, 78, 80, 82]),
    }),
    name: 'People who feel safe at home after leaving hospital',
  };
  const emergencyAdmissions = {
    ...makeMetric(3, {
      threshold: { op: '<', value: 30 },
      series: weekly([42, 41, 43, 40, 39, 38, 37, 36, 35, 34, 33, 32]),
    }),
    name: 'Emergency admissions for people with frailty',
  };
  const medicinesLists = {
    ...makeMetric(4, {
      threshold: { op: '>', value: 90 },
      series: weekly([55, 58, 62, 64, 67, 71, 73, 78, 80, 83, 86, 88]),
    }),
    name: 'Medicines lists agreed within a week of the home visit',
  };
  const allMetrics = [waitBeforeAnswer, feelSafe, emergencyAdmissions, medicinesLists];

  // The seed's five stages. `Stay well` has an outcome but no metric.
  const stage = {
    stayWell: fixtureId(200),
    accessCare: fixtureId(201),
    caredFor: fixtureId(202),
    manageChange: fixtureId(203),
    returnHome: fixtureId(204),
  };
  const stageNames: [Id, string][] = [
    [stage.stayWell, 'Stay well'],
    [stage.accessCare, 'Access care'],
    [stage.caredFor, 'Cared for'],
    [stage.manageChange, 'Manage change'],
    [stage.returnHome, 'Return home'],
  ];

  /** Emergency admissions reaches two stages, through two outcomes. */
  const outcomes = [
    makeOutcome(10, stage.stayWell, []),
    makeOutcome(11, stage.accessCare, [emergencyAdmissions.id]), // fewer-avoidable-admissions
    makeOutcome(12, stage.accessCare, [waitBeforeAnswer.id]), // calls-answered-quickly
    makeOutcome(13, stage.caredFor, [medicinesLists.id]), // medicines-agreed
    makeOutcome(14, stage.manageChange, [emergencyAdmissions.id]), // changes-caught-early
    makeOutcome(15, stage.returnHome, [feelSafe.id]), // safe-in-first-weeks
  ];

  function seedJourney(): JourneySnapshot {
    let snapshot = emptyJourneySnapshot;
    for (const [index, [id, name]] of stageNames.entries()) {
      snapshot = mustApply(snapshot, {
        type: 'addStage',
        stage: { id, name, intendedOutcome: `${name} goes well`, order: index },
      }).snapshot;
    }
    for (const outcome of outcomes) {
      snapshot = mustApply(snapshot, { type: 'addOutcome', outcome }).snapshot;
    }
    return snapshot;
  }

  it('reads each metric against its target by its latest point', () => {
    expect(metricHealth(waitBeforeAnswer)).toStrictEqual({
      metricId: waitBeforeAnswer.id,
      status: 'on-target',
      latest: { at: FIXED_AT, value: 2.7 },
    });
    expect(metricHealth(feelSafe)).toStrictEqual({
      metricId: feelSafe.id,
      status: 'off-target',
      latest: { at: FIXED_AT, value: 82 },
    });
    expect(metricHealth(emergencyAdmissions)).toStrictEqual({
      metricId: emergencyAdmissions.id,
      status: 'off-target',
      latest: { at: FIXED_AT, value: 32 },
    });
    expect(metricHealth(medicinesLists)).toStrictEqual({
      metricId: medicinesLists.id,
      status: 'off-target',
      latest: { at: FIXED_AT, value: 88 },
    });
  });

  it('gives each stage its status and its metrics', () => {
    const snapshot = seedJourney();
    const records = recordsOf(...allMetrics);
    const health = journeyHealth(snapshot, records);

    // Stay well has no metric. Access care holds one on target and one off, so it is off.
    expect(health.stages[stage.stayWell]).toStrictEqual({
      stageId: stage.stayWell,
      status: 'unknown',
      metrics: [],
    });
    expect(health.stages[stage.accessCare]).toStrictEqual({
      stageId: stage.accessCare,
      status: 'off-target',
      // Outcome 11 comes before outcome 12.
      metrics: [metricHealth(emergencyAdmissions), metricHealth(waitBeforeAnswer)],
    });
    expect(health.stages[stage.caredFor]).toStrictEqual({
      stageId: stage.caredFor,
      status: 'off-target',
      metrics: [metricHealth(medicinesLists)],
    });
    expect(health.stages[stage.manageChange]).toStrictEqual({
      stageId: stage.manageChange,
      status: 'off-target',
      metrics: [metricHealth(emergencyAdmissions)],
    });
    expect(health.stages[stage.returnHome]).toStrictEqual({
      stageId: stage.returnHome,
      status: 'off-target',
      metrics: [metricHealth(feelSafe)],
    });
    expect(Object.keys(health.stages)).toHaveLength(5);
  });

  it('is off target for the journey, since only one of the four metrics is on target', () => {
    expect(journeyHealth(seedJourney(), recordsOf(...allMetrics)).status).toBe('off-target');
  });

  it('is on target for the whole journey only when every metric is', () => {
    // One new point each, later than the others, that meets the target: under 3, over 85, under
    // 30 and over 90.
    const newValues = [2.5, 90, 28, 95];
    const improved = allMetrics.map((metric, index) => ({
      ...metric,
      series: [...metric.series, { at: at(30), value: newValues[index] ?? 0 }],
    }));
    expect(improved.map((metric) => metricHealth(metric).status)).toStrictEqual([
      'on-target',
      'on-target',
      'on-target',
      'on-target',
    ]);

    const health = journeyHealth(seedJourney(), recordsOf(...improved));
    expect(health.status).toBe('on-target');
    // Stay well still has nothing to measure.
    expect(health.stages[stage.stayWell]?.status).toBe('unknown');
    expect(health.stages[stage.accessCare]?.status).toBe('on-target');
  });

  it('turns a stage on target as soon as its off-target metric does, even if the journey stays off', () => {
    // Emergency admissions reaches 28, under 30. Access care and Manage change turn on target.
    const better = {
      ...emergencyAdmissions,
      series: [...emergencyAdmissions.series, { at: at(30), value: 28 }],
    };
    const health = journeyHealth(
      seedJourney(),
      recordsOf(waitBeforeAnswer, feelSafe, better, medicinesLists),
    );
    expect(health.stages[stage.accessCare]?.status).toBe('on-target');
    expect(health.stages[stage.manageChange]?.status).toBe('on-target');
    expect(health.stages[stage.caredFor]?.status).toBe('off-target');
    expect(health.stages[stage.returnHome]?.status).toBe('off-target');
    expect(health.status).toBe('off-target');
  });
});

// --- Purity ------------------------------------------------------------------------------------

describe('purity', () => {
  it('changes nothing and throws nothing on deep-frozen input, and repeats itself', () => {
    const snapshot = deepFreeze(
      withOutcomes(
        makeOutcome(2, arrive, [metricId(2), metricId(1)]),
        makeOutcome(1, assess, [metricId(1), metricId(9)]),
      ),
    );
    const records = deepFreeze(recordsOf(onTarget(1), offTarget(2), unknownTarget(3)));
    const before = JSON.stringify([snapshot, records]);

    let first: ReturnType<typeof journeyHealth> | undefined;
    expect(() => {
      first = journeyHealth(snapshot, records);
      stageHealth(snapshot, records, arrive);
    }).not.toThrow();
    const second = journeyHealth(snapshot, records);

    expect(first).toStrictEqual(second);
    expect(first?.status).toBe('off-target');
    expect(JSON.stringify([snapshot, records])).toBe(before);
  });
});

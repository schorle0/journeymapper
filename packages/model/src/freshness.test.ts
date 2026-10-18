import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { daysSinceVerified, isStale } from './freshness.js';
import { DEFAULT_NOT_VERIFIED_DAYS, lint } from './lint.js';
import {
  deepFreeze,
  emptyJourneySnapshot,
  entityAt,
  FIXED_AT,
  fixedActor,
  fixedFreshness,
  IDS,
  mustApplyAll,
} from './testing/index.js';
import type { Freshness, JourneySnapshot } from './types.js';

// --- Fixtures ----------------------------------------------------------------------------------

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const NOW = FIXED_AT;
const NOW_MS = Date.parse(NOW);

/** The time this long before `now`. A negative length gives a time after it. */
const msBefore = (ms: number, nowMs = NOW_MS): string => new Date(nowMs - ms).toISOString();
const verifiedAt = (ms: number): Freshness => ({
  verifiedAt: msBefore(ms),
  verifiedBy: fixedActor,
});

// --- daysSinceVerified -------------------------------------------------------------------------

describe('daysSinceVerified', () => {
  it.each<[string, number, number]>([
    ['just now', 0, 0],
    ['one millisecond ago', 1, 0],
    ['an hour ago', HOUR_MS, 0],
    ['a millisecond short of a day', DAY_MS - 1, 0],
    ['exactly a day ago', DAY_MS, 1],
    ['a day and 23 hours ago', DAY_MS + 23 * HOUR_MS, 1],
    ['two days ago', 2 * DAY_MS, 2],
    ['exactly 90 days ago', 90 * DAY_MS, 90],
    ['a millisecond past 90 days', 90 * DAY_MS + 1, 90],
    ['91 days and 23 hours ago', 91 * DAY_MS + 23 * HOUR_MS, 91],
    ['a year ago', 365 * DAY_MS, 365],
  ])('counts whole days, rounded down, for %s', (_label, ageMs, days) => {
    expect(daysSinceVerified(verifiedAt(ageMs), NOW)).toBe(days);
  });

  it('is 0 for the fixed fixture freshness at its own time', () => {
    expect(daysSinceVerified(fixedFreshness, FIXED_AT)).toBe(0);
  });

  it.each<[string, number]>([
    ['a millisecond', -1],
    ['an hour', -HOUR_MS],
    ['a day', -DAY_MS],
    ['400 days', -400 * DAY_MS],
  ])('is never negative: verified %s after now is 0', (_label, ageMs) => {
    expect(daysSinceVerified(verifiedAt(ageMs), NOW)).toBe(0);
  });

  it('is 0 when a timestamp cannot be read', () => {
    expect(daysSinceVerified({ ...fixedFreshness, verifiedAt: 'not a date' }, NOW)).toBe(0);
    expect(daysSinceVerified(verifiedAt(400 * DAY_MS), 'not a date')).toBe(0);
  });

  it('changes nothing on a deep-frozen input, and repeats itself', () => {
    const freshness = deepFreeze(verifiedAt(12 * DAY_MS));
    const before = JSON.stringify(freshness);
    expect(daysSinceVerified(freshness, NOW)).toBe(12);
    expect(daysSinceVerified(freshness, NOW)).toBe(12);
    expect(JSON.stringify(freshness)).toBe(before);
  });
});

// --- isStale -----------------------------------------------------------------------------------

describe('isStale', () => {
  describe('with the default limit of 90 days', () => {
    it('is stale after more than 90 days', () => {
      expect(isStale(verifiedAt(91 * DAY_MS), NOW)).toBe(true);
      expect(isStale(verifiedAt(120 * DAY_MS), NOW)).toBe(true);
      expect(isStale(verifiedAt(365 * DAY_MS), NOW)).toBe(true);
    });

    it('is not stale at exactly 90 days', () => {
      expect(isStale(verifiedAt(90 * DAY_MS), NOW)).toBe(false);
    });

    it('is stale one millisecond past 90 days', () => {
      expect(isStale(verifiedAt(90 * DAY_MS + 1), NOW)).toBe(true);
    });

    it('is not stale one millisecond short of 90 days, or well inside it', () => {
      expect(isStale(verifiedAt(90 * DAY_MS - 1), NOW)).toBe(false);
      expect(isStale(verifiedAt(89 * DAY_MS), NOW)).toBe(false);
      expect(isStale(verifiedAt(DAY_MS), NOW)).toBe(false);
      expect(isStale(verifiedAt(0), NOW)).toBe(false);
    });

    it('takes the default from the lint rule, which is 90', () => {
      expect(DEFAULT_NOT_VERIFIED_DAYS).toBe(90);
      const onTheLimit = verifiedAt(DEFAULT_NOT_VERIFIED_DAYS * DAY_MS);
      expect(isStale(onTheLimit, NOW)).toBe(false);
      expect(isStale(onTheLimit, NOW, 90)).toBe(false);
      expect(isStale(onTheLimit, NOW, undefined)).toBe(false);
      const pastIt = verifiedAt(DEFAULT_NOT_VERIFIED_DAYS * DAY_MS + 1);
      expect(isStale(pastIt, NOW)).toBe(true);
      expect(isStale(pastIt, NOW, undefined)).toBe(true);
    });
  });

  describe('when it is verified after now', () => {
    it.each<[string, number]>([
      ['a millisecond', -1],
      ['a day', -DAY_MS],
      ['400 days', -400 * DAY_MS],
    ])('is not stale %s later', (_label, ageMs) => {
      expect(isStale(verifiedAt(ageMs), NOW)).toBe(false);
      expect(isStale(verifiedAt(ageMs), NOW, 0)).toBe(false);
    });
  });

  describe('with notVerifiedDays', () => {
    it('is stale at 31 days and not at 30 days when the limit is 30', () => {
      expect(isStale(verifiedAt(31 * DAY_MS), NOW, 30)).toBe(true);
      expect(isStale(verifiedAt(30 * DAY_MS), NOW, 30)).toBe(false);
      expect(isStale(verifiedAt(30 * DAY_MS + 1), NOW, 30)).toBe(true);
    });

    it('moves the limit both ways', () => {
      expect(isStale(verifiedAt(60 * DAY_MS), NOW)).toBe(false);
      expect(isStale(verifiedAt(60 * DAY_MS), NOW, 30)).toBe(true);
      expect(isStale(verifiedAt(120 * DAY_MS), NOW, 365)).toBe(false);
      expect(isStale(verifiedAt(365 * DAY_MS), NOW, 365)).toBe(false);
      expect(isStale(verifiedAt(366 * DAY_MS), NOW, 365)).toBe(true);
    });

    it('is stale a millisecond after being verified when the limit is 0', () => {
      expect(isStale(verifiedAt(0), NOW, 0)).toBe(false);
      expect(isStale(verifiedAt(1), NOW, 0)).toBe(true);
    });

    it('counts a day as 24 hours, and allows part of a day', () => {
      expect(isStale(verifiedAt(12 * HOUR_MS), NOW, 0.5)).toBe(false);
      expect(isStale(verifiedAt(12 * HOUR_MS + 1), NOW, 0.5)).toBe(true);
      expect(isStale(verifiedAt(24 * HOUR_MS), NOW, 1)).toBe(false);
      expect(isStale(verifiedAt(24 * HOUR_MS + 1), NOW, 1)).toBe(true);
    });
  });

  it('is not stale when a timestamp cannot be read', () => {
    expect(isStale({ ...fixedFreshness, verifiedAt: 'not a date' }, NOW)).toBe(false);
    expect(isStale(verifiedAt(400 * DAY_MS), 'not a date')).toBe(false);
    expect(isStale({ ...fixedFreshness, verifiedAt: 'not a date' }, NOW, 0)).toBe(false);
  });

  it('is not stale for the fixed fixture freshness at its own time', () => {
    expect(isStale(fixedFreshness, FIXED_AT)).toBe(false);
  });

  it('changes nothing on a deep-frozen input, and repeats itself', () => {
    const freshness = deepFreeze(verifiedAt(120 * DAY_MS));
    const before = JSON.stringify(freshness);
    expect(isStale(freshness, NOW)).toBe(true);
    expect(isStale(freshness, NOW)).toBe(true);
    expect(JSON.stringify(freshness)).toBe(before);
  });
});

// --- Agreement with lint -----------------------------------------------------------------------

/** A journey with one stage, one lane and one element, which lint can only warn about for age. */
const oneElementSnapshot: JourneySnapshot = mustApplyAll(emptyJourneySnapshot, [
  {
    type: 'addStage',
    stage: {
      id: IDS.stages.arrive,
      name: 'Arrive',
      intendedOutcome: 'Settled on the ward',
      order: 0,
    },
  },
  {
    type: 'addLane',
    lane: { id: IDS.lanes.patient, kind: 'person', name: 'Patient', order: 0 },
  },
  {
    type: 'addElement',
    element: {
      id: IDS.elements.arriveOnWard,
      stageId: IDS.stages.arrive,
      laneId: IDS.lanes.patient,
      slot: 0,
      type: 'touchpoint',
      title: 'Arrive on the ward',
      ownerRole: 'Patient',
      freshness: fixedFreshness,
    },
  },
]);

/** The one-element journey with that element verified at `freshness`. */
function snapshotVerified(freshness: Freshness): JourneySnapshot {
  const element = entityAt(oneElementSnapshot.elements, IDS.elements.arriveOnWard);
  return { ...oneElementSnapshot, elements: { [element.id]: { ...element, freshness } } };
}

/** Whether lint reports `element-not-verified` for the one element. */
function lintSaysStale(freshness: Freshness, now: string, notVerifiedDays?: number): boolean {
  const issues = lint(snapshotVerified(freshness), {
    evidence: {},
    now,
    ...(notVerifiedDays === undefined ? {} : { notVerifiedDays }),
  });
  return issues.some((issue) => issue.rule === 'element-not-verified');
}

describe('agreement with the lint rule element-not-verified', () => {
  it('starts from a journey where the one element is the only thing lint could flag for age', () => {
    expect(lint(oneElementSnapshot, { evidence: {}, now: NOW })).toStrictEqual([]);
    expect(lintSaysStale(verifiedAt(91 * DAY_MS), NOW)).toBe(true);
    expect(lintSaysStale(verifiedAt(90 * DAY_MS), NOW)).toBe(false);
  });

  it('agrees on the exact boundary, for the default and for other limits', () => {
    for (const notVerifiedDays of [undefined, 0, 0.5, 1, 30, 90, 365]) {
      const days = notVerifiedDays ?? 90;
      const args = notVerifiedDays === undefined ? [] : ([notVerifiedDays] as const);
      for (const ageMs of [days * DAY_MS - 1, days * DAY_MS, days * DAY_MS + 1]) {
        const freshness = verifiedAt(Math.round(ageMs));
        expect(isStale(freshness, NOW, ...args)).toBe(lintSaysStale(freshness, NOW, ...args));
      }
    }
  });

  it('agrees with lint for random times around the boundary and a random limit (property)', () => {
    const nowMsArb = fc.integer({
      min: Date.parse('2020-01-01T00:00:00.000Z'),
      max: Date.parse('2035-01-01T00:00:00.000Z'),
    });
    const limitArb = fc.option(
      fc.oneof(
        fc.integer({ min: 0, max: 400 }),
        fc.double({ min: 0, max: 400, noNaN: true, noDefaultInfinity: true }),
      ),
      { nil: undefined },
    );
    // Either a few milliseconds either side of the limit, or anywhere from 400 days after now to
    // 800 days before it.
    const offsetArb = fc.oneof(
      fc.record({ kind: fc.constant('boundary' as const), delta: fc.integer({ min: -3, max: 3 }) }),
      fc.record({
        kind: fc.constant('anywhere' as const),
        delta: fc.integer({ min: -400 * DAY_MS, max: 800 * DAY_MS }),
      }),
    );

    let staleRuns = 0;
    let freshRuns = 0;
    fc.assert(
      fc.property(nowMsArb, limitArb, offsetArb, (nowMs, notVerifiedDays, offset) => {
        const ageMs =
          offset.kind === 'boundary'
            ? Math.round((notVerifiedDays ?? DEFAULT_NOT_VERIFIED_DAYS) * DAY_MS) + offset.delta
            : offset.delta;
        const now = new Date(nowMs).toISOString();
        const freshness: Freshness = { verifiedAt: msBefore(ageMs, nowMs), verifiedBy: fixedActor };
        const args = notVerifiedDays === undefined ? [] : ([notVerifiedDays] as const);

        const stale = isStale(freshness, now, ...args);
        expect(stale).toBe(lintSaysStale(freshness, now, ...args));
        if (stale) {
          staleRuns += 1;
        } else {
          freshRuns += 1;
        }
      }),
      { numRuns: 500 },
    );
    // The property was not decided by one side alone.
    expect(staleRuns).toBeGreaterThan(0);
    expect(freshRuns).toBeGreaterThan(0);
  });
});

// --- Properties of the day count ---------------------------------------------------------------

describe('daysSinceVerified and isStale together (properties)', () => {
  const nowMsArb = fc.integer({
    min: Date.parse('2020-01-01T00:00:00.000Z'),
    max: Date.parse('2035-01-01T00:00:00.000Z'),
  });
  const RUNS = { numRuns: 300 };

  it('counts k whole days for any age of k days plus part of a day', () => {
    fc.assert(
      fc.property(
        nowMsArb,
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: DAY_MS - 1 }),
        (nowMs, days, partOfDay) => {
          const freshness: Freshness = {
            verifiedAt: msBefore(days * DAY_MS + partOfDay, nowMs),
            verifiedBy: fixedActor,
          };
          expect(daysSinceVerified(freshness, new Date(nowMs).toISOString())).toBe(days);
        },
      ),
      RUNS,
    );
  });

  it('is 0 for anything verified at or after now', () => {
    fc.assert(
      fc.property(nowMsArb, fc.integer({ min: 0, max: 800 * DAY_MS }), (nowMs, afterMs) => {
        const freshness: Freshness = {
          verifiedAt: msBefore(-afterMs, nowMs),
          verifiedBy: fixedActor,
        };
        expect(daysSinceVerified(freshness, new Date(nowMs).toISOString())).toBe(0);
      }),
      RUNS,
    );
  });

  it('is never fewer days for a later now', () => {
    fc.assert(
      fc.property(
        nowMsArb,
        fc.integer({ min: -400 * DAY_MS, max: 800 * DAY_MS }),
        fc.integer({ min: 0, max: 400 * DAY_MS }),
        (nowMs, ageMs, laterBy) => {
          const freshness: Freshness = {
            verifiedAt: msBefore(ageMs, nowMs),
            verifiedBy: fixedActor,
          };
          const early = daysSinceVerified(freshness, new Date(nowMs).toISOString());
          const late = daysSinceVerified(freshness, new Date(nowMs + laterBy).toISOString());
          expect(Number.isInteger(early)).toBe(true);
          expect(early).toBeGreaterThanOrEqual(0);
          expect(late).toBeGreaterThanOrEqual(early);
        },
      ),
      RUNS,
    );
  });

  it('is stale exactly when the day count passes the limit, give or take the part day', () => {
    fc.assert(
      fc.property(
        nowMsArb,
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: -400 * DAY_MS, max: 800 * DAY_MS }),
        (nowMs, limit, ageMs) => {
          const freshness: Freshness = {
            verifiedAt: msBefore(ageMs, nowMs),
            verifiedBy: fixedActor,
          };
          const now = new Date(nowMs).toISOString();
          const days = daysSinceVerified(freshness, now);
          const stale = isStale(freshness, now, limit);
          // Past the limit by a whole day or more: stale. A day count short of it: not stale.
          if (days > limit) expect(stale).toBe(true);
          if (days < limit) expect(stale).toBe(false);
          // Stale means more than `limit` days, so the whole days are at least `limit`.
          if (stale) expect(days).toBeGreaterThanOrEqual(limit);
        },
      ),
      RUNS,
    );
  });
});

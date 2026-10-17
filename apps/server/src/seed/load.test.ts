import { LOCAL_USER, lint } from '@journeymapper/model';
import type { AnyCommand, Id, JourneyState } from '@journeymapper/model';
import { buildFrailtySeed, createSeedContext, seedId } from '@journeymapper/seed';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { BlueprintStore } from '../store/index.js';
import type { StoreResult } from '../store/index.js';
import { loadSeed } from './load.js';
import type { LoadedSeed } from './load.js';

// The M0 gate for the seed: it loads through the command log, produces exactly the lint warnings
// the plan expects, and replays to the same state.

const NOW = '2026-10-17T12:00:00.000Z';

const plan = buildFrailtySeed(createSeedContext(NOW));

function must<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

function journeyIdOf(seeded: LoadedSeed, key: string): Id {
  const id = seeded.journeyIds[key];
  if (id === undefined) {
    throw new Error(`Expected the seed to have a journey with the key "${key}".`);
  }
  return id;
}

function journeyOf(store: BlueprintStore, id: Id): JourneyState {
  const journey = store.getJourney(id);
  if (journey === undefined) {
    throw new Error(`Expected the store to hold the journey ${id}.`);
  }
  return journey;
}

/** A warning as a comparable string, so sets of `[rule, targetId]` can be sorted and compared. */
function warning(rule: string, targetId: Id): string {
  return `${rule} ${targetId}`;
}

describe('loadSeed', () => {
  let store: BlueprintStore;
  let seeded: LoadedSeed;
  let main: JourneyState;
  let child: JourneyState;

  beforeAll(() => {
    store = BlueprintStore.open(':memory:');
    seeded = must(loadSeed(store, { now: NOW }));
    main = journeyOf(store, journeyIdOf(seeded, 'frailty'));
    child = journeyOf(store, journeyIdOf(seeded, 'medicines'));
  });

  afterAll(() => {
    store.close();
  });

  it('gives the lint warnings the plan expects for each journey, and nothing else', () => {
    expect(plan.expectedLint).toHaveLength(3);
    for (const { key } of plan.journeys) {
      const { draft, records } = journeyOf(store, journeyIdOf(seeded, key));
      const actual = lint(draft, { evidence: records.evidence, now: NOW })
        .map((issue) => warning(issue.rule, issue.targetId))
        .toSorted();
      const expected = plan.expectedLint
        .filter((item) => item.journeyKey === key)
        .map((item) => warning(item.rule, seedId(item.targetKey)))
        .toSorted();
      expect(actual, `the warnings of the journey "${key}"`).toStrictEqual(expected);
    }
    const frailtyIssues = lint(main.draft, { evidence: main.records.evidence, now: NOW });
    const medicinesIssues = lint(child.draft, { evidence: child.records.evidence, now: NOW });
    expect(frailtyIssues).toHaveLength(3);
    expect(medicinesIssues).toStrictEqual([]);
  });

  it('replays the command log to exactly the state in the tables', () => {
    expect(store.rebuild()).toStrictEqual(store.state());
  });

  it('builds the service and the main journey the spec describes', () => {
    const service = store.getService(seeded.serviceId);
    expect(service?.name).toBe('Frailty pathway (demo)');
    expect(service?.journeyIds).toStrictEqual([
      journeyIdOf(seeded, 'frailty'),
      journeyIdOf(seeded, 'medicines'),
    ]);
    expect(Object.keys(seeded.journeyIds)).toStrictEqual(['frailty', 'medicines']);

    const { draft, records } = main;
    const stageNames = draft.journey.stageIds.map((id) => draft.stages[id]?.name);
    expect(stageNames).toStrictEqual([
      'Stay well',
      'Access care',
      'Cared for',
      'Manage change',
      'Return home',
    ]);
    expect(draft.journey.stageIds.map((id) => draft.stages[id]?.order)).toStrictEqual([
      0, 1, 2, 3, 4,
    ]);
    const laneNames = draft.journey.laneIds.map((id) => draft.lanes[id]?.name);
    expect(laneNames).toStrictEqual([
      'Person',
      'Frontstage',
      'Backstage',
      'Support',
      'Data',
      'AI agents',
    ]);
    expect(draft.journey.laneIds.map((id) => draft.lanes[id]?.order)).toStrictEqual([
      0, 1, 2, 3, 4, 5,
    ]);

    const elementCount = Object.keys(draft.elements).length;
    expect(elementCount).toBeGreaterThanOrEqual(24);
    expect(elementCount).toBeLessThanOrEqual(28);
    expect(Object.keys(draft.outcomes)).toHaveLength(6);
    expect(Object.keys(records.metrics)).toHaveLength(4);
    expect(draft.purpose?.hardLimits).toHaveLength(3);
    expect(Object.keys(draft.detailPages)).toHaveLength(1);

    const parents = Object.values(draft.elements).filter(
      (element) => element.childJourneyId !== undefined,
    );
    expect(parents.map((element) => element.childJourneyId)).toStrictEqual([
      journeyIdOf(seeded, 'medicines'),
    ]);
  });

  it('builds the child journey', () => {
    expect(child.draft.journey.serviceId).toBe(seeded.serviceId);
    expect(child.draft.journey.stageIds).toHaveLength(3);
    expect(Object.keys(child.draft.elements)).toHaveLength(8);
  });

  it('writes one log entry for every command, by the local user at the given time', () => {
    const log = store.readLog();
    const recordsAndCommands = plan.journeys.flatMap(({ journey, records, commands }) =>
      [...records, ...commands].map((command): [Id, AnyCommand] => [journey.id, command]),
    );
    expect(log).toHaveLength(1 + plan.journeys.length + recordsAndCommands.length);
    expect(seeded.entries).toBe(log.length);

    // The service, then every journey, then each journey's records and blueprint commands.
    expect(log.map((entry) => [entry.journeyId, entry.commands])).toStrictEqual([
      [null, [{ type: 'createService', service: plan.service }]],
      ...plan.journeys.map(({ journey }) => [null, [{ type: 'createJourney', journey }]]),
      ...recordsAndCommands.map(([journeyId, command]) => [journeyId, [command]]),
    ]);
    for (const entry of log) {
      expect(entry.kind).toBe('do');
      expect(entry.actor).toStrictEqual(LOCAL_USER);
      expect(entry.at).toBe(NOW);
    }
  });
});

describe('loadSeed failures', () => {
  let store: BlueprintStore;

  afterEach(() => {
    vi.restoreAllMocks();
    store.close();
  });

  it('refuses a second load into the same store and writes nothing more', () => {
    store = BlueprintStore.open(':memory:');
    must(loadSeed(store, { now: NOW }));
    const before = store.readLog().length;

    const again = loadSeed(store, { now: NOW });

    expect(again.ok).toBe(false);
    if (!again.ok) {
      expect(again.error.code).toBe('DUPLICATE_ID');
      expect(again.error.message).toMatch(/^The seed failed while creating the service: /);
    }
    expect(store.readLog()).toHaveLength(before);
  });

  it('names the journey when it cannot be created', () => {
    store = BlueprintStore.open(':memory:');
    // A service that already uses the main journey's id.
    must(
      store.execute(
        null,
        [
          {
            type: 'createService',
            service: { id: seedId('journey.frailty'), name: 'In the way', audience: 'Nobody' },
          },
        ],
        LOCAL_USER,
        NOW,
      ),
    );

    const result = loadSeed(store, { now: NOW });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('DUPLICATE_ID');
      expect(result.error.message).toMatch(
        /^The seed failed while creating the journey "frailty": /,
      );
    }
  });

  it('stops at the first failing command and names its journey and position', () => {
    store = BlueprintStore.open(':memory:');
    const [frailty] = plan.journeys;
    if (frailty === undefined) {
      throw new Error('Expected the plan to have a journey.');
    }
    const all: AnyCommand[] = [...frailty.records, ...frailty.commands];
    const failingPosition = frailty.records.length + 5;
    // The service and both journeys come first, then the main journey's commands.
    const failingCall = 1 + plan.journeys.length + failingPosition;
    const execute = store.execute.bind(store);
    let calls = 0;
    vi.spyOn(store, 'execute').mockImplementation((...args) => {
      calls += 1;
      if (calls === failingCall) {
        return { ok: false, error: { code: 'NOT_FOUND', message: 'Pretend failure.' } };
      }
      return execute(...args);
    });

    const result = loadSeed(store, { now: NOW });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('NOT_FOUND');
      const type = all[failingPosition - 1]?.type;
      expect(result.error.message).toBe(
        `The seed failed in the journey "frailty" at command ${failingPosition} of ${all.length} ("${type}"): Pretend failure.`,
      );
    }
    expect(calls).toBe(failingCall);
    expect(store.readLog()).toHaveLength(failingCall - 1);
  });

  it('returns an error for a time that is not a date', () => {
    store = BlueprintStore.open(':memory:');

    const result = loadSeed(store, { now: 'yesterday' });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_COMMAND');
    }
    expect(store.readLog()).toHaveLength(0);
  });
});

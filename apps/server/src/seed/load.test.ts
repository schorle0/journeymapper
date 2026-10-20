import {
  branchOverlay,
  branchSnapshot,
  computeGaps,
  describeGaps,
  journeyVersions,
  LOCAL_USER,
  lint,
  officialVersion,
} from '@journeymapper/model';
import type { AnyCommand, Branch, Gap, GapInput, Id, JourneyState } from '@journeymapper/model';
import { buildFrailtySeed, createSeedContext, seedId } from '@journeymapper/seed';
import type { SeedBranch } from '@journeymapper/seed';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { BlueprintStore } from '../store/index.js';
import type { StoreResult } from '../store/index.js';
import { loadSeed } from './load.js';
import type { LoadedSeed } from './load.js';

// The M0 gate for the seed: it loads through the command log, produces exactly the lint warnings
// the plan expects, and replays to the same state. From M3 it also releases version 1 of each
// journey and inserts the seed's branches, and the gaps and overlay marks they make match what
// the plan says by hand (BRANCH-CONTRACT 7 and 8).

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
    expect(plan.versions).toHaveLength(2);
    expect(log).toHaveLength(
      1 + plan.journeys.length + recordsAndCommands.length + plan.versions.length,
    );
    expect(seeded.entries).toBe(log.length);

    // The service, then every journey, then each journey's records and blueprint commands, then
    // the release of version 1 of each journey. Branches are not in the log.
    expect(log.map((entry) => [entry.journeyId, entry.commands])).toStrictEqual([
      [null, [{ type: 'createService', service: plan.service }]],
      ...plan.journeys.map(({ journey }) => [null, [{ type: 'createJourney', journey }]]),
      ...recordsAndCommands.map(([journeyId, command]) => [journeyId, [command]]),
      ...plan.versions.map(({ id, journeyKey, note }) => [
        null,
        [
          {
            type: 'releaseVersion',
            version: {
              id,
              journeyId: seedId(`journey.${journeyKey}`),
              number: 1,
              note,
              releasedAt: NOW,
            },
          },
        ],
      ]),
    ]);
    for (const entry of log) {
      expect(entry.kind).toBe('do');
      expect(entry.actor).toStrictEqual(LOCAL_USER);
      expect(entry.at).toBe(NOW);
    }
  });
});

function seedBranchOf(key: string): SeedBranch {
  const entry = plan.branches.find((candidate) => candidate.key === key);
  if (entry === undefined) {
    throw new Error(`Expected the plan to have a branch with the key "${key}".`);
  }
  return entry;
}

function branchInStore(store: BlueprintStore, key: string): Branch {
  const branch = store.getBranch(seedBranchOf(key).branch.id);
  if (branch === undefined) {
    throw new Error(`Expected the store to hold the branch "${key}".`);
  }
  return branch;
}

/** The ids in `ids` that belong to an element or a link of `display`, sorted. */
function elementsAndLinksIn(
  ids: ReadonlySet<Id>,
  display: { elements: Record<Id, unknown>; links: Record<Id, unknown> },
): Id[] {
  return [...ids]
    .filter((id) => Object.hasOwn(display.elements, id) || Object.hasOwn(display.links, id))
    .toSorted();
}

describe('loadSeed versions and branches', () => {
  let store: BlueprintStore;
  let seeded: LoadedSeed;

  beforeAll(() => {
    store = BlueprintStore.open(':memory:');
    seeded = must(loadSeed(store, { now: NOW }));
  });

  afterAll(() => {
    store.close();
  });

  it('releases version 1 of each journey, holding the draft as it was then', () => {
    expect(Object.keys(seeded.versionIds)).toStrictEqual(['frailty', 'medicines']);
    for (const { key, journey } of plan.journeys) {
      const planned = plan.versions.find((version) => version.journeyKey === key);
      const { draft } = journeyOf(store, journeyIdOf(seeded, key));

      expect(seeded.versionIds[key]).toBe(planned?.id);
      expect(store.getVersion(seeded.versionIds[key] ?? '')).toStrictEqual({
        id: planned?.id,
        journeyId: journey.id,
        number: 1,
        snapshot: draft,
        note: 'Version 1 (demo)',
        releasedAt: NOW,
      });
      expect(
        journeyVersions(store.state(), journey.id).map((version) => version.number),
      ).toStrictEqual([1]);
      expect(officialVersion(store.state(), journey.id)?.id).toBe(planned?.id);
      // The official version is derived, so releasing leaves the draft's journey as it was.
      expect(draft.journey.officialVersionId).toBeUndefined();
    }
  });

  it('inserts the four branches with the plan ids and statuses, in plan order', () => {
    expect(Object.keys(seeded.branchIds)).toStrictEqual([
      'nurse',
      'home-care-worker',
      'gp',
      'pending-account',
    ]);
    expect(plan.branches.map((entry) => entry.branch.status)).toStrictEqual([
      'shared',
      'shared',
      'shared',
      'pending',
    ]);
    for (const { key, journeyKey, branch } of plan.branches) {
      expect(seeded.branchIds[key]).toBe(branch.id);
      expect(branchInStore(store, key)).toStrictEqual(branch);
      expect(branch.baseVersionId).toBe(seeded.versionIds[journeyKey]);
    }
    expect(store.listBranches()).toHaveLength(4);
    expect(store.listBranches({ status: 'shared' })).toHaveLength(3);
    expect(store.listBranches({ status: 'pending' })).toHaveLength(1);
  });

  it('holds the versions in the state and replays to exactly that state', () => {
    expect(Object.keys(store.state().versions).toSorted()).toStrictEqual(
      Object.values(seeded.versionIds).toSorted(),
    );
    expect(store.rebuild()).toStrictEqual(store.state());
  });

  describe('gaps', () => {
    /** The frailty journey's gaps, worked out from the shared branches in the store. */
    function frailtyGaps(): { gaps: Gap[]; inputs: GapInput[]; shared: Branch[] } {
      const journeyId = journeyIdOf(seeded, 'frailty');
      const official = officialVersion(store.state(), journeyId);
      if (official === undefined) {
        throw new Error('Expected the frailty journey to have an official version.');
      }
      const shared = store.listBranches({ journeyId, status: 'shared' });
      const inputs = shared.map((branch): GapInput => {
        const state = branchSnapshot(store.state(), branch);
        if (!state.ok) {
          throw new Error(
            `Expected the branch ${branch.id} to have a state: ${state.error.message}`,
          );
        }
        return { branch, base: state.base, after: state.snapshot };
      });
      return { gaps: computeGaps(official, inputs), inputs, shared };
    }

    /** A gap as comparable plain values. */
    function summary(gap: Gap): [Gap['kind'], Id, Id | null, Id[]] {
      return [gap.kind, gap.stageId, gap.elementId ?? null, gap.branchIds];
    }

    it('makes exactly the gaps the plan expects, in the same order', () => {
      const { gaps } = frailtyGaps();
      const expected = plan.expectedGaps.map((gap): [Gap['kind'], Id, Id | null, Id[]] => [
        gap.kind,
        seedId(gap.stageKey),
        gap.elementKey === undefined ? null : seedId(gap.elementKey),
        gap.branchKeys.map((key) => seedBranchOf(key).branch.id),
      ]);

      expect(expected.length).toBeGreaterThanOrEqual(2);
      expect(gaps.map(summary)).toStrictEqual(expected);
      for (const gap of gaps) {
        expect(gap.journeyId).toBe(journeyIdOf(seeded, 'frailty'));
      }
      expect(new Set(gaps.map((gap) => gap.id)).size).toBe(gaps.length);
    });

    it('names each gap with the roles behind it, and flags the one that reached the threshold', () => {
      const official = officialVersion(store.state(), journeyIdOf(seeded, 'frailty'));
      const { gaps, inputs, shared } = frailtyGaps();
      if (official === undefined) {
        throw new Error('Expected the frailty journey to have an official version.');
      }
      const views = describeGaps(official, gaps, shared, inputs);

      expect(views.map((view) => view.gap)).toStrictEqual(gaps);
      expect(views.map((view) => view.roles)).toStrictEqual(
        plan.expectedGaps.map((gap) =>
          gap.branchKeys.map((key) => seedBranchOf(key).branch.authorRole),
        ),
      );
      expect(views.map((view) => view.reachedThreshold)).toStrictEqual(
        plan.expectedGaps.map(
          (gap) => gap.branchKeys.length >= official.snapshot.journey.gapThreshold,
        ),
      );
      expect(views.filter((view) => view.reachedThreshold)).toHaveLength(1);
      expect(views.every((view) => view.title !== '' && view.stageName !== '')).toBe(true);
    });

    it('leaves the pending account out of the gaps', () => {
      const { shared } = frailtyGaps();
      expect(shared.map((branch) => branch.status)).toStrictEqual(['shared', 'shared', 'shared']);
      expect(shared.map((branch) => branch.id)).not.toContain(
        seedBranchOf('pending-account').branch.id,
      );
    });
  });

  describe('overlay marks', () => {
    // Compared on elements and links only, as the plan's `expectedDiff` is: the marks also hold
    // stage, lane and journey ids, which the oracle doesn't list.
    for (const { key, expectedDiff } of plan.branches.filter(
      (entry) => entry.branch.status === 'shared',
    )) {
      it(`marks exactly the diff the plan expects for the "${key}" branch`, () => {
        if (expectedDiff === undefined) {
          throw new Error(`Expected the "${key}" branch to have an expected diff.`);
        }
        const branch = branchInStore(store, key);
        const version = store.getVersion(branch.baseVersionId);
        const state = branchSnapshot(store.state(), branch);
        if (!state.ok) {
          throw new Error(`Expected the "${key}" branch to have a state: ${state.error.message}`);
        }
        expect(state.base).toStrictEqual(version?.snapshot);

        const { display, marks } = branchOverlay(state.base, state.snapshot);
        const ids = (keys: string[]): Id[] => keys.map((item) => seedId(item)).toSorted();

        expect(elementsAndLinksIn(marks.added, display)).toStrictEqual(ids(expectedDiff.added));
        expect(elementsAndLinksIn(marks.removed, display)).toStrictEqual(ids(expectedDiff.removed));
        expect(elementsAndLinksIn(marks.changed, display)).toStrictEqual(ids(expectedDiff.changed));
        expect(elementsAndLinksIn(marks.moved, display)).toStrictEqual(ids(expectedDiff.moved));
        // Each moved element leaves one ghost at its old place.
        expect([...marks.ghosts.values()].toSorted()).toStrictEqual(ids(expectedDiff.moved));
      });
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

  it('stops when a version cannot be released, names it, and inserts no branch', () => {
    store = BlueprintStore.open(':memory:');
    const commandCount = plan.journeys.reduce(
      (count, { records, commands }) => count + records.length + commands.length,
      0,
    );
    // The service, the journeys and every command come first, then the first release.
    const failingCall = 1 + plan.journeys.length + commandCount + 1;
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
      expect(result.error.message).toBe(
        'The seed failed while releasing version 1 of the journey "frailty": Pretend failure.',
      );
    }
    expect(calls).toBe(failingCall);
    expect(store.readLog()).toHaveLength(failingCall - 1);
    expect(Object.keys(store.state().versions)).toStrictEqual([]);
    expect(store.listBranches()).toStrictEqual([]);
  });

  it('stops at the first branch that cannot be added and names it', () => {
    store = BlueprintStore.open(':memory:');
    const insertBranch = store.insertBranch.bind(store);
    let calls = 0;
    vi.spyOn(store, 'insertBranch').mockImplementation((branch) => {
      calls += 1;
      if (calls === 2) {
        return { ok: false, error: { code: 'INVALID_BRANCH', message: 'Pretend failure.' } };
      }
      return insertBranch(branch);
    });

    const result = loadSeed(store, { now: NOW });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_BRANCH');
      expect(result.error.message).toBe(
        'The seed failed while adding the branch "home-care-worker": Pretend failure.',
      );
    }
    expect(calls).toBe(2);
    // The versions were released before the first branch, so only the branches stop short.
    expect(Object.keys(store.state().versions)).toHaveLength(plan.versions.length);
    expect(store.listBranches().map((branch) => branch.id)).toStrictEqual([seedId('branch.nurse')]);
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

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  applyAll,
  branchOverlay,
  branchSnapshot,
  computeGaps,
  describeGaps,
  isStale,
  journeyVersions,
  LOCAL_USER,
  lint,
  officialVersion,
  proposalReview,
} from '@journeymapper/model';
import type {
  AnyCommand,
  Branch,
  Gap,
  GapInput,
  Id,
  JourneyState,
  Proposal,
  Version,
} from '@journeymapper/model';
import {
  buildFrailtySeed,
  createSeedContext,
  readSeedRenders,
  seedId,
  seedRenders,
} from '@journeymapper/seed';
import type { SeedBranch } from '@journeymapper/seed';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { seedWorkspace } from '../../../web/src/test/seed-state.js';
import { seedIfEmpty } from '../startup.js';
import { BlueprintStore } from '../store/index.js';
import type { StoreResult } from '../store/index.js';
import { loadSeed } from './load.js';
import type { LoadedSeed } from './load.js';

// The M0 gate for the seed: it loads through the command log, produces exactly the lint warnings
// the plan expects, and replays to the same state. From M3 it also releases version 1 of each
// journey and inserts the seed's branches, and the gaps and overlay marks they make match what
// the plan says by hand (BRANCH-CONTRACT 7 and 8). From M4 it also files the decision flow's
// history: a past release of the medicines journey, Claude's open proposal and the open
// investigation (DECISION-CONTRACT 7).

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

function versionOf(store: BlueprintStore, id: Id): Version {
  const version = store.getVersion(id);
  if (version === undefined) {
    throw new Error(`Expected the store to hold the version ${id}.`);
  }
  return version;
}

function proposalOf(store: BlueprintStore, id: Id): Proposal {
  const proposal = store.getProposal(id);
  if (proposal === undefined) {
    throw new Error(`Expected the store to hold the proposal ${id}.`);
  }
  return proposal;
}

/** The medicines journey's id in the plan, where the past release happens (B64). */
const MEDICINES_ID = seedId('journey.medicines');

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
    expect(plan.expectedLint).toHaveLength(5);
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
    expect(frailtyIssues).toHaveLength(5);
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
    // Eight in version 1, and the coordinator's checklist step from the past release.
    expect(Object.keys(child.draft.elements)).toHaveLength(9);
  });

  it('writes one log entry for every command, by the local user at the given time', () => {
    const log = store.readLog();
    const recordsAndCommands = plan.journeys.flatMap(({ journey, records, commands }) =>
      [...records, ...commands].map((command): [Id, AnyCommand] => [journey.id, command]),
    );
    const { pastRelease } = plan.flow;
    expect(plan.versions).toHaveLength(2);
    expect(log).toHaveLength(
      1 +
        plan.journeys.length +
        recordsAndCommands.length +
        plan.versions.length +
        pastRelease.commands.length +
        1,
    );
    expect(seeded.entries).toBe(log.length);

    // The service, then every journey, then each journey's records and blueprint commands, then
    // the release of version 1 of each journey, then the past release: the coordinator's changes
    // to the medicines draft and the merge's release of version 2. Branches, proposals, decisions
    // and investigations are not in the log.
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
      ...pastRelease.commands.map((command) => [MEDICINES_ID, [command]]),
      [
        null,
        [
          {
            type: 'releaseVersion',
            version: {
              id: pastRelease.versionId,
              journeyId: MEDICINES_ID,
              number: 2,
              note: pastRelease.decision.note,
              releasedAt: NOW,
              decisionId: pastRelease.decision.id,
            },
          },
        ],
      ],
    ]);
    for (const entry of log) {
      expect(entry.kind).toBe('do');
      expect(entry.actor).toStrictEqual(LOCAL_USER);
      expect(entry.at).toBe(NOW);
    }
  });
});

describe('loadSeed sources (M7-12)', () => {
  // What the frailty journey's six steps with sources hold, written by hand from the seed
  // (seed/src/frailty.ts): step title, then the labels in the order shown.
  const SOURCED: readonly (readonly [step: string, labels: readonly string[]])[] = [
    ['Review who is at risk', ['Frailty register guidance for practices']],
    ['Take the first call', ['Call-handling guide', 'Prompt card for the first call']],
    ['Decide how urgent it is', ['Duty nurses’ own triage rules of thumb']],
    ['Reconcile the medicines list', ['Medicines reconciliation standard operating procedure']],
    ['Pass the plan to the community team', ['Information-sharing agreement']],
    ['Decide if they are ready to go home', ['Local hospital discharge policy']],
  ];

  function sourcedStepsOf(draft: JourneyState['draft']): [string, string[]][] {
    return Object.values(draft.elements)
      .filter((element) => element.sources !== undefined)
      .map((element): [string, string[]] => [
        element.title,
        (element.sources ?? []).map((source) => source.label),
      ])
      .toSorted(([a], [b]) => a.localeCompare(b));
  }

  it('gives six steps their sources in the draft and in version 1, and the medicines journey none', () => {
    const store = BlueprintStore.open(':memory:');
    try {
      const seeded = must(loadSeed(store, { now: NOW }));
      const { draft } = journeyOf(store, journeyIdOf(seeded, 'frailty'));
      const expected = SOURCED.map(([step, labels]): [string, string[]] => [
        step,
        [...labels],
      ]).toSorted(([a], [b]) => a.localeCompare(b));
      expect(sourcedStepsOf(draft)).toStrictEqual(expected);

      const version = versionOf(store, seeded.versionIds.frailty ?? '');
      expect(sourcedStepsOf(version.snapshot)).toStrictEqual(expected);
      for (const element of Object.values(draft.elements)) {
        expect(version.snapshot.elements[element.id]?.sources, element.title).toStrictEqual(
          element.sources,
        );
      }
      const medicines = journeyOf(store, journeyIdOf(seeded, 'medicines'));
      expect(sourcedStepsOf(medicines.draft)).toStrictEqual([]);
    } finally {
      store.close();
    }
  });

  it('is stale for exactly one source at the seed’s clock, and fresh for the rest', () => {
    const store = BlueprintStore.open(':memory:');
    try {
      const seeded = must(loadSeed(store, { now: NOW }));
      const { draft } = journeyOf(store, journeyIdOf(seeded, 'frailty'));
      const sources = Object.values(draft.elements).flatMap((element) => element.sources ?? []);
      expect(sources).toHaveLength(7);
      expect(
        sources.filter((source) => isStale(source.freshness, NOW)).map((source) => source.label),
      ).toStrictEqual(['Local hospital discharge policy']);
    } finally {
      store.close();
    }
  });

  it('gives the same source ids when the seed is loaded into a second fresh store', () => {
    const first = BlueprintStore.open(':memory:');
    const second = BlueprintStore.open(':memory:');
    try {
      const firstSeeded = must(loadSeed(first, { now: NOW }));
      const secondSeeded = must(loadSeed(second, { now: NOW }));
      const idsOf = (store: BlueprintStore, seeded: LoadedSeed): Id[] =>
        Object.values(journeyOf(store, journeyIdOf(seeded, 'frailty')).draft.elements)
          .flatMap((element) => element.sources ?? [])
          .map((source) => source.id);
      const ids = idsOf(first, firstSeeded);
      expect(ids).toHaveLength(7);
      expect(new Set(ids).size).toBe(7);
      expect(idsOf(second, secondSeeded)).toStrictEqual(ids);
      for (const { key } of plan.journeys) {
        expect(second.state().journeys[journeyIdOf(secondSeeded, key)]).toStrictEqual(
          first.state().journeys[journeyIdOf(firstSeeded, key)],
        );
      }
      // The sources are in the plan's commands, so the log replays to the same state.
      expect(first.rebuild()).toStrictEqual(first.state());
    } finally {
      first.close();
      second.close();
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
      // Only the medicines journey's draft has moved on since: by the past release's commands.
      const later = key === plan.flow.pastRelease.journeyKey;
      const afterwards = later ? plan.flow.pastRelease.commands : [];

      expect(seeded.versionIds[key]).toBe(planned?.id);
      const version = versionOf(store, seeded.versionIds[key] ?? '');
      expect(version).toStrictEqual({
        id: planned?.id,
        journeyId: journey.id,
        number: 1,
        snapshot: version.snapshot,
        note: 'Version 1 (demo)',
        releasedAt: NOW,
      });
      const replayed = applyAll(version.snapshot, afterwards, LOCAL_USER);
      expect(replayed.ok ? replayed.snapshot : replayed.error).toStrictEqual(draft);
      expect(
        journeyVersions(store.state(), journey.id).map((released) => released.number),
      ).toStrictEqual(later ? [1, 2] : [1]);
      expect(officialVersion(store.state(), journey.id)?.id).toBe(
        later ? plan.flow.pastRelease.versionId : planned?.id,
      );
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
      [...Object.values(seeded.versionIds), seeded.flow.versionId].toSorted(),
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

describe('loadSeed decision flow', () => {
  const { pastRelease, openProposal, investigation } = plan.flow;
  const frailtyId = seedId('journey.frailty');

  let store: BlueprintStore;
  let seeded: LoadedSeed;

  beforeAll(() => {
    store = BlueprintStore.open(':memory:');
    seeded = must(loadSeed(store, { now: NOW }));
  });

  afterAll(() => {
    store.close();
  });

  it('reports the ids of the plan', () => {
    expect(seeded.flow).toStrictEqual({
      proposalIds: { release: pastRelease.proposal.id, open: openProposal.id },
      decisionId: pastRelease.decision.id,
      versionId: pastRelease.versionId,
      investigationId: investigation.id,
    });
  });

  it('releases version 2 of the medicines journey, linked to its decision', () => {
    expect(pastRelease.journeyKey).toBe('medicines');
    const version = versionOf(store, pastRelease.versionId);

    expect(version).toStrictEqual({
      id: pastRelease.versionId,
      journeyId: MEDICINES_ID,
      number: 2,
      snapshot: journeyOf(store, MEDICINES_ID).draft,
      note: pastRelease.decision.note,
      releasedAt: NOW,
      decisionId: pastRelease.decision.id,
    });
    expect(
      journeyVersions(store.state(), MEDICINES_ID).map((released) => released.number),
    ).toStrictEqual([1, 2]);
    expect(officialVersion(store.state(), MEDICINES_ID)?.id).toBe(pastRelease.versionId);
  });

  it('makes version 2 from version 1 as the plan says by hand', () => {
    const before = versionOf(store, seeded.versionIds.medicines ?? '');
    const after = versionOf(store, pastRelease.versionId);
    const { display, marks } = branchOverlay(before.snapshot, after.snapshot);
    const ids = (keys: string[]): Id[] => keys.map((item) => seedId(item)).toSorted();
    const { expectedDiff } = pastRelease;

    expect(elementsAndLinksIn(marks.added, display)).toStrictEqual(ids(expectedDiff.added));
    expect(elementsAndLinksIn(marks.removed, display)).toStrictEqual(ids(expectedDiff.removed));
    expect(elementsAndLinksIn(marks.changed, display)).toStrictEqual(ids(expectedDiff.changed));
    expect(elementsAndLinksIn(marks.moved, display)).toStrictEqual(ids(expectedDiff.moved));
  });

  it('leaves the frailty journey on version 1, so its shared branches still make their gaps', () => {
    expect(
      journeyVersions(store.state(), frailtyId).map((released) => released.number),
    ).toStrictEqual([1]);
    expect(officialVersion(store.state(), frailtyId)?.id).toBe(seeded.versionIds.frailty);
    expect(store.listBranches({ status: 'shared' })).toHaveLength(3);
    expect(store.listBranches({ status: 'proposed' })).toStrictEqual([]);
    // Claude's proposal is not from branches, so no branch changed.
    for (const { key, branch } of plan.branches) {
      expect(branchInStore(store, key)).toStrictEqual(branch);
    }
  });

  it('records the past decision as a double-loop merge by the local user', () => {
    expect(store.listDecisions()).toStrictEqual([
      {
        id: pastRelease.decision.id,
        proposalId: pastRelease.proposal.id,
        outcome: 'merge',
        rationale: pastRelease.decision.rationale,
        decidedBy: [LOCAL_USER.userId],
        loop: 'double',
        decidedAt: NOW,
        versionId: pastRelease.versionId,
      },
    ]);
  });

  it("files the person's proposal to release the draft, and the merge closes it", () => {
    const proposal = proposalOf(store, pastRelease.proposal.id);

    expect(proposal).toStrictEqual({
      id: pastRelease.proposal.id,
      journeyId: MEDICINES_ID,
      baseVersionId: seeded.versionIds.medicines,
      title: pastRelease.proposal.title,
      source: { kind: 'person', userId: LOCAL_USER.userId },
      commands: [],
      rationale: pastRelease.proposal.rationale,
      evidenceIds: [],
      impact: proposal.impact,
      status: 'decided',
      createdAt: NOW,
    });
    expect(proposal.impact.conflicts).toStrictEqual([]);
  });

  it("files Claude's proposal as open, with its evidence and no conflicts", () => {
    const proposal = proposalOf(store, openProposal.id);

    expect(proposal).toStrictEqual({
      id: openProposal.id,
      journeyId: frailtyId,
      baseVersionId: seeded.versionIds.frailty,
      title: openProposal.title,
      source: { kind: 'assistant' },
      commands: openProposal.commands,
      rationale: openProposal.rationale,
      evidenceIds: openProposal.evidenceIds,
      impact: proposal.impact,
      status: 'open',
      createdAt: NOW,
    });
    expect(openProposal.evidenceIds).toHaveLength(1);
    expect(proposal.impact.conflicts).toStrictEqual([]);
    expect(store.listProposals({ status: 'open' }).map((open) => open.id)).toStrictEqual([
      openProposal.id,
    ]);

    // It could be merged now: nothing blocks it.
    const reviewed = proposalReview(store.state(), proposal, NOW);
    expect(reviewed.ok ? reviewed.review.blocked : reviewed.error).toBeNull();
  });

  it('opens the investigation on the planned gap', () => {
    // The store only opens an investigation on a gap of the journey now, so loading at all shows
    // the gap exists.
    expect(store.listInvestigations()).toStrictEqual([
      {
        id: investigation.id,
        journeyId: frailtyId,
        gapId: investigation.gapId,
        elementId: investigation.elementId,
        hypothesis: investigation.hypothesis,
        ownerRole: 'Pharmacist',
        status: 'open',
        dueAt: investigation.dueAt,
        openedAt: NOW,
      },
    ]);
    expect(Date.parse(investigation.dueAt) - Date.parse(NOW)).toBe(14 * 86_400_000);
  });

  it('files, decides and investigates through the store as the plan says', () => {
    // The store keeps neither who filed a proposal nor which client Claude was, so the calls
    // themselves are checked: the person files and decides, Claude files its own, each at its time.
    const calls = BlueprintStore.open(':memory:');
    try {
      const fileProposal = vi.spyOn(calls, 'fileProposal');
      const decideProposal = vi.spyOn(calls, 'decideProposal');
      const openInvestigation = vi.spyOn(calls, 'openInvestigation');

      must(loadSeed(calls, { now: NOW }));

      expect(
        fileProposal.mock.calls.map(([input, actor, at]) => [
          input.source,
          input.commands,
          actor,
          at,
        ]),
      ).toStrictEqual([
        [{ kind: 'person' }, [], LOCAL_USER, pastRelease.proposal.createdAt],
        [
          { kind: 'assistant' },
          openProposal.commands,
          { kind: 'assistant', client: openProposal.client },
          openProposal.createdAt,
        ],
      ]);
      expect(openProposal.client).toBe('claude-code');
      expect(
        decideProposal.mock.calls.map(([id, input, actor, at]) => [id, input, actor, at]),
      ).toStrictEqual([
        [
          pastRelease.proposal.id,
          {
            outcome: 'merge',
            rationale: pastRelease.decision.rationale,
            loop: 'double',
            note: pastRelease.decision.note,
          },
          LOCAL_USER,
          pastRelease.decision.decidedAt,
        ],
      ]);
      expect(openInvestigation.mock.calls.map(([, at, id]) => [at, id])).toStrictEqual([
        [investigation.openedAt, investigation.id],
      ]);
    } finally {
      calls.close();
    }
  });

  it('writes no log entry for filing a proposal or opening an investigation', () => {
    const log = store.readLog();
    const merge = log.at(-1);

    // Only the merge's release is the decision's: the person's proposal carries no commands.
    expect(merge?.source).toStrictEqual({ kind: 'decision', decisionId: pastRelease.decision.id });
    expect(log.slice(0, -1).filter((entry) => entry.source !== undefined)).toStrictEqual([]);
    expect(log.filter((entry) => entry.at !== NOW)).toStrictEqual([]);
  });

  it("equals the web tests' seed workspace, which builds it in memory", () => {
    // `apps/web/src/test/seed-state.ts` applies the plan in the loader's order, past release
    // included, so component tests see the state the server would serve. The web's jsdom tests
    // can't open a store (node:sqlite), so the two are compared here.
    expect(seedWorkspace(NOW)).toStrictEqual(store.state());
  });

  it('replays the log to the state, with version 2 and its decision', () => {
    const rebuilt = store.rebuild();

    expect(rebuilt).toStrictEqual(store.state());
    expect(rebuilt.versions[pastRelease.versionId]?.decisionId).toBe(pastRelease.decision.id);
  });

  it('keeps the whole flow when a file is closed and opened again', () => {
    const dir = mkdtempSync(join(tmpdir(), 'journeymapper-seed-'));
    try {
      const path = join(dir, 'blueprint.sqlite');
      const file = BlueprintStore.open(path);
      const loaded = must(loadSeed(file, { now: NOW }));
      file.close();

      const reopened = BlueprintStore.open(path);
      try {
        expect(loaded.flow).toStrictEqual(seeded.flow);
        expect(reopened.state()).toStrictEqual(store.state());
        expect(reopened.rebuild()).toStrictEqual(reopened.state());
        expect(reopened.listProposals()).toStrictEqual(store.listProposals());
        expect(reopened.listDecisions()).toStrictEqual(store.listDecisions());
        expect(reopened.listInvestigations()).toStrictEqual(store.listInvestigations());
        expect(reopened.listBranches()).toStrictEqual(store.listBranches());
      } finally {
        reopened.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadSeed M8 content and drawings (M8-23)', () => {
  // The frailty journey's version 1 holds the cast, the touchpoints, eight scene pictures, five
  // feelings and two statuses (VISUAL-CONTRACT 8), and the drawings that ship with the seed are
  // stored in `renders`, outside the command log (B90, B96).
  const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

  function counts(snapshot: JourneyState['draft']) {
    const elements = Object.values(snapshot.elements);
    return {
      cast: Object.keys(snapshot.cast ?? {}).length,
      touchpoints: Object.keys(snapshot.touchpoints ?? {}).length,
      pictures: elements.filter((element) => element.picture !== undefined).length,
      feelings: elements.filter((element) => element.feeling !== undefined).length,
      statuses: elements.filter((element) => element.status !== undefined).length,
      placed: elements.filter((element) => element.touchpointIds !== undefined).length,
    };
  }

  it('gives version 1 and the draft of the frailty journey the new content, and the medicines journey none', () => {
    const store = BlueprintStore.open(':memory:');
    try {
      const seeded = must(loadSeed(store, { now: NOW }));
      const expected = {
        cast: 5,
        touchpoints: 8,
        pictures: 8,
        feelings: 5,
        statuses: 2,
        placed: 8,
      };
      expect(counts(journeyOf(store, journeyIdOf(seeded, 'frailty')).draft)).toStrictEqual(
        expected,
      );
      expect(counts(versionOf(store, seeded.versionIds.frailty ?? '').snapshot)).toStrictEqual(
        expected,
      );
      expect(counts(journeyOf(store, journeyIdOf(seeded, 'medicines')).draft)).toStrictEqual({
        cast: 0,
        touchpoints: 0,
        pictures: 0,
        feelings: 0,
        statuses: 0,
        placed: 0,
      });
    } finally {
      store.close();
    }
  });

  it('stores the drawings that ship with the seed, byte for byte, under the keys the seed needs', async () => {
    const store = BlueprintStore.open(':memory:');
    try {
      const seeded = must(loadSeed(store, { now: NOW }));
      const files = readSeedRenders();
      expect(files).toHaveLength(11);
      expect(seeded.renders).toBe(11);
      const needed = await seedRenders(plan);
      expect(needed.map((render) => render.key).toSorted()).toStrictEqual(
        files.map((file) => file.key),
      );
      for (const file of files) {
        const stored = store.getRender(file.key);
        expect(stored, file.key).toBeDefined();
        expect(Buffer.from(stored?.png ?? []).equals(file.png)).toBe(true);
        expect(stored?.kitVersion).toBe(file.kitVersion);
        expect(stored?.createdAt).toBe(NOW);
      }
    } finally {
      store.close();
    }
  });

  it('stores them when the server seeds an empty database at start (pnpm start --seed)', () => {
    const store = BlueprintStore.open(':memory:');
    try {
      expect(seedIfEmpty(store, 'data/blueprint.sqlite', () => undefined)).toBeNull();
      const files = readSeedRenders();
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        expect(store.getRender(file.key), file.key).toBeDefined();
      }
    } finally {
      store.close();
    }
  });

  it('writes no log entry for a drawing: they are a cache', () => {
    const store = BlueprintStore.open(':memory:');
    try {
      const withDrawings = must(loadSeed(store, { now: NOW }));
      const other = BlueprintStore.open(':memory:');
      try {
        const without = must(loadSeed(other, { now: NOW, renders: [] }));
        expect(without.renders).toBe(0);
        expect(without.entries).toBe(withDrawings.entries);
        expect(other.readLog()).toStrictEqual(store.readLog());
      } finally {
        other.close();
      }
    } finally {
      store.close();
    }
  });

  it('stores the drawings it is given instead of the shipped ones', () => {
    const store = BlueprintStore.open(':memory:');
    try {
      const png = Uint8Array.from([...PNG_MAGIC, 1, 2, 3]);
      const key = 'ab'.repeat(32);
      const seeded = must(
        loadSeed(store, { now: NOW, renders: [{ key, png, kitVersion: '9.9.9' }] }),
      );
      expect(seeded.renders).toBe(1);
      expect(store.getRender(key)).toStrictEqual({
        key,
        png,
        kitVersion: '9.9.9',
        createdAt: NOW,
      });
      expect(readSeedRenders().every((file) => store.getRender(file.key) === undefined)).toBe(true);
    } finally {
      store.close();
    }
  });

  it('says which step it stopped at when a drawing cannot be stored, after everything else is in', () => {
    const store = BlueprintStore.open(':memory:');
    try {
      const result = loadSeed(store, {
        now: NOW,
        renders: [{ key: 'not-a-key', png: Uint8Array.from(PNG_MAGIC), kitVersion: '1.0.0' }],
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_COMMAND');
        expect(result.error.message).toMatch(
          /^The seed failed while storing the drawings of its pictures: .*not-a-key/,
        );
      }
      expect(store.listServices()).toHaveLength(1);
    } finally {
      store.close();
    }
  });
});

describe('loadSeed failures', () => {
  const { pastRelease, openProposal } = plan.flow;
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

  it('stops when a draft command of the past release cannot be written and names it', () => {
    store = BlueprintStore.open(':memory:');
    const { pastRelease } = plan.flow;
    const commandCount = plan.journeys.reduce(
      (count, { records, commands }) => count + records.length + commands.length,
      0,
    );
    // The service, the journeys, every command and each version's release come first, then the
    // second command of the past release.
    const failingCall = 1 + plan.journeys.length + commandCount + plan.versions.length + 2;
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
        `The seed failed in the past release of the journey "medicines" at command 2 of ${pastRelease.commands.length} ("${pastRelease.commands[1]?.type}"): Pretend failure.`,
      );
    }
    expect(calls).toBe(failingCall);
    expect(store.readLog()).toHaveLength(failingCall - 1);
    expect(store.listProposals()).toStrictEqual([]);
  });

  it('stops when the proposal to release the draft cannot be filed, and says why', () => {
    store = BlueprintStore.open(':memory:');
    vi.spyOn(store, 'fileProposal').mockReturnValue({
      ok: false,
      error: { code: 'INVALID_PROPOSAL', message: 'Pretend failure.' },
      issues: [{ index: 0, path: '', code: 'INVALID_COMMAND', message: 'Pretend issue.' }],
    });

    const result = loadSeed(store, { now: NOW });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_PROPOSAL');
      expect(result.error.message).toBe(
        `The seed failed while filing the proposal "${pastRelease.proposal.title}": Pretend failure. Pretend issue.`,
      );
    }
    expect(store.listProposals()).toStrictEqual([]);
    expect(store.listDecisions()).toStrictEqual([]);
  });

  it('stops when the merge fails, names the proposal and leaves it open', () => {
    store = BlueprintStore.open(':memory:');
    vi.spyOn(store, 'decideProposal').mockReturnValue({
      ok: false,
      error: { code: 'CONFLICTS', message: 'Pretend failure.' },
    });

    const result = loadSeed(store, { now: NOW });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('CONFLICTS');
      expect(result.error.message).toBe(
        `The seed failed while merging the proposal "${pastRelease.proposal.title}": Pretend failure.`,
      );
    }
    expect(store.listProposals().map((proposal) => [proposal.id, proposal.status])).toStrictEqual([
      [pastRelease.proposal.id, 'open'],
    ]);
    expect(store.listDecisions()).toStrictEqual([]);
    expect(store.listInvestigations()).toStrictEqual([]);
  });

  it('stops when a merge reports no version', () => {
    store = BlueprintStore.open(':memory:');
    const decideProposal = store.decideProposal.bind(store);
    vi.spyOn(store, 'decideProposal').mockImplementation((...args) => {
      const decided = decideProposal(...args);
      return decided.ok ? { ok: true, value: { ...decided.value, version: undefined } } : decided;
    });

    const result = loadSeed(store, { now: NOW });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('NOT_FOUND');
      expect(result.error.message).toBe(
        `The seed failed while merging the proposal "${pastRelease.proposal.title}": it released no version.`,
      );
    }
    expect(store.listInvestigations()).toStrictEqual([]);
  });

  it("stops when Claude's proposal cannot be filed, and names it", () => {
    store = BlueprintStore.open(':memory:');
    const fileProposal = store.fileProposal.bind(store);
    let calls = 0;
    vi.spyOn(store, 'fileProposal').mockImplementation((...args) => {
      calls += 1;
      if (calls === 2) {
        return { ok: false, error: { code: 'INVALID_PROPOSAL', message: 'Pretend failure.' } };
      }
      return fileProposal(...args);
    });

    const result = loadSeed(store, { now: NOW });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_PROPOSAL');
      expect(result.error.message).toBe(
        `The seed failed while filing the proposal "${openProposal.title}": Pretend failure.`,
      );
    }
    expect(calls).toBe(2);
    // The past release went through, and nothing after Claude's proposal did.
    expect(store.listDecisions()).toHaveLength(1);
    expect(store.listProposals({ status: 'open' })).toStrictEqual([]);
    expect(store.listInvestigations()).toStrictEqual([]);
  });

  it('stops when the investigation cannot be opened, and names its journey', () => {
    store = BlueprintStore.open(':memory:');
    vi.spyOn(store, 'openInvestigation').mockReturnValue({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'Pretend failure.' },
    });

    const result = loadSeed(store, { now: NOW });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('NOT_FOUND');
      expect(result.error.message).toBe(
        'The seed failed while opening the investigation on the journey "frailty": Pretend failure.',
      );
    }
    expect(store.listProposals({ status: 'open' }).map((proposal) => proposal.id)).toStrictEqual([
      openProposal.id,
    ]);
    expect(store.listInvestigations()).toStrictEqual([]);
  });

  it('throws when a store asks for more ids than the plan names for a proposal', () => {
    store = BlueprintStore.open(':memory:');
    vi.spyOn(store, 'fileProposal').mockImplementation((_input, _actor, _at, newId) => {
      newId();
      newId();
      return { ok: false, error: { code: 'INVALID_PROPOSAL', message: 'Unreachable.' } };
    });

    expect(() => loadSeed(store, { now: NOW })).toThrow(
      'The seed planned 1 id for the proposal to release the draft, but the store asked for more.',
    );
  });

  it('throws when a store asks for more ids than the plan names for the merge', () => {
    store = BlueprintStore.open(':memory:');
    vi.spyOn(store, 'decideProposal').mockImplementation((_id, _input, _actor, _at, newId) => {
      newId();
      newId();
      newId();
      return { ok: false, error: { code: 'CONFLICTS', message: 'Unreachable.' } };
    });

    expect(() => loadSeed(store, { now: NOW })).toThrow(
      'The seed planned 2 ids for the merge, but the store asked for more.',
    );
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

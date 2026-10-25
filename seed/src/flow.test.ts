import {
  applyAll,
  applyToWorkspace,
  branchSnapshot,
  CommandSchema,
  computeGaps,
  computeImpact,
  DecisionSchema,
  derivedId,
  diffSnapshots,
  emptyWorkspace,
  InvestigationSchema,
  isId,
  lint,
  LOCAL_USER,
  officialVersion,
  ProposalSchema,
} from '@journeymapper/model';
import type {
  AnyCommand,
  Command,
  Evidence,
  Id,
  JourneySnapshot,
  RecordCommand,
  Version,
  WorkspaceState,
} from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import { buildFrailtySeed } from './frailty.js';
import { seedId } from './ids.js';
import { createSeedContext } from './plan.js';
import type { SeedBranch, SeedBranchDiff, SeedJourney, SeedPlan } from './plan.js';

const NOW = '2026-10-17T12:00:00.000Z';
const MS_PER_DAY = 86_400_000;
const MAX_TITLE_LENGTH = 120;

const plan = buildFrailtySeed(createSeedContext(NOW));
const { flow } = plan;

// --- Reading a plan ----------------------------------------------------------------------------

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${what}, but there is none.`);
  }
  return value;
}

function journeyOf(seedPlan: SeedPlan, key: string): SeedJourney {
  return must(
    seedPlan.journeys.find((journey) => journey.key === key),
    `a journey with the key "${key}"`,
  );
}

function branchOf(seedPlan: SeedPlan, key: string): SeedBranch {
  return must(
    seedPlan.branches.find((branch) => branch.key === key),
    `a branch with the key "${key}"`,
  );
}

const frailty = journeyOf(plan, 'frailty');
const medicines = journeyOf(plan, 'medicines');
const sharedBranches = plan.branches.filter((entry) => entry.branch.status === 'shared');

/** Replaces every timestamp, so two plans built at different times can be compared. */
function withoutTimestamps(value: unknown): string {
  return JSON.stringify(value).replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '<time>');
}

function daysBetween(from: string, to: string): number {
  return (Date.parse(to) - Date.parse(from)) / MS_PER_DAY;
}

// --- The workspace the loader makes ------------------------------------------------------------
// The loader's order, run on the model alone: the service, the journeys, each journey's records
// and commands, then version 1 of each. The loader's own test (task M4-14) runs the real store.

function run(state: WorkspaceState, journeyId: Id | null, commands: AnyCommand[]): WorkspaceState {
  const result = applyToWorkspace(state, journeyId, commands, LOCAL_USER);
  if (!result.ok) {
    throw new Error(`Command ${result.index} failed: ${result.error.message}`);
  }
  return result.state;
}

function workspaceAtVersionOne(seedPlan: SeedPlan): WorkspaceState {
  let state = run(emptyWorkspace(), null, [{ type: 'createService', service: seedPlan.service }]);
  for (const { journey } of seedPlan.journeys) {
    state = run(state, null, [{ type: 'createJourney', journey }]);
  }
  for (const { journey, records, commands } of seedPlan.journeys) {
    state = run(state, journey.id, [...records, ...commands]);
  }
  for (const { journeyKey, id, note } of seedPlan.versions) {
    const journeyId = journeyOf(seedPlan, journeyKey).journey.id;
    state = run(state, null, [
      {
        type: 'releaseVersion',
        version: { id, journeyId, number: 1, note, releasedAt: NOW },
      },
    ]);
  }
  return state;
}

/** The past release as the loader writes it: the coordinator's commands, then the merge's version. */
function workspaceAfterRelease(state: WorkspaceState): WorkspaceState {
  const { commands, decision, versionId } = flow.pastRelease;
  const changed = run(state, medicines.journey.id, commands);
  return run(changed, null, [
    {
      type: 'releaseVersion',
      version: {
        id: versionId,
        journeyId: medicines.journey.id,
        number: 2,
        note: decision.note,
        releasedAt: decision.decidedAt,
        decisionId: decision.id,
      },
    },
  ]);
}

const atVersionOne = workspaceAtVersionOne(plan);
const afterRelease = workspaceAfterRelease(atVersionOne);

function versionOneOf(state: WorkspaceState, journeyId: Id): Version {
  return must(
    Object.values(state.versions).find(
      (version) => version.journeyId === journeyId && version.number === 1,
    ),
    'version 1 of the journey',
  );
}

const frailtyV1 = versionOneOf(atVersionOne, frailty.journey.id);
const medicinesV1 = versionOneOf(atVersionOne, medicines.journey.id);

function draftOf(state: WorkspaceState, journeyId: Id): JourneySnapshot {
  return must(state.journeys[journeyId], 'a journey in the workspace').draft;
}

function evidenceOf(state: WorkspaceState, journeyId: Id): Record<Id, Evidence> {
  return must(state.journeys[journeyId], 'a journey in the workspace').records.evidence;
}

/** What lint says about a journey's draft, as `rule target` lines. */
function warningsFor(state: WorkspaceState, journeyId: Id): string[] {
  return lint(draftOf(state, journeyId), { evidence: evidenceOf(state, journeyId), now: NOW })
    .map((issue) => `${issue.rule} ${issue.targetId}`)
    .toSorted();
}

// --- The oracle: what the diff reports, as ids -------------------------------------------------

/** What `diffSnapshots` reports about elements and links, in the oracle's four lists. */
function reportedDiff(before: JourneySnapshot, after: JourneySnapshot): Record<string, Id[]> {
  const diff = diffSnapshots(before, after);
  return {
    added: [...diff.elements.added, ...diff.links.added].map((entity) => entity.id).toSorted(),
    removed: [...diff.elements.removed, ...diff.links.removed]
      .map((entity) => entity.id)
      .toSorted(),
    changed: diff.elements.changed
      .filter((change) => change.fields.some((field) => field.field !== 'freshness'))
      .map((change) => change.id)
      .toSorted(),
    moved: diff.elements.moved.map((move) => move.id).toSorted(),
  };
}

function expectedIds(diff: SeedBranchDiff): Record<string, Id[]> {
  const ids = (keys: readonly string[]): Id[] => keys.map((key) => seedId(key)).toSorted();
  return {
    added: ids(diff.added),
    removed: ids(diff.removed),
    changed: ids(diff.changed),
    moved: ids(diff.moved),
  };
}

// --- What a change touches ---------------------------------------------------------------------

/** Every id a value mentions, at any depth: what a list of commands points at. */
function idsIn(value: unknown, found = new Set<Id>()): Set<Id> {
  if (typeof value === 'string') {
    if (isId(value)) {
      found.add(value);
    }
  } else if (Array.isArray(value)) {
    for (const item of value as unknown[]) {
      idsIn(item, found);
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value as Record<string, unknown>)) {
      idsIn(item, found);
    }
  }
  return found;
}

/**
 * The elements and links a change touches, as the impact summary counts them: what it adds,
 * removes, changes and moves, both ends of every link it adds, removes or changes, and the links.
 */
function touchedBy(before: JourneySnapshot, after: JourneySnapshot): Set<Id> {
  const diff = diffSnapshots(before, after);
  return new Set([
    ...diff.elements.added.map((element) => element.id),
    ...diff.elements.removed.map((element) => element.id),
    ...diff.elements.changed.map((change) => change.id),
    ...diff.elements.moved.map((move) => move.id),
    ...[...diff.links.added, ...diff.links.removed].flatMap((link) => [
      link.id,
      link.from,
      link.to,
    ]),
    ...diff.links.changed.flatMap((change) => [
      change.id,
      change.before.from,
      change.before.to,
      change.after.from,
      change.after.to,
    ]),
  ]);
}

/** The state of a branch: version 1 with the branch's commands applied. */
function stateOf(entry: SeedBranch): JourneySnapshot {
  const result = applyAll(frailtyV1.snapshot, entry.branch.commands, entry.branch.author);
  if (!result.ok) {
    throw new Error(
      `Command ${result.index} of the "${entry.key}" branch failed: ${result.error.message}`,
    );
  }
  return result.snapshot;
}

/** Everything one seed branch touches: by its diff, by its commands and by its oracle's keys. */
function touchedByBranch(entry: SeedBranch): Set<Id> {
  const oracle = entry.expectedDiff ?? { added: [], removed: [], changed: [], moved: [] };
  return new Set([
    ...touchedBy(frailtyV1.snapshot, stateOf(entry)),
    ...idsIn(entry.branch.commands),
    ...[...oracle.added, ...oracle.removed, ...oracle.changed, ...oracle.moved].map((key) =>
      seedId(key),
    ),
  ]);
}

// --- Every id the flow creates -----------------------------------------------------------------

function createdBy(command: Command | RecordCommand): Id[] {
  switch (command.type) {
    case 'addStage':
      return [command.stage.id];
    case 'addLane':
      return [command.lane.id];
    case 'addElement':
      return [command.element.id];
    case 'linkElements':
      return [command.link.id];
    case 'addOutcome':
      return [command.outcome.id];
    case 'setPurpose':
      return [command.purpose.id];
    case 'addHardLimit':
      return [command.hardLimit.id];
    case 'addDetailPage':
      return [command.page.id];
    case 'addEvidence':
      return [command.evidence.id];
    case 'addMetric':
      return [command.metric.id];
    default:
      return [];
  }
}

/** The ids the flow makes up: its records, what its commands create and the gap's derived id. */
function flowIds(seedPlan: SeedPlan): Id[] {
  const { pastRelease, openProposal, investigation } = seedPlan.flow;
  return [
    pastRelease.proposal.id,
    pastRelease.decision.id,
    pastRelease.versionId,
    ...pastRelease.commands.flatMap(createdBy),
    openProposal.id,
    ...openProposal.commands.flatMap(createdBy),
    investigation.id,
    investigation.gapId,
  ];
}

/** Every id the plan creates, the flow's included. Gaps and people use their own ids. */
function everyIdIn(seedPlan: SeedPlan): Id[] {
  return [
    seedPlan.service.id,
    ...seedPlan.journeys.flatMap((journey) => [
      journey.journey.id,
      ...journey.records.flatMap(createdBy),
      ...journey.commands.flatMap(createdBy),
    ]),
    ...seedPlan.versions.map((version) => version.id),
    ...seedPlan.branches.flatMap((entry) => [
      entry.branch.id,
      ...entry.branch.commands.flatMap(createdBy),
    ]),
    ...seedPlan.branches.flatMap((entry) =>
      entry.branch.author.kind === 'person' && entry.branch.author.userId !== LOCAL_USER.userId
        ? [entry.branch.author.userId]
        : [],
    ),
    ...flowIds(seedPlan),
  ];
}

/** Every piece of text the flow shows, in its records and in what its commands write. */
function flowTexts(seedPlan: SeedPlan): string[] {
  const { pastRelease, openProposal, investigation } = seedPlan.flow;
  const writtenBy = (command: Command): string[] => {
    if (command.type === 'addElement') {
      const { title, description, ownerRole } = command.element;
      return [title, description ?? '', ownerRole ?? ''];
    }
    if (command.type === 'updateElement') {
      const { title, description, ownerRole } = command.patch;
      return [title ?? '', description ?? '', ownerRole ?? ''];
    }
    return [];
  };
  return [
    ...pastRelease.commands.flatMap(writtenBy),
    pastRelease.proposal.title,
    pastRelease.proposal.rationale,
    pastRelease.decision.rationale,
    pastRelease.decision.note,
    ...openProposal.commands.flatMap(writtenBy),
    openProposal.title,
    openProposal.rationale,
    openProposal.client,
    investigation.hypothesis,
    investigation.ownerRole,
  ];
}

// --- The plan ----------------------------------------------------------------------------------

describe('the flow in the plan', () => {
  it('has a past release, an open proposal and an open investigation, each on its journey', () => {
    expect(Object.keys(flow).toSorted()).toStrictEqual([
      'investigation',
      'openProposal',
      'pastRelease',
    ]);
    expect(flow.pastRelease.journeyKey).toBe('medicines');
    expect(flow.openProposal.journeyKey).toBe('frailty');
    expect(flow.investigation.journeyKey).toBe('frailty');
    for (const key of [flow.pastRelease, flow.openProposal, flow.investigation]) {
      expect(plan.journeys.map((journey) => journey.key)).toContain(key.journeyKey);
    }
  });

  it('gives its records readable ids', () => {
    expect(flow.pastRelease.proposal.id).toBe(seedId('proposal.release-checklist'));
    expect(flow.pastRelease.decision.id).toBe(seedId('decision.release-checklist'));
    expect(flow.pastRelease.versionId).toBe(seedId('version.medicines.2'));
    expect(flow.openProposal.id).toBe(seedId('proposal.call-summary-sign-off'));
    expect(flow.investigation.id).toBe(seedId('investigation.medicines-check'));
  });

  it('stamps everything with the seed’s now, but the investigation’s due date', () => {
    expect(flow.pastRelease.proposal.createdAt).toBe(NOW);
    expect(flow.pastRelease.decision.decidedAt).toBe(NOW);
    expect(flow.openProposal.createdAt).toBe(NOW);
    expect(flow.investigation.openedAt).toBe(NOW);
    expect(daysBetween(flow.investigation.openedAt, flow.investigation.dueAt)).toBe(14);
    for (const command of flow.pastRelease.commands) {
      if (command.type === 'addElement') {
        expect(command.element.freshness.verifiedAt).toBe(NOW);
        expect(command.element.freshness.verifiedBy).toStrictEqual(LOCAL_USER);
      }
    }
  });

  it('parses every command with the model’s schema, unchanged', () => {
    for (const command of [...flow.pastRelease.commands, ...flow.openProposal.commands]) {
      const result = CommandSchema.safeParse(command);
      expect(result.success, command.type).toBe(true);
      expect(result.data, command.type).toStrictEqual(command);
    }
  });
});

// --- The past release --------------------------------------------------------------------------

describe('the past release', () => {
  const { commands, proposal, decision, versionId, expectedDiff } = flow.pastRelease;
  const draft = draftOf(afterRelease, medicines.journey.id);

  it('is 2 to 4 commands a coordinator makes to the medicines draft after version 1', () => {
    expect(commands.length).toBeGreaterThanOrEqual(2);
    expect(commands.length).toBeLessThanOrEqual(4);
    // They apply to the draft as version 1 left it, which is exactly version 1.
    expect(draftOf(atVersionOne, medicines.journey.id)).toStrictEqual(medicinesV1.snapshot);
    const result = applyAll(medicinesV1.snapshot, commands, LOCAL_USER);
    expect(result.ok).toBe(true);
    expect(result.ok ? result.snapshot : undefined).toStrictEqual(draft);
  });

  it('changes the grid: the diff equals the hand-written one, by keys', () => {
    expect(reportedDiff(medicinesV1.snapshot, draft)).toStrictEqual(expectedIds(expectedDiff));
    expect(expectedDiff.added.length + expectedDiff.changed.length).toBeGreaterThan(0);
    expect(expectedDiff.added.some((key) => key.includes('.element.'))).toBe(true);
    expect(expectedDiff.added.some((key) => key.includes('.link.'))).toBe(true);
    expect(draft).not.toStrictEqual(medicinesV1.snapshot);
  });

  it('puts the new step in a cell of version 1 that was empty, owned and verified now', () => {
    const [key] = expectedDiff.added;
    const step = must(draft.elements[seedId(must(key, 'an added step'))], 'the new step');
    expect(medicinesV1.snapshot.stages[step.stageId]).toBeDefined();
    expect(medicinesV1.snapshot.lanes[step.laneId]).toBeDefined();
    const before = Object.values(medicinesV1.snapshot.elements).filter(
      (element) => element.stageId === step.stageId && element.laneId === step.laneId,
    );
    expect(before).toStrictEqual([]);
    expect(step.ownerRole?.trim()).toBeTruthy();
    expect(step.freshness.verifiedAt).toBe(NOW);
  });

  it('keeps the medicines lint at zero warnings and the frailty lint at the five the plan expects', () => {
    expect(warningsFor(atVersionOne, medicines.journey.id)).toStrictEqual([]);
    expect(warningsFor(afterRelease, medicines.journey.id)).toStrictEqual([]);
    const expected = plan.expectedLint
      .map((entry) => `${entry.rule} ${seedId(entry.targetKey)}`)
      .toSorted();
    expect(expected).toHaveLength(5);
    expect(warningsFor(afterRelease, frailty.journey.id)).toStrictEqual(expected);
  });

  it('releases as version 2 of the medicines journey, linked to its decision', () => {
    const official = must(
      officialVersion(afterRelease, medicines.journey.id),
      'an official version',
    );
    expect(official.id).toBe(versionId);
    expect(official.number).toBe(2);
    expect(official.decisionId).toBe(decision.id);
    expect(official.note).toBe(decision.note);
    expect(official.snapshot).toStrictEqual(draft);
    expect(reportedDiff(medicinesV1.snapshot, official.snapshot)).toStrictEqual(
      expectedIds(expectedDiff),
    );
    // The frailty journey stays on version 1, so the branches and gaps of M3 keep their meaning (B64).
    expect(officialVersion(afterRelease, frailty.journey.id)?.id).toBe(frailtyV1.id);
  });

  it('starts from a person’s proposal that would be valid: no commands, a draft that differs', () => {
    expect(Object.keys(proposal).toSorted()).toStrictEqual([
      'createdAt',
      'id',
      'rationale',
      'title',
    ]);
    expect(proposal.title).toBe('Release the reviewed checklist');
    expect(proposal.title.trim().length).toBeGreaterThan(0);
    expect(proposal.title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
    expect(proposal.rationale.trim().length).toBeGreaterThan(0);
    const impact = computeImpact({
      draft,
      base: medicinesV1.snapshot,
      commands: [],
      evidence: evidenceOf(afterRelease, medicines.journey.id),
      now: proposal.createdAt,
    });
    const result = ProposalSchema.safeParse({
      id: proposal.id,
      journeyId: medicines.journey.id,
      baseVersionId: medicinesV1.id,
      title: proposal.title,
      source: { kind: 'person', userId: LOCAL_USER.userId },
      commands: [],
      rationale: proposal.rationale,
      evidenceIds: [],
      impact: impact.summary,
      status: 'open',
      createdAt: proposal.createdAt,
    });
    expect(result.success).toBe(true);
    // The draft differs from the official version, so there is something to propose.
    expect(diffSnapshots(medicinesV1.snapshot, draft).elements.added.length).toBeGreaterThan(0);
  });

  it('ends in a merge with a rationale, the double loop and a note for version 2', () => {
    expect(decision.loop).toBe('double');
    // Steps change, so the suggested loop is double: an element is added.
    expect(expectedDiff.added.some((key) => key.includes('.element.'))).toBe(true);
    expect(decision.note).toBe('Version 2: the reviewed checklist');
    const result = DecisionSchema.safeParse({
      id: decision.id,
      proposalId: proposal.id,
      outcome: 'merge',
      rationale: decision.rationale,
      decidedBy: [LOCAL_USER.userId],
      loop: decision.loop,
      decidedAt: decision.decidedAt,
      versionId,
    });
    expect(result.success).toBe(true);
  });
});

// --- Claude's open proposal --------------------------------------------------------------------

describe('Claude’s open proposal', () => {
  const proposal = flow.openProposal;
  const evidence = evidenceOf(afterRelease, frailty.journey.id);
  const draft = draftOf(afterRelease, frailty.journey.id);

  it('is one or two commands, from claude-code, against the frailty journey’s version 1', () => {
    expect(proposal.client).toBe('claude-code');
    expect(proposal.commands.length).toBeGreaterThanOrEqual(1);
    expect(proposal.commands.length).toBeLessThanOrEqual(2);
    const result = applyAll(frailtyV1.snapshot, proposal.commands, LOCAL_USER);
    expect(result.ok).toBe(true);
    expect(
      result.ok ? diffSnapshots(frailtyV1.snapshot, result.snapshot) : undefined,
    ).not.toBeNull();
  });

  it('touches nothing that any seed branch touches', () => {
    const result = applyAll(frailtyV1.snapshot, proposal.commands, LOCAL_USER);
    const after = must(result.ok ? result.snapshot : undefined, 'the proposal applied');
    const touched = new Set([...touchedBy(frailtyV1.snapshot, after), ...idsIn(proposal.commands)]);
    expect(touched.size).toBeGreaterThan(0);

    const everyBranch = new Set(plan.branches.flatMap((entry) => [...touchedByBranch(entry)]));
    // The check isn't empty: the branches do touch these.
    expect(everyBranch).toContain(seedId('element.check-medicines-at-home'));
    expect(everyBranch).toContain(seedId('element.book-transport-to-the-clinic'));
    expect(everyBranch).toContain(seedId('element.hand-over-to-home-care'));

    for (const entry of plan.branches) {
      const shared = [...touched].filter((id) => touchedByBranch(entry).has(id));
      expect(shared, entry.key).toStrictEqual([]);
    }
  });

  it('has no conflict when replayed on the draft the seed leaves, and adds no warning', () => {
    expect(draft).toStrictEqual(frailtyV1.snapshot);
    const impact = computeImpact({
      draft,
      base: frailtyV1.snapshot,
      commands: proposal.commands,
      evidence,
      now: proposal.createdAt,
    });
    expect(impact.summary.conflicts).toStrictEqual([]);
    expect(impact.summary.elementsTouched).toStrictEqual([
      seedId('element.draft-the-call-summary'),
    ]);
    expect(
      impact.summary.lintAfter.map((issue) => `${issue.rule} ${issue.targetId}`).toSorted(),
    ).toStrictEqual(warningsFor(afterRelease, frailty.journey.id));
  });

  it('cites evidence of the frailty journey, attached to the step it changes', () => {
    expect(proposal.evidenceIds).toHaveLength(1);
    const [evidenceId] = proposal.evidenceIds;
    const cited = must(evidence[must(evidenceId, 'an evidence id')], 'evidence of the journey');
    const [command] = proposal.commands;
    expect(command).toMatchObject({ type: 'updateElement', elementId: cited.attachedTo });
    expect(proposal.rationale).toMatch(/\btrial\b/);
  });

  it('would be valid: a title and rationale within the limits, and the model’s schema', () => {
    expect(proposal.title.trim().length).toBeGreaterThan(0);
    expect(proposal.title.length).toBeLessThanOrEqual(MAX_TITLE_LENGTH);
    expect(proposal.rationale.trim().length).toBeGreaterThan(0);
    const impact = computeImpact({
      draft,
      base: frailtyV1.snapshot,
      commands: proposal.commands,
      evidence,
      now: proposal.createdAt,
    });
    const result = ProposalSchema.safeParse({
      id: proposal.id,
      journeyId: frailty.journey.id,
      baseVersionId: frailtyV1.id,
      title: proposal.title,
      source: { kind: 'assistant' },
      commands: proposal.commands,
      rationale: proposal.rationale,
      evidenceIds: proposal.evidenceIds,
      impact: impact.summary,
      status: 'open',
      createdAt: proposal.createdAt,
    });
    expect(result.success).toBe(true);
  });
});

// --- The open investigation --------------------------------------------------------------------

describe('the open investigation', () => {
  const investigation = flow.investigation;

  /** The shared branches on the official version, as `computeGaps` takes them. */
  const gaps = computeGaps(
    frailtyV1,
    sharedBranches.map((entry) => {
      const result = branchSnapshot(atVersionOne, entry.branch);
      if (!result.ok) {
        throw new Error(`The "${entry.key}" branch doesn't apply: ${result.error.message}`);
      }
      return { branch: entry.branch, base: result.base, after: result.snapshot };
    }),
  );

  it('is on the gap the nurse and the home care worker make by moving the medicines check', () => {
    const expected = must(
      plan.expectedGaps.find((gap) => gap.kind === 'moved'),
      'the gap that moves the medicines check',
    );
    expect(expected.branchKeys).toStrictEqual(['nurse', 'home-care-worker']);
    const gap = must(
      gaps.find((candidate) => candidate.id === investigation.gapId),
      'a gap with the investigation’s id',
    );
    expect(gap.kind).toBe('moved');
    expect(gap.journeyId).toBe(frailty.journey.id);
    expect(gap.branchIds).toStrictEqual(
      expected.branchKeys.map((key) => branchOf(plan, key).branch.id),
    );
    expect(gap.elementId).toBe(investigation.elementId);
    expect(investigation.elementId).toBe(seedId(must(expected.elementKey, 'an element key')));
  });

  it('has the id of the gap written by hand, from the contract’s key', () => {
    const element = seedId('element.check-medicines-at-home');
    expect(investigation.elementId).toBe(element);
    expect(investigation.gapId).toBe(derivedId(`gap:${frailty.journey.id}:moved:${element}`));
    const checked = must(frailtyV1.snapshot.elements[element], 'the medicines check');
    expect(checked.title).toBe('Check medicines at home');
    expect(checked.ownerRole).toBe('Community pharmacist');
  });

  it('is owned by the pharmacist, due 14 days after it was opened, with a hypothesis in words', () => {
    expect(investigation.ownerRole).toBe('Pharmacist');
    expect(investigation.openedAt).toBe(NOW);
    expect(Date.parse(investigation.dueAt) - Date.parse(investigation.openedAt)).toBe(
      14 * MS_PER_DAY,
    );
    expect(investigation.hypothesis.trim().length).toBeGreaterThan(0);
    const result = InvestigationSchema.safeParse({
      id: investigation.id,
      journeyId: frailty.journey.id,
      gapId: investigation.gapId,
      elementId: investigation.elementId,
      hypothesis: investigation.hypothesis,
      ownerRole: investigation.ownerRole,
      status: 'open',
      dueAt: investigation.dueAt,
      openedAt: investigation.openedAt,
    });
    expect(result.success).toBe(true);
  });
});

// --- The whole plan ----------------------------------------------------------------------------

describe('the plan with the flow', () => {
  it('creates unique ids, all of them valid, across the whole plan', () => {
    const ids = everyIdIn(plan);
    expect(ids.every((id) => isId(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    // Three records of the past release, the step and link its commands create, the open proposal,
    // the investigation and its gap.
    expect(flowIds(plan)).toHaveLength(8);
  });

  it('carries no statistic or web address: no percent sign, no number over 9', () => {
    for (const text of flowTexts(plan)) {
      expect(text).not.toMatch(/%|\d{2}|https?:|www\./i);
    }
  });

  it('builds the same flow twice from the same time', () => {
    expect(buildFrailtySeed(createSeedContext(NOW)).flow).toStrictEqual(flow);
  });

  it('keeps the same ids and changes only the timestamps when built at another time', () => {
    const later = buildFrailtySeed(createSeedContext('2027-03-02T08:30:00.000Z'));
    expect(withoutTimestamps(later.flow)).toBe(withoutTimestamps(flow));
    expect(flowIds(later)).toStrictEqual(flowIds(plan));
    expect(later.flow.pastRelease.proposal.createdAt).not.toBe(flow.pastRelease.proposal.createdAt);
    expect(later.flow.investigation.dueAt).not.toBe(flow.investigation.dueAt);
  });

  it('survives a JSON round trip, so no value is undefined and nothing is shared', () => {
    expect(JSON.parse(JSON.stringify(flow))).toStrictEqual(flow);
  });
});

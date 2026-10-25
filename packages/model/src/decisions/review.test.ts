import { describe, expect, it } from 'vitest';

import { branchOverlay } from '../branches/overlay.js';
import { diffToCommands } from '../diff-to-commands.js';
import { diffSnapshots, isEmptyDiff } from '../diff.js';
import { notFoundMessage } from '../errors.js';
import { computeImpact } from '../impact.js';
import { lint } from '../lint.js';
import { emptyRecords, emptySnapshot } from '../snapshot.js';
import { describeCommands } from '../suggestions/describe.js';
import {
  deepFreeze,
  detailedJourneySnapshot,
  entityAt,
  FIXED_AT,
  fixedActor,
  fixedFreshness,
  fixtureHardLimits,
  fixtureId,
  fixtureOutcome,
  fixturePurpose,
  IDS,
  missingId,
  mustApplyAll,
  RICH_IDS,
  richJourneySnapshot,
  smallJourneySnapshot,
  fixtureFeelings,
  fixturePictures,
  VISUAL_IDS,
  visualJourneySnapshot,
} from '../testing/index.js';
import type {
  Command,
  Evidence,
  Id,
  ImpactSummary,
  JourneyRecords,
  JourneySnapshot,
  JourneyState,
  Metric,
  Proposal,
  Version,
  WorkspaceState,
} from '../types.js';
import { proposalReview, suggestLoop } from './review.js';
import type { ProposalReview } from './review.js';

// Tests for reviewing a proposal (DECISION-CONTRACT 2.3). The journey is the model's small one:
// 3 stages (Arrive, Assess, Go home), 3 lanes (Patient, Ward staff, Agents), 6 elements and 3
// links. Version 1 is the small journey itself unless a test says otherwise, and the proposal is
// written against it. Every workspace and proposal is deep-frozen, so a review that changed one
// would throw.

const NOW = '2026-10-20T09:00:00.000Z';

const S = IDS.stages;
const L = IDS.lanes;
const E = IDS.elements;

const CONFLICT_ONE =
  'Resolve the conflict first: remove the line that conflicts, or change the draft so it applies.';
const conflictsMany = (count: number): string =>
  `Resolve the ${count} conflicts first: remove the lines that conflict, or change the draft so ` +
  'they apply.';
const nothingToRelease = (number: number): string =>
  `Nothing to release: with this proposal the draft is the same as version ${number}.`;
const noSingleChange = (number: number): string =>
  `The draft differs from version ${number} in ways no single change describes.`;

// --- Building workspaces and proposals ---------------------------------------------------------

/** Version `n` of the journey: every version after 1 names the decision that released it. */
function version(n: number, snapshot: JourneySnapshot): Version {
  return deepFreeze({
    id: fixtureId(500 + n),
    journeyId: IDS.journey,
    number: n,
    snapshot,
    note: `Version ${n}`,
    releasedAt: `2026-10-0${n}T09:00:00.000Z`,
    ...(n === 1 ? {} : { decisionId: fixtureId(550 + n) }),
  });
}

const V1 = version(1, smallJourneySnapshot);

/** The workspace with the journey's draft, records and versions, and any other journeys. */
function workspace(
  draft: JourneySnapshot,
  versions: readonly Version[],
  records: JourneyRecords = emptyRecords(),
  others: Readonly<Record<Id, JourneyState>> = {},
): WorkspaceState {
  return deepFreeze({
    services: {
      [IDS.service]: {
        id: IDS.service,
        name: 'Hospital care',
        audience: 'Older people',
        journeyIds: [IDS.journey, ...Object.keys(others)],
      },
    },
    journeys: { ...others, [IDS.journey]: { draft, records } },
    versions: Object.fromEntries(versions.map((released) => [released.id, released])),
  });
}

const NO_IMPACT: ImpactSummary = {
  stagesTouched: [],
  elementsTouched: [],
  rolesTouched: [],
  agentsTouched: [],
  outcomesTouched: [],
  lintAfter: [],
  conflicts: [],
};

/** An open proposal from Claude, written against version 1. */
function proposal(commands: readonly Command[], overrides: Partial<Proposal> = {}): Proposal {
  return deepFreeze({
    id: fixtureId(700),
    journeyId: IDS.journey,
    baseVersionId: V1.id,
    title: 'Phone the family before discharge',
    source: { kind: 'assistant' },
    commands: [...commands],
    rationale: 'Three accounts say nobody told the family the day before.',
    evidenceIds: [],
    impact: NO_IMPACT,
    status: 'open',
    createdAt: FIXED_AT,
    ...overrides,
  });
}

/** The review, or a failed test naming the error. */
function reviewOf(state: WorkspaceState, filed: Proposal, now: string = NOW): ProposalReview {
  const result = proposalReview(state, filed, now);
  if (!result.ok) {
    return expect.fail(`The review failed: ${result.error.code}. ${result.error.message}`);
  }
  return result.review;
}

// --- Commands ----------------------------------------------------------------------------------

/** The id `addAction(n, …)` gives its element. */
const actionId = (n: number): Id => fixtureId(100 + n);

function addAction(n: number, stageId: Id, laneId: Id, slot: number, title: string): Command {
  return {
    type: 'addElement',
    element: {
      id: actionId(n),
      stageId,
      laneId,
      slot,
      type: 'action',
      title,
      freshness: fixedFreshness,
    },
  };
}

const retitle = (elementId: Id, title: string): Command => ({
  type: 'updateElement',
  elementId,
  patch: { title },
});

const renameStage = (stageId: Id, name: string): Command => ({
  type: 'renameStage',
  stageId,
  name,
});

/** The small journey with these commands applied: a draft that has moved on from version 1. */
const draftWith = (...commands: Command[]): JourneySnapshot =>
  deepFreeze(mustApplyAll(smallJourneySnapshot, commands));

// --- Errors ------------------------------------------------------------------------------------

describe('proposalReview errors', () => {
  it('fails with NOT_FOUND, in the model words, when the journey is gone', () => {
    const missing = missingId(1);
    expect(
      proposalReview(
        workspace(smallJourneySnapshot, [V1]),
        proposal([], { journeyId: missing }),
        NOW,
      ),
    ).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('journey', missing) },
    });
    expect(notFoundMessage('journey', missing)).toBe(
      `There is no journey with the id ${missing}. Check the id and send the command again.`,
    );
  });

  it('fails with NO_VERSION when the journey has no official version', () => {
    expect(proposalReview(workspace(smallJourneySnapshot, []), proposal([]), NOW)).toStrictEqual({
      ok: false,
      error: {
        code: 'NO_VERSION',
        message: '"Hospital discharge" has no official version yet. Release version 1 first.',
      },
    });
  });

  it('fails with NOT_FOUND when the version the proposal was written against is gone', () => {
    const filed = proposal([], { baseVersionId: missingId(2) });
    expect(proposalReview(workspace(smallJourneySnapshot, [V1]), filed, NOW)).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: 'The version this proposal was written against is gone.',
      },
    });
  });

  it('checks the journey first, then the official version, then the base', () => {
    const lost = proposal([], { journeyId: missingId(3), baseVersionId: missingId(4) });
    expect(proposalReview(workspace(smallJourneySnapshot, []), lost, NOW)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('journey', missingId(3)) },
    });
    const baseless = proposal([], { baseVersionId: missingId(4) });
    expect(proposalReview(workspace(smallJourneySnapshot, []), baseless, NOW)).toMatchObject({
      ok: false,
      error: { code: 'NO_VERSION' },
    });
  });

  it('never takes an inherited property for a journey or a version', () => {
    const state = workspace(smallJourneySnapshot, [V1]);
    expect(proposalReview(state, proposal([], { journeyId: 'constructor' }), NOW)).toMatchObject({
      ok: false,
      error: { code: 'NOT_FOUND' },
    });
    expect(proposalReview(state, proposal([], { baseVersionId: 'toString' }), NOW)).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: 'The version this proposal was written against is gone.',
      },
    });
  });
});

// --- A clean proposal --------------------------------------------------------------------------

describe('a clean proposal on an unchanged draft', () => {
  const commands: Command[] = [
    addAction(1, S.assess, L.patient, 0, 'Phone the family'),
    {
      type: 'linkElements',
      link: { id: fixtureId(201), from: actionId(1), to: E.assessFrailty, kind: 'flow' },
    },
    retitle(E.bookTransport, 'Book hospital transport'),
  ];
  const state = workspace(smallJourneySnapshot, [V1]);
  const review = reviewOf(state, proposal(commands));
  const after = mustApplyAll(smallJourneySnapshot, commands);

  it('names the official version and the base, which are the same here', () => {
    expect(review.official).toBe(V1);
    expect(review.base).toBe(V1);
  });

  it('applies every line: after is the draft with the commands, and nothing conflicts', () => {
    expect(review.after).toStrictEqual(after);
    expect(review.impact).toStrictEqual(
      computeImpact({
        draft: smallJourneySnapshot,
        base: smallJourneySnapshot,
        commands,
        evidence: {},
        now: NOW,
      }).summary,
    );
    expect(review.impact.conflicts).toStrictEqual([]);
    expect(review.impact.elementsTouched).toContain(actionId(1));
  });

  it('gives one line per command, in plain words, with no conflict on any', () => {
    expect(review.lines).toStrictEqual([
      { index: 0, text: "Add 'Phone the family' in Patient, Assess" },
      { index: 1, text: "Link 'Phone the family' to 'Ready to go home?'" },
      { index: 2, text: "Change 'Book transport': rename it 'Book hospital transport'" },
    ]);
    expect(review.lines.some((line) => 'conflict' in line)).toBe(false);
  });

  it('has no unreleased changes, since the draft is the official version', () => {
    expect(review.unreleased).toStrictEqual([]);
  });

  it('draws the next version over the official one, and can be merged as version 2', () => {
    expect(review.release).toStrictEqual(branchOverlay(V1.snapshot, after));
    expect(review.release.marks.added.has(actionId(1))).toBe(true);
    expect(review.release.marks.added.has(fixtureId(201))).toBe(true);
    expect(review.release.marks.changed.has(E.bookTransport)).toBe(true);
    expect(review.nextVersion).toBe(2);
    expect(review.suggestedLoop).toBe('double');
    expect(review.blocked).toBeNull();
  });
});

describe('what the review reads from the workspace', () => {
  it("lints with the journey's evidence records", () => {
    const strong: Evidence = {
      id: fixtureId(300),
      attachedTo: E.assessFrailty,
      strength: 'tested',
      summary: 'Tested on two wards.',
      source: 'Ward audit',
      addedBy: fixedActor,
      addedAt: FIXED_AT,
    };
    const records: JourneyRecords = { evidence: { [strong.id]: strong }, metrics: {} };
    const commands = [retitle(E.leaveWard, 'Leave hospital')];
    const weakIssue = (review: ProposalReview): boolean =>
      review.impact.lintAfter.some(
        (issue) => issue.rule === 'decision-on-weak-evidence' && issue.targetId === E.assessFrailty,
      );

    const withEvidence = reviewOf(
      workspace(smallJourneySnapshot, [V1], records),
      proposal(commands),
    );
    const without = reviewOf(workspace(smallJourneySnapshot, [V1]), proposal(commands));

    expect(weakIssue(withEvidence)).toBe(false);
    expect(weakIssue(without)).toBe(true);
    expect(withEvidence.impact.lintAfter).toStrictEqual(
      lint(withEvidence.after, { evidence: records.evidence, now: NOW }),
    );
  });

  it('lints at the time it is given, not at a clock of its own', () => {
    const state = workspace(smallJourneySnapshot, [V1]);
    const stale = (now: string): number =>
      reviewOf(state, proposal([]), now).impact.lintAfter.filter(
        (issue) => issue.rule === 'element-not-verified',
      ).length;
    expect(stale(NOW)).toBe(0);
    expect(stale('2028-10-20T09:00:00.000Z')).toBe(
      Object.keys(smallJourneySnapshot.elements).length,
    );
  });

  it("names metrics from the journey's records and journeys from the workspace", () => {
    const metricId = fixtureId(310);
    const metric: Metric = {
      id: metricId,
      name: 'Delayed discharges',
      unit: 'per week',
      source: 'manual',
      synthetic: false,
      series: [],
    };
    const otherId = fixtureId(320);
    const other: JourneyState = {
      draft: emptySnapshot({
        id: otherId,
        serviceId: IDS.service,
        name: 'Medicines reconciliation',
        stageIds: [],
        laneIds: [],
        gapThreshold: 3,
      }),
      records: emptyRecords(),
    };
    const official = version(1, detailedJourneySnapshot);
    // The draft measures the outcome, which isn't released yet; the proposal blueprints an element.
    const measure: Command = { type: 'attachMetric', outcomeId: fixtureOutcome.id, metricId };
    const draft = deepFreeze(mustApplyAll(detailedJourneySnapshot, [measure]));
    const state = workspace(
      draft,
      [official],
      { evidence: {}, metrics: { [metricId]: metric } },
      { [otherId]: other },
    );
    const review = reviewOf(
      state,
      proposal([
        { type: 'attachChildJourney', elementId: E.admissionCheck, childJourneyId: otherId },
        { type: 'detachMetric', outcomeId: fixtureOutcome.id, metricId },
      ]),
    );

    expect(review.lines.map((line) => line.text)).toStrictEqual([
      "Blueprint 'Admission check' with the journey 'Medicines reconciliation'",
      "Stop measuring 'The person and their family know the plan.' with 'Delayed discharges'",
    ]);
    expect(review.unreleased).toStrictEqual([
      "Measure 'The person and their family know the plan.' with 'Delayed discharges'",
    ]);
  });

  it('names things in its lines as they are on the draft, not on the base', () => {
    const draft = draftWith(renameStage(S.assess, 'Assess needs'));
    const review = reviewOf(
      workspace(draft, [V1]),
      proposal([addAction(1, S.assess, L.patient, 0, 'Phone the family')]),
    );
    expect(review.lines).toStrictEqual([
      { index: 0, text: "Add 'Phone the family' in Patient, Assess needs" },
    ]);
    expect(review.unreleased).toStrictEqual(["Rename the stage 'Assess' to 'Assess needs'"]);
  });
});

// --- Conflicts ---------------------------------------------------------------------------------

describe('conflicts', () => {
  it('shows a missing target on its own line and blocks the merge', () => {
    // The draft has lost "Book transport" (and its link) since version 1.
    const draft = draftWith({ type: 'removeElement', elementId: E.bookTransport });
    const commands = [
      retitle(E.assessFrailty, 'Fit to go home?'),
      retitle(E.bookTransport, 'Book hospital transport'),
      retitle(E.leaveWard, 'Leave hospital'),
    ];
    const review = reviewOf(workspace(draft, [V1]), proposal(commands));

    expect(review.impact.conflicts).toHaveLength(1);
    const [conflict] = review.impact.conflicts;
    expect(conflict).toMatchObject({
      commandIndex: 1,
      kind: 'missing-target',
      targetId: E.bookTransport,
    });
    expect(review.lines[1]?.conflict).toBe(conflict);
    expect('conflict' in (review.lines[0] ?? {})).toBe(false);
    expect('conflict' in (review.lines[2] ?? {})).toBe(false);
    expect(review.blocked).toBe(CONFLICT_ONE);
    expect(review.after).toStrictEqual(
      mustApplyAll(draft, [commands[0], commands[2]].flatMap(defined)),
    );
    expect(review.unreleased).toStrictEqual([
      "Remove 'Book transport' from Ward staff, Assess and its 1 link",
    ]);
  });

  it('shows a slot that has changed since the base on its own line', () => {
    // The draft has put something in the empty first slot of Patient, Assess.
    const draft = draftWith(addAction(9, S.assess, L.patient, 0, 'Check the house'));
    const commands = [addAction(1, S.assess, L.patient, 0, 'Phone the family')];
    const review = reviewOf(workspace(draft, [V1]), proposal(commands));

    expect(review.lines[0]?.conflict).toMatchObject({
      commandIndex: 0,
      kind: 'slot-taken',
      targetId: actionId(1),
    });
    expect(review.blocked).toBe(CONFLICT_ONE);
    expect(review.after).toStrictEqual(draft);
  });

  it('shows a line the draft rejects for another reason as rejected', () => {
    // The draft has used the id the proposal gives its new element.
    const taken = actionId(1);
    const draft = draftWith({
      type: 'addStage',
      stage: { id: taken, name: 'Follow up', intendedOutcome: 'Checked on', order: 3 },
    });
    const commands = [
      retitle(E.leaveWard, 'Leave hospital'),
      addAction(1, S.assess, L.patient, 0, 'Phone the family'),
    ];
    const review = reviewOf(workspace(draft, [V1]), proposal(commands));

    expect(review.lines[1]?.conflict).toMatchObject({ commandIndex: 1, kind: 'rejected' });
    expect(review.lines[1]?.conflict?.message).toMatch(/already used/);
    expect(review.blocked).toBe(CONFLICT_ONE);
  });

  it('shows a line its own base rejects as rejected', () => {
    const commands = [{ type: 'removeElement', elementId: missingId(5) } satisfies Command];
    const review = reviewOf(workspace(smallJourneySnapshot, [V1]), proposal(commands));
    expect(review.lines).toStrictEqual([
      { index: 0, text: 'Remove an element', conflict: review.impact.conflicts[0] },
    ]);
    expect(review.lines[0]?.conflict).toMatchObject({ commandIndex: 0, kind: 'rejected' });
    // Conflicts come first, even though with this proposal nothing would be released either.
    expect(review.blocked).toBe(CONFLICT_ONE);
  });

  it('puts each of several conflicts on the right line and counts them in the words', () => {
    const draft = draftWith(
      { type: 'removeElement', elementId: E.bookTransport },
      addAction(9, S.assess, L.patient, 0, 'Check the house'),
    );
    const commands: Command[] = [
      retitle(E.assessFrailty, 'Fit to go home?'),
      retitle(E.bookTransport, 'Book hospital transport'),
      addAction(1, S.assess, L.patient, 0, 'Phone the family'),
      retitle(E.leaveWard, 'Leave hospital'),
      { type: 'removeElement', elementId: missingId(6) },
    ];
    const review = reviewOf(workspace(draft, [V1]), proposal(commands));

    expect(
      review.impact.conflicts.map(({ commandIndex, kind }) => [commandIndex, kind]),
    ).toStrictEqual([
      [1, 'missing-target'],
      [2, 'slot-taken'],
      [4, 'rejected'],
    ]);
    expect(review.lines.map((line) => line.conflict)).toStrictEqual([
      undefined,
      review.impact.conflicts[0],
      review.impact.conflicts[1],
      undefined,
      review.impact.conflicts[2],
    ]);
    expect(review.lines.map((line) => line.index)).toStrictEqual([0, 1, 2, 3, 4]);
    expect(review.blocked).toBe(conflictsMany(3));
    expect(review.blocked).toBe(
      'Resolve the 3 conflicts first: remove the lines that conflict, or change the draft so ' +
        'they apply.',
    );
    expect(review.after).toStrictEqual(
      mustApplyAll(draft, [commands[0], commands[3]].flatMap(defined)),
    );
  });

  it('says two conflicts in the plural', () => {
    const commands: Command[] = [
      { type: 'removeElement', elementId: missingId(7) },
      { type: 'removeElement', elementId: missingId(8) },
    ];
    const review = reviewOf(workspace(smallJourneySnapshot, [V1]), proposal(commands));
    expect(review.blocked).toBe(conflictsMany(2));
  });
});

// --- Nothing to release ------------------------------------------------------------------------

describe('nothing to release', () => {
  it('blocks a proposal with no lines when the draft is the official version', () => {
    const review = reviewOf(workspace(smallJourneySnapshot, [V1]), proposal([]));
    expect(review.lines).toStrictEqual([]);
    expect(review.unreleased).toStrictEqual([]);
    expect(isEmptyDiff(review.release.diff)).toBe(true);
    expect(review.suggestedLoop).toBe('single');
    expect(review.blocked).toBe(nothingToRelease(1));
    expect(review.blocked).toBe(
      'Nothing to release: with this proposal the draft is the same as version 1.',
    );
  });

  it('blocks a proposal whose lines undo each other', () => {
    const commands = [
      retitle(E.leaveWard, 'Leave hospital'),
      retitle(E.leaveWard, 'Leave the ward'),
    ];
    const review = reviewOf(workspace(smallJourneySnapshot, [V1]), proposal(commands));
    expect(review.impact.conflicts).toStrictEqual([]);
    expect(review.blocked).toBe(nothingToRelease(1));
  });

  it('names the official version, not the base', () => {
    const v2 = version(2, draftWith(renameStage(S.goHome, 'Leave hospital')));
    const review = reviewOf(workspace(v2.snapshot, [V1, v2]), proposal([]));
    expect(review.blocked).toBe(nothingToRelease(2));
  });
});

// --- A person's proposal to release the draft --------------------------------------------------

describe("a person's proposal to release the draft (B59)", () => {
  const draft = draftWith(
    addAction(1, S.assess, L.patient, 0, 'Phone the family'),
    renameStage(S.goHome, 'Leave hospital'),
  );
  const filed = proposal([], {
    title: 'Release the family call',
    source: { kind: 'person', userId: 'local' },
  });
  const state = workspace(draft, [V1]);
  const review = reviewOf(state, filed);

  it('has no lines, touches nothing on the draft, and its after is the draft', () => {
    expect(review.lines).toStrictEqual([]);
    expect(review.after).toStrictEqual(draft);
    expect(review.impact).toMatchObject({
      stagesTouched: [],
      elementsTouched: [],
      rolesTouched: [],
      agentsTouched: [],
      outcomesTouched: [],
      conflicts: [],
    });
  });

  it("lists the draft's changes since the official version as what it releases", () => {
    expect(review.unreleased).toStrictEqual(
      describeCommands(V1.snapshot, diffToCommands(V1.snapshot, draft)),
    );
    expect(review.unreleased).toStrictEqual([
      "Rename the stage 'Go home' to 'Leave hospital'",
      "Add 'Phone the family' in Patient, Assess",
    ]);
  });

  it('draws the draft over the official version and can be merged', () => {
    expect(review.release.diff).toStrictEqual(diffSnapshots(V1.snapshot, draft));
    expect(review.release.marks.added.has(actionId(1))).toBe(true);
    expect(review.release.marks.changed.has(S.goHome)).toBe(true);
    expect(review.nextVersion).toBe(2);
    expect(review.suggestedLoop).toBe('double');
    expect(review.blocked).toBeNull();
  });
});

// --- Unreleased changes no command describes ---------------------------------------------------

describe('unreleased changes no command describes', () => {
  /** The small journey with its Patient lane renamed in place: only id reuse can do that. */
  const renamedLane = deepFreeze({
    ...smallJourneySnapshot,
    lanes: {
      ...smallJourneySnapshot.lanes,
      [L.patient]: { ...entityAt(smallJourneySnapshot.lanes, L.patient), name: 'Person' },
    },
  });

  it('says so in one line instead of failing', () => {
    expect(() => diffToCommands(smallJourneySnapshot, renamedLane)).toThrow(Error);
    const review = reviewOf(workspace(renamedLane, [V1]), proposal([]));
    expect(review.unreleased).toStrictEqual([noSingleChange(1)]);
    expect(review.unreleased).toStrictEqual([
      'The draft differs from version 1 in ways no single change describes.',
    ]);
    expect(review.release.marks.changed.has(L.patient)).toBe(true);
    expect(review.blocked).toBeNull();
  });

  it('names the official version', () => {
    const v2 = version(2, smallJourneySnapshot);
    const review = reviewOf(workspace(renamedLane, [V1, v2]), proposal([]));
    expect(review.unreleased).toStrictEqual([noSingleChange(2)]);
  });
});

// --- The suggested loop ------------------------------------------------------------------------

/** The loop for the change from `before` to the snapshot after `commands`. */
function loopFor(before: JourneySnapshot, ...commands: Command[]): string {
  return suggestLoop(diffSnapshots(before, mustApplyAll(before, commands)));
}

describe('suggestLoop', () => {
  it('suggests single when nothing changes', () => {
    expect(suggestLoop(diffSnapshots(smallJourneySnapshot, smallJourneySnapshot))).toBe('single');
  });

  it('suggests single for stages, lanes, links and outcomes', () => {
    const small = smallJourneySnapshot;
    expect(loopFor(small, renameStage(S.assess, 'Assess needs'))).toBe('single');
    expect(
      loopFor(small, { type: 'setIntendedOutcome', stageId: S.goHome, intendedOutcome: 'Safe' }),
    ).toBe('single');
    expect(
      loopFor(small, {
        type: 'addLane',
        lane: { id: fixtureId(400), kind: 'support', name: 'Pharmacy', order: 3 },
      }),
    ).toBe('single');
    expect(loopFor(small, { type: 'moveStage', stageId: S.goHome, toIndex: 0 })).toBe('single');
    expect(
      loopFor(small, {
        type: 'linkElements',
        link: { id: fixtureId(401), from: E.arriveOnWard, to: E.leaveWard, kind: 'flow' },
      }),
    ).toBe('single');
    expect(loopFor(small, { type: 'unlinkElements', linkId: IDS.links.checkToAssess })).toBe(
      'single',
    );
    expect(loopFor(small, { type: 'addOutcome', outcome: fixtureOutcome })).toBe('single');
  });

  it('suggests single when elements only have their freshness renewed', () => {
    const renewed = { ...fixedFreshness, verifiedAt: '2026-10-19T09:00:00.000Z' };
    const after = mustApplyAll(smallJourneySnapshot, [
      { type: 'verifyElement', elementId: E.leaveWard, freshness: renewed },
      { type: 'verifyElement', elementId: E.draftLetter, freshness: renewed },
    ]);
    const diff = diffSnapshots(smallJourneySnapshot, after);
    expect(
      diff.elements.changed.map((change) => change.fields.map(({ field }) => field)),
    ).toStrictEqual([['freshness'], ['freshness']]);
    expect(suggestLoop(diff)).toBe('single');
  });

  it('suggests single when only sources change (B86)', () => {
    const before = smallJourneySnapshot;
    const added = mustApplyAll(before, [
      {
        type: 'addSource',
        elementId: E.leaveWard,
        source: { id: fixtureId(402), label: 'Discharge policy', freshness: fixedFreshness },
      },
    ]);
    expect(suggestLoop(diffSnapshots(before, added))).toBe('single');
    const changed = mustApplyAll(added, [
      { type: 'updateSource', sourceId: fixtureId(402), patch: { system: 'SharePoint' } },
    ]);
    expect(suggestLoop(diffSnapshots(added, changed))).toBe('single');
    const retitled = mustApplyAll(added, [
      { type: 'updateElement', elementId: E.leaveWard, patch: { title: 'Leave the ward safely' } },
    ]);
    expect(suggestLoop(diffSnapshots(before, retitled))).toBe('double');
  });

  describe('the M8 fields, the touchpoint registry and the cast (B99)', () => {
    const V = visualJourneySnapshot;
    const T = VISUAL_IDS.touchpoints;
    const update = (
      elementId: Id,
      patch: Extract<Command, { type: 'updateElement' }>['patch'],
    ): Command => ({ type: 'updateElement', elementId, patch });

    it.each<[string, Command[]]>([
      [
        'a picture',
        [
          update(E.bookTransport, { picture: fixturePictures.leaving }),
          update(E.arriveOnWard, { picture: null }),
        ],
      ],
      ['a feeling', [update(E.leaveWard, { feeling: fixtureFeelings.welcomed })]],
      ['the date a planned step is planned for', [update(E.leaveWard, { plannedFor: 'Q3 2027' })]],
      ['the touchpoints a step uses', [update(E.leaveWard, { touchpointIds: [T.home] })]],
      [
        'the touchpoint registry',
        [
          {
            type: 'addTouchpoint',
            touchpoint: { id: fixtureId(410), name: '111', kind: 'channel' },
          },
          { type: 'updateTouchpoint', touchpointId: T.wardPhone, patch: { kind: 'device' } },
          { type: 'removeTouchpoint', touchpointId: T.home },
        ],
      ],
      [
        'the cast',
        [
          { type: 'updateCastMember', memberId: VISUAL_IDS.cast.grace, patch: { role: 'Carer' } },
          { type: 'removeCastMember', memberId: VISUAL_IDS.cast.amara },
        ],
      ],
      [
        'all of them together, with sources and freshness',
        [
          update(E.leaveWard, { picture: null, feeling: null, touchpointIds: null }),
          { type: 'removeTouchpoint', touchpointId: T.letter },
          {
            type: 'addSource',
            elementId: E.leaveWard,
            source: { id: fixtureId(411), label: 'Transport leaflet', freshness: fixedFreshness },
          },
          {
            type: 'verifyElement',
            elementId: E.leaveWard,
            freshness: { ...fixedFreshness, verifiedAt: '2026-10-19T09:00:00.000Z' },
          },
        ],
      ],
    ])('suggests single when only %s changes', (_what, commands) => {
      expect(loopFor(V, ...commands)).toBe('single');
    });

    it('suggests double when a step changes status, with or without its date', () => {
      expect(loopFor(V, update(E.admissionCheck, { status: 'retired' }))).toBe('double');
      expect(loopFor(V, update(E.admissionCheck, { status: null }))).toBe('double');
      // Planned to built takes the date with it; the status decides.
      expect(loopFor(V, update(E.leaveWard, { status: 'built' }))).toBe('double');
      expect(
        loopFor(smallJourneySnapshot, update(E.leaveWard, { status: 'planned', plannedFor: 'Q1' })),
      ).toBe('double');
    });

    it('lets the existing rules decide when the minor fields come with other changes', () => {
      expect(
        loopFor(V, update(E.leaveWard, { picture: null, title: 'Leave the ward safely' })),
      ).toBe('double');
      expect(
        loopFor(V, update(E.leaveWard, { feeling: null }), {
          type: 'removeElement',
          elementId: E.draftLetter,
        }),
      ).toBe('double');
      expect(
        loopFor(V, update(E.leaveWard, { touchpointIds: null }), {
          type: 'addHardLimit',
          hardLimit: { id: fixtureId(412), text: 'Nobody goes home alone.', appliesTo: [] },
        }),
      ).toBe('triple');
    });
  });

  it('suggests double when an element changes in another field as well as its freshness', () => {
    const before = smallJourneySnapshot;
    const leave = entityAt(before.elements, E.leaveWard);
    const after = {
      ...before,
      elements: {
        ...before.elements,
        [E.leaveWard]: {
          ...leave,
          ownerRole: 'Discharge coordinator',
          freshness: { ...fixedFreshness, verifiedAt: '2026-10-19T00:00:00.000Z' },
        },
      },
    };
    expect(suggestLoop(diffSnapshots(before, after))).toBe('double');
  });

  it('suggests double when elements are added, removed, moved or changed', () => {
    const small = smallJourneySnapshot;
    expect(loopFor(small, addAction(1, S.assess, L.patient, 0, 'Phone the family'))).toBe('double');
    expect(loopFor(small, { type: 'removeElement', elementId: E.leaveWard })).toBe('double');
    expect(
      loopFor(small, {
        type: 'moveElement',
        elementId: E.leaveWard,
        stageId: S.assess,
        laneId: L.patient,
        slot: 0,
      }),
    ).toBe('double');
    expect(
      loopFor(small, {
        type: 'moveElement',
        elementId: E.bookTransport,
        stageId: S.assess,
        laneId: L.ward,
        slot: 0,
      }),
    ).toBe('double');
    expect(loopFor(small, retitle(E.leaveWard, 'Leave hospital'))).toBe('double');
  });

  it('suggests double when an agent binding changes, which is an element field', () => {
    const small = smallJourneySnapshot;
    expect(
      loopFor(small, {
        type: 'bindAgent',
        elementId: E.bookTransport,
        binding: {
          agentName: 'Transport booker',
          authority: 'collaborative',
          escalatesTo: 'Ward nurse',
          accountableRole: 'Discharge coordinator',
        },
      }),
    ).toBe('double');
    expect(loopFor(richJourneySnapshot, { type: 'unbindAgent', elementId: E.bookTransport })).toBe(
      'double',
    );
  });

  it('suggests double for a detail page or child journey, as both are element fields', () => {
    const page = {
      id: fixtureId(402),
      elementId: E.leaveWard,
      kind: 'note' as const,
      title: 'What to take home',
      body: '',
      audienceRoles: [],
      refs: [],
      freshness: fixedFreshness,
    };
    expect(loopFor(smallJourneySnapshot, { type: 'addDetailPage', page })).toBe('double');
    expect(
      loopFor(smallJourneySnapshot, {
        type: 'attachChildJourney',
        elementId: E.leaveWard,
        childJourneyId: RICH_IDS.childJourney,
      }),
    ).toBe('double');
  });

  it('suggests triple when the purpose is added, changed or removed', () => {
    expect(loopFor(smallJourneySnapshot, { type: 'setPurpose', purpose: fixturePurpose })).toBe(
      'triple',
    );
    expect(
      loopFor(richJourneySnapshot, {
        type: 'setPurpose',
        purpose: { ...fixturePurpose, intent: 'Everyone goes home with a plan.' },
      }),
    ).toBe('triple');
    expect(loopFor(richJourneySnapshot, { type: 'clearPurpose' })).toBe('triple');
  });

  it('suggests triple when a hard limit is added, removed, changed or moved', () => {
    const rich = richJourneySnapshot;
    expect(
      loopFor(rich, {
        type: 'addHardLimit',
        hardLimit: { id: fixtureId(403), text: 'Medicines are checked twice.', appliesTo: [] },
      }),
    ).toBe('triple');
    expect(loopFor(rich, { type: 'removeHardLimit', hardLimitId: RICH_IDS.hardLimits.carer })).toBe(
      'triple',
    );

    // No command changes or moves a hard limit in place, so these are built by hand.
    const purpose = rich.purpose ?? expect.fail('The rich journey has a purpose.');
    const { carer, signOff } = fixtureHardLimits;
    const changed = {
      ...rich,
      purpose: { ...purpose, hardLimits: [{ ...carer, text: 'Never alone.' }, signOff] },
    };
    const moved = { ...rich, purpose: { ...purpose, hardLimits: [signOff, carer] } };
    const changedDiff = diffSnapshots(rich, changed);
    const movedDiff = diffSnapshots(rich, moved);
    expect(changedDiff.hardLimits.changed).toHaveLength(1);
    expect(movedDiff.hardLimits.moved.length).toBeGreaterThan(0);
    expect(suggestLoop(changedDiff)).toBe('triple');
    expect(suggestLoop(movedDiff)).toBe('triple');
  });

  it('suggests triple over double when both apply', () => {
    expect(
      loopFor(smallJourneySnapshot, addAction(1, S.assess, L.patient, 0, 'Phone the family'), {
        type: 'setPurpose',
        purpose: fixturePurpose,
      }),
    ).toBe('triple');
  });
});

describe('the suggested loop in a review', () => {
  it("counts the draft's unreleased changes as well as the proposal's", () => {
    const draft = draftWith(addAction(9, S.goHome, L.ward, 0, 'Check the house'));
    const commands = [renameStage(S.assess, 'Assess needs')];
    expect(loopFor(smallJourneySnapshot, ...commands)).toBe('single');
    const review = reviewOf(workspace(draft, [V1]), proposal(commands));
    expect(review.suggestedLoop).toBe('double');
    expect(review.suggestedLoop).toBe(suggestLoop(diffSnapshots(V1.snapshot, review.after)));
  });

  it('suggests triple for a proposal that sets the purpose', () => {
    const review = reviewOf(
      workspace(smallJourneySnapshot, [V1]),
      proposal([{ type: 'setPurpose', purpose: fixturePurpose }]),
    );
    expect(review.suggestedLoop).toBe('triple');
  });
});

// --- Later versions ----------------------------------------------------------------------------

describe('later versions', () => {
  const v2 = version(2, draftWith(renameStage(S.goHome, 'Leave hospital')));
  const v3 = version(
    3,
    draftWith(
      renameStage(S.goHome, 'Leave hospital'),
      addAction(9, S.goHome, L.ward, 0, 'Check the house'),
    ),
  );
  // Listed out of order, so nothing depends on the order of the versions record.
  const state = workspace(v3.snapshot, [v3, V1, v2]);

  it('releases the version after the highest, with a proposal written against an older one', () => {
    const review = reviewOf(
      state,
      proposal([retitle(E.leaveWard, 'Leave hospital')], { baseVersionId: v2.id }),
    );
    expect(review.official).toBe(v3);
    expect(review.base).toBe(v2);
    expect(review.nextVersion).toBe(4);
    expect(review.blocked).toBeNull();
  });

  it('says which version the draft is the same as', () => {
    expect(reviewOf(state, proposal([])).blocked).toBe(nothingToRelease(3));
  });

  it('judges conflicts against the base, though the official version has moved on', () => {
    // Version 1 had nothing in Ward staff, Go home; the draft (version 3) has "Check the house".
    const review = reviewOf(
      state,
      proposal([addAction(1, S.goHome, L.ward, 0, 'Arrange a carer')]),
    );
    expect(review.lines[0]?.conflict?.kind).toBe('slot-taken');
    // Against version 3 the same line fits, because that's where the slot was taken.
    const onV3 = reviewOf(
      state,
      proposal([addAction(1, S.goHome, L.ward, 0, 'Arrange a carer')], { baseVersionId: v3.id }),
    );
    expect(onV3.lines[0]?.conflict).toBeUndefined();
  });
});

// --- Purity ------------------------------------------------------------------------------------

describe('purity', () => {
  it('gives the same review every time and leaves its frozen inputs alone', () => {
    const draft = draftWith(
      { type: 'removeElement', elementId: E.bookTransport },
      renameStage(S.goHome, 'Leave hospital'),
    );
    const state = workspace(draft, [V1]);
    const filed = proposal([
      retitle(E.bookTransport, 'Book hospital transport'),
      addAction(1, S.assess, L.patient, 0, 'Phone the family'),
    ]);
    const snapshotOfState = JSON.stringify(state);
    const first = reviewOf(state, filed);
    const second = reviewOf(state, filed);
    expect(second).toStrictEqual(first);
    expect(JSON.stringify(state)).toBe(snapshotOfState);
    expect(Object.isFrozen(state.journeys[IDS.journey]?.draft)).toBe(true);
  });
});

// --- Small helpers -----------------------------------------------------------------------------

/** Drops `undefined`, so an array index that is known to exist can be passed on. */
function defined<T>(value: T | undefined): T[] {
  return value === undefined ? [] : [value];
}

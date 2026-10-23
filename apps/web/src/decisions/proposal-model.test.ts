import {
  applyAll,
  applyToWorkspace,
  encodeUlid,
  LOCAL_USER,
  proposalReview,
} from '@journeymapper/model';
import type {
  Command,
  Decision,
  Id,
  ImpactSummary,
  Investigation,
  JourneySnapshot,
  Proposal,
  ProposalReview,
  Source,
  WorkspaceState,
} from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state';
import * as model from './proposal-model';
import type { DecideFields } from './proposal-model';

// The pure part of the proposal view, the decide form and the decision view (DECISION-CONTRACT
// 6.3 and 6.4), against proposals written on version 1 of the frailty demo. The proposal has
// four lines:
//
//   0 addElement 'Call the pharmacy about medicines'     1 linkElements (0) to 'Start the home…'
//   2 linkElements 'Hand over to home care' to (0)        3 updateElement 'Draft the call summary'

const state = seedWorkspace();
const branches = seedBranches();
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const NURSE = seedId('branch.nurse');
const HOME_CARE_WORKER = seedId('branch.home-care-worker');
const GP = seedId('branch.gp');
const TESTED = seedId('evidence.draft-the-call-summary-tested');
const QUALITATIVE = seedId('evidence.check-medicines-at-home-qualitative');
const START_VISITS = seedId('element.start-the-home-care-visits');
const HAND_OVER = seedId('element.hand-over-to-home-care');
const CALL_SUMMARY = seedId('element.draft-the-call-summary');
const FILED_AT = '2026-10-15T09:00:00.000Z';

/** A valid ULID that differs for each `n`, for what the tests make up. */
function kitId(n: number): Id {
  const random = new Uint8Array(10);
  random[9] = n;
  return encodeUlid(3_000, random);
}

const NEW_STEP = kitId(1);
const V1 = Object.values(state.versions).find((version) => version.journeyId === FRAILTY);
if (V1 === undefined) throw new Error('Expected version 1 of the frailty journey.');

const COMMANDS: Command[] = [
  {
    type: 'addElement',
    element: {
      id: NEW_STEP,
      stageId: seedId('stage.return-home'),
      laneId: seedId('lane.backstage'),
      slot: 2,
      type: 'action',
      title: 'Call the pharmacy about medicines',
      ownerRole: 'Community nurse',
      freshness: { verifiedAt: FILED_AT, verifiedBy: { kind: 'assistant', client: 'claude-code' } },
    },
  },
  { type: 'linkElements', link: { id: kitId(2), from: NEW_STEP, to: START_VISITS, kind: 'flow' } },
  { type: 'linkElements', link: { id: kitId(3), from: HAND_OVER, to: NEW_STEP, kind: 'flow' } },
  {
    type: 'updateElement',
    elementId: CALL_SUMMARY,
    patch: { description: 'The duty nurse signs off every summary.' },
  },
];

const NO_IMPACT: ImpactSummary = {
  stagesTouched: [],
  elementsTouched: [],
  rolesTouched: [],
  agentsTouched: [],
  outcomesTouched: [],
  lintAfter: [],
  conflicts: [],
};

function proposalOf(overrides: Partial<Proposal> = {}): Proposal {
  return {
    id: kitId(20),
    journeyId: FRAILTY,
    baseVersionId: V1?.id ?? '',
    title: 'Call the pharmacy before the home care visits',
    source: { kind: 'branches', branchIds: [NURSE, HOME_CARE_WORKER, GP] },
    commands: COMMANDS,
    rationale: 'All three say someone rings the pharmacy first.',
    evidenceIds: [TESTED, QUALITATIVE],
    impact: NO_IMPACT,
    status: 'open',
    createdAt: FILED_AT,
    ...overrides,
  };
}

function reviewOf(workspace: WorkspaceState, proposal: Proposal): ProposalReview {
  const result = proposalReview(workspace, proposal, SEED_NOW);
  if (!result.ok) throw new Error(result.error.message);
  return result.review;
}

function decisionOf(overrides: Partial<Decision> = {}): Decision {
  return {
    id: kitId(40),
    proposalId: kitId(20),
    outcome: 'decline',
    rationale: 'Not now.',
    decidedBy: [LOCAL_USER.userId],
    loop: 'single',
    decidedAt: '2026-10-16T10:00:00.000Z',
    ...overrides,
  };
}

function investigationOf(overrides: Partial<Investigation> = {}): Investigation {
  return {
    id: kitId(50),
    journeyId: FRAILTY,
    elementId: START_VISITS,
    hypothesis: 'The call happens before the visits.',
    ownerRole: 'Pharmacist',
    status: 'open',
    openedAt: '2026-10-16T10:00:00.000Z',
    ...overrides,
  };
}

/** The workspace with a version 2 of the frailty journey, released by `decisionId`. */
function withVersion2(decisionId: Id): { workspace: WorkspaceState; versionId: Id } {
  const versionId = kitId(60);
  const result = applyToWorkspace(
    state,
    null,
    [
      {
        type: 'releaseVersion',
        version: {
          id: versionId,
          journeyId: FRAILTY,
          number: 2,
          note: 'Version 2',
          releasedAt: SEED_NOW,
          decisionId,
        },
      },
    ],
    LOCAL_USER,
  );
  if (!result.ok) throw new Error(result.error.message);
  return { workspace: result.state, versionId };
}

describe('journeyNameOf, draftOf and baseSnapshotOf', () => {
  it('names the journey as its draft does', () => {
    expect(model.journeyNameOf(state, FRAILTY)).toBe('Frailty pathway, end to end (demo)');
  });

  it('says so when the journey is gone', () => {
    expect(model.journeyNameOf(state, kitId(90))).toBe('A journey that no longer exists');
    expect(model.journeyNameOf(state, 'constructor')).toBe('A journey that no longer exists');
    expect(model.draftOf(state, kitId(90))).toBeNull();
  });

  it('gives the draft, and the version the proposal was written against', () => {
    expect(model.draftOf(state, FRAILTY)).toBe(state.journeys[FRAILTY]?.draft);
    expect(model.baseSnapshotOf(state, proposalOf())).toBe(V1.snapshot);
    expect(model.baseSnapshotOf(state, proposalOf({ baseVersionId: kitId(91) }))).toBeNull();
  });
});

describe('evidenceOf', () => {
  it('gives the evidence the proposal cites, in its order', () => {
    const evidence = model.evidenceOf(state, proposalOf({ evidenceIds: [QUALITATIVE, TESTED] }));

    expect(evidence.map((item) => item.id)).toStrictEqual([QUALITATIVE, TESTED]);
    expect(evidence[1]?.strength).toBe('tested');
  });

  it('skips an id that isn’t evidence of the journey', () => {
    const otherJourney = Object.keys(state.journeys[MEDICINES]?.records.evidence ?? {})[0] ?? '';
    expect(otherJourney).not.toBe('');

    const evidence = model.evidenceOf(
      state,
      proposalOf({ evidenceIds: [kitId(92), TESTED, otherJourney] }),
    );

    expect(evidence.map((item) => item.id)).toStrictEqual([TESTED]);
  });

  it('is empty when the proposal cites none, or its journey is gone', () => {
    expect(model.evidenceOf(state, proposalOf({ evidenceIds: [] }))).toStrictEqual([]);
    expect(model.evidenceOf(state, proposalOf({ journeyId: kitId(93) }))).toStrictEqual([]);
  });
});

describe('branchesBehind and sourceText', () => {
  it('names the roles of the branches behind it, in the proposal’s order', () => {
    const proposal = proposalOf({
      source: { kind: 'branches', branchIds: [GP, NURSE, HOME_CARE_WORKER] },
    });

    expect(model.branchesBehind(proposal, branches).map((branch) => branch.id)).toStrictEqual([
      GP,
      NURSE,
      HOME_CARE_WORKER,
    ]);
    expect(model.sourceText(proposal, branches)).toBe(
      'From 3 branches: GP, Community nurse, Home care worker',
    );
  });

  it('counts a branch the person can’t see, but leaves out its role', () => {
    const proposal = proposalOf({ source: { kind: 'branches', branchIds: [NURSE, kitId(94)] } });

    expect(model.branchesBehind(proposal, branches)).toHaveLength(1);
    expect(model.sourceText(proposal, branches)).toBe('From 2 branches: Community nurse');
    expect(model.sourceText(proposal, [])).toBe('From 2 branches');
  });

  it('says Claude drafted an assistant’s proposal, and has no branches behind it', () => {
    const proposal = proposalOf({ source: { kind: 'assistant' } });

    expect(model.sourceText(proposal, branches)).toBe('Drafted by Claude');
    expect(model.branchesBehind(proposal, branches)).toStrictEqual([]);
  });

  it('says From you for the local user’s, and From a person for anyone else’s', () => {
    expect(
      model.sourceText(proposalOf({ source: { kind: 'person', userId: LOCAL_USER.userId } }), []),
    ).toBe('From you');
    expect(
      model.sourceText(proposalOf({ source: { kind: 'person', userId: kitId(95) } }), []),
    ).toBe('From a person');
  });
});

describe('wholeDaysBetween', () => {
  it.each([
    ['2026-10-17T12:00:00.000Z', '2026-10-17T13:00:00.000Z', 0],
    ['2026-10-16T12:00:00.000Z', '2026-10-17T11:59:59.000Z', 0],
    ['2026-10-16T12:00:00.000Z', '2026-10-17T12:00:00.000Z', 1],
    ['2026-10-15T09:00:00.000Z', '2026-10-17T12:00:00.000Z', 2],
    ['2026-10-18T12:00:00.000Z', '2026-10-17T12:00:00.000Z', 0],
  ])('from %s to %s is %i', (from, to, days) => {
    expect(model.wholeDaysBetween(from, to)).toBe(days);
  });
});

describe('lastDecisionOf', () => {
  it('takes the latest decidedAt, then the greatest id, among the proposal’s own', () => {
    const early = decisionOf({ id: kitId(41), decidedAt: '2026-10-16T09:00:00.000Z' });
    const late = decisionOf({ id: kitId(42), decidedAt: '2026-10-16T11:00:00.000Z' });
    const tie = decisionOf({ id: kitId(43), decidedAt: '2026-10-16T11:00:00.000Z' });
    const other = decisionOf({ id: kitId(44), proposalId: kitId(21), decidedAt: SEED_NOW });

    expect(model.lastDecisionOf(kitId(20), [early, late, other])).toBe(late);
    expect(model.lastDecisionOf(kitId(20), [tie, early, late])).toBe(tie);
    expect(model.lastDecisionOf(kitId(20), [late, tie])).toBe(tie);
    expect(model.lastDecisionOf(kitId(20), [other])).toBeUndefined();
  });
});

describe('standingOf', () => {
  it('is null while an open proposal waits', () => {
    expect(model.standingOf(state, proposalOf(), [], [])).toBeNull();
  });

  it('is investigating, with the decision, while its investigation is open or reporting', () => {
    const decision = decisionOf({ outcome: 'investigate', investigationId: kitId(50) });

    for (const status of ['open', 'reporting'] as const) {
      expect(
        model.standingOf(state, proposalOf(), [decision], [investigationOf({ status })]),
      ).toStrictEqual({ state: 'investigating', decision });
    }
  });

  it('waits again once the investigation is closed', () => {
    const decision = decisionOf({ outcome: 'investigate', investigationId: kitId(50) });

    expect(
      model.standingOf(state, proposalOf(), [decision], [investigationOf({ status: 'closed' })]),
    ).toBeNull();
  });

  it('is merged, with the version the decision released', () => {
    const { workspace, versionId } = withVersion2(kitId(40));
    const decision = decisionOf({ outcome: 'merge', versionId });

    expect(
      model.standingOf(workspace, proposalOf({ status: 'decided' }), [decision], []),
    ).toStrictEqual({ state: 'merged', decision, versionNumber: 2 });
  });

  it('is merged without a number when the version can’t be found', () => {
    const decision = decisionOf({ outcome: 'merge', versionId: kitId(96) });

    expect(
      model.standingOf(state, proposalOf({ status: 'decided' }), [decision], []),
    ).toStrictEqual({ state: 'merged', decision });
  });

  it('is declined by a decline, and with no decision at all', () => {
    const decision = decisionOf();
    const decided = proposalOf({ status: 'decided' });

    expect(model.standingOf(state, decided, [decision], [])).toStrictEqual({
      state: 'declined',
      decision,
    });
    expect(model.standingOf(state, decided, [], [])).toStrictEqual({ state: 'declined' });
  });
});

describe('decidersOf', () => {
  it.each([
    [[LOCAL_USER.userId], ['you']],
    [[kitId(70)], ['a person']],
    [
      [LOCAL_USER.userId, kitId(70)],
      ['you', 'a person'],
    ],
    [
      [kitId(70), LOCAL_USER.userId, kitId(71)],
      ['you', '2 other people'],
    ],
    [[kitId(70), kitId(71), kitId(72)], ['3 people']],
    [[LOCAL_USER.userId, LOCAL_USER.userId], ['you']],
    [[], []],
  ])('says %j as %j', (ids, words) => {
    expect(model.decidersOf(ids)).toStrictEqual(words);
  });
});

describe('impactWords', () => {
  const review = reviewOf(state, proposalOf());
  const draft = state.journeys[FRAILTY]?.draft;
  if (draft === undefined) throw new Error('Expected the frailty draft.');

  it('names the stages, steps and outcomes, never by id', () => {
    const words = model.impactWords(review.impact, [review.after, draft]);

    expect(words.stages).toStrictEqual(['Access care', 'Return home']);
    expect([...words.steps].sort()).toStrictEqual([
      'Call the pharmacy about medicines',
      'Draft the call summary',
      'Hand over to home care',
      'Start the home care visits',
    ]);
    expect(words.outcomes).toHaveLength(review.impact.outcomesTouched.length);
    expect(words.outcomes).toContain(
      'People feel safe and looked after in their first weeks back at home.',
    );
    for (const text of [...words.stages, ...words.steps, ...words.outcomes]) {
      expect(text).not.toMatch(/[0-9A-HJKMNP-TV-Z]{26}/);
    }
  });

  it('keeps the roles and agents, and the lint messages after', () => {
    const words = model.impactWords(review.impact, [review.after]);

    expect(words.roles).toStrictEqual(review.impact.rolesTouched);
    expect(words.agents).toStrictEqual(['Intake assistant']);
    expect(words.warnings).toStrictEqual(review.impact.lintAfter.map((issue) => issue.message));
    expect(words.warnings.length).toBeGreaterThan(0);
  });

  it('names a removed step from the next snapshot that has it', () => {
    const impact = { ...NO_IMPACT, elementsTouched: [START_VISITS, NEW_STEP] };
    const without = {
      ...draft,
      elements: Object.fromEntries(
        Object.entries(draft.elements).filter(([id]) => id !== START_VISITS),
      ),
    };

    expect(model.impactWords(impact, [without, draft]).steps).toStrictEqual([
      'Start the home care visits',
    ]);
    expect(model.impactWords(impact, [review.after, without]).steps).toStrictEqual([
      'Start the home care visits',
      'Call the pharmacy about medicines',
    ]);
  });

  it('leaves out what no snapshot has', () => {
    const impact = { ...NO_IMPACT, stagesTouched: [kitId(97)], outcomesTouched: [kitId(98)] };

    const words = model.impactWords(impact, [draft]);

    expect(words.stages).toStrictEqual([]);
    expect(words.outcomes).toStrictEqual([]);
  });
});

// --- Sources on the steps it changes (CONTEXT-CONTRACT 2.3) ------------------------------------

const READY = seedId('element.decide-if-they-are-ready-to-go-home');
const checkedBy = { verifiedAt: FILED_AT, verifiedBy: LOCAL_USER };
const POLICY: Source = {
  id: kitId(80),
  label: 'Discharge policy',
  url: 'https://example.org/discharge-policy',
  system: 'SharePoint',
  freshness: checkedBy,
};
const GUIDANCE: Source = {
  id: kitId(81),
  label: 'Frailty register guidance',
  freshness: checkedBy,
};
const CHECKLIST: Source = { id: kitId(82), label: 'Ward checklist', freshness: checkedBy };

/** The workspace with two sources on 'Decide if they are ready to go home' in the draft. */
const sourcedState = (() => {
  const result = applyToWorkspace(
    state,
    FRAILTY,
    [
      { type: 'addSource', elementId: READY, source: POLICY },
      { type: 'addSource', elementId: READY, source: GUIDANCE },
    ],
    LOCAL_USER,
  );
  if (!result.ok) throw new Error(result.error.message);
  return result.state;
})();
const sourcedDraft: JourneySnapshot = (() => {
  const draft = sourcedState.journeys[FRAILTY]?.draft;
  if (draft === undefined) throw new Error('Expected the frailty draft.');
  return draft;
})();

function after(commands: Command[]): JourneySnapshot {
  const result = applyAll(sourcedDraft, commands, LOCAL_USER);
  if (!result.ok) throw new Error(result.error.message);
  return result.snapshot;
}

describe('sourceLines', () => {
  it('counts what changed among a step’s sources, in the model’s words', () => {
    const next = after([
      { type: 'addSource', elementId: READY, source: CHECKLIST },
      { type: 'removeSource', sourceId: GUIDANCE.id },
      {
        type: 'updateSource',
        sourceId: POLICY.id,
        patch: { freshness: { verifiedAt: SEED_NOW, verifiedBy: LOCAL_USER } },
      },
    ]);

    expect(model.sourceLines(sourcedDraft, next)).toStrictEqual([
      'Sources on "Decide if they are ready to go home": 1 added, 1 removed, 1 changed',
    ]);
  });

  it('names the step as it is after, one line per step', () => {
    const next = after([
      { type: 'updateElement', elementId: READY, patch: { title: 'Ready to go home?' } },
      { type: 'updateSource', sourceId: GUIDANCE.id, patch: { system: 'Intranet' } },
      { type: 'addSource', elementId: CALL_SUMMARY, source: CHECKLIST },
    ]);

    expect([...model.sourceLines(sourcedDraft, next)].sort()).toStrictEqual([
      'Sources on "Draft the call summary": 1 added',
      'Sources on "Ready to go home?": 1 changed',
    ]);
  });

  it('gives no line when no step’s sources change, or for a step added with its sources', () => {
    expect(model.sourceLines(sourcedDraft, sourcedDraft)).toStrictEqual([]);
    const draft = state.journeys[FRAILTY]?.draft;
    if (draft === undefined) throw new Error('Expected the frailty draft.');
    expect(model.sourceLines(draft, reviewOf(state, proposalOf()).after)).toStrictEqual([]);
    const added = after([
      {
        type: 'addElement',
        element: {
          id: kitId(83),
          stageId: seedId('stage.return-home'),
          laneId: seedId('lane.backstage'),
          slot: 0,
          type: 'action',
          title: 'Check the checklist',
          freshness: checkedBy,
          sources: [CHECKLIST],
        },
      },
    ]);
    expect(model.sourceLines(sourcedDraft, added)).toStrictEqual([]);
  });
});

describe('decidedSourceLines', () => {
  const sourcing: Command[] = [
    ...COMMANDS,
    { type: 'addSource', elementId: CALL_SUMMARY, source: CHECKLIST },
  ];

  it('replays the commands on the version they were written against', () => {
    expect(
      model.decidedSourceLines(state, proposalOf({ status: 'decided', commands: sourcing })),
    ).toStrictEqual(['Sources on "Draft the call summary": 1 added']);
    expect(model.decidedSourceLines(state, proposalOf({ status: 'decided' }))).toStrictEqual([]);
  });

  it('skips a command that doesn’t apply there, and uses the draft when that version is gone', () => {
    // Version 1 has no sources, so changing one there doesn't apply; the draft has it.
    const proposal = proposalOf({
      status: 'decided',
      commands: [{ type: 'updateSource', sourceId: POLICY.id, patch: { label: 'Policy v4' } }],
    });

    expect(model.decidedSourceLines(sourcedState, proposal)).toStrictEqual([]);
    expect(
      model.decidedSourceLines(sourcedState, { ...proposal, baseVersionId: kitId(99) }),
    ).toStrictEqual(['Sources on "Decide if they are ready to go home": 1 changed']);
  });

  it('gives none without a journey', () => {
    expect(
      model.decidedSourceLines(
        state,
        proposalOf({ commands: sourcing, baseVersionId: kitId(99), journeyId: kitId(98) }),
      ),
    ).toStrictEqual([]);
  });
});

describe('decidedLines', () => {
  it('describes the lines on the version the proposal was written against', () => {
    expect(model.decidedLines(state, proposalOf())).toStrictEqual(
      reviewOf(state, proposalOf()).lines.map((line) => line.text),
    );
    expect(model.decidedLines(state, proposalOf())[0]).toBe(
      "Add 'Call the pharmacy about medicines' in Backstage, Return home",
    );
  });

  it('describes them on the draft when that version is gone, and gives none without a journey', () => {
    expect(model.decidedLines(state, proposalOf({ baseVersionId: kitId(99) }))).toHaveLength(4);
    expect(
      model.decidedLines(state, proposalOf({ baseVersionId: kitId(99), journeyId: kitId(98) })),
    ).toStrictEqual([]);
  });
});

describe('linesGoingWith', () => {
  it('takes every line that needs the one removed', () => {
    expect(model.linesGoingWith(V1.snapshot, COMMANDS, 0)).toStrictEqual([0, 1, 2]);
  });

  it('takes only the line when nothing needs it', () => {
    expect(model.linesGoingWith(V1.snapshot, COMMANDS, 1)).toStrictEqual([1]);
    expect(model.linesGoingWith(V1.snapshot, COMMANDS, 3)).toStrictEqual([3]);
  });

  it('gives back the line itself when the model can’t say', () => {
    expect(model.linesGoingWith(V1.snapshot, COMMANDS, 7)).toStrictEqual([7]);
  });
});

describe('editProblems and editPatch', () => {
  it('finds nothing wrong with a title and a rationale', () => {
    expect(model.editProblems('A title', 'Why')).toStrictEqual({});
  });

  it('asks for a title and a rationale that aren’t blank', () => {
    expect(model.editProblems('  ', '\n')).toStrictEqual({
      title: 'Give the proposal a title.',
      rationale: 'Write why this change is needed.',
    });
  });

  it('takes a title of 120 characters once trimmed, and not 121', () => {
    expect(model.editProblems(` ${'a'.repeat(120)} `, 'Why')).toStrictEqual({});
    expect(model.editProblems('a'.repeat(121), 'Why')).toStrictEqual({
      title: 'Keep the title to 120 characters or fewer.',
    });
  });

  it('takes a rationale of 20,000 characters, and not 20,001', () => {
    expect(model.editProblems('A title', 'a'.repeat(20_000))).toStrictEqual({});
    expect(model.editProblems('A title', 'a'.repeat(20_001))).toStrictEqual({
      rationale: 'Keep it to 20,000 characters or fewer.',
    });
  });

  it('sends only what changed, trimmed', () => {
    const proposal = proposalOf();

    expect(model.editPatch(proposal, ` ${proposal.title} `, proposal.rationale)).toStrictEqual({});
    expect(model.editPatch(proposal, ' New title ', proposal.rationale)).toStrictEqual({
      title: 'New title',
    });
    expect(model.editPatch(proposal, proposal.title, 'New why\n')).toStrictEqual({
      rationale: 'New why',
    });
    expect(model.editPatch(proposal, 'T', 'R')).toStrictEqual({ title: 'T', rationale: 'R' });
  });
});

describe('the decide form', () => {
  const fields: DecideFields = {
    outcome: 'merge',
    rationale: ' It is what all three do. ',
    loop: 'double',
    note: ' Version 2: the pharmacy call ',
    hypothesis: '',
    ownerRole: '',
    dueDate: '',
    elementId: '',
  };

  it('asks why, whatever the outcome', () => {
    for (const outcome of ['merge', 'decline', 'investigate'] as const) {
      expect(model.decideProblems({ ...fields, outcome, rationale: ' ' }).rationale).toBe(
        'Write why you decided this.',
      );
    }
    expect(model.decideProblems({ ...fields, rationale: 'a'.repeat(20_001) })).toStrictEqual({
      rationale: 'Keep it to 20,000 characters or fewer.',
    });
    expect(model.decideProblems(fields)).toStrictEqual({});
  });

  it('asks for the hypothesis and the owner role only for an investigation', () => {
    expect(model.decideProblems({ ...fields, outcome: 'decline' })).toStrictEqual({});
    expect(model.decideProblems({ ...fields, outcome: 'investigate' })).toStrictEqual({
      hypothesis: 'Write the hypothesis to test.',
      ownerRole: 'Give the role that owns the investigation.',
    });
    expect(
      model.decideProblems({
        ...fields,
        outcome: 'investigate',
        hypothesis: 'a'.repeat(2_001),
        ownerRole: 'a'.repeat(121),
      }),
    ).toStrictEqual({
      hypothesis: 'Keep the hypothesis to 2,000 characters or fewer.',
      ownerRole: 'Keep the owner role to 120 characters or fewer.',
    });
  });

  it('sends a merge with its note, trimmed, and without one when it is blank', () => {
    expect(model.decideInputOf(fields)).toStrictEqual({
      outcome: 'merge',
      rationale: 'It is what all three do.',
      loop: 'double',
      note: 'Version 2: the pharmacy call',
    });
    expect(model.decideInputOf({ ...fields, note: '  ' })).toStrictEqual({
      outcome: 'merge',
      rationale: 'It is what all three do.',
      loop: 'double',
    });
  });

  it('sends a decline with no note', () => {
    expect(model.decideInputOf({ ...fields, outcome: 'decline', loop: 'single' })).toStrictEqual({
      outcome: 'decline',
      rationale: 'It is what all three do.',
      loop: 'single',
    });
  });

  it('sends an investigation with its due date and step only when set', () => {
    const investigate = {
      ...fields,
      outcome: 'investigate',
      hypothesis: ' The call comes first. ',
      ownerRole: ' Pharmacist ',
    } as const;

    expect(model.decideInputOf(investigate)).toStrictEqual({
      outcome: 'investigate',
      rationale: 'It is what all three do.',
      loop: 'double',
      investigation: { hypothesis: 'The call comes first.', ownerRole: 'Pharmacist' },
    });
    expect(
      model.decideInputOf({ ...investigate, dueDate: '2026-11-03', elementId: START_VISITS }),
    ).toStrictEqual({
      outcome: 'investigate',
      rationale: 'It is what all three do.',
      loop: 'double',
      investigation: {
        hypothesis: 'The call comes first.',
        ownerRole: 'Pharmacist',
        dueAt: '2026-11-03T00:00:00.000Z',
        elementId: START_VISITS,
      },
    });
  });

  it.each([
    ['2026-11-03', '2026-11-03T00:00:00.000Z'],
    ['2028-02-29', '2028-02-29T00:00:00.000Z'],
    ['', undefined],
    ['2026-02-31', undefined],
    ['3 Nov 2026', undefined],
    ['2026-11-3', undefined],
  ])('reads the date %j as %j', (date, iso) => {
    expect(model.dueAtOf(date)).toBe(iso);
  });

  it('offers the steps the proposal touches that are in the draft, by title', () => {
    const review = reviewOf(state, proposalOf());
    const draft = state.journeys[FRAILTY]?.draft ?? null;

    const options = model.stepOptions(review.impact, draft);

    // The new step isn't in the draft until the proposal is merged.
    expect(options.map((option) => option.title).sort()).toStrictEqual([
      'Draft the call summary',
      'Hand over to home care',
      'Start the home care visits',
    ]);
    expect(options.find((option) => option.id === START_VISITS)?.title).toBe(
      'Start the home care visits',
    );
    expect(model.stepOptions(review.impact, null)).toStrictEqual([]);
  });
});

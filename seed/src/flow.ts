import { derivedId } from '@journeymapper/model';
import type { Command, EvidenceStrength, Id, LaneKind, Link } from '@journeymapper/model';

import type { ExpectedGap, SeedBranchDiff, SeedContext, SeedFlow } from './plan.js';

// The decision flow's history for the "Frailty pathway (demo)" seed: one past decision with its
// version, one open proposal and one open investigation. Everything here is made up: no real
// person, no number and no statistic.
//
// - **The past decision is on the medicines reconciliation journey** (B64). Releasing version 2
//   of the frailty journey would take its three shared branches off version 1 and out of the gaps
//   (B61), so the frailty journey stays on version 1. A coordinator changes the medicines draft
//   after version 1, a person proposes to release it (B59, so the proposal carries no commands),
//   and the merge makes version 2.
// - **The open proposal is Claude's**, on the frailty journey's version 1. It changes one step
//   that no branch touches, so it doesn't conflict with anything.
// - **The open investigation** is on the gap the nurse and the home care worker make by moving
//   the pharmacist's medicines check.
//
// The past release lists the keys of what it adds, removes, changes and moves, written by hand
// from what its commands do, so a test can check the diff against an independent answer.

// --- What the journeys call things -------------------------------------------------------------

const MEDICINES_COMPARE = 'Compare';
const DECIDE_WHAT_STAYS = 'Decide what stays';

const DRAFT_THE_CALL_SUMMARY = 'Draft the call summary';

// --- What the flow says ------------------------------------------------------------------------

const CHECKLIST_STEP = {
  title: 'Work through the safety checklist',
  description:
    'The pharmacist works through the reviewed checklist with the person: allergies, new side effects and anything bought without a prescription.',
  ownerRole: 'Community pharmacist',
};

const DECIDE_WHAT_STAYS_DESCRIPTION =
  'The GP and the pharmacist decide which medicines continue, change or stop, with the checklist answers in front of them.';

const RELEASE_PROPOSAL = {
  title: 'Release the reviewed checklist',
  rationale:
    'The pharmacists have worked from the checklist for some weeks, and the coordinator has put it on the map as a step in front of the decision about what stays. The draft now matches how the work is done, so it should become the official version.',
};

const RELEASE_DECISION = {
  rationale:
    'The checklist adds a step and changes what the pharmacist and the GP look at before they decide, so this is a change to how the work is done and not only to the wording.',
  note: 'Version 2: the reviewed checklist',
};

const CLAUDE_PROPOSAL = {
  title: 'Have the duty nurse sign off every call summary',
  rationale:
    'The trial with duty nurses found the draft call summaries were a useful starting point once the nurses had corrected them. The step doesn’t say that anyone corrects the draft, so a busy nurse could rely on one that is wrong. This change says that the duty nurse reads, corrects and signs off every summary before anyone relies on it. It changes the wording of one step, adds no step and gives the assistant no new authority, which keeps to the hard limit that an agent never makes a clinical decision.',
  description:
    'The assistant drafts a short summary of the call. The duty nurse reads it, corrects it and signs it off before anyone relies on it.',
  client: 'claude-code',
};

const MEDICINES_CHECK_HYPOTHESIS =
  'We think the pharmacist’s check of the medicines mostly happens once the person is back home, because no pharmacist is free to visit sooner. If that is right, the check belongs under Return home and not under Cared for. We will ask the pharmacists when each check really happens before we change the map.';

const INVESTIGATION_OWNER_ROLE = 'Pharmacist';
const INVESTIGATION_DAYS = 14;

// --- The keys of version 1 ---------------------------------------------------------------------

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The readable keys the main journey and the medicines journey give their ids, as the journey
 * builders spell them. `prefix` is the journey's: empty for the main journey, `medicines.` for the
 * other, so the keys of the two journeys never meet.
 */
interface Keys {
  stage: (name: string) => string;
  lane: (kind: LaneKind) => string;
  element: (title: string) => string;
  link: (kind: Link['kind'], from: string, to: string) => string;
  evidence: (element: string, strength: EvidenceStrength) => string;
}

function keysOf(prefix: string): Keys {
  return {
    stage: (name) => `${prefix}stage.${slugify(name)}`,
    lane: (kind) => `${prefix}lane.${kind}`,
    element: (title) => `${prefix}element.${slugify(title)}`,
    link: (kind, from, to) => `${prefix}link.${kind}.${slugify(from)}.${slugify(to)}`,
    evidence: (element, strength) => `${prefix}evidence.${slugify(`${element} ${strength}`)}`,
  };
}

const MAIN = keysOf('');
const MEDICINES = keysOf('medicines.');

// --- The past release --------------------------------------------------------------------------

/**
 * A coordinator adds a safety checklist to the medicines journey: a new step in Compare, in the
 * frontstage lane where nothing was yet, that flows into the decision about what stays, and a
 * description of that decision that says it uses the checklist. The step is verified, owned and
 * links onward, so the journey's lint stays clean.
 */
function releaseCommands(ctx: SeedContext): Command[] {
  const step = ctx.id(MEDICINES.element(CHECKLIST_STEP.title));
  const decision = ctx.id(MEDICINES.element(DECIDE_WHAT_STAYS));
  return [
    {
      type: 'addElement',
      element: {
        id: step,
        stageId: ctx.id(MEDICINES.stage(MEDICINES_COMPARE)),
        laneId: ctx.id(MEDICINES.lane('frontstage')),
        slot: 0,
        type: 'action',
        title: CHECKLIST_STEP.title,
        description: CHECKLIST_STEP.description,
        ownerRole: CHECKLIST_STEP.ownerRole,
        freshness: { verifiedAt: ctx.at(0), verifiedBy: { ...ctx.actor } },
      },
    },
    {
      type: 'linkElements',
      link: {
        id: ctx.id(MEDICINES.link('flow', CHECKLIST_STEP.title, DECIDE_WHAT_STAYS)),
        from: step,
        to: decision,
        kind: 'flow',
      },
    },
    {
      type: 'updateElement',
      elementId: decision,
      patch: { description: DECIDE_WHAT_STAYS_DESCRIPTION },
    },
  ];
}

// Keys are the ones passed to `ctx.id`. The new step and its link go in; the decision's text
// changes; nothing is removed or moved.
const RELEASE_DIFF: SeedBranchDiff = {
  added: [
    'medicines.element.work-through-the-safety-checklist',
    'medicines.link.flow.work-through-the-safety-checklist.decide-what-stays',
  ],
  removed: [],
  changed: ['medicines.element.decide-what-stays'],
  moved: [],
};

function pastRelease(ctx: SeedContext): SeedFlow['pastRelease'] {
  return {
    journeyKey: 'medicines',
    commands: releaseCommands(ctx),
    proposal: {
      id: ctx.id('proposal.release-checklist'),
      title: RELEASE_PROPOSAL.title,
      rationale: RELEASE_PROPOSAL.rationale,
      createdAt: ctx.at(0),
    },
    decision: {
      id: ctx.id('decision.release-checklist'),
      rationale: RELEASE_DECISION.rationale,
      loop: 'double',
      note: RELEASE_DECISION.note,
      decidedAt: ctx.at(0),
    },
    versionId: ctx.id('version.medicines.2'),
    expectedDiff: {
      added: [...RELEASE_DIFF.added],
      removed: [...RELEASE_DIFF.removed],
      changed: [...RELEASE_DIFF.changed],
      moved: [...RELEASE_DIFF.moved],
    },
  };
}

// --- Claude's open proposal --------------------------------------------------------------------

/**
 * Claude reads the one trial of the call summaries and asks for the correcting to be written into
 * the step. It changes the step's text and nothing else, so it touches no element and no link
 * that a branch touches, and applies to the draft as it is.
 */
function openProposal(ctx: SeedContext): SeedFlow['openProposal'] {
  const step = ctx.id(MAIN.element(DRAFT_THE_CALL_SUMMARY));
  return {
    journeyKey: 'frailty',
    id: ctx.id('proposal.call-summary-sign-off'),
    title: CLAUDE_PROPOSAL.title,
    rationale: CLAUDE_PROPOSAL.rationale,
    commands: [
      {
        type: 'updateElement',
        elementId: step,
        patch: { description: CLAUDE_PROPOSAL.description },
      },
    ],
    evidenceIds: [ctx.id(MAIN.evidence(DRAFT_THE_CALL_SUMMARY, 'tested'))],
    client: CLAUDE_PROPOSAL.client,
    createdAt: ctx.at(0),
  };
}

// --- The open investigation --------------------------------------------------------------------

/**
 * The nurse and the home care worker both move the pharmacist's medicines check to Return home:
 * the one gap of kind `moved` in the plan. Its id is the one `computeGaps` gives it, which is
 * derived from the journey and the gap's key (BRANCH-CONTRACT 2.6).
 */
function investigation(
  ctx: SeedContext,
  journeyId: Id,
  expectedGaps: readonly ExpectedGap[],
): SeedFlow['investigation'] {
  const moved = expectedGaps.find(
    (gap) =>
      gap.kind === 'moved' &&
      ['nurse', 'home-care-worker'].every((branchKey) => gap.branchKeys.includes(branchKey)),
  );
  if (moved?.elementKey === undefined) {
    throw new RangeError('The seed’s investigation needs the gap that moves the medicines check.');
  }
  const elementId = ctx.id(moved.elementKey);
  return {
    id: ctx.id('investigation.medicines-check'),
    journeyKey: 'frailty',
    gapId: derivedId(`gap:${journeyId}:moved:${elementId}`),
    elementId,
    hypothesis: MEDICINES_CHECK_HYPOTHESIS,
    ownerRole: INVESTIGATION_OWNER_ROLE,
    openedAt: ctx.at(0),
    dueAt: ctx.at(-INVESTIGATION_DAYS),
  };
}

/**
 * The decision flow's history: a past release of the medicines journey, Claude's open proposal and
 * the open investigation. Pure: the same context always gives the same flow, and the ids never
 * depend on the clock. `expectedGaps` are the gaps the shared branches make on the journey whose
 * id is `frailtyJourneyId`.
 */
export function buildFrailtyFlow(
  ctx: SeedContext,
  frailtyJourneyId: Id,
  expectedGaps: readonly ExpectedGap[],
): SeedFlow {
  return {
    pastRelease: pastRelease(ctx),
    openProposal: openProposal(ctx),
    investigation: investigation(ctx, frailtyJourneyId, expectedGaps),
  };
}

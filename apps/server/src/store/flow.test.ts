import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  applyAll,
  BLUEPRINT_COMMAND_TYPES,
  branchSnapshot,
  computeGaps,
  computeImpact,
  derivedId,
  describeCommands,
  LOCAL_USER,
  officialVersion,
  resolveDraft,
} from '@journeymapper/model';
import type {
  Actor,
  AnyCommand,
  Branch,
  Command,
  Gap,
  GapInput,
  Id,
  JourneySnapshot,
  Proposal,
  Version,
} from '@journeymapper/model';
import {
  fixedActor,
  fixedFreshness,
  fixtureId,
  IDS,
  smallJourneyCommands,
} from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BlueprintStore } from './index.js';
import type { DecideInput, FiledProposal, FileProposalInput, StoreResult } from './index.js';

// Unit tests for the decision flow in the store (DECISION-CONTRACT 3 and 8): filing, editing,
// deciding (merge, decline, investigate), investigations, board summaries, gap labels and the
// seed's insert; every rejection with its exact message, and that a refused call writes nothing;
// the two log entries a merge writes, replay and undo after it; the flow rev; the flow on disk
// and from another connection (B17); and the migration of a version 3 file.

const PERSON = fixedActor;
const OTHER: Actor = { kind: 'person', userId: fixtureId(900) };
const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };
/** Builds structure in tests, so the person's undo stack starts empty. */
const SETUP: Actor = { kind: 'assistant', client: 'test-setup' };

const SERVICE = IDS.service;
/** "Discharge": the small fixture journey, released as version 1, with branches on it. */
const JOURNEY = IDS.journey;
/** "Medication": no version. */
const J2 = fixtureId(3);
/** "Transport": an empty journey with a version of its own. */
const J3 = fixtureId(4);
const MISSING = fixtureId(99);
const { arrive, goHome } = IDS.stages;
const { patient, ward } = IDS.lanes;
const { admissionCheck, assessFrailty, leaveWard } = IDS.elements;
const CHECK_DESCRIPTION = 'Check medicines, mobility and who is at home.';

const V1 = fixtureId(200);
const V3 = fixtureId(210);
const EVIDENCE = fixtureId(60);
const OTHER_EVIDENCE = fixtureId(61);
/** The step the pharmacist's branch adds in Go home. */
const PHARMACY = fixtureId(80);
/** A step the draft adds after version 1. */
const LATE_STEP = fixtureId(81);

// Branches on version 1 of "Discharge", by role.
const GP = fixtureId(301);
const NURSE = fixtureId(302);
const CARERS = fixtureId(303);
const PHARMACIST = fixtureId(304);
const PORTER = fixtureId(305);
const DRIVER = fixtureId(306);
const WARD_NURSE = fixtureId(307);
const SECRET = fixtureId(308);
const PHYSIO = fixtureId(309);
const MATRON = fixtureId(310);
const DOCTOR = fixtureId(311);
const ELSEWHERE = fixtureId(312);
const WAITING = fixtureId(313);

/** The gap the GP, the nurse and the home care workers make by changing the admission check. */
const GAP_CHECK = derivedId(`gap:${JOURNEY}:differs:${admissionCheck}`);
/** The gap the pharmacist makes by adding a step in Go home: it has no element. */
const GAP_EXTRA = derivedId(`gap:${JOURNEY}:extra:${goHome}:${PHARMACY}`);

/** A distinct, valid time for each step of a test. */
function time(n: number): string {
  return new Date(Date.UTC(2026, 9, 20, 12, 0, 0) + n * 1000).toISOString();
}

function must<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

/** Fresh ids from a counter, and every id handed out, in order. */
function idSource(start: number): { newId: () => Id; drawn: Id[] } {
  const drawn: Id[] = [];
  let next = start;
  return {
    newId: () => {
      const id = fixtureId(next);
      next += 1;
      drawn.push(id);
      return id;
    },
    drawn,
  };
}

function describedAs(description: string): Command {
  return { type: 'updateElement', elementId: admissionCheck, patch: { description } };
}

function addElement(id: Id, title: string, stageId: Id, laneId: Id, slot = 0): Command {
  return {
    type: 'addElement',
    element: { id, stageId, laneId, slot, type: 'action', title, freshness: fixedFreshness },
  };
}

function release(id: Id, journeyId: Id, number = 1): AnyCommand {
  return {
    type: 'releaseVersion',
    version: { id, journeyId, number, note: 'Version 1', releasedAt: time(3) },
  };
}

function branchOf(
  id: Id,
  authorRole: string,
  status: Branch['status'],
  createdAt: string,
  commands: Command[] = [],
  overrides: Partial<Branch> = {},
): Branch {
  return {
    id,
    journeyId: JOURNEY,
    baseVersionId: V1,
    author: PERSON,
    authorRole,
    showName: false,
    account: { text: `How the work goes for the ${authorRole}.` },
    commands,
    status,
    createdAt,
    ...overrides,
  };
}

const BRANCHES: readonly Branch[] = [
  branchOf(GP, 'GP', 'shared', time(10), [describedAs('Ring the family first.')]),
  branchOf(NURSE, 'Community nurse', 'shared', time(11), [describedAs('Ring home first.')], {
    author: OTHER,
  }),
  branchOf(CARERS, 'Home care workers', 'shared', time(12), [describedAs('Phone ahead.')], {
    author: OTHER,
  }),
  branchOf(
    PHARMACIST,
    'Pharmacist',
    'shared',
    time(13),
    [addElement(PHARMACY, 'Call the pharmacy', goHome, ward)],
    { author: OTHER },
  ),
  branchOf(PORTER, 'Porter', 'pending', time(14)),
  branchOf(DRIVER, 'Driver', 'draft', time(15), [describedAs('Book the car.')]),
  branchOf(WARD_NURSE, 'Ward nurse', 'private', time(16), [describedAs('Ask the family.')]),
  branchOf(SECRET, 'Social worker', 'private', time(17), [], { author: OTHER }),
  branchOf(PHYSIO, 'Physio', 'proposed', time(18), [], { author: OTHER }),
  branchOf(MATRON, 'Matron', 'merged', time(19), [], { author: OTHER }),
  branchOf(DOCTOR, 'Doctor', 'declined', time(20), [], { author: OTHER }),
  branchOf(ELSEWHERE, 'Driver', 'shared', time(21), [], {
    journeyId: J3,
    baseVersionId: V3,
    author: OTHER,
  }),
  branchOf(WAITING, 'Receptionist', 'pending', time(22), [], { author: OTHER }),
];

/**
 * A store with the service; "Discharge" (the small fixture journey, with one piece of evidence)
 * released as version 1; "Medication" with no version and evidence of its own; "Transport" with a
 * version; and the branches above. Everything is written by SETUP, so the person's undo stack is
 * empty. The draft of "Discharge" is the same as version 1.
 */
function flowStore(path = ':memory:'): BlueprintStore {
  const store = BlueprintStore.open(path);
  must(
    store.execute(
      null,
      [
        {
          type: 'createService',
          service: { id: SERVICE, name: 'Frailty pathway', audience: 'Older people' },
        },
        { type: 'createJourney', journey: { id: JOURNEY, serviceId: SERVICE, name: 'Discharge' } },
        { type: 'createJourney', journey: { id: J2, serviceId: SERVICE, name: 'Medication' } },
        { type: 'createJourney', journey: { id: J3, serviceId: SERVICE, name: 'Transport' } },
      ],
      SETUP,
      time(0),
    ),
  );
  must(store.execute(JOURNEY, [...smallJourneyCommands], SETUP, time(1)));
  must(
    store.execute(
      JOURNEY,
      [
        {
          type: 'addEvidence',
          evidence: {
            id: EVIDENCE,
            attachedTo: admissionCheck,
            strength: 'qualitative',
            summary: 'Nurses ring the family before the check.',
            source: 'Ward huddle notes',
            addedBy: SETUP,
            addedAt: time(2),
          },
        },
      ],
      SETUP,
      time(2),
    ),
  );
  must(
    store.execute(
      J2,
      [
        {
          type: 'addEvidence',
          evidence: {
            id: OTHER_EVIDENCE,
            attachedTo: J2,
            strength: 'anecdote',
            summary: 'A pharmacist said so.',
            source: 'A conversation',
            addedBy: SETUP,
            addedAt: time(2),
          },
        },
      ],
      SETUP,
      time(2),
    ),
  );
  must(store.execute(null, [release(V1, JOURNEY), release(V3, J3)], SETUP, time(3)));
  for (const branch of BRANCHES) {
    must(store.insertBranch(branch));
  }
  return store;
}

/** Claude's draft commands against version 1: a new step, a link that needs it, and a change. */
const DRAFT: unknown[] = [
  {
    type: 'addElement',
    element: { id: '$call', stageId: goHome, laneId: ward, type: 'action', title: 'Call home' },
  },
  { type: 'linkElements', link: { from: '$call', to: leaveWard, kind: 'flow' } },
  {
    type: 'updateElement',
    elementId: assessFrailty,
    patch: { description: 'Ask the family as well.' },
  },
];

function assistantInput(overrides: Partial<FileProposalInput> = {}): FileProposalInput {
  return {
    journeyId: JOURNEY,
    title: 'Call home before the patient leaves',
    rationale: 'The ward rings home before anyone leaves, and the map should say so.',
    source: { kind: 'assistant' },
    commands: DRAFT,
    evidenceIds: [EVIDENCE],
    ...overrides,
  };
}

function branchesInput(
  branchIds: Id[] = [GP, NURSE, CARERS],
  overrides: Partial<FileProposalInput> = {},
): FileProposalInput {
  return {
    journeyId: JOURNEY,
    title: 'Ring the family before the admission check',
    rationale: 'The GP, the community nurse and the home care workers all ring ahead first.',
    source: { kind: 'branches', branchIds },
    commands: [describedAs('Ring the family first, then check medicines and mobility.')],
    evidenceIds: [],
    ...overrides,
  };
}

function personInput(overrides: Partial<FileProposalInput> = {}): FileProposalInput {
  return {
    journeyId: JOURNEY,
    title: 'Release the draft changes',
    rationale: 'The ward has worked this way for a month.',
    source: { kind: 'person' },
    commands: [],
    evidenceIds: [],
    ...overrides,
  };
}

/** Files a proposal, by Claude unless it's a person's, with ids from `start`. */
function filed(
  store: BlueprintStore,
  input: FileProposalInput = assistantInput(),
  at = time(40),
  start = 1000,
): FiledProposal {
  const actor = input.source.kind === 'person' ? PERSON : CLAUDE;
  return must(store.fileProposal(input, actor, at, idSource(start).newId));
}

/** The person adds a step to the draft, so it differs from version 1. */
function changeDraft(store: BlueprintStore, at = time(30)): void {
  must(
    store.execute(
      JOURNEY,
      [addElement(LATE_STEP, 'Sit with the family', arrive, patient, 1)],
      PERSON,
      at,
    ),
  );
}

const MERGE: DecideInput = { outcome: 'merge', rationale: 'The accounts agree.', loop: 'double' };
const DECLINE: DecideInput = {
  outcome: 'decline',
  rationale: 'The pharmacy rings us instead.',
  loop: 'single',
};

function investigateInput(
  investigation: Partial<Extract<DecideInput, { outcome: 'investigate' }>['investigation']> = {},
): DecideInput {
  return {
    outcome: 'investigate',
    rationale: 'We need to know whether the pharmacy already calls.',
    loop: 'double',
    investigation: {
      hypothesis: 'The pharmacy already calls the family on discharge.',
      ownerRole: 'Pharmacist',
      ...investigation,
    },
  };
}

function draftOf(store: BlueprintStore, journeyId: Id = JOURNEY): JourneySnapshot {
  const journey = store.getJourney(journeyId);
  if (journey === undefined) {
    throw new Error(`Expected the store to hold the journey ${journeyId}.`);
  }
  return journey.draft;
}

function versionOf(store: BlueprintStore, id: Id = V1): Version {
  const version = store.getVersion(id);
  if (version === undefined) {
    throw new Error(`Expected the store to hold the version ${id}.`);
  }
  return version;
}

function branch(store: BlueprintStore, id: Id): Branch {
  const found = store.getBranch(id);
  if (found === undefined) {
    throw new Error(`Expected the store to hold the branch ${id}.`);
  }
  return found;
}

/** The journey's gaps by the model, as the oracle: every branch, through `computeGaps`. */
function modelGaps(store: BlueprintStore, journeyId: Id = JOURNEY): Gap[] {
  const state = store.state();
  const official = officialVersion(state, journeyId);
  if (official === undefined) {
    return [];
  }
  const inputs = store.listBranches({ journeyId }).flatMap((each): GapInput[] => {
    const built = branchSnapshot(state, each);
    return built.ok ? [{ branch: each, base: built.base, after: built.snapshot }] : [];
  });
  return computeGaps(official, inputs);
}

/** Everything a refused call must leave as it was. */
function everything(store: BlueprintStore): unknown {
  return {
    log: store.readLog(),
    state: store.state(),
    branches: store.branchesSince(0),
    branchesRev: store.branchesRev(),
    proposals: store.listProposals(),
    decisions: store.listDecisions(),
    investigations: store.listInvestigations(),
    narratives: store.listNarratives(),
    labels: store.listGapLabels(),
    flowRev: store.flowRev(),
  };
}

/** Calls `call`, checks it was refused with this code and message and changed nothing. */
function refused(
  store: BlueprintStore,
  call: () => StoreResult<unknown>,
  code: string,
  message: string | RegExp,
): Extract<StoreResult<unknown>, { ok: false }> {
  const before = everything(store);
  const result = call();
  expect(everything(store)).toStrictEqual(before);
  if (result.ok) {
    throw new Error(`Expected the call to be refused with ${code}.`);
  }
  expect(result.error.code).toBe(code);
  if (typeof message === 'string') {
    expect(result.error.message).toBe(message);
  } else {
    expect(result.error.message).toMatch(message);
  }
  return result;
}

const NO_VERSION_MESSAGE = '"Medication" has no official version yet. Release version 1 first.';
const NOT_OPEN_MESSAGE = 'This proposal was already decided.';
const noJourney = (id: Id): string =>
  `There is no journey with the id ${id}. Check the id and try again.`;
const noBranch = (id: Id): string =>
  `There is no branch with the id ${id}. Check the id and try again.`;
const noProposal = (id: Id): string =>
  `There is no proposal with the id ${id}. Check the id and try again.`;
const noGap = (id: Id, name = 'Discharge'): string =>
  `There is no gap with the id ${id} in "${name}" now.`;

// --- Filing ------------------------------------------------------------------------------------

describe('BlueprintStore: filing a proposal', () => {
  it("files Claude's proposal against the official version, writing only the proposals table", () => {
    const store = flowStore();
    changeDraft(store);
    const log = store.readLog();
    const state = store.state();
    const branches = store.branchesSince(0);
    const ids = idSource(1000);
    const result = must(
      store.fileProposal(
        assistantInput({ title: '  Call home before the patient leaves  ', rationale: '  Why.  ' }),
        CLAUDE,
        time(40),
        ids.newId,
      ),
    );

    // The model, as the oracle: the same draft against version 1, with the ids after the first.
    const v1 = versionOf(store).snapshot;
    const oracle = resolveDraft(v1, DRAFT, {
      newId: idSource(1001).newId,
      now: time(40),
      actor: CLAUDE,
      subject: 'proposal',
    });
    if (!oracle.ok) {
      throw new Error('The fixture draft should resolve.');
    }
    const expected: Proposal = {
      id: fixtureId(1000),
      journeyId: JOURNEY,
      baseVersionId: V1,
      title: 'Call home before the patient leaves',
      source: { kind: 'assistant' },
      commands: oracle.commands,
      rationale: 'Why.',
      evidenceIds: [EVIDENCE],
      impact: computeImpact({
        draft: draftOf(store),
        base: v1,
        commands: oracle.commands,
        evidence: state.journeys[JOURNEY]?.records.evidence ?? {},
        now: time(40),
      }).summary,
      status: 'open',
      createdAt: time(40),
    };
    expect(result.proposal).toStrictEqual(expected);
    expect(ids.drawn[0]).toBe(expected.id);
    expect(result.ids).toStrictEqual(oracle.ids);
    expect(Object.keys(result.ids)).toStrictEqual(['$call']);
    expect(result.lines).toStrictEqual(describeCommands(v1, oracle.commands));
    expect(result.lines).toHaveLength(3);
    expect(store.getProposal(expected.id)).toStrictEqual(expected);
    expect(store.flowRev()).toBe(1);

    // Nothing else moved: the log, the state, the branches.
    expect(store.readLog()).toStrictEqual(log);
    expect(store.state()).toBe(state);
    expect(store.branchesSince(0)).toStrictEqual(branches);
  });

  it('files a proposal from shared branches and sets each branch to proposed', () => {
    const store = flowStore();
    const branchesRev = store.branchesRev();
    const result = filed(store, branchesInput([NURSE, GP, CARERS]));
    expect(result.proposal.source).toStrictEqual({
      kind: 'branches',
      branchIds: [NURSE, GP, CARERS],
    });
    expect(result.proposal.commands).toStrictEqual([
      describedAs('Ring the family first, then check medicines and mobility.'),
    ]);
    expect(result.ids).toStrictEqual({});
    for (const id of [NURSE, GP, CARERS]) {
      const after = branch(store, id);
      expect(after.status).toBe('proposed');
      expect(after).toStrictEqual({
        ...BRANCHES.find((each) => each.id === id),
        status: 'proposed',
      });
    }
    // One branches rev per branch, as every branch write takes; one flow rev for the proposal.
    expect(store.branchesRev()).toBe(branchesRev + 3);
    expect(store.branchesSince(branchesRev).map((each) => each.branch.id)).toStrictEqual([
      NURSE,
      GP,
      CARERS,
    ]);
    expect(store.flowRev()).toBe(1);
    expect(branch(store, PHARMACIST).status).toBe('shared');
  });

  it("files a person's proposal to release the draft, with no commands of its own", () => {
    const store = flowStore();
    changeDraft(store);
    const ids = idSource(1000);
    const result = must(store.fileProposal(personInput(), PERSON, time(40), ids.newId));
    expect(ids.drawn).toStrictEqual([fixtureId(1000)]);
    expect(result).toStrictEqual({
      proposal: {
        id: fixtureId(1000),
        journeyId: JOURNEY,
        baseVersionId: V1,
        title: 'Release the draft changes',
        source: { kind: 'person', userId: LOCAL_USER.userId },
        commands: [],
        rationale: 'The ward has worked this way for a month.',
        evidenceIds: [],
        impact: computeImpact({
          draft: draftOf(store),
          base: versionOf(store).snapshot,
          commands: [],
          evidence: store.getJourney(JOURNEY)?.records.evidence ?? {},
          now: time(40),
        }).summary,
        status: 'open',
        createdAt: time(40),
      },
      ids: {},
      lines: [],
    });
  });

  it('counts a title and a rationale after trimming', () => {
    const store = flowStore();
    const title = `  ${'t'.repeat(120)}  `;
    const rationale = ` ${'r'.repeat(20_000)}\n`;
    const result = filed(store, assistantInput({ title, rationale }));
    expect(result.proposal.title).toBe('t'.repeat(120));
    expect(result.proposal.rationale).toBe('r'.repeat(20_000));
  });

  it('refuses a journey that is missing or has no version, and a title or rationale that is blank or too long', () => {
    const store = flowStore();
    const file = (input: FileProposalInput) => () =>
      store.fileProposal(input, CLAUDE, time(40), idSource(1000).newId);
    refused(store, file(assistantInput({ journeyId: MISSING })), 'NOT_FOUND', noJourney(MISSING));
    refused(
      store,
      file(assistantInput({ journeyId: J2, evidenceIds: [] })),
      'NO_VERSION',
      NO_VERSION_MESSAGE,
    );
    refused(
      store,
      file(assistantInput({ title: '   ' })),
      'INVALID_PROPOSAL',
      'The title is blank. Give the proposal a short title that says what it changes.',
    );
    refused(
      store,
      file(assistantInput({ title: 't'.repeat(121) })),
      'INVALID_PROPOSAL',
      'The title has 121 characters, and the most is 120. Shorten it, then send it again.',
    );
    refused(
      store,
      file(assistantInput({ rationale: '\n' })),
      'INVALID_PROPOSAL',
      'The rationale is blank. Say why the journey should change, and what that rests on.',
    );
    refused(
      store,
      file(assistantInput({ rationale: 'r'.repeat(20_001) })),
      'INVALID_PROPOSAL',
      'The rationale has 20,001 characters, and the most is 20,000. Shorten it, then send it ' +
        'again.',
    );
  });

  it("refuses evidence that isn't the journey's, and evidence listed twice", () => {
    const store = flowStore();
    const file = (evidenceIds: Id[]) => () =>
      store.fileProposal(assistantInput({ evidenceIds }), CLAUDE, time(40), idSource(1000).newId);
    for (const id of [OTHER_EVIDENCE, MISSING]) {
      refused(
        store,
        file([EVIDENCE, id]),
        'NOT_FOUND',
        `There is no evidence with the id ${id} in "Discharge". Add it with add_evidence first, ` +
          'or leave it out.',
      );
    }
    refused(
      store,
      file([EVIDENCE, EVIDENCE]),
      'INVALID_PROPOSAL',
      `The evidence ${EVIDENCE} is listed twice. List each piece of evidence once.`,
    );
  });

  it('refuses a branch that is missing, hidden or of another journey, naming none by role', () => {
    const store = flowStore();
    for (const id of [MISSING, SECRET, WAITING, ELSEWHERE]) {
      refused(
        store,
        () => store.fileProposal(branchesInput([GP, id]), CLAUDE, time(40), idSource(1000).newId),
        'NOT_FOUND',
        noBranch(id),
      );
    }
  });

  it('refuses a branch that is not shared, naming it by its role and saying why', () => {
    const store = flowStore();
    const cases: [Id, string][] = [
      [PORTER, "The Porter's branch isn't shared yet."],
      [DRIVER, "The Driver's branch isn't shared yet."],
      [WARD_NURSE, "The Ward nurse's branch is private."],
      [PHYSIO, "The Physio's branch is already in a proposal."],
      [MATRON, "The Matron's branch was already merged."],
      [DOCTOR, "The Doctor's branch was declined."],
    ];
    for (const [id, message] of cases) {
      refused(
        store,
        () => store.fileProposal(branchesInput([GP, id]), CLAUDE, time(40), idSource(1000).newId),
        'WRONG_STATUS',
        message,
      );
    }
    // A role ending in s takes only an apostrophe.
    filed(store, branchesInput([CARERS]));
    refused(
      store,
      () => store.fileProposal(branchesInput([CARERS]), CLAUDE, time(41), idSource(1100).newId),
      'WRONG_STATUS',
      "The Home care workers' branch is already in a proposal.",
    );
  });

  it('refuses a branches source with no branches, or a branch listed twice', () => {
    const store = flowStore();
    refused(
      store,
      () => store.fileProposal(branchesInput([]), CLAUDE, time(40), idSource(1000).newId),
      'INVALID_PROPOSAL',
      'A proposal from branches names at least one shared branch. Send their ids, or file it ' +
        "as the assistant's.",
    );
    refused(
      store,
      () =>
        store.fileProposal(branchesInput([GP, NURSE, GP]), CLAUDE, time(40), idSource(1000).newId),
      'INVALID_PROPOSAL',
      `The branch ${GP} is listed twice. List each branch once.`,
    );
  });

  it("refuses a person's proposal from anyone else, with commands, or with nothing to release", () => {
    const store = flowStore();
    refused(
      store,
      () => store.fileProposal(personInput(), PERSON, time(40), idSource(1000).newId),
      'NOTHING_TO_RELEASE',
      'The draft is the same as version 1, so there is nothing to propose.',
    );
    changeDraft(store);
    refused(
      store,
      () => store.fileProposal(personInput(), CLAUDE, time(40), idSource(1000).newId),
      'INVALID_COMMAND',
      'Only a person can propose releasing the draft.',
    );
    refused(
      store,
      () =>
        store.fileProposal(
          personInput({ commands: DRAFT }),
          PERSON,
          time(40),
          idSource(1000).newId,
        ),
      'INVALID_PROPOSAL',
      'A proposal to release the draft carries no commands of its own.',
    );
  });

  it("refuses draft commands that don't resolve against the official version, with every issue", () => {
    const store = flowStore();
    // LATE_STEP is only in the draft, so a command about it is a problem on version 1.
    changeDraft(store);
    const broken: unknown[] = [
      { type: 'removeElement', elementId: LATE_STEP },
      { type: 'updateElement', elementId: LATE_STEP, patch: { title: 'Sit down' } },
    ];
    const oracle = resolveDraft(versionOf(store).snapshot, broken, {
      newId: idSource(1001).newId,
      now: time(40),
      actor: CLAUDE,
      subject: 'proposal',
    });
    if (oracle.ok) {
      throw new Error('The broken draft should not resolve.');
    }
    const result = refused(
      store,
      () =>
        store.fileProposal(
          assistantInput({ commands: broken }),
          CLAUDE,
          time(40),
          idSource(1000).newId,
        ),
      'INVALID_PROPOSAL',
      'The proposal has 2 problems, so nothing was filed. Fix them and send it again.',
    );
    expect(oracle.issues.length).toBeGreaterThan(1);
    expect(result.issues).toStrictEqual(oracle.issues);

    const one = refused(
      store,
      () =>
        store.fileProposal(
          assistantInput({ commands: [{ type: 'removeElement', elementId: LATE_STEP }] }),
          CLAUDE,
          time(40),
          idSource(1000).newId,
        ),
      'INVALID_PROPOSAL',
      'The proposal has 1 problem, so nothing was filed. Fix it and send it again.',
    );
    expect(one.issues).toHaveLength(1);
    expect(one.issues?.[0]?.code).toBe('NOT_FOUND');

    const empty = refused(
      store,
      () =>
        store.fileProposal(
          assistantInput({ commands: [] }),
          CLAUDE,
          time(40),
          idSource(1000).newId,
        ),
      'INVALID_PROPOSAL',
      'The proposal has 1 problem, so nothing was filed. Fix it and send it again.',
    );
    expect(empty.issues?.map((issue) => issue.code)).toStrictEqual(['EMPTY']);
  });

  describe.each([
    ['an assistant', (commands: unknown[]) => assistantInput({ commands })],
    ['shared branches', (commands: unknown[]) => branchesInput([GP], { commands })],
  ] as const)('names a proposal, not a suggestion, in what it refuses from %s', (_, input) => {
    const TYPES = BLUEPRINT_COMMAND_TYPES.join(', ');

    it.each([
      [
        'no commands',
        [],
        'EMPTY',
        'The proposal has no commands. Send a list of 1 to 500 draft commands.',
      ],
      [
        'too many commands',
        Array.from({ length: 501 }, () => null),
        'TOO_MANY',
        'The proposal has 501 commands, and one proposal can hold at most 500. Split the work into several proposals.',
      ],
      [
        'a record command',
        [{ type: 'addEvidence', evidence: {} }],
        'NOT_ALLOWED',
        `Command 1 (addEvidence): evidence can't go in a proposal. A proposal holds blueprint commands only: ${TYPES}.`,
      ],
      [
        'a workspace command, without the hint for a suggestion',
        [{ type: 'createJourney' }],
        'NOT_ALLOWED',
        `Command 1 (createJourney): a new journey can't go in a proposal. A proposal holds blueprint commands only: ${TYPES}.`,
      ],
      [
        'a placeholder where a journey goes',
        [{ type: 'attachChildJourney', elementId: leaveWard, childJourneyId: '$home' }],
        'UNKNOWN_PLACEHOLDER',
        'Command 1 (attachChildJourney), childJourneyId: "$home" is a placeholder, but childJourneyId needs the id of an existing journey, and no command in a proposal creates journeys. ' +
          "Use an existing journey's id from list_journeys.",
      ],
    ] as const)('for %s', (_what, commands, code, message) => {
      const store = flowStore();
      const result = refused(
        store,
        () => store.fileProposal(input([...commands]), CLAUDE, time(40), idSource(1000).newId),
        'INVALID_PROPOSAL',
        'The proposal has 1 problem, so nothing was filed. Fix it and send it again.',
      );
      expect(result.issues).toHaveLength(1);
      expect(result.issues?.[0]?.code).toBe(code);
      expect(result.issues?.[0]?.message).toBe(message);
    });
  });

  it('refuses an unknown source, an invalid actor or time, and an id a proposal has', () => {
    const store = flowStore();
    refused(
      store,
      () =>
        store.fileProposal(
          assistantInput({
            source: { kind: 'elsewhere' } as unknown as FileProposalInput['source'],
          }),
          CLAUDE,
          time(40),
          idSource(1000).newId,
        ),
      'INVALID_PROPOSAL',
      `The proposal's source is "elsewhere", but it must be "branches", "assistant" or "person".`,
    );
    refused(
      store,
      () => store.fileProposal(assistantInput(), CLAUDE, 'yesterday', idSource(1000).newId),
      'INVALID_COMMAND',
      'The time "yesterday" isn\'t valid. Send an ISO 8601 datetime in UTC, for example ' +
        '2026-10-17T12:00:00.000Z.',
    );
    refused(
      store,
      () =>
        store.fileProposal(
          assistantInput(),
          { kind: 'robot' } as unknown as Actor,
          time(40),
          idSource(1000).newId,
        ),
      'INVALID_COMMAND',
      /^The actor isn't valid\. /,
    );
    filed(store);
    refused(
      store,
      () => store.fileProposal(assistantInput(), CLAUDE, time(41), idSource(1000).newId),
      'DUPLICATE_ID',
      `The id ${fixtureId(1000)} is already used by another proposal. Give the proposal a new id.`,
    );
    // An id from `newId` that isn't a ULID is caught by the schema, not thrown.
    const ids = idSource(1100);
    let first = true;
    const badFirst = (): Id => {
      if (first) {
        first = false;
        return 'not-an-id';
      }
      return ids.newId();
    };
    refused(
      store,
      () => store.fileProposal(assistantInput(), CLAUDE, time(41), badFirst),
      'INVALID_PROPOSAL',
      /^The proposal isn't valid\. id: /,
    );
  });
});

// --- Editing -----------------------------------------------------------------------------------

describe('BlueprintStore: editing a proposal', () => {
  it('sets the title and rationale, trimmed, and keeps everything else', () => {
    const store = flowStore();
    const { proposal } = filed(store);
    const result = must(
      store.editProposal(
        proposal.id,
        { title: '  Ring home first ', rationale: ' Because. ' },
        time(45),
      ),
    );
    expect(result.removed).toStrictEqual([]);
    expect(result.proposal).toStrictEqual({
      ...proposal,
      title: 'Ring home first',
      rationale: 'Because.',
    });
    expect(store.getProposal(proposal.id)).toStrictEqual(result.proposal);
    expect(store.flowRev()).toBe(2);
  });

  it('removes lines with every line that needs them, against the version it was written on', () => {
    const store = flowStore();
    const { proposal } = filed(store);
    // Line 1 links to the step line 0 adds, so removing line 0 removes both.
    const result = must(store.editProposal(proposal.id, { removeLines: [0] }, time(45)));
    expect(result.removed).toStrictEqual([0, 1]);
    expect(result.proposal.commands).toStrictEqual([proposal.commands[2]]);
    expect(result.proposal.impact).toStrictEqual(
      computeImpact({
        draft: draftOf(store),
        base: versionOf(store).snapshot,
        commands: result.proposal.commands,
        evidence: store.getJourney(JOURNEY)?.records.evidence ?? {},
        now: time(45),
      }).summary,
    );
    // Removing the line that needs another leaves the other.
    const again = must(store.editProposal(proposal.id, { removeLines: [0] }, time(46)));
    expect(again.removed).toStrictEqual([0]);
    expect(again.proposal.commands).toStrictEqual([]);
  });

  it('works the impact out again at the time of the edit, on the draft as it is now', () => {
    const store = flowStore();
    const { proposal } = filed(store);
    expect(proposal.impact.conflicts).toStrictEqual([]);
    // The draft loses the step line 1 links to, so that line now conflicts.
    must(
      store.execute(JOURNEY, [{ type: 'removeElement', elementId: leaveWard }], PERSON, time(44)),
    );
    const result = must(store.editProposal(proposal.id, { title: 'Call home' }, time(45)));
    expect(result.proposal.commands).toStrictEqual(proposal.commands);
    expect(result.proposal.impact).toStrictEqual(
      computeImpact({
        draft: draftOf(store),
        base: versionOf(store).snapshot,
        commands: proposal.commands,
        evidence: store.getJourney(JOURNEY)?.records.evidence ?? {},
        now: time(45),
      }).summary,
    );
    expect(result.proposal.impact.conflicts.map((conflict) => conflict.commandIndex)).toStrictEqual(
      [1],
    );
  });

  it('refuses a missing or decided proposal, an empty patch, and a blank or long title or rationale', () => {
    const store = flowStore();
    const { proposal } = filed(store);
    refused(
      store,
      () => store.editProposal(MISSING, { title: 'x' }, time(45)),
      'NOT_FOUND',
      noProposal(MISSING),
    );
    refused(
      store,
      () => store.editProposal(proposal.id, {}, time(45)),
      'INVALID_COMMAND',
      'There is nothing to change. Send a new title, a new rationale or the lines to remove.',
    );
    refused(
      store,
      () => store.editProposal(proposal.id, { title: ' ' }, time(45)),
      'INVALID_PROPOSAL',
      'The title is blank. Give the proposal a short title that says what it changes.',
    );
    refused(
      store,
      () => store.editProposal(proposal.id, { rationale: 'r'.repeat(20_001) }, time(45)),
      'INVALID_PROPOSAL',
      'The rationale has 20,001 characters, and the most is 20,000. Shorten it, then send it ' +
        'again.',
    );
    refused(
      store,
      () => store.editProposal(proposal.id, { title: 'x' }, 'now'),
      'INVALID_COMMAND',
      /^The time "now" isn't valid\./,
    );
    must(store.decideProposal(proposal.id, DECLINE, PERSON, time(46), idSource(2000).newId));
    refused(
      store,
      () => store.editProposal(proposal.id, { title: 'x' }, time(47)),
      'NOT_OPEN',
      NOT_OPEN_MESSAGE,
    );
  });

  it('refuses lines to remove that are none, out of range, repeated or not whole numbers', () => {
    const store = flowStore();
    const { proposal } = filed(store);
    const edit = (removeLines: unknown) => () =>
      store.editProposal(proposal.id, { removeLines: removeLines as number[] }, time(45));
    refused(
      store,
      edit([]),
      'INVALID_COMMAND',
      'Choose at least one line to remove, or leave removeLines out to keep every line.',
    );
    refused(
      store,
      edit([0, 3]),
      'INVALID_COMMAND',
      "removeLines[1] is 3, but this proposal's lines are 0 to 2. Send each line's 0-based " +
        'position.',
    );
    refused(
      store,
      edit([1.5]),
      'INVALID_COMMAND',
      "removeLines[0] is 1.5, but this proposal's lines are 0 to 2. Send each line's 0-based " +
        'position.',
    );
    refused(
      store,
      edit(['0']),
      'INVALID_COMMAND',
      'removeLines[0] is "0", but this proposal\'s lines are 0 to 2. Send each line\'s 0-based ' +
        'position.',
    );
    refused(
      store,
      edit([2, 2]),
      'INVALID_COMMAND',
      'removeLines[1] repeats the line 2. List each line once.',
    );

    changeDraft(store, time(46));
    const person = filed(store, personInput(), time(47), 1100);
    refused(
      store,
      () => store.editProposal(person.proposal.id, { removeLines: [0] }, time(48)),
      'INVALID_COMMAND',
      "removeLines[0] is 0, but this proposal has no lines. Send each line's 0-based position.",
    );
    const single = filed(store, assistantInput({ commands: [DRAFT[2]] }), time(48), 1200);
    refused(
      store,
      () => store.editProposal(single.proposal.id, { removeLines: [1] }, time(49)),
      'INVALID_COMMAND',
      "removeLines[0] is 1, but this proposal's only line is 0. Send each line's 0-based " +
        'position.',
    );
  });
});

// --- Deciding: merge ---------------------------------------------------------------------------

describe('BlueprintStore: merging a proposal', () => {
  it('writes the two entries, the version with its decision, the decision and the statuses', () => {
    const store = flowStore();
    changeDraft(store);
    const { proposal } = filed(store, branchesInput());
    const draftBefore = draftOf(store);
    const logBefore = store.readLog();
    const branchesRev = store.branchesRev();
    const ids = idSource(2000);
    const result = must(
      store.decideProposal(
        proposal.id,
        { ...MERGE, rationale: '  The accounts agree.  ' },
        PERSON,
        time(50),
        ids.newId,
      ),
    );
    const [decisionId, versionId] = [fixtureId(2000), fixtureId(2001)];
    expect(ids.drawn).toStrictEqual([decisionId, versionId]);

    // Exactly two entries: the proposal's commands, then the release, both from the decision.
    const log = store.readLog();
    expect(log).toHaveLength(logBefore.length + 2);
    const [applied, released] = log.slice(logBefore.length);
    const source = { kind: 'decision', decisionId };
    expect(applied).toMatchObject({
      journeyId: JOURNEY,
      kind: 'do',
      targetSeq: null,
      actor: PERSON,
      at: time(50),
      commands: proposal.commands,
      source,
    });
    expect(released).toMatchObject({
      journeyId: null,
      kind: 'do',
      actor: PERSON,
      at: time(50),
      commands: [
        {
          type: 'releaseVersion',
          version: {
            id: versionId,
            journeyId: JOURNEY,
            number: 2,
            note: proposal.title,
            releasedAt: time(50),
            decisionId,
          },
        },
      ],
      inverse: [],
      source,
    });
    expect(result.writes.map((write) => write.entry)).toStrictEqual([applied, released]);
    expect(result.writes[1]?.events).toStrictEqual([
      { type: 'added', entity: 'version', id: versionId },
    ]);

    // The draft is the draft before with the proposal's commands; version 2 holds it.
    const replayed = applyAll(draftBefore, proposal.commands, PERSON);
    if (!replayed.ok) {
      throw new Error('The proposal should apply to the draft.');
    }
    expect(draftOf(store)).toStrictEqual(replayed.snapshot);
    const version = versionOf(store, versionId);
    expect(result.version).toStrictEqual(version);
    expect(version).toStrictEqual({
      id: versionId,
      journeyId: JOURNEY,
      number: 2,
      snapshot: draftOf(store),
      note: proposal.title,
      decisionId,
      releasedAt: time(50),
    });
    expect(versionOf(store, V1)).toStrictEqual(store.rebuild().versions[V1]);

    // The decision, the proposal and its branches.
    const decision = {
      id: decisionId,
      proposalId: proposal.id,
      outcome: 'merge',
      rationale: 'The accounts agree.',
      decidedBy: [LOCAL_USER.userId],
      loop: 'double',
      decidedAt: time(50),
      versionId,
    };
    expect(result.decision).toStrictEqual(decision);
    expect(store.getDecision(decisionId)).toStrictEqual(decision);
    expect(result.proposal).toStrictEqual({ ...proposal, status: 'decided' });
    expect(store.getProposal(proposal.id)).toStrictEqual(result.proposal);
    expect(result.investigation).toBeUndefined();
    for (const id of [GP, NURSE, CARERS]) {
      expect(branch(store, id).status).toBe('merged');
    }
    expect(store.branchesRev()).toBe(branchesRev + 3);
    // The decision, then the proposal: two flow revs after the filing's one.
    expect(store.flowRev()).toBe(3);

    // Replay rebuilds exactly the state, the version with its decision included.
    const rebuilt = store.rebuild();
    expect(rebuilt).toStrictEqual(store.state());
    expect(rebuilt.versions[versionId]?.decisionId).toBe(decisionId);
    // The gap went with the merged branches.
    expect(modelGaps(store).map((gap) => gap.id)).not.toContain(GAP_CHECK);
  });

  it("releases a person's proposal as one entry: the draft as it is", () => {
    const store = flowStore();
    changeDraft(store);
    const { proposal } = filed(store, personInput());
    const logLength = store.readLog().length;
    const draft = draftOf(store);
    const result = must(
      store.decideProposal(
        proposal.id,
        { ...MERGE, note: '  Version two  ' },
        PERSON,
        time(50),
        idSource(2000).newId,
      ),
    );
    expect(result.writes).toHaveLength(1);
    expect(store.readLog()).toHaveLength(logLength + 1);
    expect(result.writes[0]?.entry.source).toStrictEqual({
      kind: 'decision',
      decisionId: fixtureId(2000),
    });
    expect(draftOf(store)).toBe(draft);
    expect(result.version?.snapshot).toStrictEqual(draft);
    expect(result.version?.note).toBe('Version two');
    expect(store.rebuild()).toStrictEqual(store.state());
  });

  it('notes the version with the title when the note is blank', () => {
    const store = flowStore();
    const { proposal } = filed(store);
    const result = must(
      store.decideProposal(
        proposal.id,
        { ...MERGE, note: '   ' },
        PERSON,
        time(50),
        idSource(2000).newId,
      ),
    );
    expect(result.version?.note).toBe(proposal.title);
  });

  it("refuses a merge with conflicts or with nothing to release, in the review's words", () => {
    const store = flowStore();
    const { proposal } = filed(store);
    // The draft loses the step the link line needs.
    must(
      store.execute(JOURNEY, [{ type: 'removeElement', elementId: leaveWard }], PERSON, time(44)),
    );
    refused(
      store,
      () => store.decideProposal(proposal.id, MERGE, PERSON, time(50), idSource(2000).newId),
      'CONFLICTS',
      'Resolve the conflict first: remove the line that conflicts, or change the draft so it ' +
        'applies.',
    );
    // The same proposal goes through once the conflicting line is removed.
    must(store.editProposal(proposal.id, { removeLines: [1] }, time(51)));
    expect(
      must(store.decideProposal(proposal.id, MERGE, PERSON, time(52), idSource(2000).newId)).writes,
    ).toHaveLength(2);

    const second = flowStore();
    changeDraft(second);
    const release = filed(second, personInput());
    // The draft goes back to version 1 after the proposal was filed.
    must(second.undo(JOURNEY, PERSON, time(45)));
    refused(
      second,
      () =>
        second.decideProposal(release.proposal.id, MERGE, PERSON, time(50), idSource(2000).newId),
      'NOTHING_TO_RELEASE',
      'Nothing to release: with this proposal the draft is the same as version 1.',
    );

    // Claude's proposal that puts back what the draft changed also leaves nothing to release.
    const third = flowStore();
    must(third.execute(JOURNEY, [describedAs('Ring first.')], PERSON, time(30)));
    const revert = filed(third, assistantInput({ commands: [describedAs(CHECK_DESCRIPTION)] }));
    expect(revert.proposal.impact.conflicts).toStrictEqual([]);
    refused(
      third,
      () => third.decideProposal(revert.proposal.id, MERGE, PERSON, time(50), idSource(2000).newId),
      'NOTHING_TO_RELEASE',
      'Nothing to release: with this proposal the draft is the same as version 1.',
    );
  });

  it('refuses a branch on version 1 once version 2 is official, naming its role', () => {
    const store = flowStore();
    const { proposal } = filed(store, branchesInput());
    must(store.decideProposal(proposal.id, MERGE, PERSON, time(50), idSource(2000).newId));
    refused(
      store,
      () => store.fileProposal(branchesInput([PHARMACIST]), CLAUDE, time(51), idSource(3000).newId),
      'WRONG_STATUS',
      "The Pharmacist's branch is on version 1, but the official version is 2.",
    );
    // A new proposal is written against version 2.
    const next = filed(store, assistantInput(), time(52), 3100);
    expect(next.proposal.baseVersionId).toBe(fixtureId(2001));
    expect(next.lines).toStrictEqual(
      describeCommands(versionOf(store, fixtureId(2001)).snapshot, next.proposal.commands),
    );
  });

  it("undoes the merge's commands as the person's change, and the version stays as it was", () => {
    const store = flowStore();
    const { proposal } = filed(store);
    const draftBefore = draftOf(store);
    const result = must(
      store.decideProposal(proposal.id, MERGE, PERSON, time(50), idSource(2000).newId),
    );
    const version = versionOf(store, fixtureId(2001));
    expect(store.canUndo(JOURNEY, PERSON)).toBe(true);

    const undone = must(store.undo(JOURNEY, PERSON, time(51)));
    expect(undone.entry.targetSeq).toBe(result.writes[0]?.entry.seq);
    expect(draftOf(store)).toStrictEqual(draftBefore);
    expect(versionOf(store, fixtureId(2001))).toStrictEqual(version);
    expect(store.getProposal(proposal.id)?.status).toBe('decided');
    expect(store.rebuild()).toStrictEqual(store.state());
    // The release can't be undone: there is nothing left on the person's stack.
    expect(store.undo(JOURNEY, PERSON, time(52))).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'There is nothing to undo.' },
    });
    // Redo puts the proposal's commands back.
    must(store.redo(JOURNEY, PERSON, time(53)));
    expect(draftOf(store)).toStrictEqual(version.snapshot);
  });
});

// --- Deciding: refusals, decline and investigate -----------------------------------------------

describe('BlueprintStore: deciding', () => {
  it('refuses a missing or decided proposal, anyone but a person, a blank rationale, a bad loop or outcome', () => {
    const store = flowStore();
    const { proposal } = filed(store);
    const decide =
      (input: unknown, actor: Actor = PERSON, at = time(50)) =>
      () =>
        store.decideProposal(proposal.id, input as DecideInput, actor, at, idSource(2000).newId);
    refused(
      store,
      () => store.decideProposal(MISSING, MERGE, PERSON, time(50), idSource(2000).newId),
      'NOT_FOUND',
      noProposal(MISSING),
    );
    refused(store, decide(MERGE, CLAUDE), 'INVALID_COMMAND', 'Only a person can decide.');
    refused(
      store,
      decide(MERGE, PERSON, 'soon'),
      'INVALID_COMMAND',
      /^The time "soon" isn't valid/,
    );
    refused(
      store,
      decide({ ...MERGE, rationale: ' \n ' }),
      'INVALID_COMMAND',
      'Write why you decided this.',
    );
    refused(
      store,
      decide({ ...DECLINE, rationale: 'r'.repeat(20_001) }),
      'INVALID_COMMAND',
      'The rationale has 20,001 characters, and the most is 20,000. Shorten it, then send it ' +
        'again.',
    );
    refused(
      store,
      decide({ ...MERGE, loop: 'quadruple' }),
      'INVALID_COMMAND',
      'The loop is "quadruple", but it must be "single", "double" or "triple".',
    );
    refused(
      store,
      decide({ ...MERGE, outcome: 'postpone' }),
      'INVALID_COMMAND',
      'The outcome is "postpone", but it must be "merge", "decline" or "investigate".',
    );
    must(store.decideProposal(proposal.id, DECLINE, PERSON, time(51), idSource(2000).newId));
    for (const input of [MERGE, DECLINE, investigateInput()]) {
      refused(store, decide(input, PERSON, time(52)), 'NOT_OPEN', NOT_OPEN_MESSAGE);
    }
  });

  it('declines: the decision, the proposal decided, its branches declined, and no log entries', () => {
    const store = flowStore();
    const { proposal } = filed(store, branchesInput());
    expect(modelGaps(store).map((gap) => gap.id)).toContain(GAP_CHECK);
    const log = store.readLog();
    const state = store.state();
    const ids = idSource(2000);
    const result = must(store.decideProposal(proposal.id, DECLINE, PERSON, time(50), ids.newId));
    expect(ids.drawn).toStrictEqual([fixtureId(2000)]);
    expect(result).toStrictEqual({
      decision: {
        id: fixtureId(2000),
        proposalId: proposal.id,
        outcome: 'decline',
        rationale: 'The pharmacy rings us instead.',
        decidedBy: [LOCAL_USER.userId],
        loop: 'single',
        decidedAt: time(50),
      },
      proposal: { ...proposal, status: 'decided' },
      writes: [],
    });
    expect(store.readLog()).toStrictEqual(log);
    expect(store.state()).toBe(state);
    for (const id of [GP, NURSE, CARERS]) {
      expect(branch(store, id).status).toBe('declined');
    }
    expect(store.flowRev()).toBe(3);
    // The gap went with the declined branches.
    expect(modelGaps(store).map((gap) => gap.id)).not.toContain(GAP_CHECK);
    refused(
      store,
      () =>
        store.openInvestigation(
          { journeyId: JOURNEY, gapId: GAP_CHECK, hypothesis: 'h', ownerRole: 'GP' },
          time(51),
          fixtureId(3000),
        ),
      'NOT_FOUND',
      noGap(GAP_CHECK),
    );
  });

  it('investigates: opens an investigation, keeps the proposal open, and a later merge works', () => {
    const store = flowStore();
    const { proposal } = filed(store, branchesInput());
    const log = store.readLog();
    const state = store.state();
    const branchesRev = store.branchesRev();
    const ids = idSource(2000);
    const result = must(
      store.decideProposal(
        proposal.id,
        investigateInput({
          hypothesis: '  The pharmacy already calls.  ',
          ownerRole: ' Pharmacist ',
          dueAt: time(500),
          elementId: admissionCheck,
        }),
        PERSON,
        time(50),
        ids.newId,
      ),
    );
    const [decisionId, investigationId] = [fixtureId(2000), fixtureId(2001)];
    expect(ids.drawn).toStrictEqual([decisionId, investigationId]);
    const investigation = {
      id: investigationId,
      journeyId: JOURNEY,
      elementId: admissionCheck,
      hypothesis: 'The pharmacy already calls.',
      ownerRole: 'Pharmacist',
      status: 'open',
      dueAt: time(500),
      openedAt: time(50),
    };
    expect(result).toStrictEqual({
      decision: {
        id: decisionId,
        proposalId: proposal.id,
        outcome: 'investigate',
        rationale: 'We need to know whether the pharmacy already calls.',
        decidedBy: [LOCAL_USER.userId],
        loop: 'double',
        decidedAt: time(50),
        investigationId,
      },
      proposal,
      investigation,
      writes: [],
    });
    expect(store.getInvestigation(investigationId)).toStrictEqual(investigation);
    expect(store.getProposal(proposal.id)).toStrictEqual(proposal);
    expect(store.readLog()).toStrictEqual(log);
    expect(store.state()).toBe(state);
    expect(store.branchesRev()).toBe(branchesRev);
    for (const id of [GP, NURSE, CARERS]) {
      expect(branch(store, id).status).toBe('proposed');
    }
    // The investigation, then the decision.
    expect(store.flowRev()).toBe(3);

    // The proposal can be decided again, and merged.
    const merged = must(
      store.decideProposal(proposal.id, MERGE, PERSON, time(60), idSource(2100).newId),
    );
    expect(merged.writes).toHaveLength(2);
    expect(merged.proposal.status).toBe('decided');
    for (const id of [GP, NURSE, CARERS]) {
      expect(branch(store, id).status).toBe('merged');
    }
    expect(store.listDecisions({ proposalId: proposal.id }).map((d) => d.outcome)).toStrictEqual([
      'merge',
      'investigate',
    ]);
    expect(store.rebuild()).toStrictEqual(store.state());
  });

  it('investigates a step only the draft has, or only the official version has', () => {
    const store = flowStore();
    changeDraft(store);
    must(
      store.execute(JOURNEY, [{ type: 'removeElement', elementId: leaveWard }], PERSON, time(31)),
    );
    const { proposal } = filed(store, assistantInput({ commands: [DRAFT[2]] }));
    for (const [n, elementId] of [LATE_STEP, leaveWard].entries()) {
      const result = must(
        store.decideProposal(
          proposal.id,
          investigateInput({ elementId }),
          PERSON,
          time(50 + n),
          idSource(2000 + 10 * n).newId,
        ),
      );
      expect(result.investigation?.elementId).toBe(elementId);
    }
    const without = must(
      store.decideProposal(proposal.id, investigateInput(), PERSON, time(60), idSource(2100).newId),
    );
    expect(without.investigation).toStrictEqual({
      id: fixtureId(2101),
      journeyId: JOURNEY,
      hypothesis: 'The pharmacy already calls the family on discharge.',
      ownerRole: 'Pharmacist',
      status: 'open',
      openedAt: time(60),
    });
  });

  it('refuses an investigation that is missing, blank, too long, badly dated or on no step', () => {
    const store = flowStore();
    const { proposal } = filed(store);
    const decide = (input: DecideInput) => () =>
      store.decideProposal(proposal.id, input, PERSON, time(50), idSource(2000).newId);
    refused(
      store,
      decide({ ...investigateInput(), investigation: undefined } as unknown as DecideInput),
      'INVALID_COMMAND',
      'Say what to investigate: a hypothesis and the owner role, and if you like a due date and ' +
        'a step.',
    );
    refused(
      store,
      decide(investigateInput({ hypothesis: '  ' })),
      'INVALID_COMMAND',
      'The hypothesis is blank. Say what you think is happening, and what would show it.',
    );
    refused(
      store,
      decide(investigateInput({ hypothesis: 'h'.repeat(2_001) })),
      'INVALID_COMMAND',
      'The hypothesis has 2,001 characters, and the most is 2,000. Shorten it, then send it again.',
    );
    refused(
      store,
      decide(investigateInput({ ownerRole: '' })),
      'INVALID_COMMAND',
      'The owner role is blank. Say who leads the investigation by their role, for example ' +
        '"Pharmacist".',
    );
    refused(
      store,
      decide(investigateInput({ ownerRole: 'o'.repeat(121) })),
      'INVALID_COMMAND',
      'The owner role has 121 characters, and the most is 120. Shorten it, then send it again.',
    );
    refused(
      store,
      decide(investigateInput({ dueAt: 'next week' })),
      'INVALID_COMMAND',
      'The due date "next week" isn\'t valid. Send an ISO 8601 datetime in UTC, for example ' +
        '2026-11-03T12:00:00.000Z, or leave it out.',
    );
    refused(
      store,
      decide(investigateInput({ elementId: MISSING })),
      'NOT_FOUND',
      `There is no element with the id ${MISSING} in the draft or the official version of ` +
        '"Discharge".',
    );
  });
});

// --- Investigations ----------------------------------------------------------------------------

describe('BlueprintStore: investigations', () => {
  it('opens one on a gap, taking the gap’s element, and counts the gaps of proposed branches', () => {
    const store = flowStore();
    expect(
      modelGaps(store)
        .map((gap) => gap.id)
        .sort(),
    ).toStrictEqual([GAP_CHECK, GAP_EXTRA].sort());
    // The branches behind the gap are in a proposal now: the gap is still there (B61).
    filed(store, branchesInput());
    const log = store.readLog();
    const opened = must(
      store.openInvestigation(
        {
          journeyId: JOURNEY,
          gapId: GAP_CHECK,
          hypothesis: ' Families are rung twice. ',
          ownerRole: ' Ward manager ',
          dueAt: time(900),
        },
        time(50),
        fixtureId(3000),
      ),
    );
    expect(opened).toStrictEqual({
      id: fixtureId(3000),
      journeyId: JOURNEY,
      gapId: GAP_CHECK,
      elementId: admissionCheck,
      hypothesis: 'Families are rung twice.',
      ownerRole: 'Ward manager',
      status: 'open',
      dueAt: time(900),
      openedAt: time(50),
    });
    expect(store.getInvestigation(fixtureId(3000))).toStrictEqual(opened);
    expect(store.readLog()).toStrictEqual(log);

    // An `extra` gap has no element, so neither has its investigation.
    const extra = must(
      store.openInvestigation(
        { journeyId: JOURNEY, gapId: GAP_EXTRA, hypothesis: 'h', ownerRole: 'Pharmacist' },
        time(51),
        fixtureId(3001),
      ),
    );
    expect(extra).toStrictEqual({
      id: fixtureId(3001),
      journeyId: JOURNEY,
      gapId: GAP_EXTRA,
      hypothesis: 'h',
      ownerRole: 'Pharmacist',
      status: 'open',
      openedAt: time(51),
    });

    // An element alone, and a gap with an element of its own.
    const onStep = must(
      store.openInvestigation(
        { journeyId: JOURNEY, elementId: leaveWard, hypothesis: 'h', ownerRole: 'Porter' },
        time(52),
        fixtureId(3002),
      ),
    );
    expect(onStep.elementId).toBe(leaveWard);
    expect(onStep.gapId).toBeUndefined();
    const both = must(
      store.openInvestigation(
        {
          journeyId: JOURNEY,
          gapId: GAP_EXTRA,
          elementId: leaveWard,
          hypothesis: 'h',
          ownerRole: 'Porter',
        },
        time(53),
        fixtureId(3003),
      ),
    );
    expect([both.gapId, both.elementId]).toStrictEqual([GAP_EXTRA, leaveWard]);
    expect(store.flowRev()).toBe(5);
  });

  it('refuses a missing journey, no gap or element, a gap or element that is not there, blank words and a used id', () => {
    const store = flowStore();
    const open =
      (input: Partial<Parameters<BlueprintStore['openInvestigation']>[0]>, id = 3000) =>
      () =>
        store.openInvestigation(
          { journeyId: JOURNEY, hypothesis: 'h', ownerRole: 'GP', ...input },
          time(50),
          fixtureId(id),
        );
    refused(store, open({ journeyId: MISSING, gapId: GAP_CHECK }), 'NOT_FOUND', noJourney(MISSING));
    refused(
      store,
      open({}),
      'INVALID_COMMAND',
      'Say what to investigate: a gap, an element, or both. Send a gapId, an elementId or both.',
    );
    refused(store, open({ gapId: MISSING }), 'NOT_FOUND', noGap(MISSING));
    // A gap of another journey isn't a gap of this one; a journey with no version has none.
    refused(
      store,
      open({ journeyId: J2, gapId: GAP_CHECK }),
      'NOT_FOUND',
      noGap(GAP_CHECK, 'Medication'),
    );
    refused(
      store,
      open({ elementId: MISSING }),
      'NOT_FOUND',
      `There is no element with the id ${MISSING} in the draft or the official version of ` +
        '"Discharge".',
    );
    refused(
      store,
      open({ gapId: GAP_CHECK, elementId: MISSING }),
      'NOT_FOUND',
      `There is no element with the id ${MISSING} in the draft or the official version of ` +
        '"Discharge".',
    );
    refused(
      store,
      open({ gapId: GAP_CHECK, hypothesis: ' ' }),
      'INVALID_COMMAND',
      'The hypothesis is blank. Say what you think is happening, and what would show it.',
    );
    refused(
      store,
      open({ gapId: GAP_CHECK, ownerRole: '\t' }),
      'INVALID_COMMAND',
      'The owner role is blank. Say who leads the investigation by their role, for example ' +
        '"Pharmacist".',
    );
    refused(
      store,
      () =>
        store.openInvestigation(
          { journeyId: JOURNEY, gapId: GAP_CHECK, hypothesis: 'h', ownerRole: 'GP' },
          time(50),
          'not-an-id',
        ),
      'INVALID_COMMAND',
      /^The investigation isn't valid\. id: /,
    );
    refused(
      store,
      () =>
        store.openInvestigation(
          { journeyId: JOURNEY, gapId: GAP_CHECK, hypothesis: 'h', ownerRole: 'GP' },
          'later',
          fixtureId(3000),
        ),
      'INVALID_COMMAND',
      /^The time "later" isn't valid/,
    );
    must(open({ gapId: GAP_CHECK })());
    refused(
      store,
      open({ gapId: GAP_CHECK }),
      'DUPLICATE_ID',
      `The id ${fixtureId(3000)} is already used by another investigation. Give the ` +
        'investigation a new id.',
    );
  });

  it('moves an investigation between open and reporting, then closes it for good', () => {
    const store = flowStore();
    const id = fixtureId(3000);
    const opened = must(
      store.openInvestigation(
        { journeyId: JOURNEY, elementId: admissionCheck, hypothesis: 'h', ownerRole: 'GP' },
        time(50),
        id,
      ),
    );
    const reporting = must(store.setInvestigationStatus(id, 'reporting'));
    expect(reporting).toStrictEqual({ ...opened, status: 'reporting' });
    refused(
      store,
      () => store.setInvestigationStatus(id, 'reporting'),
      'WRONG_STATUS',
      'This investigation is already reporting.',
    );
    expect(must(store.setInvestigationStatus(id, 'open')).status).toBe('open');
    refused(
      store,
      () => store.setInvestigationStatus(id, 'open'),
      'WRONG_STATUS',
      'This investigation is already open.',
    );
    expect(must(store.setInvestigationStatus(id, 'closed')).status).toBe('closed');
    expect(store.getInvestigation(id)?.status).toBe('closed');
    for (const status of ['open', 'reporting', 'closed'] as const) {
      refused(
        store,
        () => store.setInvestigationStatus(id, status),
        'WRONG_STATUS',
        'This investigation is closed.',
      );
    }
    refused(
      store,
      () => store.setInvestigationStatus(MISSING, 'closed'),
      'NOT_FOUND',
      `There is no investigation with the id ${MISSING}. Check the id and try again.`,
    );
    refused(
      store,
      () => store.setInvestigationStatus(id, 'done' as 'closed'),
      'INVALID_COMMAND',
      'An investigation can\'t be set to "done". Send "open", "reporting" or "closed".',
    );
    expect(store.flowRev()).toBe(4);
  });
});

// --- Board summaries ---------------------------------------------------------------------------

describe('BlueprintStore: board summaries', () => {
  it('writes, replaces and removes the summary, and the rev moves on with the removal', () => {
    const store = flowStore();
    const log = store.readLog();
    const first = must(
      store.setNarrative(JOURNEY, '  The discharge journey is steady.  ', CLAUDE, time(50)),
    );
    expect(first).toStrictEqual({
      journeyId: JOURNEY,
      text: 'The discharge journey is steady.',
      author: CLAUDE,
      writtenAt: time(50),
    });
    expect(store.getNarrative(JOURNEY)).toStrictEqual(first);
    const second = must(store.setNarrative(JOURNEY, 'Two gaps wait.', PERSON, time(51)));
    expect(store.getNarrative(JOURNEY)).toStrictEqual(second);
    const other = must(store.setNarrative(J2, 'Nothing yet.', CLAUDE, time(52)));
    expect(store.listNarratives()).toStrictEqual([other, second]);
    expect(store.flowRev()).toBe(3);

    expect(must(store.clearNarrative(JOURNEY))).toBeNull();
    expect(store.getNarrative(JOURNEY)).toBeUndefined();
    expect(store.listNarratives()).toStrictEqual([other]);
    expect(store.flowRev()).toBe(4);
    expect(store.readLog()).toStrictEqual(log);

    refused(
      store,
      () => store.clearNarrative(JOURNEY),
      'NOT_FOUND',
      '"Discharge" has no board summary.',
    );
    refused(store, () => store.clearNarrative(MISSING), 'NOT_FOUND', noJourney(MISSING));
  });

  it('refuses a missing journey, a blank or long summary, and an invalid author or time', () => {
    const store = flowStore();
    refused(
      store,
      () => store.setNarrative(MISSING, 'Text.', CLAUDE, time(50)),
      'NOT_FOUND',
      noJourney(MISSING),
    );
    refused(
      store,
      () => store.setNarrative(JOURNEY, '   ', CLAUDE, time(50)),
      'INVALID_COMMAND',
      'The board summary is blank. Write a short summary for leaders, then send it again.',
    );
    refused(
      store,
      () => store.setNarrative(JOURNEY, 'w'.repeat(4_001), CLAUDE, time(50)),
      'INVALID_COMMAND',
      'The board summary has 4,001 characters, and the most is 4,000. Shorten it, then send it ' +
        'again.',
    );
    expect(must(store.setNarrative(JOURNEY, ` ${'w'.repeat(4_000)} `, CLAUDE, time(50))).text).toBe(
      'w'.repeat(4_000),
    );
    refused(
      store,
      () =>
        store.setNarrative(JOURNEY, 'Text.', { kind: 'assistant' } as unknown as Actor, time(51)),
      'INVALID_COMMAND',
      /^The actor isn't valid\. /,
    );
    refused(
      store,
      () => store.setNarrative(JOURNEY, 'Text.', CLAUDE, '2026-13-01'),
      'INVALID_COMMAND',
      /^The time "2026-13-01" isn't valid/,
    );
  });
});

// --- Gap labels --------------------------------------------------------------------------------

describe('BlueprintStore: gap labels', () => {
  it("labels the journey's gaps now, replacing a gap's label, and returns them by gap id", () => {
    const store = flowStore();
    const log = store.readLog();
    const labels = must(
      store.labelGaps(
        JOURNEY,
        [
          { gapId: GAP_EXTRA, label: '  Medicines at home ' },
          { gapId: GAP_CHECK, label: 'Ringing ahead' },
        ],
        CLAUDE,
        time(50),
      ),
    );
    const byGapId = [GAP_CHECK, GAP_EXTRA].sort();
    expect(labels.map((label) => label.gapId)).toStrictEqual(byGapId);
    expect(labels.find((label) => label.gapId === GAP_EXTRA)).toStrictEqual({
      gapId: GAP_EXTRA,
      journeyId: JOURNEY,
      label: 'Medicines at home',
      author: CLAUDE,
      labelledAt: time(50),
    });
    expect(store.flowRev()).toBe(2);

    const relabelled = must(
      store.labelGaps(
        JOURNEY,
        [{ gapId: GAP_CHECK, label: 'Medicines at home' }],
        CLAUDE,
        time(51),
      ),
    );
    expect(relabelled.map((label) => label.label)).toStrictEqual([
      'Medicines at home',
      'Medicines at home',
    ]);
    // Newest first: the relabelled gap, then the other.
    expect(store.listGapLabels().map((label) => label.gapId)).toStrictEqual([GAP_CHECK, GAP_EXTRA]);
    expect(store.listGapLabels(JOURNEY)).toHaveLength(2);
    expect(store.listGapLabels(J2)).toStrictEqual([]);
    expect(store.flowRev()).toBe(3);
    expect(store.readLog()).toStrictEqual(log);

    // Exactly 60 characters after trimming is allowed.
    must(
      store.labelGaps(
        JOURNEY,
        [{ gapId: GAP_CHECK, label: ` ${'l'.repeat(60)} ` }],
        CLAUDE,
        time(52),
      ),
    );
  });

  it('refuses a missing journey, no labels or too many, a gap not there now, a repeat, and a blank or long label', () => {
    const store = flowStore();
    const label =
      (labels: { gapId: Id; label: string }[], journeyId = JOURNEY) =>
      () =>
        store.labelGaps(journeyId, labels, CLAUDE, time(50));
    refused(
      store,
      label([{ gapId: GAP_CHECK, label: 'x' }], MISSING),
      'NOT_FOUND',
      noJourney(MISSING),
    );
    refused(
      store,
      label([]),
      'INVALID_COMMAND',
      'There are no labels. Send at least one: a gap id and a short label for it.',
    );
    refused(
      store,
      label(Array.from({ length: 101 }, () => ({ gapId: GAP_CHECK, label: 'x' }))),
      'INVALID_COMMAND',
      'There are 101 labels, and the most in one call is 100. Send them in several calls.',
    );
    refused(
      store,
      label([
        { gapId: GAP_CHECK, label: 'x' },
        { gapId: MISSING, label: 'y' },
      ]),
      'NOT_FOUND',
      noGap(MISSING),
    );
    refused(
      store,
      label([{ gapId: GAP_CHECK, label: 'x' }], J2),
      'NOT_FOUND',
      noGap(GAP_CHECK, 'Medication'),
    );
    refused(
      store,
      label([
        { gapId: GAP_CHECK, label: 'x' },
        { gapId: GAP_CHECK, label: 'y' },
      ]),
      'INVALID_COMMAND',
      `labels[1] repeats the gap ${GAP_CHECK}. Give each gap one label.`,
    );
    refused(
      store,
      label([
        { gapId: GAP_CHECK, label: 'x' },
        { gapId: GAP_EXTRA, label: '  ' },
      ]),
      'INVALID_COMMAND',
      'labels[1] is blank. Give each gap a short label, for example "Medicines at home".',
    );
    refused(
      store,
      label([{ gapId: GAP_CHECK, label: 'l'.repeat(61) }]),
      'INVALID_COMMAND',
      'labels[0] has 61 characters, and the most is 60. Shorten it, then send it again.',
    );
  });
});

// --- The seed's insert -------------------------------------------------------------------------

describe('BlueprintStore: inserting a proposal for the seed', () => {
  function seedProposal(overrides: Partial<Proposal> = {}): Proposal {
    return {
      id: fixtureId(4000),
      journeyId: JOURNEY,
      baseVersionId: V1,
      title: 'Reword the check',
      source: { kind: 'assistant' },
      commands: [describedAs('Check medicines first.')],
      rationale: 'It reads better.',
      evidenceIds: [EVIDENCE],
      impact: {
        stagesTouched: [],
        elementsTouched: [],
        rolesTouched: [],
        agentsTouched: [],
        outcomesTouched: [],
        lintAfter: [],
        conflicts: [],
      },
      status: 'open',
      createdAt: time(40),
      ...overrides,
    };
  }

  it('inserts a proposal exactly as it is, with the next flow rev, writing nothing else', () => {
    const store = flowStore();
    const log = store.readLog();
    const branches = store.branchesSince(0);
    const proposal = seedProposal({
      status: 'decided',
      source: { kind: 'branches', branchIds: [GP] },
    });
    expect(must(store.insertProposal(proposal))).toStrictEqual(proposal);
    expect(store.getProposal(proposal.id)).toStrictEqual(proposal);
    expect(store.flowRev()).toBe(1);
    expect(store.readLog()).toStrictEqual(log);
    expect(store.branchesSince(0)).toStrictEqual(branches);
  });

  it('refuses a proposal the schema rejects, a used id, a missing journey and a base of another journey', () => {
    const store = flowStore();
    refused(
      store,
      () => store.insertProposal(seedProposal({ title: ' ' })),
      'INVALID_PROPOSAL',
      "The proposal isn't valid. title: must not be blank",
    );
    refused(
      store,
      () => store.insertProposal(seedProposal({ journeyId: MISSING })),
      'NOT_FOUND',
      noJourney(MISSING),
    );
    refused(
      store,
      () => store.insertProposal(seedProposal({ baseVersionId: V3 })),
      'NOT_FOUND',
      `There is no version with the id ${V3} of "Discharge". Base the proposal on one of its ` +
        'versions.',
    );
    must(store.insertProposal(seedProposal()));
    refused(
      store,
      () => store.insertProposal(seedProposal({ title: 'Another' })),
      'DUPLICATE_ID',
      `The id ${fixtureId(4000)} is already used by another proposal. Give the proposal a new id.`,
    );
  });
});

// --- Lists and the flow rev --------------------------------------------------------------------

describe('BlueprintStore: listing the flow and the flow rev', () => {
  it('lists newest first by date, then id, and filters', () => {
    const store = flowStore();
    changeDraft(store);
    const a = filed(store, assistantInput(), time(40), 1000).proposal;
    const b = filed(store, assistantInput(), time(40), 1100).proposal;
    const c = filed(store, personInput(), time(39), 1200).proposal;
    const d = filed(store, branchesInput([PHARMACIST]), time(41), 1300).proposal;
    expect(store.listProposals().map((p) => p.id)).toStrictEqual([d.id, b.id, a.id, c.id]);
    must(store.decideProposal(a.id, DECLINE, PERSON, time(60), idSource(2000).newId));
    must(store.decideProposal(c.id, DECLINE, PERSON, time(61), idSource(2010).newId));
    must(store.decideProposal(b.id, investigateInput(), PERSON, time(61), idSource(2020).newId));
    expect(store.listProposals({ status: 'open' }).map((p) => p.id)).toStrictEqual([d.id, b.id]);
    expect(
      store.listProposals({ status: 'decided', journeyId: JOURNEY }).map((p) => p.id),
    ).toStrictEqual([a.id, c.id]);
    expect(store.listProposals({ journeyId: J2 })).toStrictEqual([]);
    // Decided at the same time, the larger id first.
    expect(store.listDecisions().map((x) => x.id)).toStrictEqual([
      fixtureId(2020),
      fixtureId(2010),
      fixtureId(2000),
    ]);
    expect(store.listDecisions({ proposalId: a.id }).map((x) => x.id)).toStrictEqual([
      fixtureId(2000),
    ]);
    expect(store.listDecisions({ journeyId: J2 })).toStrictEqual([]);

    must(
      store.openInvestigation(
        { journeyId: JOURNEY, gapId: GAP_CHECK, hypothesis: 'h', ownerRole: 'GP' },
        time(70),
        fixtureId(3000),
      ),
    );
    must(store.setInvestigationStatus(fixtureId(3000), 'reporting'));
    expect(store.listInvestigations().map((x) => x.id)).toStrictEqual([
      fixtureId(3000),
      fixtureId(2021),
    ]);
    expect(store.listInvestigations({ status: 'open' }).map((x) => x.id)).toStrictEqual([
      fixtureId(2021),
    ]);
    expect(store.listInvestigations({ journeyId: J2 })).toStrictEqual([]);
  });

  it('only moves the flow rev forward, one rev per row written, a removal included', () => {
    const store = flowStore();
    expect(store.flowRev()).toBe(0);
    const revs: number[] = [store.flowRev()];
    const step = (call: () => StoreResult<unknown>, rows: number): void => {
      must(call());
      const rev = store.flowRev();
      expect(rev).toBe((revs.at(-1) ?? 0) + rows);
      revs.push(rev);
    };
    const { proposal } = filed(store, branchesInput());
    revs.push(store.flowRev());
    step(() => store.editProposal(proposal.id, { title: 'Ring first' }, time(41)), 1);
    step(
      () =>
        store.decideProposal(
          proposal.id,
          investigateInput(),
          PERSON,
          time(42),
          idSource(2000).newId,
        ),
      2,
    );
    step(() => store.setInvestigationStatus(fixtureId(2001), 'reporting'), 1);
    step(() => store.setNarrative(JOURNEY, 'Summary.', CLAUDE, time(43)), 1);
    step(() => store.clearNarrative(JOURNEY), 1);
    step(() => store.setNarrative(JOURNEY, 'Summary again.', CLAUDE, time(44)), 1);
    step(
      () =>
        store.labelGaps(
          JOURNEY,
          [
            { gapId: GAP_CHECK, label: 'a' },
            { gapId: GAP_EXTRA, label: 'b' },
          ],
          CLAUDE,
          time(45),
        ),
      2,
    );
    step(() => store.decideProposal(proposal.id, MERGE, PERSON, time(46), idSource(2100).newId), 2);
    step(() => store.clearNarrative(JOURNEY), 1);
    // A refused call never moves it.
    expect(store.clearNarrative(JOURNEY).ok).toBe(false);
    expect(
      store.decideProposal(proposal.id, MERGE, PERSON, time(47), idSource(2200).newId).ok,
    ).toBe(false);
    expect(store.flowRev()).toBe(revs.at(-1));
    expect(revs).toStrictEqual([0, 1, 2, 4, 5, 6, 7, 8, 10, 12, 13]);
  });
});

// --- On disk -----------------------------------------------------------------------------------

describe('BlueprintStore: the decision flow on disk', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-flow-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Every rev the five flow tables hold, read through a connection of its own. */
  function rowRevs(path: string): number[] {
    const raw = new DatabaseSync(path, { readOnly: true });
    try {
      return ['proposals', 'decisions', 'investigations', 'board_narratives', 'gap_labels'].flatMap(
        (table) =>
          raw
            .prepare(`SELECT rev FROM ${table}`)
            .all()
            .map((row) => Number(row.rev)),
      );
    } finally {
      raw.close();
    }
  }

  it('keeps the whole flow and its rev across closing and reopening', () => {
    const path = join(dir, 'blueprint.sqlite');
    const store = flowStore(path);
    const { proposal } = filed(store, branchesInput());
    must(
      store.labelGaps(JOURNEY, [{ gapId: GAP_CHECK, label: 'Ringing ahead' }], CLAUDE, time(49)),
    );
    must(
      store.decideProposal(proposal.id, investigateInput(), PERSON, time(50), idSource(2000).newId),
    );
    must(store.decideProposal(proposal.id, MERGE, PERSON, time(51), idSource(2100).newId));
    must(store.setNarrative(JOURNEY, 'Version 2 is out.', CLAUDE, time(52)));
    const before = everything(store);
    const rev = store.flowRev();
    store.close();

    const revs = rowRevs(path);
    expect(new Set(revs).size).toBe(revs.length);
    expect(Math.max(...revs)).toBeLessThanOrEqual(rev);

    const reopened = BlueprintStore.open(path);
    try {
      expect(everything(reopened)).toStrictEqual(before);
      expect(reopened.rebuild()).toStrictEqual(reopened.state());
      // The next write takes the next rev.
      must(reopened.setNarrative(JOURNEY, 'Again.', CLAUDE, time(60)));
      expect(reopened.flowRev()).toBe(rev + 1);
    } finally {
      reopened.close();
    }
  });

  it("sees another connection's flow writes at once, and decides on them", () => {
    const path = join(dir, 'blueprint.sqlite');
    const first = flowStore(path);
    const second = BlueprintStore.open(path);
    try {
      const { proposal } = filed(second, branchesInput());
      expect(first.getProposal(proposal.id)).toStrictEqual(proposal);
      expect(first.listProposals()).toStrictEqual([proposal]);
      expect(first.flowRev()).toBe(1);
      expect(first.getBranch(GP)?.status).toBe('proposed');

      const merged = must(
        first.decideProposal(proposal.id, MERGE, PERSON, time(50), idSource(2000).newId),
      );
      expect(second.getDecision(merged.decision.id)).toStrictEqual(merged.decision);
      expect(second.getProposal(proposal.id)?.status).toBe('decided');
      expect(second.getVersion(fixtureId(2001))).toStrictEqual(merged.version);
      expect(second.state()).toStrictEqual(first.state());
      expect(second.flowRev()).toBe(3);
      must(second.setNarrative(JOURNEY, 'From the other connection.', CLAUDE, time(51)));
      expect(first.getNarrative(JOURNEY)?.text).toBe('From the other connection.');
      expect(first.flowRev()).toBe(4);
    } finally {
      second.close();
      first.close();
    }
  });

  it('fails loudly on a corrupt flow row or flow rev', () => {
    const path = join(dir, 'blueprint.sqlite');
    const store = flowStore(path);
    const { proposal } = filed(store);
    store.close();

    const raw = new DatabaseSync(path);
    raw.prepare("UPDATE proposals SET status = 'decided'").run();
    raw.close();
    const reopened = BlueprintStore.open(path);
    try {
      expect(() => reopened.getProposal(proposal.id)).toThrow(
        /^The proposals row .* is corrupt: the column status doesn't match its data\.$/,
      );
      expect(() => reopened.listProposals()).toThrow(/proposals row .* is corrupt/);
    } finally {
      reopened.close();
    }

    const raw2 = new DatabaseSync(path);
    raw2.prepare(`UPDATE proposals SET status = 'open', data = '{"id":"x"}'`).run();
    raw2.prepare("UPDATE meta SET value = 'many' WHERE key = 'flow_rev'").run();
    raw2.close();
    const again = BlueprintStore.open(path);
    try {
      expect(() => again.getProposal(proposal.id)).toThrow(/^The proposals row .* is corrupt: /);
      expect(() => again.flowRev()).toThrow(
        'The meta row flow_rev is corrupt: it holds "many", not a whole number from 1.',
      );
    } finally {
      again.close();
    }
  });
});

// --- Migrating a version 3 file ----------------------------------------------------------------

/**
 * Schema version 3 exactly as M3 created it, copied here rather than taken from schema.ts, so
 * the migration test keeps testing the files M3 wrote even if the code changes.
 */
const VERSION_3_SCHEMA = `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE command_log (
    seq INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    journey_id TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('do', 'undo', 'redo')),
    target_seq INTEGER,
    commands TEXT NOT NULL,
    inverse TEXT NOT NULL
  );
  CREATE TABLE services (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE journeys (id TEXT PRIMARY KEY, draft TEXT NOT NULL, records TEXT NOT NULL);
  ALTER TABLE command_log ADD COLUMN source TEXT;
  CREATE TABLE suggestions (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'partly', 'rejected')),
    created_at TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE,
    data TEXT NOT NULL
  );
  CREATE TABLE versions (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    data TEXT NOT NULL,
    UNIQUE (journey_id, number)
  );
  CREATE TABLE branches (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (
      status IN ('pending', 'draft', 'private', 'shared', 'proposed', 'merged', 'declined')
    ),
    created_at TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE,
    data TEXT NOT NULL
  );
  CREATE TABLE branch_discards (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE
  );
`;

const VERSION_3_TABLES = [
  'meta',
  'command_log',
  'services',
  'journeys',
  'suggestions',
  'versions',
  'branches',
  'branch_discards',
];

describe('BlueprintStore: migrating a version 3 file', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-migrate-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Every row of every version 3 table, exactly as SQLite holds them. */
  function rowsOf(db: DatabaseSync): Record<string, unknown[]> {
    return Object.fromEntries(
      VERSION_3_TABLES.map((table) => [
        table,
        // SQLite rows have no prototype; spreading them gives plain objects to compare.
        db
          .prepare(`SELECT * FROM ${table} ORDER BY rowid`)
          .all()
          .map((row) => ({ ...row })),
      ]),
    );
  }

  /**
   * Copies every row of a store written by this code into a new file with exactly the version 3
   * schema, and returns the rows as that file holds them.
   */
  function writeVersion3File(sourcePath: string, path: string): Record<string, unknown[]> {
    const db = new DatabaseSync(path);
    try {
      db.exec(VERSION_3_SCHEMA);
      db.exec("INSERT INTO meta (key, value) VALUES ('schema_version', '3')");
      db.prepare('ATTACH DATABASE ? AS source').run(sourcePath);
      for (const table of VERSION_3_TABLES.filter((name) => name !== 'meta')) {
        db.exec(`INSERT INTO ${table} SELECT * FROM source.${table}`);
      }
      db.exec('DETACH DATABASE source');
      return rowsOf(db);
    } finally {
      db.close();
    }
  }

  it('migrates in place, keeping every M3 row exactly, and takes the decision flow', () => {
    const sourcePath = join(dir, 'source.sqlite');
    const source = flowStore(sourcePath);
    // Something in every M3 table: a suggestion, a discarded branch, a change on the draft.
    must(
      source.fileSuggestion({
        id: fixtureId(700),
        journeyId: JOURNEY,
        target: { kind: 'draft' },
        commands: [describedAs('Check medicines.')],
        summary: ['Change the check'],
        source: CLAUDE,
        status: 'pending',
        createdAt: time(25),
      }),
    );
    must(source.discardBranch(DRIVER, PERSON));
    changeDraft(source);
    const log = source.readLog();
    const state = source.state();
    const branches = source.branchesSince(0);
    const discards = source.discardedBranchesSince(0);
    const suggestions = source.suggestionsSince(0);
    source.close();

    const path = join(dir, 'm3.sqlite');
    const m3Rows = writeVersion3File(sourcePath, path);
    expect(m3Rows.branch_discards).toHaveLength(1);

    const migrated = BlueprintStore.open(path);
    try {
      expect(migrated.readLog()).toStrictEqual(log);
      expect(migrated.state()).toStrictEqual(state);
      expect(migrated.rebuild()).toStrictEqual(migrated.state());
      expect(migrated.branchesSince(0)).toStrictEqual(branches);
      expect(migrated.discardedBranchesSince(0)).toStrictEqual(discards);
      expect(migrated.suggestionsSince(0)).toStrictEqual(suggestions);
      expect(migrated.canUndo(JOURNEY, PERSON)).toBe(true);
      expect(migrated.flowRev()).toBe(0);
      expect(migrated.listProposals()).toStrictEqual([]);
      expect(migrated.listDecisions()).toStrictEqual([]);
      expect(migrated.listInvestigations()).toStrictEqual([]);
      expect(migrated.listNarratives()).toStrictEqual([]);
      expect(migrated.listGapLabels()).toStrictEqual([]);
    } finally {
      migrated.close();
    }

    // Every M3 row is exactly as it was, but the schema version; the new tables are empty.
    const raw = new DatabaseSync(path);
    try {
      const rows = rowsOf(raw);
      expect(rows.meta).toStrictEqual([{ key: 'schema_version', value: '5' }]);
      expect({ ...rows, meta: [] }).toStrictEqual({ ...m3Rows, meta: [] });
      for (const table of [
        'proposals',
        'decisions',
        'investigations',
        'board_narratives',
        'gap_labels',
      ]) {
        expect(raw.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()).toEqual({ count: 0 });
      }
    } finally {
      raw.close();
    }

    // The migrated file takes a proposal and its merge, and replay still gives the state.
    const reopened = BlueprintStore.open(path);
    try {
      const { proposal } = filed(reopened, branchesInput());
      const merged = must(
        reopened.decideProposal(proposal.id, MERGE, PERSON, time(50), idSource(2000).newId),
      );
      expect(merged.writes[0]?.entry.seq).toBe(log.length + 1);
      expect(merged.version?.number).toBe(2);
      expect(reopened.flowRev()).toBe(3);
      expect(reopened.rebuild()).toStrictEqual(reopened.state());
    } finally {
      reopened.close();
    }
  });
});

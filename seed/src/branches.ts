import type { Actor, Command, Id, LaneKind } from '@journeymapper/model';

import type { ExpectedGap, SeedBranch, SeedBranchDiff, SeedContext } from './plan.js';

// The branches of the "Frailty pathway (demo)" seed: three shared branches on version 1 of the
// main journey, from a community nurse, a home care worker and a GP, and one pending account for
// the live check. Everything here is made up: the people, the accounts and what they say about
// the pathway. No account carries a number or a name.
//
// The branches overlap on purpose, so the gaps cluster:
//
// - All three add a call to the pharmacy in Return home, with similar titles: one gap, three
//   branches, which reaches the journey's threshold of three.
// - The nurse and the GP both take out the transport booking. Removing an element removes its
//   links too, but a link that goes only because its end went makes no gap of its own.
// - The nurse and the home care worker both say the pharmacist's medicines check happens in
//   Return home, not in Cared for.
// - The rest are single changes: the weekly visit, the medicines list, the handover to home care
//   and the equipment.
//
// Each branch lists the keys of what it adds, removes, changes and moves, and the plan lists the
// gaps those make. Both are written by hand from what the commands do, so a test can check the
// diff and the gap rules against an independent answer.

// --- What version 1 calls things ---------------------------------------------------------------

const CARED_FOR = 'Cared for';
const ACCESS_CARE = 'Access care';
const MANAGE_CHANGE = 'Manage change';
const RETURN_HOME = 'Return home';

const CHECK_MEDICINES = 'Check medicines at home';
const VISIT_AT_HOME = 'Visit at home each week';
const RECONCILE_MEDICINES = 'Reconcile the medicines list';
const BOOK_TRANSPORT = 'Book transport to the clinic';
const HAND_OVER_TO_HOME_CARE = 'Hand over to home care';
const START_HOME_CARE = 'Start the home care visits';
const FIT_EQUIPMENT = 'Fit equipment at home';

// Return home holds two steps in its frontstage cell and two in its backstage cell, so a step
// that goes last in either takes slot two.
const AFTER_THE_LAST_FRONTSTAGE_STEP = 2;
const AFTER_THE_LAST_BACKSTAGE_STEP = 2;

// --- What the branches say ---------------------------------------------------------------------

interface Voice {
  /** The branch's key, and the key of the person behind it. */
  key: string;
  role: string;
  /** The stage the account is mostly about. */
  stage: string;
  /** How long ago it was written: 3 to 20 days for a shared branch. */
  daysAgo: number;
  text: string;
}

// Listed in the order the plan shows them. They were written in a different order, so the order
// of the gaps (by date) isn't the order of this list.
const NURSE: Voice = {
  key: 'nurse',
  role: 'Community nurse',
  stage: CARED_FOR,
  daysAgo: 11,
  text: [
    'I visit older people in their own homes, so I see the plan from their kitchen table.',
    'The pharmacist’s check of the medicines is meant to happen while care is being set up, but in my patch it happens in the first weeks back from hospital, so I would show it under Return home.',
    'By then I have usually found tablets that don’t match the list, so I ring the pharmacy about the new medicines, and that call comes before the home care visits start.',
    'The people I look after get a visit every two weeks unless something has changed, and I would rather the plan said so than promised more than we can give.',
    'The booked lift to the clinic never happens for them either: a neighbour, a daughter or I get them there, so I would take that step out.',
  ].join(' '),
};

const HOME_CARE_WORKER: Voice = {
  key: 'home-care-worker',
  role: 'Home care worker',
  stage: RETURN_HOME,
  daysAgo: 5,
  text: [
    'I am a home care worker, and once someone is back from hospital I am in their home every day.',
    'The agency hears that the person is coming by phone, and the written plan turns up a few days later, so I start the visits without knowing what was agreed.',
    'I would show that handover as leading straight into the start of the visits, because that is the step I am waiting for.',
    'The bed and the rails often arrive a few days after the person does, which makes the first nights harder for them than the plan lets on.',
    'When the tablets on the table don’t match the list I was given, I ring the pharmacy myself before the visit starts, and the pharmacist only checks the medicines in the kitchen once the person is already home.',
  ].join(' '),
};

const GP: Voice = {
  key: 'gp',
  role: 'GP',
  stage: ACCESS_CARE,
  daysAgo: 16,
  text: [
    'I am a GP, and many of my patients come to this pathway through my surgery door.',
    'The transport booking in Access care no longer runs in our area, so I have watched older patients wait by the window for a volunteer driver who does not come, and families or the nurse end up taking them instead.',
    'The pharmacist lists the differences between a person’s medicine lists, but it is me who decides what stays, changes or stops, because nobody else can sign that off.',
    'And after someone comes home from hospital I ring the pharmacy about medicines before I sign anything, since the list in the discharge letter is often not the one in their kitchen.',
  ].join(' '),
};

const PENDING_ACCOUNT = {
  key: 'pending-account',
  role: 'Carer support worker',
  stage: MANAGE_CHANGE,
  daysAgo: 1,
  text: [
    'I am a carer support worker, and I usually hear that a family carer is struggling about a week after a fall, when they have already stopped coping.',
    'By then nobody has told them who to ring at night.',
    'I would like to ring the carer within two days of a rapid response visit, offer them a break and give them one named person to call.',
    'Right now the visit and my call don’t talk to each other, so I only find out when the carer rings me.',
  ].join(' '),
} satisfies Voice;

// --- Turning the content into commands ---------------------------------------------------------

/** The same readable keys as the main journey's ids, so a branch can point at version 1. */
function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

interface Official {
  stage: (name: string) => Id;
  lane: (kind: LaneKind) => Id;
  element: (title: string) => Id;
}

function officialIds(ctx: SeedContext): Official {
  return {
    stage: (name) => ctx.id(`stage.${slugify(name)}`),
    lane: (kind) => ctx.id(`lane.${kind}`),
    element: (title) => ctx.id(`element.${slugify(title)}`),
  };
}

/** What a branch's commands need to know about who is writing them. */
interface Writer {
  voice: Voice;
  author: Actor;
  official: Official;
}

interface NewStep {
  title: string;
  description: string;
  ownerRole: string;
}

/**
 * Adds a step to the end of Return home, backstage, and flows from it into the start of the home
 * care visits. The link starts at the new step, so only the step itself makes a gap.
 */
function pharmacyCall(ctx: SeedContext, writer: Writer, step: NewStep): Command[] {
  const { voice, author, official } = writer;
  const id = ctx.id(`branch.${voice.key}.element.${slugify(step.title)}`);
  return [
    {
      type: 'addElement',
      element: {
        id,
        stageId: official.stage(RETURN_HOME),
        laneId: official.lane('backstage'),
        slot: AFTER_THE_LAST_BACKSTAGE_STEP,
        type: 'action',
        title: step.title,
        description: step.description,
        ownerRole: step.ownerRole,
        freshness: { verifiedAt: ctx.at(voice.daysAgo), verifiedBy: author },
      },
    },
    {
      type: 'linkElements',
      link: {
        id: ctx.id(
          `branch.${voice.key}.link.flow.${slugify(step.title)}.${slugify(START_HOME_CARE)}`,
        ),
        from: id,
        to: official.element(START_HOME_CARE),
        kind: 'flow',
      },
    },
  ];
}

/** Moves the pharmacist's medicines check to the end of Return home, frontstage. */
function moveMedicinesCheckHome({ official }: Writer): Command {
  return {
    type: 'moveElement',
    elementId: official.element(CHECK_MEDICINES),
    stageId: official.stage(RETURN_HOME),
    laneId: official.lane('frontstage'),
    slot: AFTER_THE_LAST_FRONTSTAGE_STEP,
  };
}

function removeTransportBooking({ official }: Writer): Command {
  return { type: 'removeElement', elementId: official.element(BOOK_TRANSPORT) };
}

function nurseCommands(ctx: SeedContext, writer: Writer): Command[] {
  const { official } = writer;
  return [
    ...pharmacyCall(ctx, writer, {
      title: 'Call the pharmacy about new medicines',
      description:
        'The nurse rings the pharmacy about the new medicines the person came home with, before the first visit.',
      ownerRole: 'Community nurse',
    }),
    moveMedicinesCheckHome(writer),
    {
      type: 'updateElement',
      elementId: official.element(VISIT_AT_HOME),
      patch: {
        title: 'Visit at home every two weeks',
        description:
          'A nurse the person knows by name visits every two weeks, and more often when something has changed.',
      },
    },
    removeTransportBooking(writer),
  ];
}

function homeCareWorkerCommands(ctx: SeedContext, writer: Writer): Command[] {
  const { voice, official } = writer;
  return [
    {
      type: 'updateElement',
      elementId: official.element(HAND_OVER_TO_HOME_CARE),
      patch: {
        description:
          'The coordinator phones the home care agency, and the written plan follows a few days later.',
      },
    },
    {
      type: 'linkElements',
      link: {
        id: ctx.id(
          `branch.${voice.key}.link.handoff.${slugify(HAND_OVER_TO_HOME_CARE)}.${slugify(START_HOME_CARE)}`,
        ),
        from: official.element(HAND_OVER_TO_HOME_CARE),
        to: official.element(START_HOME_CARE),
        kind: 'handoff',
      },
    },
    {
      type: 'updateElement',
      elementId: official.element(FIT_EQUIPMENT),
      patch: {
        description:
          'Rails, a bed and a chair are often fitted a few days after the person arrives.',
      },
    },
    ...pharmacyCall(ctx, writer, {
      title: 'Call the pharmacy',
      description:
        'The care worker rings the pharmacy when the medicines in the house don’t match the list they were given.',
      ownerRole: 'Home care worker',
    }),
    moveMedicinesCheckHome(writer),
  ];
}

function gpCommands(ctx: SeedContext, writer: Writer): Command[] {
  const { official } = writer;
  return [
    removeTransportBooking(writer),
    {
      type: 'updateElement',
      elementId: official.element(RECONCILE_MEDICINES),
      patch: {
        ownerRole: 'GP',
        description:
          'The pharmacist lists every difference between the medicines lists, and the GP decides which medicine stays, changes or stops.',
      },
    },
    ...pharmacyCall(ctx, writer, {
      title: 'Call the pharmacy about medicines',
      description:
        'The GP rings the pharmacy to check which medicines the person should have now, before signing any change.',
      ownerRole: 'GP',
    }),
  ];
}

// --- What the commands should do, written by hand ----------------------------------------------

// Keys are the ones passed to `ctx.id`. A branch's own steps and links carry its key.

const NURSE_DIFF: SeedBranchDiff = {
  added: [
    'branch.nurse.element.call-the-pharmacy-about-new-medicines',
    'branch.nurse.link.flow.call-the-pharmacy-about-new-medicines.start-the-home-care-visits',
  ],
  removed: [
    'element.book-transport-to-the-clinic',
    'link.flow.decide-how-urgent-it-is.book-transport-to-the-clinic',
  ],
  changed: ['element.visit-at-home-each-week'],
  moved: ['element.check-medicines-at-home'],
};

const HOME_CARE_WORKER_DIFF: SeedBranchDiff = {
  added: [
    'branch.home-care-worker.element.call-the-pharmacy',
    'branch.home-care-worker.link.flow.call-the-pharmacy.start-the-home-care-visits',
    'branch.home-care-worker.link.handoff.hand-over-to-home-care.start-the-home-care-visits',
  ],
  removed: [],
  changed: ['element.hand-over-to-home-care', 'element.fit-equipment-at-home'],
  moved: ['element.check-medicines-at-home'],
};

const GP_DIFF: SeedBranchDiff = {
  added: [
    'branch.gp.element.call-the-pharmacy-about-medicines',
    'branch.gp.link.flow.call-the-pharmacy-about-medicines.start-the-home-care-visits',
  ],
  removed: [
    'element.book-transport-to-the-clinic',
    'link.flow.decide-how-urgent-it-is.book-transport-to-the-clinic',
  ],
  changed: ['element.reconcile-the-medicines-list'],
  moved: [],
};

// The gaps the three shared branches make, by hand from the rules in BRANCH-CONTRACT 2.6. Branch
// order is by date: the GP wrote first, then the nurse, then the home care worker. Gaps sort by
// branch count, then stage order, then the element's place on the grid.
//
// 1. The pharmacy call is an extra step in Return home from all three. The GP wrote first, so
//    the other two titles are held against hers. "Call the pharmacy about new medicines" shares
//    three of four words with it, and "Call the pharmacy" shares two of three.
// 2. The nurse and the GP both take out "Book transport to the clinic": a `missing` gap. The link
//    from "Decide how urgent it is" goes with it, and makes no gap, because one of its ends is gone.
// 3. The nurse and the home care worker both move the medicines check out of Cared for. A move
//    belongs to the stage the element left.
// 4. The nurse alone changes the weekly visit.
// 5. The GP alone changes the medicines list.
// 6. The home care worker alone changes the handover (its text and a new link out of it, which
//    joins two steps of version 1, count as one gap).
// 7. The home care worker alone changes the equipment.
// The new links all start at a step the branch adds, so they make no gap either.
const EXPECTED_GAPS: readonly ExpectedGap[] = [
  {
    kind: 'extra',
    stageKey: 'stage.return-home',
    branchKeys: ['gp', 'nurse', 'home-care-worker'],
  },
  {
    kind: 'missing',
    elementKey: 'element.book-transport-to-the-clinic',
    stageKey: 'stage.access-care',
    branchKeys: ['gp', 'nurse'],
  },
  {
    kind: 'moved',
    elementKey: 'element.check-medicines-at-home',
    stageKey: 'stage.cared-for',
    branchKeys: ['nurse', 'home-care-worker'],
  },
  {
    kind: 'differs',
    elementKey: 'element.visit-at-home-each-week',
    stageKey: 'stage.cared-for',
    branchKeys: ['nurse'],
  },
  {
    kind: 'differs',
    elementKey: 'element.reconcile-the-medicines-list',
    stageKey: 'stage.cared-for',
    branchKeys: ['gp'],
  },
  {
    kind: 'differs',
    elementKey: 'element.hand-over-to-home-care',
    stageKey: 'stage.return-home',
    branchKeys: ['home-care-worker'],
  },
  {
    kind: 'differs',
    elementKey: 'element.fit-equipment-at-home',
    stageKey: 'stage.return-home',
    branchKeys: ['home-care-worker'],
  },
];

// --- The branches ------------------------------------------------------------------------------

function sharedBranch(
  ctx: SeedContext,
  journeyId: Id,
  versionId: Id,
  voice: Voice,
  commandsFor: (ctx: SeedContext, writer: Writer) => Command[],
  expectedDiff: SeedBranchDiff,
): SeedBranch {
  const official = officialIds(ctx);
  const author: Actor = { kind: 'person', userId: ctx.id(`person.${voice.key}`) };
  return {
    key: voice.key,
    journeyKey: 'frailty',
    branch: {
      id: ctx.id(`branch.${voice.key}`),
      journeyId,
      baseVersionId: versionId,
      author,
      authorRole: voice.role,
      showName: false,
      account: { text: voice.text, stageId: official.stage(voice.stage) },
      commands: commandsFor(ctx, { voice, author, official }),
      status: 'shared',
      createdAt: ctx.at(voice.daysAgo),
    },
    expectedDiff: {
      added: [...expectedDiff.added],
      removed: [...expectedDiff.removed],
      changed: [...expectedDiff.changed],
      moved: [...expectedDiff.moved],
    },
  };
}

/** An account saved in My step and not yet structured by Claude: no commands, no oracle. */
function pendingAccount(ctx: SeedContext, journeyId: Id, versionId: Id): SeedBranch {
  const voice = PENDING_ACCOUNT;
  return {
    key: voice.key,
    journeyKey: 'frailty',
    branch: {
      id: ctx.id(`branch.${voice.key}`),
      journeyId,
      baseVersionId: versionId,
      author: { ...ctx.actor },
      authorRole: voice.role,
      showName: false,
      account: { text: voice.text, stageId: officialIds(ctx).stage(voice.stage) },
      commands: [],
      status: 'pending',
      createdAt: ctx.at(voice.daysAgo),
    },
  };
}

/**
 * The branches on version 1 of the main journey, and the gaps the shared ones make. Pure: the
 * same context always gives the same branches, and the ids never depend on the clock.
 */
export function buildFrailtyBranches(
  ctx: SeedContext,
  journeyId: Id,
  versionId: Id,
): { branches: SeedBranch[]; expectedGaps: ExpectedGap[] } {
  return {
    branches: [
      sharedBranch(ctx, journeyId, versionId, NURSE, nurseCommands, NURSE_DIFF),
      sharedBranch(
        ctx,
        journeyId,
        versionId,
        HOME_CARE_WORKER,
        homeCareWorkerCommands,
        HOME_CARE_WORKER_DIFF,
      ),
      sharedBranch(ctx, journeyId, versionId, GP, gpCommands, GP_DIFF),
      pendingAccount(ctx, journeyId, versionId),
    ],
    expectedGaps: EXPECTED_GAPS.map((gap) => ({ ...gap, branchKeys: [...gap.branchKeys] })),
  };
}

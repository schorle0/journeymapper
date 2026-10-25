import { apply, applyAll } from '../apply/index.js';
import { encodeUlid, LOCAL_USER_ID } from '../ids.js';
import { emptySnapshot } from '../snapshot.js';
import type {
  Actor,
  AgentBinding,
  ApplyResult,
  CastMember,
  Command,
  DetailPage,
  Feeling,
  Freshness,
  HardLimit,
  Id,
  Journey,
  JourneySnapshot,
  Outcome,
  Picture,
  Source,
  Touchpoint,
} from '../types.js';

// Named fixtures for tests, built by applying commands so they always satisfy the invariants.
// Every fixture is deep-frozen: a test that tries to change one fails loudly.

/** The fixed time every fixture uses. */
export const FIXED_AT = '2026-10-17T12:00:00.000Z';

/** Fixture ids live in their own time range, apart from generated and missing ids. */
const FIXTURE_TIME_MS = 1_700_000_000_000;

/** A fixed, valid ULID for fixtures: the same `n` always gives the same id. */
export function fixtureId(n: number): Id {
  return encodeUlid(FIXTURE_TIME_MS + n, new Uint8Array(10));
}

/**
 * Freezes a value and everything it holds, so any attempt to change it throws. Objects that are
 * already frozen are taken to be deep-frozen and skipped, which keeps refreezing a snapshot that
 * shares most of its parts with a frozen one cheap.
 */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) {
      deepFreeze(item);
    }
  }
  return value;
}

/** The actor every fixture and property test applies commands as: the MVP's local user. */
export const fixedActor: Actor = deepFreeze({ kind: 'person', userId: LOCAL_USER_ID });

/** Freshness verified by the fixed actor at the fixed time. */
export const fixedFreshness: Freshness = deepFreeze({
  verifiedAt: FIXED_AT,
  verifiedBy: fixedActor,
});

/** The ids used by the fixtures, by role. */
export const IDS = {
  service: fixtureId(1),
  journey: fixtureId(2),
  stages: { arrive: fixtureId(10), assess: fixtureId(11), goHome: fixtureId(12) },
  lanes: { patient: fixtureId(20), ward: fixtureId(21), agent: fixtureId(22) },
  elements: {
    arriveOnWard: fixtureId(30),
    admissionCheck: fixtureId(31),
    assessFrailty: fixtureId(32),
    bookTransport: fixtureId(33),
    draftLetter: fixtureId(34),
    leaveWard: fixtureId(35),
  },
  links: {
    checkToAssess: fixtureId(40),
    transportToLeave: fixtureId(41),
    letterToAssess: fixtureId(42),
  },
} as const;

/** The fixtures' journey, with no stages or lanes. */
export const fixtureJourney: Journey = deepFreeze({
  id: IDS.journey,
  serviceId: IDS.service,
  name: 'Hospital discharge',
  stageIds: [],
  laneIds: [],
  gapThreshold: 3,
});

/** The agent binding on the small journey's agent task. */
export const fixtureBinding: AgentBinding = deepFreeze({
  agentName: 'Discharge letter drafter',
  authority: 'assistive',
  escalatesTo: 'Ward doctor',
  accountableRole: 'Consultant',
});

/** An empty journey: no stages, lanes, elements, links, outcomes, purpose or pages. */
export const emptyJourneySnapshot: JourneySnapshot = deepFreeze(emptySnapshot(fixtureJourney));

/**
 * The commands that build the small journey from the empty one: 3 stages, 3 lanes (patient,
 * ward and an agent lane), 6 elements (one an agent task with a binding) and 3 links.
 */
export const smallJourneyCommands: readonly Command[] = deepFreeze([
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
    type: 'addStage',
    stage: { id: IDS.stages.assess, name: 'Assess', intendedOutcome: 'Needs understood', order: 1 },
  },
  {
    type: 'addStage',
    stage: { id: IDS.stages.goHome, name: 'Go home', intendedOutcome: 'Home safely', order: 2 },
  },
  { type: 'addLane', lane: { id: IDS.lanes.patient, kind: 'person', name: 'Patient', order: 0 } },
  {
    type: 'addLane',
    lane: { id: IDS.lanes.ward, kind: 'frontstage', name: 'Ward staff', order: 1 },
  },
  { type: 'addLane', lane: { id: IDS.lanes.agent, kind: 'agent', name: 'Agents', order: 2 } },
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
  {
    type: 'addElement',
    element: {
      id: IDS.elements.admissionCheck,
      stageId: IDS.stages.arrive,
      laneId: IDS.lanes.ward,
      slot: 0,
      type: 'action',
      title: 'Admission check',
      description: 'Check medicines, mobility and who is at home.',
      ownerRole: 'Ward nurse',
      freshness: fixedFreshness,
    },
  },
  {
    type: 'addElement',
    element: {
      id: IDS.elements.assessFrailty,
      stageId: IDS.stages.assess,
      laneId: IDS.lanes.ward,
      slot: 0,
      type: 'decision',
      title: 'Ready to go home?',
      ownerRole: 'Geriatrician',
      freshness: fixedFreshness,
    },
  },
  {
    type: 'addElement',
    element: {
      id: IDS.elements.bookTransport,
      stageId: IDS.stages.assess,
      laneId: IDS.lanes.ward,
      slot: 1,
      type: 'handoff',
      title: 'Book transport',
      freshness: fixedFreshness,
    },
  },
  {
    type: 'addElement',
    element: {
      id: IDS.elements.draftLetter,
      stageId: IDS.stages.assess,
      laneId: IDS.lanes.agent,
      slot: 0,
      type: 'agentTask',
      title: 'Draft the discharge letter',
      ownerRole: 'Consultant',
      freshness: fixedFreshness,
      agent: fixtureBinding,
    },
  },
  {
    type: 'addElement',
    element: {
      id: IDS.elements.leaveWard,
      stageId: IDS.stages.goHome,
      laneId: IDS.lanes.patient,
      slot: 0,
      type: 'touchpoint',
      title: 'Leave the ward',
      freshness: fixedFreshness,
    },
  },
  {
    type: 'linkElements',
    link: {
      id: IDS.links.checkToAssess,
      from: IDS.elements.admissionCheck,
      to: IDS.elements.assessFrailty,
      kind: 'flow',
    },
  },
  {
    type: 'linkElements',
    link: {
      id: IDS.links.transportToLeave,
      from: IDS.elements.bookTransport,
      to: IDS.elements.leaveWard,
      kind: 'handoff',
    },
  },
  {
    type: 'linkElements',
    link: {
      id: IDS.links.letterToAssess,
      from: IDS.elements.draftLetter,
      to: IDS.elements.assessFrailty,
      kind: 'escalation',
    },
  },
]);

function build(start: JourneySnapshot, commands: readonly Command[]): JourneySnapshot {
  const result = applyAll(start, [...commands], fixedActor);
  if (!result.ok) {
    throw new Error(
      `A fixture command failed at index ${result.index}: ${result.error.code}. ${result.error.message}`,
    );
  }
  return deepFreeze(result.snapshot);
}

/** The small journey: 3 stages, 3 lanes including an agent lane, 6 elements and 3 links. */
export const smallJourneySnapshot: JourneySnapshot = build(
  emptyJourneySnapshot,
  smallJourneyCommands,
);

// --- Applying in tests -------------------------------------------------------------------------

/** The successful branch of an `apply` result. */
export type Applied = Extract<ApplyResult, { ok: true }>;

/** Applies one command and returns the successful result, or throws with the error's code and message. */
export function mustApply(
  snapshot: JourneySnapshot,
  cmd: Command,
  actor: Actor = fixedActor,
): Applied {
  const result = apply(snapshot, cmd, actor);
  if (!result.ok) {
    throw new Error(`${cmd.type} failed: ${result.error.code}. ${result.error.message}`);
  }
  return result;
}

/** Applies commands in order and returns the final snapshot, or throws at the first failure. */
export function mustApplyAll(
  snapshot: JourneySnapshot,
  cmds: readonly Command[],
  actor: Actor = fixedActor,
): JourneySnapshot {
  const result = applyAll(snapshot, [...cmds], actor);
  if (!result.ok) {
    throw new Error(
      `Command ${result.index} (${cmds[result.index]?.type ?? '?'}) failed: ` +
        `${result.error.code}. ${result.error.message}`,
    );
  }
  return result.snapshot;
}

/**
 * Applies an inverse command list in order through the real `apply`, like `applyAll`, and throws
 * at the first command that fails.
 */
export function applyInverse(
  snapshot: JourneySnapshot,
  inverse: readonly Command[],
): JourneySnapshot {
  let current = snapshot;
  for (const cmd of inverse) {
    current = mustApply(current, cmd).snapshot;
  }
  return current;
}

// --- A journey with detail pages and an outcome ------------------------------------------------

/** Two detail pages on the decision "Ready to go home?". */
export const fixturePages: { howToAssess: DetailPage; frailtyData: DetailPage } = deepFreeze({
  howToAssess: {
    id: fixtureId(50),
    elementId: IDS.elements.assessFrailty,
    kind: 'manual',
    title: 'How to assess frailty',
    body: 'Use the clinical frailty scale.',
    audienceRoles: ['Geriatrician', 'Ward nurse'],
    refs: [{ label: 'Clinical frailty scale', url: 'https://example.org/cfs' }],
    freshness: fixedFreshness,
  },
  frailtyData: {
    id: fixtureId(51),
    elementId: IDS.elements.assessFrailty,
    kind: 'technical',
    title: 'Where the score is stored',
    body: '',
    audienceRoles: [],
    refs: [{ label: 'Patient record', system: 'EPR' }],
    freshness: fixedFreshness,
  },
});

/** An outcome on the Assess stage. */
export const fixtureOutcome: Outcome = deepFreeze({
  id: fixtureId(60),
  stageId: IDS.stages.assess,
  level: 'person',
  statement: 'The person and their family know the plan.',
  metricIds: [],
});

/** The commands that add the outcome and the two detail pages to the small journey. */
export const detailedJourneyCommands: readonly Command[] = deepFreeze([
  { type: 'addOutcome', outcome: fixtureOutcome },
  { type: 'addDetailPage', page: fixturePages.howToAssess },
  { type: 'addDetailPage', page: fixturePages.frailtyData },
]);

/**
 * The small journey plus the two detail pages on "Ready to go home?" and an outcome on the
 * Assess stage, built by applying `detailedJourneyCommands`.
 */
export const detailedJourneySnapshot: JourneySnapshot = build(
  smallJourneySnapshot,
  detailedJourneyCommands,
);

// --- A journey with a purpose, hard limits, outcomes with metrics, and detail pages ------------

/** The ids the rich journey adds to the detailed one. */
export const RICH_IDS = {
  purpose: fixtureId(70),
  hardLimits: { carer: fixtureId(71), signOff: fixtureId(72) },
  businessOutcome: fixtureId(61),
  arrivalNote: fixtureId(52),
  /** Metric ids are never checked against records (B10), so the rich journey only names them. */
  metrics: { readmissions: fixtureId(80), satisfaction: fixtureId(81), delays: fixtureId(82) },
  childJourney: fixtureId(90),
} as const;

/** The purpose of the rich journey, as `setPurpose` takes it. */
export const fixturePurpose: {
  id: Id;
  identity: string;
  intent: string;
  operations: string;
} = deepFreeze({
  id: RICH_IDS.purpose,
  identity: 'We help older people leave hospital safely.',
  intent: 'Nobody goes home without a plan they understand.',
  operations: 'Ward teams, the discharge hub and a letter-drafting agent share one plan.',
});

/** Two hard limits: one on a stage and an element, one on an agent task. */
export const fixtureHardLimits: { carer: HardLimit; signOff: HardLimit } = deepFreeze({
  carer: {
    id: RICH_IDS.hardLimits.carer,
    text: 'Nobody leaves without a named carer or a confirmed alternative.',
    appliesTo: [IDS.stages.goHome, IDS.elements.leaveWard],
  },
  signOff: {
    id: RICH_IDS.hardLimits.signOff,
    text: 'The agent drafts the letter; a clinician signs it.',
    appliesTo: [IDS.elements.draftLetter],
  },
});

/** A business outcome on the Go home stage, with two metrics attached. */
export const fixtureBusinessOutcome: Outcome = deepFreeze({
  id: RICH_IDS.businessOutcome,
  stageId: IDS.stages.goHome,
  level: 'business',
  statement: 'Fewer readmissions within 30 days.',
  metricIds: [RICH_IDS.metrics.readmissions, RICH_IDS.metrics.satisfaction],
});

/** A note on the element "Arrive on the ward". */
export const fixtureNote: DetailPage = deepFreeze({
  id: RICH_IDS.arrivalNote,
  elementId: IDS.elements.arriveOnWard,
  kind: 'note',
  title: 'Welcome script',
  body: 'Greet the person by name and ask who is at home.',
  audienceRoles: ['Ward nurse'],
  refs: [{ label: 'Ward welcome leaflet' }],
  freshness: fixedFreshness,
});

/** An agent binding on a human-run handoff, with no escalation set. */
export const fixtureTransportBinding: AgentBinding = deepFreeze({
  agentName: 'Transport booker',
  authority: 'collaborative',
  escalatesTo: '',
  accountableRole: 'Discharge coordinator',
});

/**
 * The commands that turn the detailed journey into the rich one: a purpose with two hard limits,
 * a business outcome, a metric on the first outcome, a note, an agent binding on a non-agent
 * task, and a child journey.
 */
export const richJourneyCommands: readonly Command[] = deepFreeze([
  { type: 'setPurpose', purpose: fixturePurpose },
  { type: 'addHardLimit', hardLimit: fixtureHardLimits.carer },
  { type: 'addHardLimit', hardLimit: fixtureHardLimits.signOff },
  { type: 'addOutcome', outcome: fixtureBusinessOutcome },
  { type: 'attachMetric', outcomeId: fixtureOutcome.id, metricId: RICH_IDS.metrics.delays },
  { type: 'addDetailPage', page: fixtureNote },
  {
    type: 'bindAgent',
    elementId: IDS.elements.bookTransport,
    binding: fixtureTransportBinding,
  },
  {
    type: 'attachChildJourney',
    elementId: IDS.elements.admissionCheck,
    childJourneyId: RICH_IDS.childJourney,
  },
]);

/**
 * The detailed journey plus a purpose with two hard limits, two outcomes (one with a metric, one
 * with two), three detail pages, an agent binding on a non-agent element and a child journey.
 */
export const richJourneySnapshot: JourneySnapshot = build(
  detailedJourneySnapshot,
  richJourneyCommands,
);

// --- A journey with sources on its steps (D38) -------------------------------------------------

/** The ids of the sourced journey's sources. */
export const SOURCE_IDS = {
  dischargePolicy: fixtureId(170),
  frailtyGuidance: fixtureId(171),
  sharingAgreement: fixtureId(172),
  medicinesSop: fixtureId(173),
} as const;

/** When the information-sharing agreement was last checked: 169 days before `FIXED_AT`. */
export const STALE_CHECKED_AT = '2026-05-01T12:00:00.000Z';

/** Four sources: one with a link and a system, one with a system, one with a path, one bare. */
export const fixtureSources: {
  dischargePolicy: Source;
  frailtyGuidance: Source;
  sharingAgreement: Source;
  medicinesSop: Source;
} = deepFreeze({
  dischargePolicy: {
    id: SOURCE_IDS.dischargePolicy,
    label: 'Discharge policy',
    url: 'https://example.org/sharepoint/discharge-policy',
    system: 'SharePoint',
    freshness: fixedFreshness,
  },
  frailtyGuidance: {
    id: SOURCE_IDS.frailtyGuidance,
    label: 'Frailty register guidance',
    system: 'Intranet',
    freshness: fixedFreshness,
  },
  sharingAgreement: {
    id: SOURCE_IDS.sharingAgreement,
    label: 'Information-sharing agreement',
    url: 'Shared care record > Governance > Agreement v3',
    freshness: {
      verifiedAt: STALE_CHECKED_AT,
      verifiedBy: { kind: 'assistant', client: 'claude-code' },
    },
  },
  medicinesSop: {
    id: SOURCE_IDS.medicinesSop,
    label: 'Medicines reconciliation procedure',
    freshness: fixedFreshness,
  },
});

/**
 * The commands that add the sources to the rich journey: two on "Ready to go home?" (Assess),
 * one on "Admission check" (Arrive) and one on "Leave the ward" (Go home).
 */
export const sourcedJourneyCommands: readonly Command[] = deepFreeze([
  {
    type: 'addSource',
    elementId: IDS.elements.assessFrailty,
    source: fixtureSources.frailtyGuidance,
  },
  {
    type: 'addSource',
    elementId: IDS.elements.assessFrailty,
    source: fixtureSources.dischargePolicy,
  },
  {
    type: 'addSource',
    elementId: IDS.elements.admissionCheck,
    source: fixtureSources.medicinesSop,
  },
  {
    type: 'addSource',
    elementId: IDS.elements.leaveWard,
    source: fixtureSources.sharingAgreement,
  },
]);

/** The rich journey plus four sources on three steps, one in each stage (D38). */
export const sourcedJourneySnapshot: JourneySnapshot = build(
  richJourneySnapshot,
  sourcedJourneyCommands,
);

// --- A journey with pictures, feelings, statuses, touchpoints and a cast (M8) -------------------

/** The ids the visual journey adds to the sourced one. */
export const VISUAL_IDS = {
  cast: { grace: fixtureId(190), femi: fixtureId(191), amara: fixtureId(192) },
  touchpoints: {
    wardPhone: fixtureId(195),
    letter: fixtureId(196),
    home: fixtureId(197),
    record: fixtureId(198),
  },
} as const;

/** Three people: two in the pictures, and Amara, who is in none. */
export const fixtureCast: { grace: CastMember; femi: CastMember; amara: CastMember } = deepFreeze({
  grace: {
    id: VISUAL_IDS.cast.grace,
    name: 'Grace',
    role: 'Older person',
    look: { skin: 'tone-4', hair: 'grey bun', glasses: true, build: 'slight' },
  },
  femi: {
    id: VISUAL_IDS.cast.femi,
    name: 'Femi',
    role: 'Ward nurse',
    look: { skin: 'tone-6', clothes: 'scrubs' },
  },
  amara: { id: VISUAL_IDS.cast.amara, name: 'Amara', role: 'Daughter and carer', look: {} },
});

/** Four touchpoints: three placed on steps, and Home, which no step places. */
export const fixtureTouchpoints: {
  wardPhone: Touchpoint;
  letter: Touchpoint;
  home: Touchpoint;
  record: Touchpoint;
} = deepFreeze({
  wardPhone: {
    id: VISUAL_IDS.touchpoints.wardPhone,
    name: 'Ward phone',
    kind: 'channel',
    description: "The ward's direct line, answered by the ward clerk.",
    ownerRole: 'Ward clerk',
  },
  letter: { id: VISUAL_IDS.touchpoints.letter, name: 'Discharge letter', kind: 'document' },
  home: { id: VISUAL_IDS.touchpoints.home, name: 'Home', kind: 'place' },
  record: {
    id: VISUAL_IDS.touchpoints.record,
    name: 'Shared care record',
    kind: 'system',
    ownerRole: 'Records team',
  },
});

/** The SHA-256 of an image the fixtures pretend someone added. */
export const FIXTURE_IMAGE_ID = 'a3f1c2e4b5d6978812345678901234567890abcdefabcdefabcdefabcdef0123';

/** The pictures on the visual journey's steps: two scenes and an image. */
export const fixturePictures: { arrival: Picture; review: Picture; leaving: Picture } = deepFreeze({
  arrival: {
    kind: 'scene',
    recipe: {
      v: 1,
      setting: { kind: 'ward', light: 'morning' },
      framing: 'close',
      subject: VISUAL_IDS.cast.grace,
      people: [
        { who: VISUAL_IDS.cast.grace, at: 'bed', pose: 'sit' },
        {
          who: VISUAL_IDS.cast.femi,
          at: 'bedside',
          action: 'greet',
          toward: VISUAL_IDS.cast.grace,
        },
      ],
      props: [{ kind: 'bag', on: 'floor' }],
    },
    description: 'Grace sits on her bed while a nurse greets her.',
  },
  review: {
    kind: 'scene',
    recipe: {
      v: 1,
      setting: { kind: 'office' },
      people: [{ who: VISUAL_IDS.cast.femi, at: 'desk', pose: 'sit' }],
      props: [],
    },
    description: 'A nurse reviews the frailty score at a desk.',
  },
  leaving: {
    kind: 'image',
    imageId: FIXTURE_IMAGE_ID,
    description: 'A car waits outside the ward entrance.',
  },
});

/** How the person feels at three steps (B95: one is a staff step). */
export const fixtureFeelings: { welcomed: Feeling; anxious: Feeling; unsure: Feeling } = deepFreeze(
  {
    welcomed: { score: 1, word: 'Welcomed', quote: 'They knew my name.', basis: 'qualitative' },
    anxious: { score: -2, word: 'Anxious', basis: 'assumption' },
    unsure: { score: 0, word: 'Unsure', basis: 'anecdote' },
  },
);

/**
 * The commands that turn the sourced journey into the visual one: three cast members, four
 * touchpoints, and pictures, feelings, statuses and touchpoints on five steps.
 */
export const visualJourneyCommands: readonly Command[] = deepFreeze([
  { type: 'addCastMember', member: fixtureCast.grace },
  { type: 'addCastMember', member: fixtureCast.femi },
  { type: 'addCastMember', member: fixtureCast.amara },
  { type: 'addTouchpoint', touchpoint: fixtureTouchpoints.wardPhone },
  { type: 'addTouchpoint', touchpoint: fixtureTouchpoints.letter },
  { type: 'addTouchpoint', touchpoint: fixtureTouchpoints.home },
  { type: 'addTouchpoint', touchpoint: fixtureTouchpoints.record },
  {
    type: 'updateElement',
    elementId: IDS.elements.arriveOnWard,
    patch: {
      picture: fixturePictures.arrival,
      feeling: fixtureFeelings.welcomed,
      touchpointIds: [VISUAL_IDS.touchpoints.wardPhone],
    },
  },
  {
    type: 'updateElement',
    elementId: IDS.elements.leaveWard,
    patch: {
      picture: fixturePictures.leaving,
      feeling: fixtureFeelings.anxious,
      status: 'planned',
      plannedFor: 'Q1 2027',
      touchpointIds: [VISUAL_IDS.touchpoints.letter, VISUAL_IDS.touchpoints.wardPhone],
    },
  },
  {
    type: 'updateElement',
    elementId: IDS.elements.admissionCheck,
    patch: { status: 'built', feeling: fixtureFeelings.unsure },
  },
  {
    type: 'updateElement',
    elementId: IDS.elements.assessFrailty,
    patch: { picture: fixturePictures.review, status: 'proposed' },
  },
  {
    type: 'updateElement',
    elementId: IDS.elements.bookTransport,
    patch: { status: 'atRisk', touchpointIds: [VISUAL_IDS.touchpoints.record] },
  },
]);

/**
 * The sourced journey plus a cast of three, a registry of four touchpoints (Home unplaced), two
 * scene pictures and an image, three feelings, four statuses (one planned for Q1 2027, one at
 * risk) and touchpoints on three steps (M8).
 */
export const visualJourneySnapshot: JourneySnapshot = build(
  sourcedJourneySnapshot,
  visualJourneyCommands,
);

/** The entity stored under `id`, or a thrown error naming the missing id. */
export function entityAt<T>(record: Readonly<Record<Id, T>>, id: Id): T {
  const entity = record[id];
  if (entity === undefined) {
    throw new Error(`Nothing is stored under ${id}.`);
  }
  return entity;
}

/** The error code of a result, or `OK` for a success: handy for asserting rejections. */
export function codeOf(result: { ok: true } | { ok: false; error: { code: string } }): string {
  return result.ok ? 'OK' : result.error.code;
}

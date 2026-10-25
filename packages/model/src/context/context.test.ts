import { describe, expect, it } from 'vitest';

import { applyToWorkspace, emptyWorkspace } from '../workspace.js';
import {
  deepFreeze,
  FIXED_AT,
  fixedActor,
  fixedFreshness,
  fixtureBinding,
  fixtureBusinessOutcome,
  fixtureHardLimits,
  fixtureId,
  fixtureOutcome,
  fixturePages,
  fixturePurpose,
  fixtureTransportBinding,
  detailedJourneyCommands,
  IDS,
  RICH_IDS,
  richJourneyCommands,
  smallJourneyCommands,
  SOURCE_IDS,
  sourcedJourneyCommands,
  fixtureCast,
  fixtureFeelings,
  fixturePictures,
  fixtureTouchpoints,
  VISUAL_IDS,
  visualJourneyCommands,
} from '../testing/index.js';
import type {
  AnyCommand,
  CommandError,
  Evidence,
  Id,
  JourneyState,
  Metric,
  WorkspaceState,
} from '../types.js';
import { blueprintContext, elementDetail, journeyList } from './context.js';
import type { BlueprintContext, BlueprintContextInput, ContextFocus } from './context.js';

// Tests for the context Claude reads (docs/MCP-CONTRACT.md section 3.6): `journeyList`,
// `elementDetail` and `blueprintContext` at depths 0 to 4, on one workspace built through the real
// commands.
//
// The workspace has two services, whose order by name differs from their order by id, and four
// journeys:
//
// - "Hospital discharge" (MAIN): the rich fixture journey, plus an element placed before the
//   fixture's first one but with a later id, an extra link, outcome and detail page, three metrics
//   and four pieces of evidence. Two of its elements open the child journey.
// - "Medicines review" (CHILD): opened by MAIN and HOME. Its stages, lanes and elements are added
//   out of order, so a list that follows insertion or id order would be wrong.
// - "Home visit" (HOME) and "Blank journey" (BLANK): a small journey and an empty one.

const NOW = '2026-10-20T18:00:00.000Z';

const FRAILTY = IDS.service;
const MAIN = IDS.journey;
const CHILD = RICH_IDS.childJourney;
const CARE = fixtureId(3);
const HOME = fixtureId(4);
const BLANK = fixtureId(5);
const MISSING = fixtureId(999);

const { arrive, assess, goHome } = IDS.stages;
const { patient, ward } = IDS.lanes;
const agentLane = IDS.lanes.agent;
const E = IDS.elements;
const L = IDS.links;
const M = RICH_IDS.metrics;

/** The extra things MAIN holds beyond the rich fixture. */
const PRE = fixtureId(36);
const LINK_PRE = fixtureId(39);
const OUTCOME_ARRIVE = fixtureId(59);
const PAGE_CHECKLIST = fixtureId(49);
const PAGE_GUIDE = fixtureId(53);

/** CHILD's parts. Stage 105 and lane 106 are added last but sit first. */
const C = {
  collect: fixtureId(100),
  check: fixtureId(101),
  pharmacist: fixtureId(102),
  prescriptions: fixtureId(103),
  interactions: fixtureId(104),
  triage: fixtureId(105),
  records: fixtureId(106),
  logCheck: fixtureId(107),
};

/** HOME's parts. */
const H = { visit: fixtureId(120), nurse: fixtureId(121), call: fixtureId(122) };

// --- Records -----------------------------------------------------------------------------------

const assistant = (client: string): Evidence['addedBy'] => ({ kind: 'assistant', client });

/** What a piece of evidence looks like in a context: no `attachedTo`. */
const EVIDENCE_VIEW = {
  a: {
    id: fixtureId(211),
    strength: 'qualitative',
    summary: 'Interviews with five families.',
    source: 'Research',
    addedAt: '2026-10-02T10:00:00.000Z',
    addedBy: fixedActor,
  },
  b: {
    id: fixtureId(212),
    strength: 'assumption',
    summary: 'Nurses think most people are ready by day three.',
    source: 'Ward round',
    addedAt: '2026-10-05T09:00:00.000Z',
    addedBy: assistant('claude-code'),
  },
  c: {
    id: fixtureId(213),
    strength: 'tested',
    summary: 'The checklist was trialled on two wards.',
    source: 'Pilot',
    addedAt: '2026-10-08T09:30:00.000Z',
    addedBy: assistant('claude-desktop'),
  },
} as const;

/** The evidence records. B is added before A, so only sorting by id puts A first. */
const EVIDENCE: Evidence[] = [
  { ...EVIDENCE_VIEW.b, attachedTo: E.assessFrailty },
  { ...EVIDENCE_VIEW.a, attachedTo: E.assessFrailty },
  { ...EVIDENCE_VIEW.c, attachedTo: E.admissionCheck },
  {
    id: fixtureId(214),
    attachedTo: MISSING,
    strength: 'anecdote',
    summary: 'About something that has since been removed.',
    source: 'Old note',
    addedBy: fixedActor,
    addedAt: '2026-10-01T09:00:00.000Z',
  },
];

const METRICS: Record<'readmissions' | 'satisfaction' | 'delays', Metric> = {
  readmissions: {
    id: M.readmissions,
    name: 'Readmissions within 30 days',
    unit: '%',
    source: 'csv',
    synthetic: true,
    series: [
      { at: '2026-09-01T12:00:00.000Z', value: 8 },
      { at: '2026-10-01T12:00:00.000Z', value: 12 },
    ],
    threshold: { op: '<', value: 10 },
  },
  // No data and no target: nothing to report.
  satisfaction: {
    id: M.satisfaction,
    name: 'Family satisfaction',
    unit: 'out of 5',
    source: 'manual',
    synthetic: false,
    series: [],
  },
  // The latest point is the one with the greatest time, wherever it sits in the series.
  delays: {
    id: M.delays,
    name: 'Discharge delay',
    unit: 'hours',
    source: 'csv',
    synthetic: true,
    series: [
      { at: '2026-10-10T08:00:00.000Z', value: 2 },
      { at: '2026-10-01T08:00:00.000Z', value: 5 },
    ],
    threshold: { op: '<', value: 3 },
  },
};

const METRIC_VIEW = {
  readmissions: {
    id: M.readmissions,
    name: 'Readmissions within 30 days',
    unit: '%',
    synthetic: true,
    threshold: { op: '<', value: 10 },
    latest: { at: '2026-10-01T12:00:00.000Z', value: 12 },
    health: 'off-target',
  },
  satisfaction: {
    id: M.satisfaction,
    name: 'Family satisfaction',
    unit: 'out of 5',
    synthetic: false,
    health: 'unknown',
  },
  delays: {
    id: M.delays,
    name: 'Discharge delay',
    unit: 'hours',
    synthetic: true,
    threshold: { op: '<', value: 3 },
    latest: { at: '2026-10-10T08:00:00.000Z', value: 2 },
    health: 'on-target',
  },
} as const;

// --- The workspace -----------------------------------------------------------------------------

/** Applies one log entry's commands and returns the new state, or throws with the error. */
function must(state: WorkspaceState, journeyId: Id | null, commands: AnyCommand[]): WorkspaceState {
  const result = applyToWorkspace(state, journeyId, commands, fixedActor);
  if (!result.ok) {
    throw new Error(
      `Command ${result.index} failed: ${result.error.code}. ${result.error.message}`,
    );
  }
  return result.state;
}

function buildWorkspace(): WorkspaceState {
  let state = must(emptyWorkspace(), null, [
    {
      type: 'createService',
      service: {
        id: FRAILTY,
        name: 'Frailty pathway',
        audience: 'Older people and their families',
      },
    },
    {
      type: 'createService',
      service: { id: CARE, name: 'Community care', audience: 'People supported at home' },
    },
    // Created so that each service's `journeyIds` order differs from its journeys' id order.
    { type: 'createJourney', journey: { id: CHILD, serviceId: FRAILTY, name: 'Medicines review' } },
    {
      type: 'createJourney',
      journey: { id: MAIN, serviceId: FRAILTY, name: 'Hospital discharge' },
    },
    { type: 'createJourney', journey: { id: BLANK, serviceId: CARE, name: 'Blank journey' } },
    { type: 'createJourney', journey: { id: HOME, serviceId: CARE, name: 'Home visit' } },
  ]);

  state = must(state, CHILD, [
    { type: 'addStage', stage: { id: C.collect, name: 'Collect', intendedOutcome: '', order: 0 } },
    { type: 'addStage', stage: { id: C.check, name: 'Check', intendedOutcome: '', order: 1 } },
    { type: 'addStage', stage: { id: C.triage, name: 'Triage', intendedOutcome: '', order: 0 } },
    {
      type: 'addLane',
      lane: { id: C.pharmacist, kind: 'frontstage', name: 'Pharmacist', order: 0 },
    },
    { type: 'addLane', lane: { id: C.records, kind: 'support', name: 'Records', order: 0 } },
    {
      type: 'addElement',
      element: {
        id: C.prescriptions,
        stageId: C.collect,
        laneId: C.pharmacist,
        slot: 0,
        type: 'action',
        title: 'Collect prescriptions',
        freshness: fixedFreshness,
      },
    },
    {
      type: 'addElement',
      element: {
        id: C.interactions,
        stageId: C.check,
        laneId: C.pharmacist,
        slot: 0,
        type: 'decision',
        title: 'Check interactions',
        freshness: fixedFreshness,
      },
    },
    {
      type: 'addElement',
      element: {
        id: C.logCheck,
        stageId: C.check,
        laneId: C.records,
        slot: 0,
        type: 'system',
        title: 'Log the check',
        freshness: fixedFreshness,
      },
    },
  ]);

  state = must(state, HOME, [
    { type: 'addStage', stage: { id: H.visit, name: 'Visit', intendedOutcome: '', order: 0 } },
    { type: 'addLane', lane: { id: H.nurse, kind: 'frontstage', name: 'Nurse', order: 0 } },
    {
      type: 'addElement',
      element: {
        id: H.call,
        stageId: H.visit,
        laneId: H.nurse,
        slot: 0,
        type: 'action',
        title: 'Call the pharmacist',
        freshness: fixedFreshness,
        childJourneyId: CHILD,
      },
    },
  ]);

  state = must(state, MAIN, [
    ...smallJourneyCommands,
    ...detailedJourneyCommands,
    ...richJourneyCommands,
    // Earlier on the grid than the fixture's first element (the person lane comes first, slot 0),
    // with a later id, and verified long before `NOW` by a feed.
    {
      type: 'addElement',
      element: {
        id: PRE,
        stageId: arrive,
        laneId: patient,
        slot: 0,
        type: 'action',
        title: 'Pre-admission call',
        ownerRole: 'Discharge coordinator',
        freshness: {
          verifiedAt: '2026-07-01T00:00:00.000Z',
          verifiedBy: { kind: 'feed', source: 'Bed system' },
        },
        childJourneyId: CHILD,
      },
    },
    // Added last, with the lowest id of the links, outcomes and pages.
    { type: 'linkElements', link: { id: LINK_PRE, from: PRE, to: E.arriveOnWard, kind: 'flow' } },
    {
      type: 'addOutcome',
      outcome: {
        id: OUTCOME_ARRIVE,
        stageId: arrive,
        level: 'operations',
        statement: 'Every arrival has a bed ready.',
        metricIds: [],
      },
    },
    // Added before the checklist, so only sorting by id puts the checklist first.
    {
      type: 'addDetailPage',
      page: {
        id: PAGE_GUIDE,
        elementId: E.admissionCheck,
        kind: 'manual',
        title: 'Admission walkthrough',
        body: 'Walk the person through each step.',
        audienceRoles: ['Ward nurse'],
        refs: [{ label: 'Ward handbook', url: 'https://example.org/handbook' }],
        freshness: fixedFreshness,
      },
    },
    {
      type: 'addDetailPage',
      page: {
        id: PAGE_CHECKLIST,
        elementId: E.admissionCheck,
        kind: 'technical',
        title: 'Admission checklist',
        body: 'See the ward checklist.',
        audienceRoles: [],
        refs: [],
        freshness: fixedFreshness,
      },
    },
  ]);

  state = must(state, MAIN, [
    { type: 'addMetric', metric: METRICS.delays },
    { type: 'addMetric', metric: METRICS.readmissions },
    { type: 'addMetric', metric: METRICS.satisfaction },
    ...EVIDENCE.map((evidence): AnyCommand => ({ type: 'addEvidence', evidence })),
  ]);

  return deepFreeze(state);
}

const WORKSPACE = buildWorkspace();

/** The workspace after `removeMetric`: the outcomes still name the metric (docs/MODEL-CONTRACT.md 5). */
function withoutMetric(metricId: Id): WorkspaceState {
  return deepFreeze(must(WORKSPACE, MAIN, [{ type: 'removeMetric', metricId }]));
}

/** The workspace with a journey's state gone but still listed by its service. */
function withoutJourney(journeyId: Id): WorkspaceState {
  return deepFreeze({
    ...WORKSPACE,
    journeys: Object.fromEntries(
      Object.entries(WORKSPACE.journeys).filter(([id]) => id !== journeyId),
    ),
  });
}

/** The workspace plus a copy of MAIN, journey id aside, so its stage, lane and element ids appear twice. */
function withCopyOfMain(copyId: Id): WorkspaceState {
  const main = WORKSPACE.journeys[MAIN];
  const service = WORKSPACE.services[FRAILTY];
  if (main === undefined || service === undefined) {
    throw new Error('The test workspace is missing MAIN or its service.');
  }
  const copy: JourneyState = {
    draft: {
      ...main.draft,
      journey: { ...main.draft.journey, id: copyId, name: 'Discharge copy' },
    },
    records: main.records,
  };
  return deepFreeze({
    services: {
      ...WORKSPACE.services,
      [FRAILTY]: { ...service, journeyIds: [...service.journeyIds, copyId] },
    },
    journeys: { ...WORKSPACE.journeys, [copyId]: copy },
    versions: {},
  });
}

// --- Calling ------------------------------------------------------------------------------------

/** The context for a depth from 1 to 4, or a thrown error naming the failure. */
function ctx<D extends 1 | 2 | 3 | 4>(
  depth: D,
  rest: Omit<BlueprintContextInput, 'depth'> = { journeyId: MAIN },
  state: WorkspaceState = WORKSPACE,
): Extract<BlueprintContext, { depth: D }> {
  const result = blueprintContext(state, { depth, ...rest }, NOW);
  if (!result.ok) {
    throw new Error(`${result.error.code}: ${result.error.message}`);
  }
  if (result.context.depth !== depth) {
    throw new Error(`Expected depth ${depth}, got ${result.context.depth}.`);
  }
  return result.context as Extract<BlueprintContext, { depth: D }>;
}

/** The depth 0 context. */
function overview(input: Omit<BlueprintContextInput, 'depth'> = {}, state = WORKSPACE) {
  const result = blueprintContext(state, { depth: 0, ...input }, NOW);
  if (!result.ok || result.context.depth !== 0) {
    throw new Error('Expected the depth 0 context.');
  }
  return result.context;
}

/** The error of a call that must fail. */
function errorOf(input: BlueprintContextInput, state = WORKSPACE): CommandError {
  const result = blueprintContext(state, input, NOW);
  if (result.ok) {
    throw new Error('Expected the call to fail.');
  }
  return result.error;
}

const ids = (rows: { id: Id }[]): Id[] => rows.map((row) => row.id);

// --- What the workspace should look like -------------------------------------------------------

const JOURNEY_MAIN = {
  id: MAIN,
  serviceId: FRAILTY,
  name: 'Hospital discharge',
  touchpoints: [],
  cast: [],
};

const STAGES = [
  { id: arrive, name: 'Arrive', order: 0, intendedOutcome: 'Settled on the ward' },
  { id: assess, name: 'Assess', order: 1, intendedOutcome: 'Needs understood' },
  { id: goHome, name: 'Go home', order: 2, intendedOutcome: 'Home safely' },
];

const LANES = [
  { id: patient, name: 'Patient', kind: 'person', order: 0 },
  { id: ward, name: 'Ward staff', kind: 'frontstage', order: 1 },
  { id: agentLane, name: 'Agents', kind: 'agent', order: 2 },
];

/** Depth 1 elements, in grid order: stage, then lane, then slot. */
const EL1 = {
  pre: {
    id: PRE,
    title: 'Pre-admission call',
    type: 'action',
    stageId: arrive,
    laneId: patient,
    slot: 0,
  },
  arrive: {
    id: E.arriveOnWard,
    title: 'Arrive on the ward',
    type: 'touchpoint',
    stageId: arrive,
    laneId: patient,
    slot: 1,
  },
  check: {
    id: E.admissionCheck,
    title: 'Admission check',
    type: 'action',
    stageId: arrive,
    laneId: ward,
    slot: 0,
  },
  frailty: {
    id: E.assessFrailty,
    title: 'Ready to go home?',
    type: 'decision',
    stageId: assess,
    laneId: ward,
    slot: 0,
  },
  transport: {
    id: E.bookTransport,
    title: 'Book transport',
    type: 'handoff',
    stageId: assess,
    laneId: ward,
    slot: 1,
  },
  letter: {
    id: E.draftLetter,
    title: 'Draft the discharge letter',
    type: 'agentTask',
    stageId: assess,
    laneId: agentLane,
    slot: 0,
  },
  leave: {
    id: E.leaveWard,
    title: 'Leave the ward',
    type: 'touchpoint',
    stageId: goHome,
    laneId: patient,
    slot: 0,
  },
};

/** MAIN's links, in id order. */
const LINK = {
  pre: {
    id: LINK_PRE,
    kind: 'flow',
    from: PRE,
    to: E.arriveOnWard,
    fromTitle: 'Pre-admission call',
    toTitle: 'Arrive on the ward',
  },
  check: {
    id: L.checkToAssess,
    kind: 'flow',
    from: E.admissionCheck,
    to: E.assessFrailty,
    fromTitle: 'Admission check',
    toTitle: 'Ready to go home?',
  },
  transport: {
    id: L.transportToLeave,
    kind: 'handoff',
    from: E.bookTransport,
    to: E.leaveWard,
    fromTitle: 'Book transport',
    toTitle: 'Leave the ward',
  },
  letter: {
    id: L.letterToAssess,
    kind: 'escalation',
    from: E.draftLetter,
    to: E.assessFrailty,
    fromTitle: 'Draft the discharge letter',
    toTitle: 'Ready to go home?',
  },
};

const FRESH = { verifiedAt: FIXED_AT, verifiedBy: fixedActor, days: 3 };
const PRE_FRESH = {
  verifiedAt: '2026-07-01T00:00:00.000Z',
  verifiedBy: { kind: 'feed', source: 'Bed system' },
  days: 111,
};

/** What every element of MAIN has at depth 2 from M8: it is live and places no touchpoints. */
const LIVE = { status: 'live', touchpoints: [] } as const;

/**
 * Depth 2 elements: depth 1 plus owner, agent, freshness, child journey and detail count, and
 * from M8 the status and touchpoints.
 */
const EL2 = {
  pre: {
    ...EL1.pre,
    ownerRole: 'Discharge coordinator',
    freshness: PRE_FRESH,
    childJourneyId: CHILD,
    detailCount: 0,
    ...LIVE,
  },
  arrive: { ...EL1.arrive, ownerRole: 'Patient', freshness: FRESH, detailCount: 1, ...LIVE },
  check: {
    ...EL1.check,
    ownerRole: 'Ward nurse',
    freshness: FRESH,
    childJourneyId: CHILD,
    detailCount: 2,
    ...LIVE,
  },
  frailty: {
    ...EL1.frailty,
    ownerRole: 'Geriatrician',
    freshness: FRESH,
    detailCount: 2,
    ...LIVE,
  },
  transport: {
    ...EL1.transport,
    agent: fixtureTransportBinding,
    freshness: FRESH,
    detailCount: 0,
    ...LIVE,
  },
  letter: {
    ...EL1.letter,
    ownerRole: 'Consultant',
    agent: fixtureBinding,
    freshness: FRESH,
    detailCount: 0,
    ...LIVE,
  },
  leave: { ...EL1.leave, freshness: FRESH, detailCount: 0, ...LIVE },
};

/** Depth 3 elements: depth 2 plus the description, the evidence attached and the sources (none here). */
const EL3 = {
  pre: { ...EL2.pre, evidence: [], sources: [] },
  arrive: { ...EL2.arrive, evidence: [], sources: [] },
  check: {
    ...EL2.check,
    description: 'Check medicines, mobility and who is at home.',
    evidence: [EVIDENCE_VIEW.c],
    sources: [],
  },
  frailty: { ...EL2.frailty, evidence: [EVIDENCE_VIEW.a, EVIDENCE_VIEW.b], sources: [] },
  transport: { ...EL2.transport, evidence: [], sources: [] },
  letter: { ...EL2.letter, evidence: [], sources: [] },
  leave: { ...EL2.leave, evidence: [], sources: [] },
};

const OUTCOME = {
  arrive: {
    id: OUTCOME_ARRIVE,
    stageId: arrive,
    level: 'operations',
    statement: 'Every arrival has a bed ready.',
    metricIds: [],
  },
  assess: {
    id: fixtureOutcome.id,
    stageId: assess,
    level: 'person',
    statement: 'The person and their family know the plan.',
    metricIds: [M.delays],
  },
  goHome: {
    id: fixtureBusinessOutcome.id,
    stageId: goHome,
    level: 'business',
    statement: 'Fewer readmissions within 30 days.',
    metricIds: [M.readmissions, M.satisfaction],
  },
};

const PURPOSE = {
  identity: fixturePurpose.identity,
  intent: fixturePurpose.intent,
  operations: fixturePurpose.operations,
  hardLimits: [
    {
      id: fixtureHardLimits.carer.id,
      text: 'Nobody leaves without a named carer or a confirmed alternative.',
      appliesTo: [goHome, E.leaveWard],
    },
    {
      id: fixtureHardLimits.signOff.id,
      text: 'The agent drafts the letter; a clinician signs it.',
      appliesTo: [E.draftLetter],
    },
  ],
};

/** Detail pages, in id order: 49, 50, 51, 52, 53. */
const PAGE = {
  checklist: {
    id: PAGE_CHECKLIST,
    elementId: E.admissionCheck,
    kind: 'technical',
    title: 'Admission checklist',
    body: 'See the ward checklist.',
    audienceRoles: [],
    refs: [],
  },
  howTo: {
    id: fixturePages.howToAssess.id,
    elementId: E.assessFrailty,
    kind: 'manual',
    title: 'How to assess frailty',
    body: 'Use the clinical frailty scale.',
    audienceRoles: ['Geriatrician', 'Ward nurse'],
    refs: [{ label: 'Clinical frailty scale', url: 'https://example.org/cfs' }],
  },
  data: {
    id: fixturePages.frailtyData.id,
    elementId: E.assessFrailty,
    kind: 'technical',
    title: 'Where the score is stored',
    body: '',
    audienceRoles: [],
    refs: [{ label: 'Patient record', system: 'EPR' }],
  },
  guide: {
    id: PAGE_GUIDE,
    elementId: E.admissionCheck,
    kind: 'manual',
    title: 'Admission walkthrough',
    body: 'Walk the person through each step.',
    audienceRoles: ['Ward nurse'],
    refs: [{ label: 'Ward handbook', url: 'https://example.org/handbook' }],
  },
  note: {
    id: RICH_IDS.arrivalNote,
    elementId: E.arriveOnWard,
    kind: 'note',
    title: 'Welcome script',
    body: 'Greet the person by name and ask who is at home.',
    audienceRoles: ['Ward nurse'],
    refs: [{ label: 'Ward welcome leaflet' }],
  },
};

/** The child journey as an element sees it. */
const CHILD_BRIEF = { journeyId: CHILD, name: 'Medicines review', stageCount: 3, elementCount: 3 };

const ALL_ELEMENT_IDS = [
  PRE,
  E.arriveOnWard,
  E.admissionCheck,
  E.assessFrailty,
  E.bookTransport,
  E.draftLetter,
  E.leaveWard,
];
const ALL_LINK_IDS = [LINK_PRE, L.checkToAssess, L.transportToLeave, L.letterToAssess];
const ALL_OUTCOME_IDS = [OUTCOME_ARRIVE, fixtureOutcome.id, fixtureBusinessOutcome.id];

// --- journeyList -------------------------------------------------------------------------------

describe('journeyList', () => {
  it('lists services by name with their journeys, counts and pending suggestions', () => {
    expect(journeyList(WORKSPACE, { [MAIN]: 2, [CHILD]: 1 })).toStrictEqual({
      services: [
        {
          id: CARE,
          name: 'Community care',
          audience: 'People supported at home',
          journeys: [
            {
              id: BLANK,
              name: 'Blank journey',
              stageCount: 0,
              laneCount: 0,
              elementCount: 0,
              pendingSuggestions: 0,
            },
            {
              id: HOME,
              name: 'Home visit',
              stageCount: 1,
              laneCount: 1,
              elementCount: 1,
              pendingSuggestions: 0,
            },
          ],
        },
        {
          id: FRAILTY,
          name: 'Frailty pathway',
          audience: 'Older people and their families',
          journeys: [
            {
              id: CHILD,
              name: 'Medicines review',
              stageCount: 3,
              laneCount: 2,
              elementCount: 3,
              pendingSuggestions: 1,
              childOf: { journeyId: MAIN, elementId: PRE, elementTitle: 'Pre-admission call' },
            },
            {
              id: MAIN,
              name: 'Hospital discharge',
              stageCount: 3,
              laneCount: 3,
              elementCount: 7,
              pendingSuggestions: 2,
            },
          ],
        },
      ],
    });
  });

  it('reports no pending suggestions for a journey the counts do not mention, or without counts', () => {
    const pendingOf = (list: ReturnType<typeof journeyList>): Record<Id, number> =>
      Object.fromEntries(
        list.services.flatMap((service) =>
          service.journeys.map((journey) => [journey.id, journey.pendingSuggestions]),
        ),
      );
    expect(pendingOf(journeyList(WORKSPACE, { [HOME]: 4 }))).toStrictEqual({
      [BLANK]: 0,
      [HOME]: 4,
      [CHILD]: 0,
      [MAIN]: 0,
    });
    expect(pendingOf(journeyList(WORKSPACE))).toStrictEqual({
      [BLANK]: 0,
      [HOME]: 0,
      [CHILD]: 0,
      [MAIN]: 0,
    });
  });

  it('orders services by name, not id, and each service’s journeys as it lists them, not by id', () => {
    const { services } = journeyList(WORKSPACE);
    expect(services.map((service) => service.id)).toStrictEqual([CARE, FRAILTY]);
    expect(services[0]?.journeys.map((journey) => journey.id)).toStrictEqual([BLANK, HOME]);
    expect(services[1]?.journeys.map((journey) => journey.id)).toStrictEqual([CHILD, MAIN]);
    // By id the other way round, so the order is the service's own.
    expect(CARE > FRAILTY).toBe(true);
    expect(HOME < BLANK).toBe(true);
    expect(MAIN < CHILD).toBe(true);
  });

  it('puts services with the same name in id order', () => {
    const state = must(emptyWorkspace(), null, [
      { type: 'createService', service: { id: fixtureId(9), name: 'Same', audience: 'Later id' } },
      {
        type: 'createService',
        service: { id: fixtureId(8), name: 'Same', audience: 'Earlier id' },
      },
    ]);
    expect(journeyList(state).services.map((service) => service.audience)).toStrictEqual([
      'Earlier id',
      'Later id',
    ]);
  });

  it('names, as childOf, the first element that opens a journey: by journey id, then grid order', () => {
    const entry = journeyList(WORKSPACE)
      .services.flatMap((service) => service.journeys)
      .find((journey) => journey.id === CHILD);
    // HOME (listed under the first service) and MAIN both open it. MAIN has the lower id, and in
    // MAIN "Pre-admission call" comes before "Admission check" on the grid though its id is later.
    expect(PRE > E.admissionCheck).toBe(true);
    expect(entry?.childOf).toStrictEqual({
      journeyId: MAIN,
      elementId: PRE,
      elementTitle: 'Pre-admission call',
    });
  });

  it('gives childOf only to a journey that another journey opens', () => {
    const withChildOf = journeyList(WORKSPACE)
      .services.flatMap((service) => service.journeys)
      .filter((journey) => journey.childOf !== undefined)
      .map((journey) => journey.id);
    expect(withChildOf).toStrictEqual([CHILD]);
  });

  it('is empty for an empty workspace, and a service without journeys lists none', () => {
    expect(journeyList(emptyWorkspace())).toStrictEqual({ services: [] });
    const state = must(emptyWorkspace(), null, [
      { type: 'createService', service: { id: FRAILTY, name: 'Lonely', audience: '' } },
    ]);
    expect(journeyList(state)).toStrictEqual({
      services: [{ id: FRAILTY, name: 'Lonely', audience: '', journeys: [] }],
    });
  });

  it('skips a journey id its service lists but the workspace does not hold', () => {
    const { services } = journeyList(withoutJourney(CHILD));
    expect(services[1]?.journeys.map((journey) => journey.id)).toStrictEqual([MAIN]);
  });
});

// --- blueprintContext, depth 0 -----------------------------------------------------------------

describe('blueprintContext at depth 0', () => {
  it('lists every service with its journeys, their stages by order and their health', () => {
    expect(overview()).toStrictEqual({
      depth: 0,
      services: [
        {
          id: CARE,
          name: 'Community care',
          audience: 'People supported at home',
          journeys: [
            {
              id: BLANK,
              name: 'Blank journey',
              stageCount: 0,
              laneCount: 0,
              elementCount: 0,
              stages: [],
              health: 'unknown',
            },
            {
              id: HOME,
              name: 'Home visit',
              stageCount: 1,
              laneCount: 1,
              elementCount: 1,
              stages: [{ id: H.visit, name: 'Visit' }],
              health: 'unknown',
            },
          ],
        },
        {
          id: FRAILTY,
          name: 'Frailty pathway',
          audience: 'Older people and their families',
          journeys: [
            {
              id: CHILD,
              name: 'Medicines review',
              stageCount: 3,
              laneCount: 2,
              elementCount: 3,
              childOf: { journeyId: MAIN, elementId: PRE, elementTitle: 'Pre-admission call' },
              // Stage 105 was added last but sits first.
              stages: [
                { id: C.triage, name: 'Triage' },
                { id: C.collect, name: 'Collect' },
                { id: C.check, name: 'Check' },
              ],
              health: 'unknown',
            },
            {
              id: MAIN,
              name: 'Hospital discharge',
              stageCount: 3,
              laneCount: 3,
              elementCount: 7,
              stages: [
                { id: arrive, name: 'Arrive' },
                { id: assess, name: 'Assess' },
                { id: goHome, name: 'Go home' },
              ],
              health: 'off-target',
            },
          ],
        },
      ],
    });
  });

  it('judges a journey’s health by its metrics, leaving out the ones the records no longer hold', () => {
    const health = (state: WorkspaceState): string | undefined =>
      overview({}, state)
        .services.flatMap((service) => service.journeys)
        .find((journey) => journey.id === MAIN)?.health;
    expect(health(WORKSPACE)).toBe('off-target');
    // Without the off-target metric, the on-target one decides.
    expect(health(withoutMetric(M.readmissions))).toBe('on-target');
    expect(health(withoutMetric(M.delays))).toBe('off-target');
  });

  it('keeps only the focused service for a service focus', () => {
    const context = overview({ focus: { kind: 'service', id: FRAILTY } });
    expect(context.services.map((service) => service.id)).toStrictEqual([FRAILTY]);
    expect(context.services[0]?.journeys.map((journey) => journey.id)).toStrictEqual([CHILD, MAIN]);
  });

  it('ignores journeyId and every other kind of focus, even ones that name nothing', () => {
    const plain = overview();
    expect(overview({ journeyId: MISSING })).toStrictEqual(plain);
    expect(overview({ journeyId: MAIN, focus: { kind: 'journey', id: MISSING } })).toStrictEqual(
      plain,
    );
    expect(overview({ focus: { kind: 'stage', id: MISSING } })).toStrictEqual(plain);
    expect(overview({ focus: { kind: 'lane', id: assess } })).toStrictEqual(plain);
    expect(overview({ focus: { kind: 'element', id: MISSING } })).toStrictEqual(plain);
  });

  it('is empty for an empty workspace', () => {
    expect(overview({}, emptyWorkspace())).toStrictEqual({ depth: 0, services: [] });
  });

  it('skips a listed journey the workspace does not hold', () => {
    const services = overview({}, withoutJourney(MAIN)).services;
    expect(services[1]?.journeys.map((journey) => journey.id)).toStrictEqual([CHILD]);
  });
});

// --- blueprintContext, depth 1 -----------------------------------------------------------------

describe('blueprintContext at depth 1', () => {
  it('holds the journey, its stages, lanes, elements in grid order, and links by id', () => {
    expect(ctx(1)).toStrictEqual({
      depth: 1,
      version: 'draft',
      journey: JOURNEY_MAIN,
      stages: STAGES,
      lanes: LANES,
      elements: [EL1.pre, EL1.arrive, EL1.check, EL1.frailty, EL1.transport, EL1.letter, EL1.leave],
      links: [LINK.pre, LINK.check, LINK.transport, LINK.letter],
    });
  });

  it('is all empty lists for an empty journey, and has no focus when none was given', () => {
    expect(ctx(1, { journeyId: BLANK })).toStrictEqual({
      depth: 1,
      version: 'draft',
      journey: { id: BLANK, serviceId: CARE, name: 'Blank journey', touchpoints: [], cast: [] },
      stages: [],
      lanes: [],
      elements: [],
      links: [],
    });
  });

  it('lists stages and lanes by order, and elements by stage, lane then slot', () => {
    const context = ctx(1, { journeyId: CHILD });
    // Stage 105 and lane 106 were added last but have order 0.
    expect(ids(context.stages)).toStrictEqual([C.triage, C.collect, C.check]);
    expect(context.stages.map((stage) => stage.order)).toStrictEqual([0, 1, 2]);
    expect(ids(context.lanes)).toStrictEqual([C.records, C.pharmacist]);
    expect(context.lanes.map((lane) => lane.order)).toStrictEqual([0, 1]);
    // In "Check", the Records lane comes first though "Log the check" has the later id.
    expect(ids(context.elements)).toStrictEqual([C.prescriptions, C.logCheck, C.interactions]);
    expect(C.logCheck > C.interactions).toBe(true);
  });

  it('orders elements by grid position and links by id, not by when they were added', () => {
    const context = ctx(1);
    expect(ids(context.elements)).toStrictEqual(ALL_ELEMENT_IDS);
    expect(PRE > E.arriveOnWard).toBe(true);
    expect(ids(context.links)).toStrictEqual(ALL_LINK_IDS);
    // The link with the lowest id was added last.
    expect(LINK_PRE < L.checkToAssess).toBe(true);
  });

  it('echoes the focus as given, and narrows only the elements and what follows from them', () => {
    const context = ctx(1, { focus: { kind: 'element', id: E.assessFrailty } });
    expect(context).toStrictEqual({
      depth: 1,
      version: 'draft',
      focus: { kind: 'element', id: E.assessFrailty },
      journey: JOURNEY_MAIN,
      stages: STAGES,
      lanes: LANES,
      elements: [EL1.frailty],
      links: [LINK.check, LINK.letter],
    });
  });
});

// --- blueprintContext, depth 2 -----------------------------------------------------------------

describe('blueprintContext at depth 2', () => {
  it('adds owners, agents, freshness, child journeys, detail counts, outcomes and the purpose', () => {
    expect(ctx(2, { focus: { kind: 'stage', id: assess } })).toStrictEqual({
      depth: 2,
      version: 'draft',
      focus: { kind: 'stage', id: assess },
      journey: JOURNEY_MAIN,
      stages: STAGES,
      lanes: LANES,
      elements: [EL2.frailty, EL2.transport, EL2.letter],
      links: [LINK.check, LINK.transport, LINK.letter],
      outcomes: [OUTCOME.assess],
      purpose: PURPOSE,
    });
  });

  it('leaves out what an element or journey does not have, rather than making it empty', () => {
    expect(ctx(2, { journeyId: HOME })).toStrictEqual({
      depth: 2,
      version: 'draft',
      journey: { id: HOME, serviceId: CARE, name: 'Home visit', touchpoints: [], cast: [] },
      stages: [{ id: H.visit, name: 'Visit', order: 0, intendedOutcome: '' }],
      lanes: [{ id: H.nurse, name: 'Nurse', kind: 'frontstage', order: 0 }],
      elements: [
        {
          id: H.call,
          title: 'Call the pharmacist',
          type: 'action',
          stageId: H.visit,
          laneId: H.nurse,
          slot: 0,
          freshness: FRESH,
          childJourneyId: CHILD,
          detailCount: 0,
          // M8: no picture, feeling or plannedFor; always a status and a list of touchpoints.
          status: 'live',
          touchpoints: [],
        },
      ],
      links: [],
      outcomes: [],
    });
  });

  it('counts days since verification from `now`, rounding down', () => {
    const { elements } = ctx(2);
    const daysOf = (id: Id): number | undefined =>
      elements.find((element) => element.id === id)?.freshness.days;
    expect(daysOf(E.leaveWard)).toBe(3); // 3 days 6 hours
    expect(daysOf(PRE)).toBe(111); // 111 days 18 hours
  });

  it('keeps an agent binding whole, including an empty escalation', () => {
    const transport = ctx(2).elements.find((element) => element.id === E.bookTransport);
    expect(transport?.agent).toStrictEqual({
      agentName: 'Transport booker',
      authority: 'collaborative',
      escalatesTo: '',
      accountableRole: 'Discharge coordinator',
    });
  });

  it('lists the purpose’s hard limits as stored, with what each applies to', () => {
    expect(ctx(2).purpose).toStrictEqual(PURPOSE);
  });

  describe('focus', () => {
    const all = {
      elements: ALL_ELEMENT_IDS,
      links: ALL_LINK_IDS,
      outcomes: ALL_OUTCOME_IDS,
    };
    const cases: {
      name: string;
      focus: ContextFocus | undefined;
      elements: Id[];
      links: Id[];
      outcomes: Id[];
    }[] = [
      { name: 'no focus', focus: undefined, ...all },
      { name: 'a journey focus', focus: { kind: 'journey', id: MAIN }, ...all },
      {
        name: 'a stage focus',
        focus: { kind: 'stage', id: assess },
        elements: [E.assessFrailty, E.bookTransport, E.draftLetter],
        // Every link with at least one end among those: the one into "Ready to go home?", the
        // handoff out of "Book transport" and the escalation out of the agent task.
        links: [L.checkToAssess, L.transportToLeave, L.letterToAssess],
        outcomes: [fixtureOutcome.id],
      },
      {
        name: 'a lane focus on the ward staff',
        focus: { kind: 'lane', id: ward },
        elements: [E.admissionCheck, E.assessFrailty, E.bookTransport],
        links: [L.checkToAssess, L.transportToLeave, L.letterToAssess],
        // The stages that hold those elements: Arrive and Assess.
        outcomes: [OUTCOME_ARRIVE, fixtureOutcome.id],
      },
      {
        name: 'a lane focus on the patient',
        focus: { kind: 'lane', id: patient },
        elements: [PRE, E.arriveOnWard, E.leaveWard],
        links: [LINK_PRE, L.transportToLeave],
        outcomes: [OUTCOME_ARRIVE, fixtureBusinessOutcome.id],
      },
      {
        name: 'an element focus',
        focus: { kind: 'element', id: E.assessFrailty },
        elements: [E.assessFrailty],
        links: [L.checkToAssess, L.letterToAssess],
        outcomes: [fixtureOutcome.id],
      },
      {
        name: 'an element focus on the end of a link',
        focus: { kind: 'element', id: E.leaveWard },
        elements: [E.leaveWard],
        links: [L.transportToLeave],
        outcomes: [fixtureBusinessOutcome.id],
      },
    ];

    it.each(cases)('$name includes the right elements, links and outcomes', (testCase) => {
      const context = ctx(2, {
        journeyId: MAIN,
        ...(testCase.focus === undefined ? {} : { focus: testCase.focus }),
      });
      expect(ids(context.elements)).toStrictEqual(testCase.elements);
      expect(ids(context.links)).toStrictEqual(testCase.links);
      expect(ids(context.outcomes)).toStrictEqual(testCase.outcomes);
      // The frame stays whole.
      expect(ids(context.stages)).toStrictEqual([arrive, assess, goHome]);
      expect(ids(context.lanes)).toStrictEqual([patient, ward, agentLane]);
      expect(context.purpose).toStrictEqual(PURPOSE);
      expect(context.version).toBe('draft');
      if (testCase.focus === undefined) {
        expect('focus' in context).toBe(false);
      } else {
        expect(context.focus).toStrictEqual(testCase.focus);
      }
    });

    it.each(cases.filter((testCase) => testCase.focus !== undefined))(
      'finds the same thing for $name without a journeyId',
      (testCase) => {
        const { focus } = testCase;
        if (focus === undefined) throw new Error('unreachable');
        expect(ctx(2, { focus })).toStrictEqual(ctx(2, { journeyId: MAIN, focus }));
      },
    );
  });
});

// --- blueprintContext, depth 3 -----------------------------------------------------------------

describe('blueprintContext at depth 3', () => {
  it('adds descriptions, evidence and the metrics the outcomes name', () => {
    expect(ctx(3, { focus: { kind: 'element', id: E.assessFrailty } })).toStrictEqual({
      depth: 3,
      version: 'draft',
      focus: { kind: 'element', id: E.assessFrailty },
      journey: JOURNEY_MAIN,
      stages: STAGES,
      lanes: LANES,
      // Two pieces of evidence, A before B though B was added first. No description to show.
      elements: [EL3.frailty],
      links: [LINK.check, LINK.letter],
      outcomes: [OUTCOME.assess],
      purpose: PURPOSE,
      metrics: [METRIC_VIEW.delays],
    });
  });

  it('includes a description only where the element has one', () => {
    const { elements } = ctx(3);
    expect(elements.map((element) => [element.id, element.description])).toStrictEqual([
      [PRE, undefined],
      [E.arriveOnWard, undefined],
      [E.admissionCheck, 'Check medicines, mobility and who is at home.'],
      [E.assessFrailty, undefined],
      [E.bookTransport, undefined],
      [E.draftLetter, undefined],
      [E.leaveWard, undefined],
    ]);
    for (const element of elements) {
      expect('description' in element).toBe(element.id === E.admissionCheck);
    }
  });

  it('lists every metric of the included outcomes once, by id, with its health', () => {
    // The outcomes name the metrics in the order 82, 80, 81.
    expect(ctx(3).metrics).toStrictEqual([
      METRIC_VIEW.readmissions,
      METRIC_VIEW.satisfaction,
      METRIC_VIEW.delays,
    ]);
  });

  it('leaves out the threshold and latest of a metric that has none', () => {
    const satisfaction = ctx(3).metrics.find((metric) => metric.id === M.satisfaction);
    expect(satisfaction).toStrictEqual({
      id: M.satisfaction,
      name: 'Family satisfaction',
      unit: 'out of 5',
      synthetic: false,
      health: 'unknown',
    });
    expect('threshold' in (satisfaction ?? {})).toBe(false);
    expect('latest' in (satisfaction ?? {})).toBe(false);
  });

  it('names only the metrics of the outcomes the focus includes', () => {
    expect(ids(ctx(3, { focus: { kind: 'stage', id: goHome } }).metrics)).toStrictEqual([
      M.readmissions,
      M.satisfaction,
    ]);
    expect(ctx(3, { focus: { kind: 'stage', id: arrive } }).metrics).toStrictEqual([]);
  });

  it('lists the evidence attached to each element, by id', () => {
    const evidenceOf = (id: Id): Id[] | undefined =>
      ctx(3)
        .elements.find((element) => element.id === id)
        ?.evidence.map((item) => item.id);
    expect(evidenceOf(E.assessFrailty)).toStrictEqual([EVIDENCE_VIEW.a.id, EVIDENCE_VIEW.b.id]);
    expect(evidenceOf(E.admissionCheck)).toStrictEqual([EVIDENCE_VIEW.c.id]);
    expect(evidenceOf(E.leaveWard)).toStrictEqual([]);
  });
});

// --- blueprintContext, depth 3: sources (D38, CONTEXT-CONTRACT 2.4) ---------------------------

// The workspace with the four fixture sources on three steps (`sourcedJourneyCommands`): "Ready to
// go home?" has two, added in the opposite order to their ids, "Admission check" one and "Leave
// the ward" one, which was last checked on 1 May 2026, 172 days before `NOW`.
const SOURCED = deepFreeze(must(WORKSPACE, MAIN, [...sourcedJourneyCommands]));

/** What the context shows of each fixture source, written out from the fixture's values. */
const SOURCE_VIEW = {
  frailtyGuidance: {
    id: SOURCE_IDS.frailtyGuidance,
    label: 'Frailty register guidance',
    system: 'Intranet',
    freshness: FRESH,
    stale: false,
  },
  dischargePolicy: {
    id: SOURCE_IDS.dischargePolicy,
    label: 'Discharge policy',
    url: 'https://example.org/sharepoint/discharge-policy',
    system: 'SharePoint',
    freshness: FRESH,
    stale: false,
  },
  sharingAgreement: {
    id: SOURCE_IDS.sharingAgreement,
    label: 'Information-sharing agreement',
    url: 'Shared care record > Governance > Agreement v3',
    freshness: {
      verifiedAt: '2026-05-01T12:00:00.000Z',
      verifiedBy: { kind: 'assistant', client: 'claude-code' },
      days: 172,
    },
    stale: true,
  },
  medicinesSop: {
    id: SOURCE_IDS.medicinesSop,
    label: 'Medicines reconciliation procedure',
    freshness: FRESH,
    stale: false,
  },
} as const;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** The workspace where the one source on "Leave the ward" was last checked `ageMs` before `NOW`. */
function checkedAgo(ageMs: number): WorkspaceState {
  return deepFreeze(
    must(SOURCED, MAIN, [
      {
        type: 'updateSource',
        sourceId: SOURCE_IDS.sharingAgreement,
        patch: {
          freshness: {
            verifiedAt: new Date(Date.parse(NOW) - ageMs).toISOString(),
            verifiedBy: fixedActor,
          },
        },
      },
    ]),
  );
}

/** The source on "Leave the ward" as the context shows it. */
function leaveSource(state: WorkspaceState): { days: number; stale: boolean } {
  const element = ctx(3, { focus: { kind: 'element', id: E.leaveWard } }, state).elements[0];
  const source = element?.sources[0];
  if (source === undefined) throw new Error('Expected a source on "Leave the ward".');
  return { days: source.freshness.days, stale: source.stale };
}

describe('blueprintContext at depth 3: sources', () => {
  it('gives each element its sources, with their fields, freshness and stale flag', () => {
    expect(ctx(3, { focus: { kind: 'element', id: E.assessFrailty } }, SOURCED)).toStrictEqual({
      depth: 3,
      version: 'draft',
      focus: { kind: 'element', id: E.assessFrailty },
      journey: JOURNEY_MAIN,
      stages: STAGES,
      lanes: LANES,
      elements: [
        {
          ...EL3.frailty,
          sources: [SOURCE_VIEW.frailtyGuidance, SOURCE_VIEW.dischargePolicy],
        },
      ],
      links: [LINK.check, LINK.letter],
      outcomes: [OUTCOME.assess],
      purpose: PURPOSE,
      metrics: [METRIC_VIEW.delays],
    });
  });

  it('has `sources: []` on an element with none, whether or not other elements have them', () => {
    for (const state of [WORKSPACE, SOURCED]) {
      for (const element of ctx(3, { journeyId: MAIN }, state).elements) {
        expect(Object.hasOwn(element, 'sources'), element.title).toBe(true);
      }
    }
    const byTitle = (state: WorkspaceState, id: Id) =>
      ctx(3, { journeyId: MAIN }, state).elements.find((element) => element.id === id)?.sources;
    expect(byTitle(WORKSPACE, E.assessFrailty)).toStrictEqual([]);
    expect(byTitle(SOURCED, E.assessFrailty)).toHaveLength(2);
    expect(byTitle(SOURCED, E.bookTransport)).toStrictEqual([]);
    expect(byTitle(SOURCED, PRE)).toStrictEqual([]);
  });

  it('shows the source on each of the three steps that have one, and none anywhere else', () => {
    const all = ctx(3, { journeyId: MAIN }, SOURCED).elements.map((element) => [
      element.id,
      element.sources.map((source) => source.id),
    ]);
    expect(all).toStrictEqual([
      [PRE, []],
      [E.arriveOnWard, []],
      [E.admissionCheck, [SOURCE_IDS.medicinesSop]],
      [E.assessFrailty, [SOURCE_IDS.frailtyGuidance, SOURCE_IDS.dischargePolicy]],
      [E.bookTransport, []],
      [E.draftLetter, []],
      [E.leaveWard, [SOURCE_IDS.sharingAgreement]],
    ]);
  });

  it('keeps the order the sources are shown in, not the order of their ids', () => {
    // "Ready to go home?" got the guidance (id 171) first and the policy (id 170) second.
    expect(SOURCE_IDS.frailtyGuidance > SOURCE_IDS.dischargePolicy).toBe(true);
    const element = ctx(3, { focus: { kind: 'element', id: E.assessFrailty } }, SOURCED)
      .elements[0];
    expect(element?.sources.map((source) => source.label)).toStrictEqual([
      'Frailty register guidance',
      'Discharge policy',
    ]);
  });

  it('follows a reorder: a source added at the front is shown first', () => {
    const reordered = deepFreeze(
      must(SOURCED, MAIN, [
        {
          type: 'addSource',
          elementId: E.assessFrailty,
          index: 0,
          source: {
            id: fixtureId(180),
            label: 'Local escalation plan',
            freshness: fixedFreshness,
          },
        },
      ]),
    );
    const element = ctx(3, { focus: { kind: 'element', id: E.assessFrailty } }, reordered)
      .elements[0];
    expect(element?.sources.map((source) => source.label)).toStrictEqual([
      'Local escalation plan',
      'Frailty register guidance',
      'Discharge policy',
    ]);
  });

  it('leaves out the link and the system a source does not have, rather than making them empty', () => {
    const element = ctx(3, { focus: { kind: 'element', id: E.admissionCheck } }, SOURCED)
      .elements[0];
    const [bare] = element?.sources ?? [];
    expect(bare).toStrictEqual(SOURCE_VIEW.medicinesSop);
    expect(Object.hasOwn(bare ?? {}, 'url')).toBe(false);
    expect(Object.hasOwn(bare ?? {}, 'system')).toBe(false);
  });

  it('counts the days since a source was checked from `now`, rounding down, and shows who checked', () => {
    const leave = ctx(3, { focus: { kind: 'element', id: E.leaveWard } }, SOURCED).elements[0];
    // 1 May 2026, 12:00 to 20 October 2026, 18:00: 172 days and 6 hours.
    expect(leave?.sources[0]?.freshness).toStrictEqual({
      verifiedAt: '2026-05-01T12:00:00.000Z',
      verifiedBy: { kind: 'assistant', client: 'claude-code' },
      days: 172,
    });
    const frailty = ctx(3, { focus: { kind: 'element', id: E.assessFrailty } }, SOURCED)
      .elements[0];
    expect(frailty?.sources[0]?.freshness).toStrictEqual(FRESH); // 3 days 6 hours
  });

  describe('the stale flag', () => {
    it('is false at 90 days, as the lint rule and an element’s freshness count it', () => {
      expect(leaveSource(checkedAgo(90 * MS_PER_DAY))).toStrictEqual({ days: 90, stale: false });
    });

    it('is true at 91 days', () => {
      expect(leaveSource(checkedAgo(91 * MS_PER_DAY))).toStrictEqual({ days: 91, stale: true });
    });

    it('is false the day before, and for a source checked just now', () => {
      expect(leaveSource(checkedAgo(89 * MS_PER_DAY))).toStrictEqual({ days: 89, stale: false });
      expect(leaveSource(checkedAgo(0))).toStrictEqual({ days: 0, stale: false });
    });

    it('is the comparison `isStale` makes: more than 90 days of 24 hours, even before the 91st whole day', () => {
      // One millisecond past 90 days is still `days: 90`, which is stale to `isStale` and so to the
      // lint rule `source-stale`; exactly 90 days is not.
      expect(leaveSource(checkedAgo(90 * MS_PER_DAY + 1))).toStrictEqual({
        days: 90,
        stale: true,
      });
      expect(leaveSource(checkedAgo(90 * MS_PER_DAY))).toStrictEqual({ days: 90, stale: false });
    });

    it('flags only the sources that are old: the fixture’s 172 days, not its 3', () => {
      const flags = ctx(3, { journeyId: MAIN }, SOURCED).elements.flatMap((element) =>
        element.sources.map((source) => [source.label, source.stale]),
      );
      expect(flags).toStrictEqual([
        ['Medicines reconciliation procedure', false],
        ['Frailty register guidance', false],
        ['Discharge policy', false],
        ['Information-sharing agreement', true],
      ]);
    });

    it('is not true for a source checked after `now`, which counts as checked today', () => {
      expect(leaveSource(checkedAgo(-5 * MS_PER_DAY))).toStrictEqual({ days: 0, stale: false });
    });
  });

  it('narrows with the focus: only the included elements’ sources', () => {
    const sourcesIn = (focus: ContextFocus): Id[] =>
      ctx(3, { focus }, SOURCED).elements.flatMap((element) =>
        element.sources.map((source) => source.id),
      );
    expect(sourcesIn({ kind: 'stage', id: assess })).toStrictEqual([
      SOURCE_IDS.frailtyGuidance,
      SOURCE_IDS.dischargePolicy,
    ]);
    expect(sourcesIn({ kind: 'stage', id: goHome })).toStrictEqual([SOURCE_IDS.sharingAgreement]);
    expect(sourcesIn({ kind: 'lane', id: ward })).toStrictEqual([
      SOURCE_IDS.medicinesSop,
      SOURCE_IDS.frailtyGuidance,
      SOURCE_IDS.dischargePolicy,
    ]);
    expect(sourcesIn({ kind: 'element', id: E.bookTransport })).toStrictEqual([]);
  });

  it('is in depth 4 too, which holds everything depth 3 does', () => {
    const three = ctx(3, { journeyId: MAIN }, SOURCED);
    const four = ctx(4, { journeyId: MAIN }, SOURCED);
    expect(four.elements).toStrictEqual(three.elements);
    expect(four.elements.flatMap((element) => element.sources)).toHaveLength(4);
  });

  it('leaves depths 0 to 2 as they were: no sources in them, and nothing else changes', () => {
    expect(overview({}, SOURCED)).toStrictEqual(overview());
    for (const depth of [1, 2] as const) {
      for (const input of [
        { journeyId: MAIN },
        { focus: { kind: 'stage', id: assess } },
      ] as const) {
        const withSources = ctx(depth, input, SOURCED);
        expect(withSources).toStrictEqual(ctx(depth, input));
        for (const element of withSources.elements) {
          expect(Object.hasOwn(element, 'sources'), `depth ${depth}`).toBe(false);
        }
      }
    }
  });

  it('is plain JSON that shares nothing with the workspace', () => {
    const before = JSON.stringify(SOURCED);
    const context = ctx(3, { journeyId: MAIN }, SOURCED);
    expect(JSON.parse(JSON.stringify(context))).toStrictEqual(context);
    expectPlainJson(context);

    const source = context.elements.find((element) => element.id === E.leaveWard)?.sources[0];
    if (source === undefined) throw new Error('Expected a source.');
    source.label = 'Changed';
    source.freshness.verifiedBy = { kind: 'person', userId: fixtureId(7) };
    context.elements.find((element) => element.id === E.assessFrailty)?.sources.pop();
    expect(JSON.stringify(SOURCED)).toBe(before);
  });
});

// --- blueprintContext: pictures, feelings, status, touchpoints and the cast (M8) ---------------

// The workspace with the visual fixture's changes (`visualJourneyCommands`) on MAIN: a cast of
// three, four touchpoints (Home placed nowhere), two scene pictures and an image, three feelings,
// four statuses and touchpoints on three steps.
const VISUAL = deepFreeze(must(WORKSPACE, MAIN, [...visualJourneyCommands]));

/** The registry as the context shows it: whole touchpoints, by id. */
const TOUCHPOINT_VIEW = [
  fixtureTouchpoints.wardPhone,
  fixtureTouchpoints.letter,
  fixtureTouchpoints.home,
  fixtureTouchpoints.record,
];

/** The cast as the context shows it: id, name and role, by id, and no look. */
const CAST_VIEW = [
  { id: VISUAL_IDS.cast.grace, name: 'Grace', role: 'Older person' },
  { id: VISUAL_IDS.cast.femi, name: 'Femi', role: 'Ward nurse' },
  { id: VISUAL_IDS.cast.amara, name: 'Amara', role: 'Daughter and carer' },
];

/** What depth 2 adds to each visual step, from the fixture's values. */
const VISUAL_VIEW = {
  arrive: {
    picture: { kind: 'scene', description: 'Grace sits on her bed while a nurse greets her.' },
    feeling: fixtureFeelings.welcomed,
    status: 'live',
    touchpoints: ['Ward phone'],
  },
  check: { feeling: fixtureFeelings.unsure, status: 'built', touchpoints: [] },
  frailty: {
    picture: { kind: 'scene', description: 'A nurse reviews the frailty score at a desk.' },
    status: 'proposed',
    touchpoints: [],
  },
  transport: { status: 'atRisk', touchpoints: ['Shared care record'] },
  leave: {
    picture: { kind: 'image', description: 'A car waits outside the ward entrance.' },
    feeling: fixtureFeelings.anxious,
    status: 'planned',
    plannedFor: 'Q1 2027',
    touchpoints: ['Discharge letter', 'Ward phone'],
  },
} as const;

describe('blueprintContext: pictures, feelings, status, touchpoints and the cast (M8)', () => {
  it('gives the journey its touchpoints whole and its cast by name and role, from depth 1', () => {
    for (const depth of [1, 2, 3, 4] as const) {
      expect(ctx(depth, { journeyId: MAIN }, VISUAL).journey).toStrictEqual({
        id: MAIN,
        serviceId: FRAILTY,
        name: 'Hospital discharge',
        touchpoints: TOUCHPOINT_VIEW,
        cast: CAST_VIEW,
      });
    }
    // The registry and the cast are the journey's, whatever the focus narrows.
    expect(ctx(1, { focus: { kind: 'element', id: E.draftLetter } }, VISUAL).journey).toStrictEqual(
      ctx(1, { journeyId: MAIN }, VISUAL).journey,
    );
  });

  it('gives each element its picture, feeling, status, plannedFor and touchpoints at depth 2', () => {
    const elements = ctx(2, { journeyId: MAIN }, VISUAL).elements;
    expect(elements).toStrictEqual([
      EL2.pre,
      { ...EL2.arrive, ...VISUAL_VIEW.arrive },
      { ...EL2.check, ...VISUAL_VIEW.check },
      { ...EL2.frailty, ...VISUAL_VIEW.frailty },
      { ...EL2.transport, ...VISUAL_VIEW.transport },
      EL2.letter,
      { ...EL2.leave, ...VISUAL_VIEW.leave },
    ]);
  });

  it('keeps them at depths 3 and 4', () => {
    const three = ctx(3, { focus: { kind: 'element', id: E.leaveWard } }, VISUAL).elements;
    expect(three).toStrictEqual([{ ...EL3.leave, ...VISUAL_VIEW.leave }]);
    expect(ctx(4, { journeyId: MAIN }, VISUAL).elements).toStrictEqual(
      ctx(3, { journeyId: MAIN }, VISUAL).elements,
    );
  });

  it('shows a picture by its kind and description only: no recipe, no image id', () => {
    for (const element of ctx(2, { journeyId: MAIN }, VISUAL).elements) {
      if (element.picture !== undefined) {
        expect(Object.keys(element.picture).toSorted()).toStrictEqual(['description', 'kind']);
      }
    }
    expect(fixturePictures.leaving.kind).toBe('image');
  });

  it('says live for a step without a status, and gives `touchpoints: []` to one without any', () => {
    for (const element of ctx(2, { journeyId: MAIN }).elements) {
      expect(element.status).toBe('live');
      expect(element.touchpoints).toStrictEqual([]);
      for (const key of ['picture', 'feeling', 'plannedFor']) {
        expect(Object.hasOwn(element, key), `${element.title} ${key}`).toBe(false);
      }
    }
  });

  it('names the touchpoints in the order the step places them, not by name or id', () => {
    const leave = ctx(2, { focus: { kind: 'element', id: E.leaveWard } }, VISUAL).elements[0];
    // The letter (id 196) is placed before the phone (id 195).
    expect(leave?.touchpoints).toStrictEqual(['Discharge letter', 'Ward phone']);
  });

  it('follows a renamed touchpoint, and skips one the registry no longer has', () => {
    const renamed = deepFreeze(
      must(VISUAL, MAIN, [
        {
          type: 'updateTouchpoint',
          touchpointId: VISUAL_IDS.touchpoints.wardPhone,
          patch: { name: 'Ward line' },
        },
      ]),
    );
    const leave = (state: WorkspaceState) =>
      ctx(2, { focus: { kind: 'element', id: E.leaveWard } }, state).elements[0]?.touchpoints;
    expect(leave(renamed)).toStrictEqual(['Discharge letter', 'Ward line']);

    // A snapshot whose step names a touchpoint the registry lacks breaks an invariant, but the
    // context reads it all the same, as it skips other stale references.
    const main = VISUAL.journeys[MAIN];
    if (main === undefined) throw new Error('Expected MAIN.');
    const rest = Object.fromEntries(
      Object.entries(main.draft.touchpoints ?? {}).filter(
        ([id]) => id !== VISUAL_IDS.touchpoints.letter,
      ),
    );
    const stale = deepFreeze({
      ...VISUAL,
      journeys: {
        ...VISUAL.journeys,
        [MAIN]: { ...main, draft: { ...main.draft, touchpoints: rest } },
      },
    });
    expect(leave(stale)).toStrictEqual(['Ward phone']);
  });

  it('gives a journey without touchpoints or a cast empty lists, and leaves depth 0 as it was', () => {
    expect(ctx(1, { journeyId: CHILD }, VISUAL).journey).toStrictEqual({
      id: CHILD,
      serviceId: FRAILTY,
      name: 'Medicines review',
      touchpoints: [],
      cast: [],
    });
    expect(overview({}, VISUAL)).toStrictEqual(overview());
  });

  it('is plain JSON that shares nothing with the workspace', () => {
    const before = JSON.stringify(VISUAL);
    const context = ctx(3, { journeyId: MAIN }, VISUAL);
    expect(JSON.parse(JSON.stringify(context))).toStrictEqual(context);
    expectPlainJson(context);
    const [touchpoint] = context.journey.touchpoints;
    if (touchpoint === undefined) throw new Error('Expected a touchpoint.');
    touchpoint.name = 'Changed';
    context.elements.find((element) => element.id === E.leaveWard)?.touchpoints.pop();
    const feeling = context.elements.find((element) => element.id === E.leaveWard)?.feeling;
    if (feeling === undefined) throw new Error('Expected a feeling.');
    feeling.word = 'Changed';
    expect(JSON.stringify(VISUAL)).toBe(before);
    expect(fixtureCast.grace.look).toStrictEqual({
      skin: 'tone-4',
      hair: 'grey bun',
      glasses: true,
      build: 'slight',
    });
  });
});

// --- blueprintContext, depth 4 -----------------------------------------------------------------

describe('blueprintContext at depth 4', () => {
  it('adds detail pages and the child journeys the included elements open', () => {
    expect(ctx(4, { focus: { kind: 'element', id: E.admissionCheck } })).toStrictEqual({
      depth: 4,
      version: 'draft',
      focus: { kind: 'element', id: E.admissionCheck },
      journey: JOURNEY_MAIN,
      stages: STAGES,
      lanes: LANES,
      elements: [EL3.check],
      links: [LINK.check],
      outcomes: [OUTCOME.arrive],
      purpose: PURPOSE,
      metrics: [],
      detailPages: [PAGE.checklist, PAGE.guide],
      childJourneys: [{ elementId: E.admissionCheck, ...CHILD_BRIEF }],
    });
  });

  it('lists the pages of the included elements by id, and the child journeys in grid order', () => {
    const context = ctx(4);
    expect(context.detailPages).toStrictEqual([
      PAGE.checklist,
      PAGE.howTo,
      PAGE.data,
      PAGE.note,
      PAGE.guide,
    ]);
    // "Pre-admission call" comes first on the grid, though its id is the later one.
    expect(context.childJourneys).toStrictEqual([
      { elementId: PRE, ...CHILD_BRIEF },
      { elementId: E.admissionCheck, ...CHILD_BRIEF },
    ]);
  });

  it('has none of either for an element without them', () => {
    const context = ctx(4, { focus: { kind: 'element', id: E.leaveWard } });
    expect(context.detailPages).toStrictEqual([]);
    expect(context.childJourneys).toStrictEqual([]);
  });

  it('takes the pages and child journeys of the included elements only', () => {
    const context = ctx(4, { focus: { kind: 'lane', id: patient } });
    expect(ids(context.detailPages)).toStrictEqual([RICH_IDS.arrivalNote]);
    expect(context.childJourneys.map((child) => child.elementId)).toStrictEqual([PRE]);
  });

  it('describes a child journey by its name and counts', () => {
    expect(ctx(4, { journeyId: HOME }).childJourneys).toStrictEqual([
      { elementId: H.call, ...CHILD_BRIEF },
    ]);
  });
});

// --- Depths are cumulative ---------------------------------------------------------------------

describe('depths build on each other', () => {
  const inputs: Omit<BlueprintContextInput, 'depth'>[] = [
    { journeyId: MAIN },
    { focus: { kind: 'stage', id: assess } },
    { focus: { kind: 'lane', id: ward } },
    { focus: { kind: 'element', id: E.admissionCheck } },
    { journeyId: HOME },
  ];

  it.each(inputs)('depth 2, 3 and 4 hold everything the depth before has (%j)', (input) => {
    const contexts = [ctx(1, input), ctx(2, input), ctx(3, input), ctx(4, input)];
    for (const [index, lower] of contexts.entries()) {
      const upper = contexts[index + 1];
      if (upper !== undefined) {
        expect(upper).toMatchObject({ ...lower, depth: upper.depth });
      }
    }
  });
});

// --- The journey, from the journeyId and the focus ---------------------------------------------

describe('which journey a context describes', () => {
  it.each([
    { name: 'a journey focus', focus: { kind: 'journey', id: CHILD }, journey: CHILD },
    { name: 'a stage focus', focus: { kind: 'stage', id: C.check }, journey: CHILD },
    { name: 'a lane focus', focus: { kind: 'lane', id: H.nurse }, journey: HOME },
    { name: 'an element focus', focus: { kind: 'element', id: E.leaveWard }, journey: MAIN },
    {
      name: 'a journey focus on an empty journey',
      focus: { kind: 'journey', id: BLANK },
      journey: BLANK,
    },
  ] satisfies { name: string; focus: ContextFocus; journey: Id }[])(
    'is the one a $name implies, with no journeyId',
    ({ focus, journey }) => {
      for (const depth of [1, 2, 3, 4] as const) {
        expect(ctx(depth, { focus }).journey.id).toBe(journey);
      }
    },
  );

  it('accepts a journeyId that matches the focus’s journey', () => {
    const focus: ContextFocus = { kind: 'stage', id: C.check };
    expect(ctx(2, { journeyId: CHILD, focus }).journey.id).toBe(CHILD);
    expect(ctx(2, { journeyId: CHILD, focus: { kind: 'journey', id: CHILD } }).journey.id).toBe(
      CHILD,
    );
  });

  it('uses the journeyId’s own journey when the focused id is in several journeys', () => {
    const copyId = fixtureId(6);
    const state = withCopyOfMain(copyId);
    const focus: ContextFocus = { kind: 'stage', id: assess };
    expect(ctx(1, { journeyId: copyId, focus }, state).journey.id).toBe(copyId);
    expect(ctx(1, { journeyId: MAIN, focus }, state).journey.id).toBe(MAIN);
    // Without a journeyId, the first by journey id.
    expect(ctx(1, { focus }, state).journey.id).toBe(MAIN);
  });
});

// --- Errors ------------------------------------------------------------------------------------

describe('errors', () => {
  const notFound = (kind: string): CommandError => ({
    code: 'NOT_FOUND',
    message: `There is no ${kind} with the id ${MISSING}. Check the id and send the command again.`,
  });

  describe.each([1, 2, 3, 4] as const)('at depth %i', (depth) => {
    it('says a journeyId that names no journey is NOT_FOUND', () => {
      expect(errorOf({ depth, journeyId: MISSING })).toStrictEqual(notFound('journey'));
    });

    it.each(['journey', 'stage', 'lane', 'element'] as const)(
      'says a %s focus that names nothing is NOT_FOUND',
      (kind) => {
        expect(errorOf({ depth, focus: { kind, id: MISSING } })).toStrictEqual(notFound(kind));
        expect(errorOf({ depth, journeyId: MAIN, focus: { kind, id: MISSING } })).toStrictEqual(
          notFound(kind),
        );
      },
    );

    it('asks which journey when there is neither a journeyId nor a focus', () => {
      const error: CommandError = {
        code: 'INVALID_COMMAND',
        message:
          'Say which journey: give journeyId, or a focus on a journey, stage, lane or element.',
      };
      expect(errorOf({ depth })).toStrictEqual(error);
      // A service focus names no journey either.
      expect(errorOf({ depth, focus: { kind: 'service', id: FRAILTY } })).toStrictEqual(error);
    });

    it('refuses a service focus, even with a journeyId', () => {
      expect(
        errorOf({ depth, journeyId: MAIN, focus: { kind: 'service', id: FRAILTY } }),
      ).toStrictEqual({
        code: 'INVALID_COMMAND',
        message:
          'A focus on a service only works at depth 0. At depths 1 to 4, focus on a journey, stage, lane or element, or leave the focus out.',
      });
    });

    it('refuses a journeyId and a focus that name different journeys, naming both', () => {
      const mismatch = (what: string): CommandError => ({
        code: 'INVALID_COMMAND',
        message:
          `The journeyId names the journey "Home visit", but ${what}. ` +
          `Use journeyId ${MAIN}, or leave journeyId out.`,
      });
      expect(
        errorOf({ depth, journeyId: HOME, focus: { kind: 'journey', id: MAIN } }),
      ).toStrictEqual(mismatch('the focus is the journey "Hospital discharge"'));
      expect(
        errorOf({ depth, journeyId: HOME, focus: { kind: 'stage', id: assess } }),
      ).toStrictEqual(
        mismatch('the focus (the stage "Assess") is in the journey "Hospital discharge"'),
      );
      expect(errorOf({ depth, journeyId: HOME, focus: { kind: 'lane', id: ward } })).toStrictEqual(
        mismatch('the focus (the lane "Ward staff") is in the journey "Hospital discharge"'),
      );
      expect(
        errorOf({ depth, journeyId: HOME, focus: { kind: 'element', id: E.assessFrailty } }),
      ).toStrictEqual(
        mismatch(
          'the focus (the element "Ready to go home?") is in the journey "Hospital discharge"',
        ),
      );
    });
  });

  it('says a service focus that names nothing is NOT_FOUND at depth 0', () => {
    expect(errorOf({ depth: 0, focus: { kind: 'service', id: MISSING } })).toStrictEqual(
      notFound('service'),
    );
  });

  it('says an element that names nothing is NOT_FOUND', () => {
    expect(elementDetail(WORKSPACE, MISSING)).toStrictEqual({
      ok: false,
      error: notFound('element'),
    });
    expect(elementDetail(emptyWorkspace(), E.assessFrailty)).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: `There is no element with the id ${E.assessFrailty}. Check the id and send the command again.`,
      },
    });
  });

  it('returns the error in the failed shape, with nothing else', () => {
    expect(blueprintContext(WORKSPACE, { depth: 1, journeyId: MISSING }, NOW)).toStrictEqual({
      ok: false,
      error: notFound('journey'),
    });
  });

  it('does not find an id that only exists as an object property', () => {
    for (const id of ['constructor', '__proto__', 'toString']) {
      expect(errorOf({ depth: 1, journeyId: id }).code).toBe('NOT_FOUND');
      expect(errorOf({ depth: 1, focus: { kind: 'stage', id } }).code).toBe('NOT_FOUND');
      expect(errorOf({ depth: 0, focus: { kind: 'service', id } }).code).toBe('NOT_FOUND');
      expect(elementDetail(WORKSPACE, id).ok).toBe(false);
    }
  });
});

// --- Stale references --------------------------------------------------------------------------

describe('stale references are skipped, never errors', () => {
  it('skips a metric an outcome names that the records no longer hold', () => {
    const state = withoutMetric(M.delays);
    const context = ctx(3, { journeyId: MAIN }, state);
    // The outcome still names it; the metrics list has what the records hold.
    expect(
      context.outcomes.find((outcome) => outcome.id === fixtureOutcome.id)?.metricIds,
    ).toStrictEqual([M.delays]);
    expect(ids(context.metrics)).toStrictEqual([M.readmissions, M.satisfaction]);
    expect(ctx(3, { focus: { kind: 'stage', id: assess } }, state).metrics).toStrictEqual([]);
  });

  it('skips evidence attached to something that is gone', () => {
    // The workspace holds a piece of evidence attached to an id no element has.
    expect(Object.values(WORKSPACE.journeys[MAIN]?.records.evidence ?? {})).toHaveLength(4);
    const listed = ctx(3).elements.flatMap((element) => element.evidence.map((item) => item.id));
    expect(listed).toStrictEqual([EVIDENCE_VIEW.c.id, EVIDENCE_VIEW.a.id, EVIDENCE_VIEW.b.id]);
  });

  it('skips a child journey that does not exist', () => {
    const state = withoutJourney(CHILD);
    const context = ctx(4, { journeyId: MAIN }, state);
    expect(context.childJourneys).toStrictEqual([]);
    // The element still says which journey it opens.
    expect(
      context.elements.find((element) => element.id === E.admissionCheck)?.childJourneyId,
    ).toBe(CHILD);
    const detail = elementDetail(state, E.admissionCheck);
    expect(detail.ok && 'childJourney' in detail.detail).toBe(false);
    expect(detail.ok && detail.detail.detailPages).toHaveLength(2);
  });

  it('skips a journey’s parent when the journey holding the opening element is gone', () => {
    const entry = journeyList(withoutJourney(MAIN))
      .services.flatMap((service) => service.journeys)
      .find((journey) => journey.id === CHILD);
    // HOME is the only journey left that opens it.
    expect(entry?.childOf).toStrictEqual({
      journeyId: HOME,
      elementId: H.call,
      elementTitle: 'Call the pharmacist',
    });
  });

  it('skips a link whose end is not an element of the journey', () => {
    const main = WORKSPACE.journeys[MAIN];
    if (main === undefined) throw new Error('missing MAIN');
    const elements = Object.fromEntries(
      Object.entries(main.draft.elements).filter(([id]) => id !== E.leaveWard),
    );
    const state = deepFreeze({
      ...WORKSPACE,
      journeys: { ...WORKSPACE.journeys, [MAIN]: { ...main, draft: { ...main.draft, elements } } },
    });
    const context = ctx(1, { journeyId: MAIN }, state);
    expect(ids(context.links)).toStrictEqual([LINK_PRE, L.checkToAssess, L.letterToAssess]);
  });
});

// --- Plain JSON --------------------------------------------------------------------------------

/** Every value in a result must be JSON: no undefined, functions, Maps, Sets or class instances. */
function expectPlainJson(value: unknown, path = 'result'): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') {
    expect(Number.isFinite(value), `${path} is a finite number`).toBe(true);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item: unknown, index) => {
      expectPlainJson(item, `${path}[${index}]`);
    });
    return;
  }
  expect(typeof value, `${path} is an object`).toBe('object');
  expect(Object.getPrototypeOf(value), `${path} is a plain object`).toBe(Object.prototype);
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    expect(item, `${path}.${key} is not undefined`).not.toBeUndefined();
    expectPlainJson(item, `${path}.${key}`);
  }
}

const FOCI: (ContextFocus | undefined)[] = [
  undefined,
  { kind: 'journey', id: MAIN },
  ...[arrive, assess, goHome].map((id): ContextFocus => ({ kind: 'stage', id })),
  ...[patient, ward, agentLane].map((id): ContextFocus => ({ kind: 'lane', id })),
  ...ALL_ELEMENT_IDS.map((id): ContextFocus => ({ kind: 'element', id })),
];

describe('results are plain JSON', () => {
  const states: [string, WorkspaceState][] = [
    ['the workspace', WORKSPACE],
    ['one without a metric', withoutMetric(M.delays)],
    ['one without the child journey', withoutJourney(CHILD)],
  ];

  it.each(states)('journeyList, in %s, survives a round trip through JSON', (_name, state) => {
    const list = journeyList(state, { [MAIN]: 1 });
    expect(JSON.parse(JSON.stringify(list))).toStrictEqual(list);
    expectPlainJson(list);
  });

  it.each(states)('depth 0, in %s, survives a round trip through JSON', (_name, state) => {
    const context = overview({}, state);
    expect(JSON.parse(JSON.stringify(context))).toStrictEqual(context);
    expectPlainJson(context);
  });

  it.each(states)('depths 1 to 4, in %s, survive a round trip through JSON', (_name, state) => {
    for (const depth of [1, 2, 3, 4] as const) {
      for (const focus of FOCI) {
        const context = ctx(
          depth,
          { journeyId: MAIN, ...(focus === undefined ? {} : { focus }) },
          state,
        );
        expect(JSON.parse(JSON.stringify(context))).toStrictEqual(context);
        expectPlainJson(context);
      }
    }
    for (const journeyId of [HOME, CHILD, BLANK].filter((id) =>
      Object.hasOwn(state.journeys, id),
    )) {
      for (const depth of [1, 2, 3, 4] as const) {
        const context = ctx(depth, { journeyId }, state);
        expect(JSON.parse(JSON.stringify(context))).toStrictEqual(context);
        expectPlainJson(context);
      }
    }
  });

  it.each(states)('elementDetail, in %s, survives a round trip through JSON', (_name, state) => {
    for (const id of [...ALL_ELEMENT_IDS, H.call, C.logCheck]) {
      const result = elementDetail(state, id);
      expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);
      expectPlainJson(result);
    }
  });

  it('leaves optional fields out when absent, never undefined', () => {
    const element = ctx(3, { focus: { kind: 'element', id: E.leaveWard } }).elements[0];
    expect(element).toBeDefined();
    for (const key of ['ownerRole', 'agent', 'childJourneyId', 'description']) {
      expect(Object.hasOwn(element ?? {}, key), key).toBe(false);
    }
    const detail = elementDetail(WORKSPACE, E.leaveWard);
    expect(detail.ok && Object.hasOwn(detail.detail, 'childJourney')).toBe(false);
  });
});

// --- Inputs are never changed or shared --------------------------------------------------------

describe('purity', () => {
  it('never changes a deep-frozen workspace', () => {
    // WORKSPACE is deep-frozen, so a write would throw; the JSON comparison also catches a change
    // made through anything that is not frozen.
    expect(Object.isFrozen(WORKSPACE)).toBe(true);
    expect(Object.isFrozen(WORKSPACE.journeys[MAIN]?.draft.elements)).toBe(true);
    const before = JSON.stringify(WORKSPACE);
    const pending = deepFreeze({ [MAIN]: 3 });
    const focus = deepFreeze<ContextFocus>({ kind: 'stage', id: assess });
    const input = deepFreeze<BlueprintContextInput>({ depth: 4, journeyId: MAIN, focus });

    journeyList(WORKSPACE, pending);
    overview();
    overview({ focus: { kind: 'service', id: FRAILTY } });
    blueprintContext(WORKSPACE, input, NOW);
    for (const depth of [1, 2, 3, 4] as const) {
      for (const f of FOCI) {
        ctx(depth, { journeyId: MAIN, ...(f === undefined ? {} : { focus: f }) });
      }
    }
    for (const id of ALL_ELEMENT_IDS) {
      elementDetail(WORKSPACE, id);
    }
    expect(JSON.stringify(WORKSPACE)).toBe(before);
  });

  it('gives the same answer every time', () => {
    expect(ctx(4)).toStrictEqual(ctx(4));
    expect(journeyList(WORKSPACE, { [MAIN]: 1 })).toStrictEqual(
      journeyList(WORKSPACE, { [MAIN]: 1 }),
    );
  });

  it('shares nothing with the workspace, so changing a result changes nothing there', () => {
    const before = JSON.stringify(WORKSPACE);
    const context = ctx(4);
    const element = context.elements.find((candidate) => candidate.id === E.admissionCheck);
    if (element === undefined) throw new Error('missing element');
    element.title = 'Changed';
    element.freshness.verifiedBy = { kind: 'person', userId: fixtureId(7) };
    element.evidence.length = 0;
    context.outcomes[0]?.metricIds.push(MISSING);
    context.purpose?.hardLimits[0]?.appliesTo.push(MISSING);
    context.detailPages[0]?.audienceRoles.push('Changed');
    context.metrics.length = 0;

    const detail = elementDetail(WORKSPACE, E.assessFrailty);
    if (detail.ok) {
      detail.detail.detailPages[0]?.refs.push({ label: 'Changed' });
      detail.detail.element.title = 'Changed';
    }
    const list = journeyList(WORKSPACE);
    list.services[0]?.journeys.pop();
    expect(JSON.stringify(WORKSPACE)).toBe(before);
  });
});

// --- elementDetail -----------------------------------------------------------------------------

describe('elementDetail', () => {
  it('gives an element’s detail pages and the journey it opens', () => {
    expect(elementDetail(WORKSPACE, E.admissionCheck)).toStrictEqual({
      ok: true,
      detail: {
        journeyId: MAIN,
        element: {
          id: E.admissionCheck,
          title: 'Admission check',
          type: 'action',
          stageId: arrive,
          laneId: ward,
        },
        detailPages: [PAGE.checklist, PAGE.guide],
        childJourney: {
          id: CHILD,
          name: 'Medicines review',
          // In order: stage 105 is first though it was added last.
          stages: [
            { id: C.triage, name: 'Triage' },
            { id: C.collect, name: 'Collect' },
            { id: C.check, name: 'Check' },
          ],
          elementCount: 3,
        },
      },
    });
  });

  it('gives the pages of an element without a child journey, by id', () => {
    expect(elementDetail(WORKSPACE, E.assessFrailty)).toStrictEqual({
      ok: true,
      detail: {
        journeyId: MAIN,
        element: {
          id: E.assessFrailty,
          title: 'Ready to go home?',
          type: 'decision',
          stageId: assess,
          laneId: ward,
        },
        detailPages: [PAGE.howTo, PAGE.data],
      },
    });
  });

  it('gives an element with neither pages nor a child journey just the element', () => {
    expect(elementDetail(WORKSPACE, E.leaveWard)).toStrictEqual({
      ok: true,
      detail: {
        journeyId: MAIN,
        element: {
          id: E.leaveWard,
          title: 'Leave the ward',
          type: 'touchpoint',
          stageId: goHome,
          laneId: patient,
        },
        detailPages: [],
      },
    });
  });

  it('finds an element in whichever journey holds it', () => {
    const inHome = elementDetail(WORKSPACE, H.call);
    expect(inHome.ok && inHome.detail.journeyId).toBe(HOME);
    expect(inHome.ok && inHome.detail.childJourney?.id).toBe(CHILD);
    const inChild = elementDetail(WORKSPACE, C.logCheck);
    expect(inChild.ok && inChild.detail.journeyId).toBe(CHILD);
    expect(inChild.ok && inChild.detail.element.type).toBe('system');
  });

  it('says an unknown element is NOT_FOUND', () => {
    expect(elementDetail(WORKSPACE, MISSING)).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: `There is no element with the id ${MISSING}. Check the id and send the command again.`,
      },
    });
    // A stage id is not an element id.
    expect(elementDetail(WORKSPACE, assess).ok).toBe(false);
  });
});

describe('a stage focus on a stage with no elements', () => {
  it("still lists that stage's own outcomes", () => {
    const empty = fixtureId(190);
    const outcome = fixtureId(191);
    const state = must(WORKSPACE, HOME, [
      { type: 'addStage', stage: { id: empty, name: 'Follow up', intendedOutcome: '', order: 1 } },
      {
        type: 'addOutcome',
        outcome: {
          id: outcome,
          stageId: empty,
          level: 'person',
          statement: 'They know who to call.',
          metricIds: [],
        },
      },
    ]);
    const context = ctx(2, { focus: { kind: 'stage', id: empty } }, state);
    expect(context.elements).toStrictEqual([]);
    expect(ids(context.outcomes)).toStrictEqual([outcome]);
  });
});

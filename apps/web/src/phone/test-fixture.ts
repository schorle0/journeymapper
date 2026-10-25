import { applyToWorkspace, emptyWorkspace, LOCAL_USER } from '@journeymapper/model';
import type { AnyCommand, Element, Freshness, Id, WorkspaceState } from '@journeymapper/model';

import {
  GRACE,
  IMAGE_ID,
  ROUTINES_DESCRIPTION,
  routinesRecipe,
  testId,
} from '../panel/visual-test-kit';

// A small service for the phone view's tests (VISUAL-CONTRACT 7), built from commands with the
// model and no seed, since the seed changes as M8 goes on. It holds no test framework code, so the
// app's own type-check compiles it.
//
//   Journey "Home care", lanes: Grace (person), Frontstage, Backstage, Support, Triage agent.
//   Stages: Access care (off target), Get support (on target, no intended outcome), Return home
//   (no data, no steps). A second journey, "Medicines at home", has nothing in it.
//
//   Access care:
//     Grace        Ask for help (image, Anxious -2), Keep up daily routines (scene, Content +1,
//                  assumed)
//     Frontstage   Take the first call (image thumbnail, phone line and record),
//                  One number to ring, day and night (planned for Q1 2027)
//     Backstage    Decide how urgent it is (2 findings), Visit the same day (at risk, 1 finding),
//                  Rank the review list (proposed)
//     Support      Fit equipment at home (built, no owner: 1 finding), Book transport (retired)
//     Triage agent Sort the referrals
//   Get support:
//     Frontstage   Make a check-in call (home)

/** The time the tests read the fixture at. */
export const PHONE_NOW = '2026-10-25T12:00:00.000Z';

const FRESH: Freshness = { verifiedAt: '2026-10-20T09:00:00.000Z', verifiedBy: LOCAL_USER };
/** Older than the 90 days after which a step counts as not verified. */
const STALE: Freshness = { verifiedAt: '2026-01-05T09:00:00.000Z', verifiedBy: LOCAL_USER };

export const IDS = {
  service: testId(100),
  journey: testId(101),
  medicines: testId(102),
  access: testId(110),
  support: testId(111),
  home: testId(112),
  person: testId(120),
  front: testId(121),
  back: testId(122),
  supportLane: testId(123),
  agent: testId(124),
  ask: testId(130),
  routines: testId(131),
  call: testId(132),
  number: testId(133),
  urgent: testId(134),
  visit: testId(135),
  rank: testId(136),
  equipment: testId(137),
  transport: testId(138),
  sort: testId(139),
  checkIn: testId(140),
  phoneLine: testId(150),
  record: testId(151),
  homePlace: testId(152),
  slowMetric: testId(160),
  callsMetric: testId(161),
  accessOutcome: testId(170),
  supportOutcome: testId(171),
} as const;

/** One step of the fixture, with fresh freshness unless it says otherwise. */
function step(
  id: Id,
  stageId: Id,
  laneId: Id,
  slot: number,
  title: string,
  extra: Partial<Element> = {},
): AnyCommand {
  return {
    type: 'addElement',
    element: { id, stageId, laneId, slot, type: 'action', title, freshness: FRESH, ...extra },
  };
}

/** Applies commands one entry at a time; throws if the model refuses one. */
function applied(state: WorkspaceState, journeyId: Id | null, commands: AnyCommand[]) {
  const result = applyToWorkspace(state, journeyId, commands, LOCAL_USER);
  if (!result.ok) {
    throw new Error(`The phone fixture failed at command ${result.index}: ${result.error.message}`);
  }
  return result.state;
}

/** The fixture's workspace. */
export function phoneWorkspace(): WorkspaceState {
  const id = IDS;
  let state = applied(emptyWorkspace(), null, [
    { type: 'createService', service: { id: id.service, name: 'Care at home', audience: '' } },
    {
      type: 'createJourney',
      journey: { id: id.journey, serviceId: id.service, name: 'Home care' },
    },
    {
      type: 'createJourney',
      journey: { id: id.medicines, serviceId: id.service, name: 'Medicines at home' },
    },
  ]);
  state = applied(state, id.journey, [
    {
      type: 'addStage',
      stage: {
        id: id.access,
        name: 'Access care',
        intendedOutcome: 'Help comes quickly, from the right person.',
        order: 0,
      },
    },
    {
      type: 'addStage',
      stage: { id: id.support, name: 'Get support', intendedOutcome: '', order: 1 },
    },
    {
      type: 'addStage',
      stage: {
        id: id.home,
        name: 'Return home',
        intendedOutcome: 'Home safely, with support in place.',
        order: 2,
      },
    },
    { type: 'addLane', lane: { id: id.person, kind: 'person', name: 'Grace', order: 0 } },
    { type: 'addLane', lane: { id: id.front, kind: 'frontstage', name: 'Frontstage', order: 1 } },
    { type: 'addLane', lane: { id: id.back, kind: 'backstage', name: 'Backstage', order: 2 } },
    { type: 'addLane', lane: { id: id.supportLane, kind: 'support', name: 'Support', order: 3 } },
    { type: 'addLane', lane: { id: id.agent, kind: 'agent', name: 'Triage agent', order: 4 } },
    { type: 'addCastMember', member: GRACE },
    {
      type: 'addTouchpoint',
      touchpoint: { id: id.phoneLine, name: 'GP phone line', kind: 'channel' },
    },
    {
      type: 'addTouchpoint',
      touchpoint: { id: id.record, name: 'Shared care record', kind: 'system' },
    },
    { type: 'addTouchpoint', touchpoint: { id: id.homePlace, name: 'Home', kind: 'place' } },
    step(id.ask, id.access, id.person, 0, 'Ask for help', {
      ownerRole: 'Grace',
      description: 'She rings the surgery after it has closed.',
      picture: { kind: 'image', imageId: IMAGE_ID, description: 'Grace on the phone.' },
      feeling: {
        score: -2,
        word: 'Anxious',
        basis: 'qualitative',
        quote: 'I didn’t want to bother anyone.',
      },
    }),
    step(id.routines, id.access, id.person, 1, 'Keep up daily routines', {
      ownerRole: 'Grace',
      picture: { kind: 'scene', recipe: routinesRecipe(), description: ROUTINES_DESCRIPTION },
      feeling: { score: 1, word: 'Content', basis: 'assumption' },
    }),
    step(id.call, id.access, id.front, 0, 'Take the first call', {
      type: 'touchpoint',
      ownerRole: 'Call handler',
      picture: { kind: 'image', imageId: IMAGE_ID, description: 'A headset on a desk.' },
      touchpointIds: [id.record, id.phoneLine],
    }),
    step(id.number, id.access, id.front, 1, 'One number to ring, day and night', {
      type: 'touchpoint',
      ownerRole: 'Frailty lead',
      status: 'planned',
      plannedFor: 'Q1 2027',
    }),
    step(id.urgent, id.access, id.back, 0, 'Decide how urgent it is', {
      type: 'decision',
      ownerRole: 'Duty nurse',
      freshness: STALE,
    }),
    step(id.visit, id.access, id.back, 1, 'Visit the same day', {
      ownerRole: 'Rapid response nurse',
      status: 'atRisk',
    }),
    step(id.rank, id.access, id.back, 2, 'Rank the review list', {
      ownerRole: 'Duty nurse',
      status: 'proposed',
    }),
    step(id.equipment, id.access, id.supportLane, 0, 'Fit equipment at home', { status: 'built' }),
    step(id.transport, id.access, id.supportLane, 1, 'Book transport to the clinic', {
      ownerRole: 'Transport desk',
      status: 'retired',
    }),
    step(id.sort, id.access, id.agent, 0, 'Sort the referrals', { ownerRole: 'Triage agent' }),
    step(id.checkIn, id.support, id.front, 0, 'Make a check-in call', {
      ownerRole: 'Link worker',
      touchpointIds: [id.homePlace],
    }),
    {
      type: 'addMetric',
      metric: {
        id: id.slowMetric,
        name: 'Hours to the first visit',
        unit: 'hours',
        source: 'manual',
        synthetic: true,
        series: [{ at: '2026-10-01T00:00:00.000Z', value: 30 }],
        threshold: { op: '<', value: 24 },
      },
    },
    {
      type: 'addMetric',
      metric: {
        id: id.callsMetric,
        name: 'Calls answered',
        unit: '%',
        source: 'manual',
        synthetic: true,
        series: [{ at: '2026-10-01T00:00:00.000Z', value: 95 }],
        threshold: { op: '>', value: 90 },
      },
    },
    {
      type: 'addOutcome',
      outcome: {
        id: id.accessOutcome,
        stageId: id.access,
        level: 'person',
        statement: 'Help arrives within a day.',
        metricIds: [id.slowMetric],
      },
    },
    {
      type: 'addOutcome',
      outcome: {
        id: id.supportOutcome,
        stageId: id.support,
        level: 'operations',
        statement: 'Calls are answered.',
        metricIds: [id.callsMetric],
      },
    },
  ]);
  return state;
}

/** The fixture journey's draft. */
export function homeCare(state: WorkspaceState) {
  const journey = state.journeys[IDS.journey];
  if (journey === undefined) {
    throw new Error('Expected the fixture journey.');
  }
  return journey;
}

/** The query string for a level and focus in the fixture, as `formatUrl` writes it. */
export function phoneUrl(
  level: 0 | 1 | 2 | 3,
  ids: { stage?: Id; element?: Id; journey?: Id } = {},
): string {
  const parts = [`level=${level}`, `service=${IDS.service}`];
  if (level >= 1) parts.push(`journey=${ids.journey ?? IDS.journey}`);
  if (level >= 2) parts.push(`stage=${ids.stage ?? IDS.access}`);
  if (level >= 3) parts.push(`element=${ids.element ?? IDS.ask}`);
  return `?${parts.join('&')}`;
}

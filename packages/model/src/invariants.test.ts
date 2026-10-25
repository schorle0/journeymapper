import { describe, expect, it } from 'vitest';

import { checkInvariants, INVARIANT_CODES } from './invariants.js';
import type { InvariantCode } from './invariants.js';
import { withoutKeys } from './snapshot.js';
import {
  detailedJourneySnapshot,
  emptyJourneySnapshot,
  entityAt,
  fixtureBinding,
  fixtureId,
  fixtureOutcome,
  fixturePages,
  fixtureSources,
  IDS,
  smallJourneySnapshot,
  sourcedJourneySnapshot,
  fixtureTouchpoints,
  VISUAL_IDS,
  visualJourneySnapshot,
} from './testing/index.js';
import type { Element, JourneySnapshot } from './types.js';

// One broken fixture per invariant code (contract section 4, rules 1 to 11, and the two of D38),
// each made by a small change to a sound snapshot, and the sound snapshots themselves.

const S = smallJourneySnapshot;
const D = detailedJourneySnapshot;
const SRC = sourcedJourneySnapshot;
const V = visualJourneySnapshot;
const T = VISUAL_IDS.touchpoints;
const E = IDS.elements;
const L = IDS.links;
const missing = fixtureId(999);

function withElement(
  snapshot: JourneySnapshot,
  id: string,
  change: Partial<Element>,
): JourneySnapshot {
  return {
    ...snapshot,
    elements: { ...snapshot.elements, [id]: { ...entityAt(snapshot.elements, id), ...change } },
  };
}

/** A copy of the value without one key. */
function without<T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key)) as Omit<T, K>;
}

function codes(snapshot: JourneySnapshot): string[] {
  return [...new Set(checkInvariants(snapshot).map((violation) => violation.code))].sort();
}

/** For each code: a snapshot that breaks it, and every code it should report (sorted). */
const BROKEN: Record<InvariantCode, { snapshot: JourneySnapshot; expected: InvariantCode[] }> = {
  RECORD_KEY_MISMATCH: {
    // The link is stored under a key that isn't its id.
    snapshot: {
      ...S,
      links: {
        ...withoutKeys(S.links, [L.checkToAssess]),
        [fixtureId(120)]: entityAt(S.links, L.checkToAssess),
      },
    },
    expected: ['RECORD_KEY_MISMATCH'],
  },
  DUPLICATE_ID: {
    // A link with the id of a stage.
    snapshot: {
      ...S,
      links: {
        ...S.links,
        [IDS.stages.arrive]: {
          id: IDS.stages.arrive,
          from: E.arriveOnWard,
          to: E.leaveWard,
          kind: 'flow',
        },
      },
    },
    expected: ['DUPLICATE_ID'],
  },
  STAGE_ORDER: {
    // Two stages swap their order but not their place in stageIds.
    snapshot: {
      ...S,
      stages: {
        ...S.stages,
        [IDS.stages.arrive]: { ...entityAt(S.stages, IDS.stages.arrive), order: 1 },
        [IDS.stages.assess]: { ...entityAt(S.stages, IDS.stages.assess), order: 0 },
      },
    },
    expected: ['STAGE_ORDER'],
  },
  LANE_ORDER: {
    // laneIds leaves a lane out.
    snapshot: {
      ...S,
      journey: { ...S.journey, laneIds: [IDS.lanes.patient, IDS.lanes.ward] },
    },
    expected: ['LANE_ORDER'],
  },
  ELEMENT_STAGE_MISSING: {
    snapshot: withElement(S, E.leaveWard, { stageId: missing }),
    expected: ['ELEMENT_STAGE_MISSING'],
  },
  ELEMENT_LANE_MISSING: {
    snapshot: withElement(S, E.leaveWard, { laneId: missing }),
    expected: ['ELEMENT_LANE_MISSING'],
  },
  SLOT_GAP: {
    // Slots 0 and 2 in the Assess × Ward staff cell.
    snapshot: withElement(S, E.bookTransport, { slot: 2 }),
    expected: ['SLOT_GAP'],
  },
  LINK_ENDPOINT_MISSING: {
    snapshot: {
      ...S,
      links: {
        ...S.links,
        [L.checkToAssess]: { ...entityAt(S.links, L.checkToAssess), to: missing },
      },
    },
    expected: ['LINK_ENDPOINT_MISSING'],
  },
  SELF_LINK: {
    snapshot: {
      ...S,
      links: {
        ...S.links,
        [L.checkToAssess]: { ...entityAt(S.links, L.checkToAssess), to: E.admissionCheck },
      },
    },
    expected: ['SELF_LINK'],
  },
  DUPLICATE_LINK: {
    snapshot: {
      ...S,
      links: {
        ...S.links,
        [fixtureId(121)]: { ...entityAt(S.links, L.checkToAssess), id: fixtureId(121) },
      },
    },
    expected: ['DUPLICATE_LINK'],
  },
  AGENT_LANE_REQUIRED: {
    // The agent task sits at the end of the Assess × Ward staff cell.
    snapshot: withElement(S, E.draftLetter, { laneId: IDS.lanes.ward, slot: 2 }),
    expected: ['AGENT_LANE_REQUIRED'],
  },
  AGENT_BINDING_REQUIRED: {
    snapshot: {
      ...S,
      elements: {
        ...S.elements,
        [E.draftLetter]: without(entityAt(S.elements, E.draftLetter), 'agent'),
      },
    },
    expected: ['AGENT_BINDING_REQUIRED'],
  },
  ACCOUNTABLE_ROLE_BLANK: {
    // The schema's non-blank rule catches it too.
    snapshot: withElement(S, E.draftLetter, {
      agent: { ...fixtureBinding, accountableRole: '  ' },
    }),
    expected: ['ACCOUNTABLE_ROLE_BLANK', 'SCHEMA'],
  },
  OUTCOME_STAGE_MISSING: {
    snapshot: { ...D, outcomes: { [fixtureOutcome.id]: { ...fixtureOutcome, stageId: missing } } },
    expected: ['OUTCOME_STAGE_MISSING'],
  },
  DETAIL_ELEMENT_MISSING: {
    // A page whose element doesn't exist (no element lists it, so detailIds stay sound).
    snapshot: {
      ...D,
      detailPages: {
        ...D.detailPages,
        [fixtureId(122)]: { ...fixturePages.frailtyData, id: fixtureId(122), elementId: missing },
      },
    },
    expected: ['DETAIL_ELEMENT_MISSING'],
  },
  DETAIL_IDS_MISMATCH: {
    // The element lists only one of its two pages.
    snapshot: withElement(D, E.assessFrailty, { detailIds: [fixturePages.howToAssess.id] }),
    expected: ['DETAIL_IDS_MISMATCH'],
  },
  CHILD_JOURNEY_SELF: {
    snapshot: withElement(S, E.leaveWard, { childJourneyId: IDS.journey }),
    expected: ['CHILD_JOURNEY_SELF'],
  },
  DUPLICATE_SOURCE_ID: {
    // D38: a source on "Leave the ward" with the id of one on "Ready to go home?".
    snapshot: withElement(SRC, E.leaveWard, {
      sources: [{ ...fixtureSources.sharingAgreement, id: fixtureSources.dischargePolicy.id }],
    }),
    expected: ['DUPLICATE_SOURCE_ID'],
  },
  SOURCES_EMPTY: {
    // D38: an empty list instead of no sources at all.
    snapshot: withElement(S, E.leaveWard, { sources: [] }),
    expected: ['SOURCES_EMPTY'],
  },
  TOUCHPOINT_MISSING: {
    // M8: "Leave the ward" places a touchpoint the registry doesn't have.
    snapshot: withElement(V, E.leaveWard, { touchpointIds: [T.letter, missing] }),
    expected: ['TOUCHPOINT_MISSING'],
  },
  RECIPE_CAST_MISSING: {
    // M8: Femi leaves the cast, though two pictures still show her.
    snapshot: { ...V, cast: withoutKeys(V.cast ?? {}, [VISUAL_IDS.cast.femi]) },
    expected: ['RECIPE_CAST_MISSING'],
  },
  DUPLICATE_TOUCHPOINT_NAME: {
    // M8: Home renamed to the ward phone's name in capitals.
    snapshot: {
      ...V,
      touchpoints: {
        ...V.touchpoints,
        [T.home]: { ...fixtureTouchpoints.home, name: 'WARD PHONE' },
      },
    },
    expected: ['DUPLICATE_TOUCHPOINT_NAME'],
  },
  TOUCHPOINT_REPEATED: {
    snapshot: withElement(V, E.leaveWard, { touchpointIds: [T.letter, T.wardPhone, T.letter] }),
    expected: ['TOUCHPOINT_REPEATED'],
  },
  TOUCHPOINT_IDS_EMPTY: {
    snapshot: withElement(V, E.arriveOnWard, { touchpointIds: [] }),
    expected: ['TOUCHPOINT_IDS_EMPTY'],
  },
  REGISTRY_EMPTY: {
    snapshot: { ...S, touchpoints: {}, cast: {} },
    expected: ['REGISTRY_EMPTY'],
  },
  PLANNED_FOR_WITHOUT_PLANNED: {
    // "Admission check" is built, so it can't be planned for a date.
    snapshot: withElement(V, E.admissionCheck, { plannedFor: 'Q2 2027' }),
    expected: ['PLANNED_FOR_WITHOUT_PLANNED'],
  },
  STATUS_LIVE_STORED: {
    snapshot: withElement(V, E.admissionCheck, { status: 'live' }),
    expected: ['STATUS_LIVE_STORED'],
  },
  SCHEMA: {
    snapshot: {
      ...S,
      stages: {
        ...S.stages,
        [IDS.stages.goHome]: { ...entityAt(S.stages, IDS.stages.goHome), name: ' ' },
      },
    },
    expected: ['SCHEMA'],
  },
  UNDEFINED_VALUE: {
    // Zod accepts an optional field holding undefined; the canonical form leaves it out.
    snapshot: withElement(S, E.leaveWard, { ownerRole: undefined }),
    expected: ['UNDEFINED_VALUE'],
  },
};

describe('checkInvariants', () => {
  it('finds nothing wrong with sound snapshots', () => {
    expect(checkInvariants(emptyJourneySnapshot)).toStrictEqual([]);
    expect(checkInvariants(S)).toStrictEqual([]);
    expect(checkInvariants(D)).toStrictEqual([]);
    expect(checkInvariants(SRC)).toStrictEqual([]);
    expect(checkInvariants(V)).toStrictEqual([]);
  });

  it('has a broken fixture for every code', () => {
    expect(Object.keys(BROKEN).sort()).toStrictEqual(Object.keys(INVARIANT_CODES).sort());
  });

  for (const [code, { snapshot, expected }] of Object.entries(BROKEN)) {
    it(`detects ${code} (rule ${INVARIANT_CODES[code as InvariantCode]})`, () => {
      expect(codes(snapshot)).toStrictEqual(expected);
    });
  }

  it('reports ids and a plain message with each violation', () => {
    expect(checkInvariants(BROKEN.SLOT_GAP.snapshot)).toStrictEqual([
      {
        code: 'SLOT_GAP',
        message:
          'The cell where the stage "Assess" meets the lane "Ward staff" has slots 0, 2; they must run from 0 to 1 with no gaps or repeats.',
        ids: [E.assessFrailty, E.bookTransport],
      },
    ]);
    expect(checkInvariants(BROKEN.UNDEFINED_VALUE.snapshot)).toStrictEqual([
      {
        code: 'UNDEFINED_VALUE',
        message: `elements.${E.leaveWard}.ownerRole is undefined. Leave an optional field out instead.`,
        ids: [E.leaveWard],
      },
    ]);
  });

  it('flags an empty detailIds and pages with no detailIds', () => {
    expect(codes(withElement(S, E.leaveWard, { detailIds: [] }))).toStrictEqual([
      'DETAIL_IDS_MISMATCH',
    ]);
    const unlisted = {
      ...D,
      elements: {
        ...D.elements,
        [E.assessFrailty]: without(entityAt(D.elements, E.assessFrailty), 'detailIds'),
      },
    };
    expect(codes(unlisted)).toStrictEqual(['DETAIL_IDS_MISMATCH']);
  });

  it('names the source id and the elements that hold it, and flags a repeat on one element', () => {
    const { dischargePolicy, frailtyGuidance } = fixtureSources;
    expect(checkInvariants(BROKEN.DUPLICATE_SOURCE_ID.snapshot)).toStrictEqual([
      {
        code: 'DUPLICATE_SOURCE_ID',
        message: `The source id ${dischargePolicy.id} is used 2 times. Source ids must be unique across the whole journey.`,
        ids: [dischargePolicy.id, E.assessFrailty, E.leaveWard],
      },
    ]);
    const twice = withElement(SRC, E.assessFrailty, {
      sources: [frailtyGuidance, { ...dischargePolicy, id: frailtyGuidance.id }],
    });
    expect(checkInvariants(twice)).toStrictEqual([
      {
        code: 'DUPLICATE_SOURCE_ID',
        message: `The source id ${frailtyGuidance.id} is used 2 times. Source ids must be unique across the whole journey.`,
        ids: [frailtyGuidance.id, E.assessFrailty],
      },
    ]);
    expect(checkInvariants(BROKEN.SOURCES_EMPTY.snapshot)).toStrictEqual([
      {
        code: 'SOURCES_EMPTY',
        message:
          'The element "Leave the ward" has an empty sources; leave it out when there are no sources.',
        ids: [E.leaveWard],
      },
    ]);
  });

  it('lets a source id equal the id of another kind of entity: only sources must not share one', () => {
    // CONTEXT-CONTRACT 2.2: DUPLICATE_ID "if any element of the snapshot has a source with that id".
    const sharing = withElement(SRC, E.leaveWard, {
      sources: [{ ...fixtureSources.sharingAgreement, id: E.assessFrailty }],
    });
    expect(checkInvariants(sharing)).toStrictEqual([]);
  });

  it('names the step and the touchpoint or person in the M8 violations', () => {
    expect(checkInvariants(BROKEN.TOUCHPOINT_MISSING.snapshot)).toStrictEqual([
      {
        code: 'TOUCHPOINT_MISSING',
        message: `The element "Leave the ward" places the touchpoint ${missing}, which isn't in the journey's registry.`,
        ids: [E.leaveWard, missing],
      },
    ]);
    expect(checkInvariants(BROKEN.RECIPE_CAST_MISSING.snapshot)).toStrictEqual([
      {
        code: 'RECIPE_CAST_MISSING',
        message: `The picture for the element "Arrive on the ward" names ${VISUAL_IDS.cast.femi}, who isn't in the cast.`,
        ids: [E.arriveOnWard, VISUAL_IDS.cast.femi],
      },
      {
        code: 'RECIPE_CAST_MISSING',
        message: `The picture for the element "Ready to go home?" names ${VISUAL_IDS.cast.femi}, who isn't in the cast.`,
        ids: [E.assessFrailty, VISUAL_IDS.cast.femi],
      },
    ]);
    expect(checkInvariants(BROKEN.DUPLICATE_TOUCHPOINT_NAME.snapshot)).toStrictEqual([
      {
        code: 'DUPLICATE_TOUCHPOINT_NAME',
        message:
          'The touchpoints "Ward phone", "WARD PHONE" share a name, ignoring case. Touchpoint names must be unique in the journey.',
        ids: [T.wardPhone, T.home],
      },
    ]);
    expect(checkInvariants(BROKEN.PLANNED_FOR_WITHOUT_PLANNED.snapshot)).toStrictEqual([
      {
        code: 'PLANNED_FOR_WITHOUT_PLANNED',
        message: 'The element "Admission check" is planned for "Q2 2027" but its status is built.',
        ids: [E.admissionCheck],
      },
    ]);
    // Both registries empty: one violation each.
    expect(checkInvariants(BROKEN.REGISTRY_EMPTY.snapshot).map((v) => v.message)).toStrictEqual([
      'touchpoints is an empty record; leave it out when there are none.',
      'cast is an empty record; leave it out when there are none.',
    ]);
  });

  it('keeps touchpoint and cast ids unique across the snapshot, under their own keys', () => {
    // A touchpoint with a stage's id, and a cast member stored under another id.
    const clash = {
      ...V,
      touchpoints: {
        ...V.touchpoints,
        [IDS.stages.arrive]: { ...fixtureTouchpoints.home, id: IDS.stages.arrive, name: 'Door' },
      },
    };
    expect(codes(clash)).toStrictEqual(['DUPLICATE_ID']);
    const misfiled = {
      ...V,
      cast: {
        [fixtureId(150)]: { id: fixtureId(151), name: 'Sam', role: 'Link worker', look: {} },
      },
    };
    expect(codes(misfiled)).toContain('RECORD_KEY_MISMATCH');
  });

  it('reports schema issues instead of throwing on a badly shaped snapshot', () => {
    const shapeless = { ...S, elements: null, journey: { ...S.journey, stageIds: 'x' } };
    const violations = checkInvariants(shapeless as unknown as JourneySnapshot);
    expect(violations.length).toBeGreaterThan(0);
    expect(violations.every((violation) => violation.code === 'SCHEMA')).toBe(true);
  });
});

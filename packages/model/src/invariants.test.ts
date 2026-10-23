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
} from './testing/index.js';
import type { Element, JourneySnapshot } from './types.js';

// One broken fixture per invariant code (contract section 4, rules 1 to 11, and the two of D38),
// each made by a small change to a sound snapshot, and the sound snapshots themselves.

const S = smallJourneySnapshot;
const D = detailedJourneySnapshot;
const SRC = sourcedJourneySnapshot;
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

  it('reports schema issues instead of throwing on a badly shaped snapshot', () => {
    const shapeless = { ...S, elements: null, journey: { ...S.journey, stageIds: 'x' } };
    const violations = checkInvariants(shapeless as unknown as JourneySnapshot);
    expect(violations.length).toBeGreaterThan(0);
    expect(violations.every((violation) => violation.code === 'SCHEMA')).toBe(true);
  });
});

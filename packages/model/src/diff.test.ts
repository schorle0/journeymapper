import { describe, expect, it } from 'vitest';

import type { Changed, SnapshotDiff } from './diff.js';
import { diffSnapshots, isEmptyDiff } from './diff.js';
import type {
  AgentBinding,
  CastMember,
  DetailPage,
  Element,
  Freshness,
  HardLimit,
  Id,
  Journey,
  JourneySnapshot,
  Lane,
  LaneKind,
  Link,
  Outcome,
  Purpose,
  Picture,
  Source,
  Stage,
  Touchpoint,
} from './types.js';

// --- Fixtures ----------------------------------------------------------------------------------
//
// Snapshots are built by hand as plain objects. The base journey:
//
//                 S1 Admission          S2 Discharge
//   L1 Patient    E1, E2, E3 (slots)    -
//   L2 Ward team  -                     E4 (with detail page P1)
//
// plus link K1 (E1 to E2), outcome O1 on S1, and a purpose with hard limits H1, H2, H3.

/** A valid ULID: `01HZZZ` plus 20 digits. */
const id = (n: number): Id => `01HZZZ${String(n).padStart(20, '0')}`;

const AT = '2026-10-17T12:00:00.000Z';
const LATER = '2026-11-01T09:30:00.000Z';

const JOURNEY = id(2);
const SERVICE = id(3);
const S1 = id(11);
const S2 = id(12);
const S3 = id(13);
const L1 = id(21);
const L2 = id(22);
const L3 = id(23);
const E1 = id(31);
const E2 = id(32);
const E3 = id(33);
const E4 = id(34);
const E5 = id(35);
const K1 = id(51);
const K2 = id(52);
const O1 = id(61);
const O2 = id(62);
const P1 = id(71);
const P2 = id(72);
const PURPOSE = id(80);
const H1 = id(81);
const H2 = id(82);
const H3 = id(83);
const H4 = id(84);
const M1 = id(91);
const M2 = id(92);

const freshness = (verifiedAt: string = AT): Freshness => ({
  verifiedAt,
  verifiedBy: { kind: 'person', userId: id(1) },
});

const stage = (stageId: Id, order: number, name: string): Stage => ({
  id: stageId,
  name,
  intendedOutcome: '',
  order,
});

const lane = (laneId: Id, order: number, name: string, kind: LaneKind = 'frontstage'): Lane => ({
  id: laneId,
  kind,
  name,
  order,
});

const element = (
  elementId: Id,
  stageId: Id,
  laneId: Id,
  slot: number,
  title: string,
  extra: Partial<Element> = {},
): Element => ({
  id: elementId,
  stageId,
  laneId,
  slot,
  type: 'action',
  title,
  freshness: freshness(),
  ...extra,
});

const link = (linkId: Id, from: Id, to: Id, kind: Link['kind'] = 'flow'): Link => ({
  id: linkId,
  from,
  to,
  kind,
});

const outcome = (outcomeId: Id, stageId: Id, statement: string): Outcome => ({
  id: outcomeId,
  stageId,
  level: 'person',
  statement,
  metricIds: [M1, M2],
});

const page = (pageId: Id, elementId: Id, title: string): DetailPage => ({
  id: pageId,
  elementId,
  kind: 'technical',
  title,
  body: 'Uses the transport API.',
  audienceRoles: ['Ward clerk'],
  refs: [{ label: 'Transport API', system: 'PTS' }],
  freshness: freshness(),
});

const hardLimit = (hardLimitId: Id, text: string, appliesTo: Id[] = []): HardLimit => ({
  id: hardLimitId,
  text,
  appliesTo,
});

const purpose = (hardLimits: HardLimit[], extra: Partial<Purpose> = {}): Purpose => ({
  id: PURPOSE,
  identity: 'We help older people stay independent.',
  intent: 'Fewer avoidable admissions.',
  operations: 'A single front door.',
  hardLimits,
  ...extra,
});

const agent = (extra: Partial<AgentBinding> = {}): AgentBinding => ({
  agentName: 'Transport bot',
  authority: 'delegated',
  escalatesTo: 'Ward clerk',
  accountableRole: 'Discharge coordinator',
  ...extra,
});

interface Parts {
  stages: Stage[];
  lanes: Lane[];
  elements: Element[];
  links: Link[];
  outcomes: Outcome[];
  pages: DetailPage[];
  purpose?: Purpose;
  journey?: Partial<Journey>;
}

const baseStages = (): Stage[] => [stage(S1, 0, 'Admission'), stage(S2, 1, 'Discharge')];
const baseLanes = (): Lane[] => [lane(L1, 0, 'Patient', 'person'), lane(L2, 1, 'Ward team')];
const baseElements = (): Element[] => [
  element(E1, S1, L1, 0, 'Arrive'),
  element(E2, S1, L1, 1, 'Assess'),
  element(E3, S1, L1, 2, 'Plan care'),
  element(E4, S2, L2, 0, 'Book transport', { detailIds: [P1] }),
];
const baseHardLimits = (): HardLimit[] => [
  hardLimit(H1, 'Never discharge without a plan', [S2]),
  hardLimit(H2, 'Always tell the family', [E4]),
  hardLimit(H3, 'No transport after 8pm'),
];

const baseParts = (): Parts => ({
  stages: baseStages(),
  lanes: baseLanes(),
  elements: baseElements(),
  links: [link(K1, E1, E2)],
  outcomes: [outcome(O1, S1, 'I feel safe on arrival')],
  pages: [page(P1, E4, 'Transport booking')],
  purpose: purpose(baseHardLimits()),
});

function keyed<T extends { id: Id }>(items: readonly T[]): Record<Id, T> {
  return Object.fromEntries(items.map((item) => [item.id, item]));
}

function idsByOrder(items: readonly { id: Id; order: number }[]): Id[] {
  return [...items].sort((a, b) => a.order - b.order).map((item) => item.id);
}

function snapshot(parts: Parts): JourneySnapshot {
  return {
    journey: {
      id: JOURNEY,
      serviceId: SERVICE,
      name: 'Admission to home',
      stageIds: idsByOrder(parts.stages),
      laneIds: idsByOrder(parts.lanes),
      gapThreshold: 3,
      ...parts.journey,
    },
    stages: keyed(parts.stages),
    lanes: keyed(parts.lanes),
    elements: keyed(parts.elements),
    links: keyed(parts.links),
    outcomes: keyed(parts.outcomes),
    ...(parts.purpose === undefined ? {} : { purpose: parts.purpose }),
    detailPages: keyed(parts.pages),
  };
}

const base = (): JourneySnapshot => snapshot(baseParts());

/** The base with some parts replaced. */
const withParts = (changes: Partial<Parts>): JourneySnapshot =>
  snapshot({ ...baseParts(), ...changes });

/** A copy of the items with one of them patched. */
function edit<T extends { id: Id }>(items: readonly T[], targetId: Id, patch: Partial<T>): T[] {
  return items.map((item) => (item.id === targetId ? { ...item, ...patch } : item));
}

/** A copy of the item without one optional field. */
function without<T extends object>(item: T, field: keyof T): T {
  const copy = { ...item };
  Reflect.deleteProperty(copy, field);
  return copy;
}

function find<T extends { id: Id }>(items: readonly T[], targetId: Id): T {
  const found = items.find((item) => item.id === targetId);
  if (found === undefined) {
    throw new Error(`No fixture item ${targetId}`);
  }
  return found;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
  }
  return value;
}

const EMPTY: SnapshotDiff = {
  journey: null,
  stages: { added: [], removed: [], changed: [], moved: [] },
  lanes: { added: [], removed: [], changed: [], moved: [] },
  elements: { added: [], removed: [], changed: [], moved: [] },
  links: { added: [], removed: [], changed: [] },
  outcomes: { added: [], removed: [], changed: [] },
  detailPages: { added: [], removed: [], changed: [] },
  purpose: {},
  hardLimits: { added: [], removed: [], changed: [], moved: [] },
  touchpoints: { added: [], removed: [], changed: [] },
  cast: { added: [], removed: [], changed: [] },
};

// --- diffSnapshots -----------------------------------------------------------------------------

describe('diffSnapshots', () => {
  it('reports nothing for equal snapshots, compared by value rather than by reference', () => {
    expect(diffSnapshots(base(), base())).toStrictEqual(EMPTY);

    const same = base();
    expect(diffSnapshots(same, same)).toStrictEqual(EMPTY);
  });

  it('matches by id: a new element in an old element’s place is a remove and an add', () => {
    const replacement = element(E5, S1, L1, 2, 'Plan care');
    const after = withParts({
      elements: [...baseElements().filter((item) => item.id !== E3), replacement],
    });

    const diff = diffSnapshots(base(), after);

    expect(diff.elements).toStrictEqual({
      added: [replacement],
      removed: [find(baseElements(), E3)],
      changed: [],
      moved: [],
    });
  });

  describe('stages', () => {
    it('reports an added stage', () => {
      const added = stage(S3, 2, 'Home');
      const diff = diffSnapshots(base(), withParts({ stages: [...baseStages(), added] }));

      expect(diff).toStrictEqual({ ...EMPTY, stages: { ...EMPTY.stages, added: [added] } });
    });

    it('reports a removed stage', () => {
      const before = withParts({ stages: [...baseStages(), stage(S3, 2, 'Home')] });

      const diff = diffSnapshots(before, base());

      expect(diff).toStrictEqual({
        ...EMPTY,
        stages: { ...EMPTY.stages, removed: [stage(S3, 2, 'Home')] },
      });
    });

    it('reports changed fields sorted by name, and never `order`', () => {
      const after = withParts({
        stages: [
          { ...stage(S2, 0, 'Going home'), intendedOutcome: 'Home safely' },
          stage(S1, 1, 'Admission'),
        ],
      });

      const diff = diffSnapshots(base(), after);

      expect(diff.stages.changed).toStrictEqual([
        {
          id: S2,
          before: stage(S2, 1, 'Discharge'),
          after: { ...stage(S2, 0, 'Going home'), intendedOutcome: 'Home safely' },
          fields: [
            { field: 'intendedOutcome', before: '', after: 'Home safely' },
            { field: 'name', before: 'Discharge', after: 'Going home' },
          ],
        },
      ]);
    });

    it('reports swapped stages as moved, with their actual positions, and nothing else', () => {
      const after = withParts({ stages: [stage(S1, 1, 'Admission'), stage(S2, 0, 'Discharge')] });

      const diff = diffSnapshots(base(), after);

      expect(diff).toStrictEqual({
        ...EMPTY,
        stages: {
          ...EMPTY.stages,
          moved: [
            { id: S1, fromIndex: 0, toIndex: 1 },
            { id: S2, fromIndex: 1, toIndex: 0 },
          ],
        },
      });
    });

    it('inserting a stage at the front is one add and no moves', () => {
      const after = withParts({
        stages: [stage(S3, 0, 'Referral'), stage(S1, 1, 'Admission'), stage(S2, 2, 'Discharge')],
      });

      const diff = diffSnapshots(base(), after);

      expect(diff.stages).toStrictEqual({
        added: [stage(S3, 0, 'Referral')],
        removed: [],
        changed: [],
        moved: [],
      });
      expect(diff.journey).toBeNull();
    });

    it('removing the first stage is one remove and no moves', () => {
      const before = withParts({
        stages: [stage(S3, 0, 'Referral'), stage(S1, 1, 'Admission'), stage(S2, 2, 'Discharge')],
      });

      const diff = diffSnapshots(before, base());

      expect(diff.stages).toStrictEqual({
        added: [],
        removed: [stage(S3, 0, 'Referral')],
        changed: [],
        moved: [],
      });
    });

    it('A, B, C to B, C, A moves every stage whose rank among common stages changed', () => {
      const before = withParts({
        stages: [stage(S1, 0, 'A'), stage(S2, 1, 'B'), stage(S3, 2, 'C')],
      });
      const after = withParts({
        stages: [stage(S2, 0, 'B'), stage(S3, 1, 'C'), stage(S1, 2, 'A')],
      });

      expect(diffSnapshots(before, after).stages.moved).toStrictEqual([
        { id: S1, fromIndex: 0, toIndex: 2 },
        { id: S2, fromIndex: 1, toIndex: 0 },
        { id: S3, fromIndex: 2, toIndex: 1 },
      ]);
    });

    it('A, B, C to A, C, B moves only B and C', () => {
      const before = withParts({
        stages: [stage(S1, 0, 'A'), stage(S2, 1, 'B'), stage(S3, 2, 'C')],
      });
      const after = withParts({
        stages: [stage(S1, 0, 'A'), stage(S3, 1, 'C'), stage(S2, 2, 'B')],
      });

      expect(diffSnapshots(before, after).stages.moved).toStrictEqual([
        { id: S2, fromIndex: 1, toIndex: 2 },
        { id: S3, fromIndex: 2, toIndex: 1 },
      ]);
    });
  });

  describe('lanes', () => {
    it('reports an added lane', () => {
      const added = lane(L3, 2, 'Transport', 'support');

      const diff = diffSnapshots(base(), withParts({ lanes: [...baseLanes(), added] }));

      expect(diff).toStrictEqual({ ...EMPTY, lanes: { ...EMPTY.lanes, added: [added] } });
    });

    it('reports a removed lane', () => {
      const removed = lane(L3, 2, 'Transport', 'support');

      const diff = diffSnapshots(withParts({ lanes: [...baseLanes(), removed] }), base());

      expect(diff).toStrictEqual({ ...EMPTY, lanes: { ...EMPTY.lanes, removed: [removed] } });
    });

    it('reports changed kind and name', () => {
      const after = withParts({ lanes: edit(baseLanes(), L2, { kind: 'agent', name: 'Agents' }) });

      expect(diffSnapshots(base(), after).lanes.changed).toStrictEqual([
        {
          id: L2,
          before: lane(L2, 1, 'Ward team'),
          after: lane(L2, 1, 'Agents', 'agent'),
          fields: [
            { field: 'kind', before: 'frontstage', after: 'agent' },
            { field: 'name', before: 'Ward team', after: 'Agents' },
          ],
        },
      ]);
    });

    it('reports swapped lanes as moved', () => {
      const after = withParts({
        lanes: [lane(L1, 1, 'Patient', 'person'), lane(L2, 0, 'Ward team')],
      });

      expect(diffSnapshots(base(), after)).toStrictEqual({
        ...EMPTY,
        lanes: {
          ...EMPTY.lanes,
          moved: [
            { id: L1, fromIndex: 0, toIndex: 1 },
            { id: L2, fromIndex: 1, toIndex: 0 },
          ],
        },
      });
    });

    it('inserting a lane at the front is one add and no moves', () => {
      const added = lane(L3, 0, 'Transport', 'support');
      const after = withParts({
        lanes: [added, lane(L1, 1, 'Patient', 'person'), lane(L2, 2, 'Ward team')],
      });

      expect(diffSnapshots(base(), after).lanes).toStrictEqual({
        added: [added],
        removed: [],
        changed: [],
        moved: [],
      });
    });
  });

  describe('elements', () => {
    it('reports an added element', () => {
      const added = element(E5, S2, L1, 0, 'Go home');

      const diff = diffSnapshots(base(), withParts({ elements: [...baseElements(), added] }));

      expect(diff).toStrictEqual({ ...EMPTY, elements: { ...EMPTY.elements, added: [added] } });
    });

    it('reports a removed element', () => {
      const removed = element(E5, S2, L1, 0, 'Go home');

      const diff = diffSnapshots(withParts({ elements: [...baseElements(), removed] }), base());

      expect(diff).toStrictEqual({
        ...EMPTY,
        elements: { ...EMPTY.elements, removed: [removed] },
      });
    });

    it('reports every changed field sorted by name', () => {
      const after = withParts({
        elements: edit(baseElements(), E2, { type: 'decision', title: 'Assess frailty' }),
      });

      expect(diffSnapshots(base(), after).elements.changed).toStrictEqual([
        {
          id: E2,
          before: element(E2, S1, L1, 1, 'Assess'),
          after: element(E2, S1, L1, 1, 'Assess frailty', { type: 'decision' }),
          fields: [
            { field: 'title', before: 'Assess', after: 'Assess frailty' },
            { field: 'type', before: 'action', after: 'decision' },
          ],
        },
      ]);
    });

    it('reports a move to another stage with its actual positions, and no field change', () => {
      // E3 leaves the patient lane of Admission for the ward-team lane of Discharge, after E4.
      const after = withParts({
        elements: edit(baseElements(), E3, { stageId: S2, laneId: L2, slot: 1 }),
      });

      expect(diffSnapshots(base(), after)).toStrictEqual({
        ...EMPTY,
        elements: {
          ...EMPTY.elements,
          moved: [
            {
              id: E3,
              from: { stageId: S1, laneId: L1, slot: 2 },
              to: { stageId: S2, laneId: L2, slot: 1 },
            },
          ],
        },
      });
    });

    it('reports a move to another lane in the same stage', () => {
      const after = withParts({ elements: edit(baseElements(), E3, { laneId: L2, slot: 0 }) });

      expect(diffSnapshots(base(), after).elements.moved).toStrictEqual([
        {
          id: E3,
          from: { stageId: S1, laneId: L1, slot: 2 },
          to: { stageId: S1, laneId: L2, slot: 0 },
        },
      ]);
    });

    it('reports an element that moved and changed in both lists', () => {
      const after = withParts({
        elements: edit(baseElements(), E3, { stageId: S2, laneId: L2, slot: 1, title: 'Plan' }),
      });

      const diff = diffSnapshots(base(), after);

      expect(diff.elements.moved.map((move) => move.id)).toStrictEqual([E3]);
      expect(diff.elements.changed.map((change) => change.fields)).toStrictEqual([
        [{ field: 'title', before: 'Plan care', after: 'Plan' }],
      ]);
    });

    it('swapping two elements in a cell moves both, with the right from and to', () => {
      const after = withParts({
        elements: edit(edit(baseElements(), E1, { slot: 1 }), E2, { slot: 0 }),
      });

      expect(diffSnapshots(base(), after)).toStrictEqual({
        ...EMPTY,
        elements: {
          ...EMPTY.elements,
          moved: [
            {
              id: E1,
              from: { stageId: S1, laneId: L1, slot: 0 },
              to: { stageId: S1, laneId: L1, slot: 1 },
            },
            {
              id: E2,
              from: { stageId: S1, laneId: L1, slot: 1 },
              to: { stageId: S1, laneId: L1, slot: 0 },
            },
          ],
        },
      });
    });

    it('A, B, C to B, C, A moves every element whose rank in the cell changed', () => {
      const after = withParts({
        elements: edit(edit(edit(baseElements(), E1, { slot: 2 }), E2, { slot: 0 }), E3, {
          slot: 1,
        }),
      });

      expect(diffSnapshots(base(), after).elements.moved).toStrictEqual([
        {
          id: E1,
          from: { stageId: S1, laneId: L1, slot: 0 },
          to: { stageId: S1, laneId: L1, slot: 2 },
        },
        {
          id: E2,
          from: { stageId: S1, laneId: L1, slot: 1 },
          to: { stageId: S1, laneId: L1, slot: 0 },
        },
        {
          id: E3,
          from: { stageId: S1, laneId: L1, slot: 2 },
          to: { stageId: S1, laneId: L1, slot: 1 },
        },
      ]);
    });

    it('A, B, C to A, C, B moves only B and C', () => {
      const after = withParts({
        elements: edit(edit(baseElements(), E2, { slot: 2 }), E3, { slot: 1 }),
      });

      expect(diffSnapshots(base(), after).elements.moved.map((move) => move.id)).toStrictEqual([
        E2,
        E3,
      ]);
    });

    it('inserting at slot 0 of a cell with three elements is one add and no moves', () => {
      const added = element(E5, S1, L1, 0, 'Triage');
      const after = withParts({
        elements: [
          added,
          ...edit(edit(edit(baseElements(), E1, { slot: 1 }), E2, { slot: 2 }), E3, { slot: 3 }),
        ],
      });

      const diff = diffSnapshots(base(), after);

      expect(diff.elements).toStrictEqual({ added: [added], removed: [], changed: [], moved: [] });
    });

    it('removing the first of three elements is one remove and no moves', () => {
      const after = withParts({
        elements: edit(
          edit(
            baseElements().filter((item) => item.id !== E1),
            E2,
            { slot: 0 },
          ),
          E3,
          { slot: 1 },
        ),
        links: [],
      });

      const diff = diffSnapshots(base(), after);

      expect(diff.elements).toStrictEqual({
        added: [],
        removed: [find(baseElements(), E1)],
        changed: [],
        moved: [],
      });
    });

    it('moving an element into the front of a cell moves only that element', () => {
      const after = withParts({
        elements: edit(
          edit(
            edit(edit(baseElements(), E4, { stageId: S1, laneId: L1, slot: 0 }), E1, { slot: 1 }),
            E2,
            {
              slot: 2,
            },
          ),
          E3,
          { slot: 3 },
        ),
      });

      expect(diffSnapshots(base(), after).elements.moved.map((move) => move.id)).toStrictEqual([
        E4,
      ]);
    });

    it('moving the first element out of a cell moves only that element', () => {
      const after = withParts({
        elements: edit(
          edit(edit(baseElements(), E1, { stageId: S2, laneId: L2, slot: 1 }), E2, { slot: 0 }),
          E3,
          { slot: 1 },
        ),
      });

      expect(diffSnapshots(base(), after).elements.moved.map((move) => move.id)).toStrictEqual([
        E1,
      ]);
    });

    it('a reorder among the elements that stayed counts, even with adds and removes around it', () => {
      // Before: E1, E2, E3. After: E3, E5 (new), E1, with E2 removed. E1 and E3 swapped rank.
      const added = element(E5, S1, L1, 1, 'Triage');
      const after = withParts({
        elements: [
          element(E3, S1, L1, 0, 'Plan care'),
          added,
          element(E1, S1, L1, 2, 'Arrive'),
          find(baseElements(), E4),
        ],
        links: [],
      });

      const diff = diffSnapshots(base(), after);

      expect(diff.elements).toStrictEqual({
        added: [added],
        removed: [find(baseElements(), E2)],
        changed: [],
        moved: [
          {
            id: E1,
            from: { stageId: S1, laneId: L1, slot: 0 },
            to: { stageId: S1, laneId: L1, slot: 2 },
          },
          {
            id: E3,
            from: { stageId: S1, laneId: L1, slot: 2 },
            to: { stageId: S1, laneId: L1, slot: 0 },
          },
        ],
      });
    });

    it('reports a child journey as an ordinary field', () => {
      const child = id(500);
      const after = withParts({ elements: edit(baseElements(), E4, { childJourneyId: child }) });

      expect(diffSnapshots(base(), after).elements.changed[0]?.fields).toStrictEqual([
        { field: 'childJourneyId', before: undefined, after: child },
      ]);
    });
  });

  describe('optional and nested fields', () => {
    it('reports an optional field going from absent to present', () => {
      const after = withParts({
        elements: edit(baseElements(), E1, { description: 'Arrives by ambulance' }),
      });

      expect(diffSnapshots(base(), after).elements.changed[0]?.fields).toStrictEqual([
        { field: 'description', before: undefined, after: 'Arrives by ambulance' },
      ]);
    });

    it('reports an optional field going from present to absent', () => {
      const withOwner = edit(baseElements(), E1, { ownerRole: 'Porter' });
      const before = withParts({ elements: withOwner });
      const after = withParts({
        elements: withOwner.map((item) => (item.id === E1 ? without(item, 'ownerRole') : item)),
      });

      expect(diffSnapshots(before, after).elements.changed[0]?.fields).toStrictEqual([
        { field: 'ownerRole', before: 'Porter', after: undefined },
      ]);
    });

    it('reports one nested change in an agent binding as the whole agent value', () => {
      const before = withParts({ elements: edit(baseElements(), E4, { agent: agent() }) });
      const after = withParts({
        elements: edit(baseElements(), E4, { agent: agent({ escalatesTo: 'Charge nurse' }) }),
      });

      expect(diffSnapshots(before, after).elements.changed).toStrictEqual([
        {
          id: E4,
          before: element(E4, S2, L2, 0, 'Book transport', { detailIds: [P1], agent: agent() }),
          after: element(E4, S2, L2, 0, 'Book transport', {
            detailIds: [P1],
            agent: agent({ escalatesTo: 'Charge nurse' }),
          }),
          fields: [
            {
              field: 'agent',
              before: agent(),
              after: agent({ escalatesTo: 'Charge nurse' }),
            },
          ],
        },
      ]);
    });

    it('reports an agent binding being added and a freshness change', () => {
      const after = withParts({
        elements: edit(baseElements(), E4, { agent: agent(), freshness: freshness(LATER) }),
      });

      expect(diffSnapshots(base(), after).elements.changed[0]?.fields).toStrictEqual([
        { field: 'agent', before: undefined, after: agent() },
        { field: 'freshness', before: freshness(), after: freshness(LATER) },
      ]);
    });

    it('compares nested values by value: equal copies are no change', () => {
      const before = withParts({ elements: edit(baseElements(), E4, { agent: agent() }) });
      const after = withParts({ elements: edit(baseElements(), E4, { agent: agent() }) });

      expect(isEmptyDiff(diffSnapshots(before, after))).toBe(true);
    });
  });

  describe('sources (D38)', () => {
    const source = (n: number, label: string, extra: Partial<Source> = {}): Source => ({
      id: id(100 + n),
      label,
      freshness: freshness(),
      ...extra,
    });
    const policy = source(1, 'Discharge policy', {
      url: 'https://example.org/p',
      system: 'SharePoint',
    });
    const guide = source(2, 'Frailty guidance');
    const sop = source(3, 'Medicines procedure');
    const withSources = (sources: Source[], elementId: Id = E4): JourneySnapshot =>
      withParts({ elements: edit(baseElements(), elementId, { sources }) });

    it('reports the first source added as the sources field going from absent to present', () => {
      expect(diffSnapshots(base(), withSources([policy])).elements.changed).toStrictEqual([
        {
          id: E4,
          before: find(baseElements(), E4),
          after: { ...find(baseElements(), E4), sources: [policy] },
          fields: [{ field: 'sources', before: undefined, after: [policy] }],
        },
      ]);
    });

    it('reports the last source removed as the field going from present to absent', () => {
      expect(
        diffSnapshots(withSources([policy]), base()).elements.changed[0]?.fields,
      ).toStrictEqual([{ field: 'sources', before: [policy], after: undefined }]);
    });

    it('reports a source added or removed among others', () => {
      const diff = diffSnapshots(withSources([policy, guide]), withSources([policy, sop, guide]));
      expect(diff.elements.changed[0]?.fields).toStrictEqual([
        { field: 'sources', before: [policy, guide], after: [policy, sop, guide] },
      ]);
      expect(
        diffSnapshots(withSources([policy, guide]), withSources([guide])).elements.changed,
      ).toHaveLength(1);
    });

    it('reports a new order of the same sources as a change, and not as a move of the element', () => {
      const diff = diffSnapshots(withSources([policy, guide]), withSources([guide, policy]));
      expect(diff.elements.changed[0]?.fields).toStrictEqual([
        { field: 'sources', before: [policy, guide], after: [guide, policy] },
      ]);
      expect(diff.elements.moved).toStrictEqual([]);
    });

    it("reports a change to a source's label, link or system", () => {
      for (const changed of [
        { ...policy, label: 'Discharge policy v4' },
        { ...guide, id: policy.id, label: policy.label },
        without(policy, 'url'),
        { ...policy, system: 'Notion' },
      ]) {
        const diff = diffSnapshots(withSources([policy, guide]), withSources([changed, guide]));
        expect(diff.elements.changed[0]?.fields).toStrictEqual([
          { field: 'sources', before: [policy, guide], after: [changed, guide] },
        ]);
      }
    });

    it('reports a source marked as checked: only its freshness changed', () => {
      const checked = { ...guide, freshness: freshness(LATER) };
      const diff = diffSnapshots(withSources([policy, guide]), withSources([policy, checked]));
      expect(diff.elements.changed[0]?.fields).toStrictEqual([
        { field: 'sources', before: [policy, guide], after: [policy, checked] },
      ]);
    });

    it('reports a source that goes to another element as a change to both', () => {
      const before = withParts({
        elements: edit(edit(baseElements(), E4, { sources: [policy] }), E1, { sources: [guide] }),
      });
      const after = withParts({
        elements: edit(edit(baseElements(), E4, { sources: [guide] }), E1, { sources: [policy] }),
      });
      expect(
        diffSnapshots(before, after).elements.changed.map((change) => change.id),
      ).toStrictEqual([E1, E4]);
    });

    it('reports a move and a source change on one element in both lists', () => {
      const after = withParts({
        elements: edit(baseElements(), E4, { sources: [policy], stageId: S1, laneId: L2 }),
      });
      const diff = diffSnapshots(base(), after);
      expect(diff.elements.changed[0]?.fields.map(({ field }) => field)).toStrictEqual(['sources']);
      expect(diff.elements.moved.map((move) => move.id)).toStrictEqual([E4]);
    });

    it('compares sources by value: equal copies are no change', () => {
      const copy = JSON.parse(JSON.stringify(withSources([policy, guide]))) as JourneySnapshot;
      expect(isEmptyDiff(diffSnapshots(withSources([policy, guide]), copy))).toBe(true);
    });
  });

  describe('pictures, feelings, status and touchpoints on a step (M8)', () => {
    const scene: Picture = {
      kind: 'scene',
      recipe: {
        v: 1,
        setting: { kind: 'ward', light: 'morning' },
        people: [{ who: id(140), at: 'bed' }],
        props: [],
      },
      description: 'Grace on the ward.',
    };
    const withStep = (patch: Partial<Element>): JourneySnapshot =>
      withParts({ elements: edit(baseElements(), E4, patch) });
    const fieldsOf = (before: JourneySnapshot, after: JourneySnapshot): unknown =>
      diffSnapshots(before, after).elements.changed[0]?.fields;

    it('reports each new field going from absent to present, by name', () => {
      const values: Partial<Element> = {
        picture: scene,
        feeling: { score: -1, word: 'Worried', basis: 'anecdote' },
        status: 'planned',
        plannedFor: 'Q1 2027',
        touchpointIds: [id(130), id(131)],
      };
      expect(fieldsOf(base(), withStep(values))).toStrictEqual([
        { field: 'feeling', before: undefined, after: values.feeling },
        { field: 'picture', before: undefined, after: scene },
        { field: 'plannedFor', before: undefined, after: 'Q1 2027' },
        { field: 'status', before: undefined, after: 'planned' },
        { field: 'touchpointIds', before: undefined, after: [id(130), id(131)] },
      ]);
      expect(fieldsOf(withStep(values), base())).toHaveLength(5);
    });

    it('compares a picture deeply, down to one key of its recipe', () => {
      const lit = {
        ...scene,
        recipe: { ...scene.recipe, setting: { kind: 'ward', light: 'dusk' } },
      };
      expect(fieldsOf(withStep({ picture: scene }), withStep({ picture: lit }))).toStrictEqual([
        { field: 'picture', before: scene, after: lit },
      ]);
      const copy = JSON.parse(JSON.stringify(withStep({ picture: scene }))) as JourneySnapshot;
      expect(isEmptyDiff(diffSnapshots(withStep({ picture: scene }), copy))).toBe(true);
    });

    it('reports a new order of the same touchpoints as a change', () => {
      expect(
        fieldsOf(
          withStep({ touchpointIds: [id(130), id(131)] }),
          withStep({ touchpointIds: [id(131), id(130)] }),
        ),
      ).toStrictEqual([
        { field: 'touchpointIds', before: [id(130), id(131)], after: [id(131), id(130)] },
      ]);
    });

    it('reports a feeling whose score alone changed', () => {
      const feeling = { score: 1, word: 'Content', basis: 'qualitative' } as const;
      expect(
        fieldsOf(withStep({ feeling }), withStep({ feeling: { ...feeling, score: 2 } })),
      ).toStrictEqual([{ field: 'feeling', before: feeling, after: { ...feeling, score: 2 } }]);
    });
  });

  describe('touchpoints and the cast (M8)', () => {
    const phone: Touchpoint = { id: id(130), name: 'GP phone line', kind: 'channel' };
    const letter: Touchpoint = { id: id(131), name: 'Discharge letter', kind: 'document' };
    const grace: CastMember = { id: id(140), name: 'Grace', role: 'Older person', look: {} };
    const amara: CastMember = { id: id(141), name: 'Amara', role: 'Carer', look: {} };
    const withRegistry = (touchpoints: Touchpoint[], cast: CastMember[]): JourneySnapshot => ({
      ...base(),
      ...(touchpoints.length === 0 ? {} : { touchpoints: keyed(touchpoints) }),
      ...(cast.length === 0 ? {} : { cast: keyed(cast) }),
    });

    it('reports touchpoints and cast members added and removed, by id', () => {
      const diff = diffSnapshots(withRegistry([letter], [amara]), withRegistry([phone], [grace]));
      expect(diff.touchpoints).toStrictEqual({ added: [phone], removed: [letter], changed: [] });
      expect(diff.cast).toStrictEqual({ added: [grace], removed: [amara], changed: [] });
      expect(
        diffSnapshots(base(), withRegistry([letter, phone], [])).touchpoints.added,
      ).toStrictEqual([phone, letter]);
    });

    it('reports every field of a changed touchpoint or cast member', () => {
      const renamed = { ...phone, name: 'GP line', description: 'The surgery.' };
      const looked = { ...grace, look: { hair: 'grey' } };
      const diff = diffSnapshots(withRegistry([phone], [grace]), withRegistry([renamed], [looked]));
      expect(diff.touchpoints.changed).toStrictEqual([
        {
          id: phone.id,
          before: phone,
          after: renamed,
          fields: [
            { field: 'description', before: undefined, after: 'The surgery.' },
            { field: 'name', before: 'GP phone line', after: 'GP line' },
          ],
        },
      ]);
      expect(diff.cast.changed).toStrictEqual([
        {
          id: grace.id,
          before: grace,
          after: looked,
          fields: [{ field: 'look', before: {}, after: { hair: 'grey' } }],
        },
      ]);
    });

    it('finds nothing between a registry and a copy of it, and treats none as empty', () => {
      const full = withRegistry([phone, letter], [grace]);
      const copy = JSON.parse(JSON.stringify(full)) as JourneySnapshot;
      expect(diffSnapshots(full, copy)).toStrictEqual(EMPTY);
      expect(diffSnapshots(base(), withRegistry([], []))).toStrictEqual(EMPTY);
    });
  });

  describe('links', () => {
    it('reports an added link', () => {
      const added = link(K2, E2, E3, 'handoff');

      const diff = diffSnapshots(base(), withParts({ links: [link(K1, E1, E2), added] }));

      expect(diff).toStrictEqual({ ...EMPTY, links: { ...EMPTY.links, added: [added] } });
    });

    it('reports a removed link', () => {
      const diff = diffSnapshots(base(), withParts({ links: [] }));

      expect(diff).toStrictEqual({
        ...EMPTY,
        links: { ...EMPTY.links, removed: [link(K1, E1, E2)] },
      });
    });

    it('reports a changed link field by field', () => {
      const after = withParts({ links: [link(K1, E1, E3, 'escalation')] });

      expect(diffSnapshots(base(), after).links.changed).toStrictEqual([
        {
          id: K1,
          before: link(K1, E1, E2),
          after: link(K1, E1, E3, 'escalation'),
          fields: [
            { field: 'kind', before: 'flow', after: 'escalation' },
            { field: 'to', before: E2, after: E3 },
          ],
        },
      ]);
    });
  });

  describe('outcomes', () => {
    it('reports an added outcome', () => {
      const added = outcome(O2, S2, 'I get home the same day');
      const diff = diffSnapshots(
        base(),
        withParts({ outcomes: [outcome(O1, S1, 'I feel safe on arrival'), added] }),
      );

      expect(diff).toStrictEqual({ ...EMPTY, outcomes: { ...EMPTY.outcomes, added: [added] } });
    });

    it('reports a removed outcome', () => {
      const diff = diffSnapshots(base(), withParts({ outcomes: [] }));

      expect(diff).toStrictEqual({
        ...EMPTY,
        outcomes: { ...EMPTY.outcomes, removed: [outcome(O1, S1, 'I feel safe on arrival')] },
      });
    });

    it('reports changed fields, with metric ids compared in order and stage as a plain field', () => {
      const after = withParts({
        outcomes: [{ ...outcome(O1, S2, 'I feel safe'), metricIds: [M2, M1] }],
      });

      expect(diffSnapshots(base(), after).outcomes.changed[0]?.fields).toStrictEqual([
        { field: 'metricIds', before: [M1, M2], after: [M2, M1] },
        { field: 'stageId', before: S1, after: S2 },
        { field: 'statement', before: 'I feel safe on arrival', after: 'I feel safe' },
      ]);
    });
  });

  describe('detail pages', () => {
    it('reports an added page, and its element’s new detailIds as a field change', () => {
      const added = page(P2, E1, 'Arrival checklist');
      const after = withParts({
        elements: edit(baseElements(), E1, { detailIds: [P2] }),
        pages: [page(P1, E4, 'Transport booking'), added],
      });

      const diff = diffSnapshots(base(), after);

      expect(diff.detailPages).toStrictEqual({ added: [added], removed: [], changed: [] });
      expect(diff.elements.changed).toStrictEqual([
        {
          id: E1,
          before: element(E1, S1, L1, 0, 'Arrive'),
          after: element(E1, S1, L1, 0, 'Arrive', { detailIds: [P2] }),
          fields: [{ field: 'detailIds', before: undefined, after: [P2] }],
        },
      ]);
      expect(diff.elements.moved).toStrictEqual([]);
    });

    it('reports a removed page, and its element losing detailIds', () => {
      const after = withParts({
        elements: baseElements().map((item) =>
          item.id === E4 ? without(item, 'detailIds') : item,
        ),
        pages: [],
      });

      const diff = diffSnapshots(base(), after);

      expect(diff.detailPages.removed).toStrictEqual([page(P1, E4, 'Transport booking')]);
      expect(diff.elements.changed[0]?.fields).toStrictEqual([
        { field: 'detailIds', before: [P1], after: undefined },
      ]);
    });

    it('reports a page reorder as a change to the element’s detailIds only', () => {
      const pages = [page(P1, E4, 'Transport booking'), page(P2, E4, 'Escalation')];
      const before = withParts({
        elements: edit(baseElements(), E4, { detailIds: [P1, P2] }),
        pages,
      });
      const after = withParts({
        elements: edit(baseElements(), E4, { detailIds: [P2, P1] }),
        pages,
      });

      const diff = diffSnapshots(before, after);

      expect(diff).toStrictEqual({
        ...EMPTY,
        elements: {
          ...EMPTY.elements,
          changed: [
            {
              id: E4,
              before: { ...find(baseElements(), E4), detailIds: [P1, P2] },
              after: { ...find(baseElements(), E4), detailIds: [P2, P1] },
              fields: [{ field: 'detailIds', before: [P1, P2], after: [P2, P1] }],
            },
          ],
        },
      });
    });

    it('reports changed page fields, with refs compared deeply', () => {
      const changedPage: DetailPage = {
        ...page(P1, E4, 'Booking transport'),
        refs: [{ label: 'Transport API', system: 'PTS', url: 'https://pts.example/api' }],
      };

      const diff = diffSnapshots(base(), withParts({ pages: [changedPage] }));

      expect(diff.detailPages.changed).toStrictEqual([
        {
          id: P1,
          before: page(P1, E4, 'Transport booking'),
          after: changedPage,
          fields: [
            {
              field: 'refs',
              before: [{ label: 'Transport API', system: 'PTS' }],
              after: [{ label: 'Transport API', system: 'PTS', url: 'https://pts.example/api' }],
            },
            { field: 'title', before: 'Transport booking', after: 'Booking transport' },
          ],
        },
      ]);
    });
  });

  describe('purpose', () => {
    it('reports an added purpose, with its hard limits added too', () => {
      const added = purpose([hardLimit(H1, 'Never discharge without a plan')]);
      const before = withParts({ purpose: undefined });
      const after = withParts({ purpose: added });

      expect(diffSnapshots(before, after)).toStrictEqual({
        ...EMPTY,
        purpose: { added },
        hardLimits: {
          ...EMPTY.hardLimits,
          added: [hardLimit(H1, 'Never discharge without a plan')],
        },
      });
    });

    it('reports a removed purpose, with its hard limits removed too', () => {
      const diff = diffSnapshots(base(), withParts({ purpose: undefined }));

      expect(diff).toStrictEqual({
        ...EMPTY,
        purpose: { removed: purpose(baseHardLimits()) },
        hardLimits: { ...EMPTY.hardLimits, removed: baseHardLimits() },
      });
    });

    it('reports changed text fields, and only those', () => {
      const after = withParts({
        purpose: purpose(baseHardLimits(), { intent: 'No avoidable admissions.', operations: '' }),
      });

      expect(diffSnapshots(base(), after)).toStrictEqual({
        ...EMPTY,
        purpose: {
          changed: {
            id: PURPOSE,
            before: purpose(baseHardLimits()),
            after: purpose(baseHardLimits(), {
              intent: 'No avoidable admissions.',
              operations: '',
            }),
            fields: [
              {
                field: 'intent',
                before: 'Fewer avoidable admissions.',
                after: 'No avoidable admissions.',
              },
              { field: 'operations', before: 'A single front door.', after: '' },
            ],
          },
        },
      });
    });

    it('a change to hard limits alone is not a purpose change', () => {
      const after = withParts({ purpose: purpose(baseHardLimits().slice(0, 2)) });

      const diff = diffSnapshots(base(), after);

      expect(diff.purpose).toStrictEqual({});
      expect(diff.hardLimits.removed.map((item) => item.id)).toStrictEqual([H3]);
    });

    it('a purpose with a new id is a change of its `id` field', () => {
      const newId = id(85);
      const after = withParts({ purpose: purpose(baseHardLimits(), { id: newId }) });

      const diff = diffSnapshots(base(), after);

      expect(diff.purpose.changed?.id).toBe(PURPOSE);
      expect(diff.purpose.changed?.fields).toStrictEqual([
        { field: 'id', before: PURPOSE, after: newId },
      ]);
      expect(diff.hardLimits).toStrictEqual(EMPTY.hardLimits);
    });
  });

  describe('hard limits', () => {
    it('reports an added hard limit', () => {
      const added = hardLimit(H4, 'Check medicines before discharge', [E3]);

      const diff = diffSnapshots(
        base(),
        withParts({ purpose: purpose([...baseHardLimits(), added]) }),
      );

      expect(diff).toStrictEqual({
        ...EMPTY,
        hardLimits: { ...EMPTY.hardLimits, added: [added] },
      });
    });

    it('reports a removed hard limit', () => {
      const diff = diffSnapshots(
        base(),
        withParts({ purpose: purpose(baseHardLimits().slice(1)) }),
      );

      expect(diff.hardLimits).toStrictEqual({
        added: [],
        removed: [find(baseHardLimits(), H1)],
        changed: [],
        moved: [],
      });
    });

    it('reports changed text and appliesTo', () => {
      const after = withParts({
        purpose: purpose(
          edit(baseHardLimits(), H2, { text: 'Always tell the family first', appliesTo: [E4, S2] }),
        ),
      });

      expect(diffSnapshots(base(), after).hardLimits.changed).toStrictEqual([
        {
          id: H2,
          before: hardLimit(H2, 'Always tell the family', [E4]),
          after: hardLimit(H2, 'Always tell the family first', [E4, S2]),
          fields: [
            { field: 'appliesTo', before: [E4], after: [E4, S2] },
            {
              field: 'text',
              before: 'Always tell the family',
              after: 'Always tell the family first',
            },
          ],
        },
      ]);
    });

    it('reports swapped hard limits as moved, by their index in the purpose', () => {
      const [h1, h2, h3] = baseHardLimits();
      if (h1 === undefined || h2 === undefined || h3 === undefined) {
        throw new Error('fixture');
      }

      const diff = diffSnapshots(base(), withParts({ purpose: purpose([h2, h1, h3]) }));

      expect(diff).toStrictEqual({
        ...EMPTY,
        hardLimits: {
          ...EMPTY.hardLimits,
          moved: [
            { id: H1, fromIndex: 0, toIndex: 1 },
            { id: H2, fromIndex: 1, toIndex: 0 },
          ],
        },
      });
    });

    it('A, B, C to B, C, A moves all three hard limits', () => {
      const [h1, h2, h3] = baseHardLimits();
      if (h1 === undefined || h2 === undefined || h3 === undefined) {
        throw new Error('fixture');
      }

      const diff = diffSnapshots(base(), withParts({ purpose: purpose([h2, h3, h1]) }));

      expect(diff.hardLimits.moved).toStrictEqual([
        { id: H1, fromIndex: 0, toIndex: 2 },
        { id: H2, fromIndex: 1, toIndex: 0 },
        { id: H3, fromIndex: 2, toIndex: 1 },
      ]);
    });

    it('inserting a hard limit at the front is one add and no moves', () => {
      const added = hardLimit(H4, 'Check medicines before discharge');

      const diff = diffSnapshots(
        base(),
        withParts({ purpose: purpose([added, ...baseHardLimits()]) }),
      );

      expect(diff.hardLimits).toStrictEqual({
        added: [added],
        removed: [],
        changed: [],
        moved: [],
      });
    });

    it('removing the first hard limit is one remove and no moves', () => {
      const diff = diffSnapshots(
        base(),
        withParts({ purpose: purpose(baseHardLimits().slice(1)) }),
      );

      expect(diff.hardLimits.moved).toStrictEqual([]);
    });
  });

  describe('journey', () => {
    it('is null when nothing on the journey differs', () => {
      expect(diffSnapshots(base(), base()).journey).toBeNull();
    });

    it('reports a changed name', () => {
      const before = base();
      const after = withParts({ journey: { name: 'Hospital to home' } });

      expect(diffSnapshots(before, after).journey).toStrictEqual({
        id: JOURNEY,
        before: before.journey,
        after: after.journey,
        fields: [{ field: 'name', before: 'Admission to home', after: 'Hospital to home' }],
      });
    });

    it('reports gap threshold and an official version appearing, sorted by field', () => {
      const version = id(600);
      const after = withParts({ journey: { officialVersionId: version, gapThreshold: 5 } });

      expect(diffSnapshots(base(), after).journey?.fields).toStrictEqual([
        { field: 'gapThreshold', before: 3, after: 5 },
        { field: 'officialVersionId', before: undefined, after: version },
      ]);
    });

    it('never compares stageIds or laneIds: stage and lane moves cover them', () => {
      const after = withParts({
        stages: [stage(S1, 1, 'Admission'), stage(S2, 0, 'Discharge')],
        lanes: [lane(L1, 1, 'Patient', 'person'), lane(L2, 0, 'Ward team')],
      });

      const diff = diffSnapshots(base(), after);

      expect(after.journey.stageIds).toStrictEqual([S2, S1]);
      expect(diff.journey).toBeNull();
    });
  });

  describe('determinism and purity', () => {
    it('sorts every list by id, whatever order the records are in', () => {
      const ids = [id(203), id(201), id(202)];
      const before = withParts({
        elements: [
          ...baseElements(),
          element(id(103), S2, L1, 0, 'X'),
          element(id(101), S2, L1, 1, 'Y'),
        ],
      });
      const after = withParts({
        elements: [
          ...baseElements(),
          ...ids.map((elementId, slot) => element(elementId, S2, L1, slot, 'New')),
        ],
        stages: [stage(S2, 0, 'Discharge'), stage(S1, 1, 'Admission')],
      });

      const diff = diffSnapshots(before, after);

      expect(diff.elements.added.map((item) => item.id)).toStrictEqual([id(201), id(202), id(203)]);
      expect(diff.elements.removed.map((item) => item.id)).toStrictEqual([id(101), id(103)]);
      expect(diff.stages.moved.map((item) => item.id)).toStrictEqual([S1, S2]);
    });

    it('gives the same result every time', () => {
      const after = withParts({
        elements: edit(edit(baseElements(), E1, { slot: 1, title: 'Arrival' }), E2, { slot: 0 }),
        purpose: purpose(baseHardLimits().reverse(), { identity: 'Home first.' }),
      });

      expect(diffSnapshots(base(), after)).toStrictEqual(diffSnapshots(base(), after));
    });

    it('accepts deep-frozen inputs and leaves them unchanged', () => {
      const before = deepFreeze(base());
      const after = deepFreeze(
        withParts({
          elements: edit(baseElements(), E3, { stageId: S2, laneId: L2, slot: 1, title: 'Plan' }),
          purpose: purpose(baseHardLimits().slice(1)),
        }),
      );
      const beforeJson = JSON.stringify(before);
      const afterJson = JSON.stringify(after);

      expect(() => diffSnapshots(before, after)).not.toThrow();
      expect(JSON.stringify(before)).toBe(beforeJson);
      expect(JSON.stringify(after)).toBe(afterJson);
    });
  });
});

// --- isEmptyDiff -------------------------------------------------------------------------------

describe('isEmptyDiff', () => {
  it('is true for identical snapshots', () => {
    expect(isEmptyDiff(diffSnapshots(base(), base()))).toBe(true);
    expect(isEmptyDiff(EMPTY)).toBe(true);
  });

  const sampleStage = stage(S3, 2, 'Home');
  const sampleLane = lane(L3, 2, 'Transport');
  const sampleElement = element(E5, S1, L1, 3, 'Go home');
  const sampleLink = link(K2, E2, E3);
  const sampleOutcome = outcome(O2, S2, 'Home the same day');
  const samplePage = page(P2, E1, 'Checklist');
  const samplePurpose = purpose([]);
  const sampleHardLimit = hardLimit(H4, 'Check medicines');
  const sampleTouchpoint: Touchpoint = { id: id(130), name: '111', kind: 'channel' };
  const sampleMember: CastMember = { id: id(140), name: 'Grace', role: 'Older person', look: {} };
  const changed = <T extends { id: Id }>(item: T): Changed<T> => ({
    id: item.id,
    before: item,
    after: item,
    fields: [{ field: 'name', before: 'a', after: 'b' }],
  });
  const reordered = { id: S3, fromIndex: 0, toIndex: 1 };
  const position = { stageId: S1, laneId: L1, slot: 0 };

  const parts: [string, (diff: SnapshotDiff) => void][] = [
    ['journey', (d) => (d.journey = changed(base().journey))],
    ['stages.added', (d) => d.stages.added.push(sampleStage)],
    ['stages.removed', (d) => d.stages.removed.push(sampleStage)],
    ['stages.changed', (d) => d.stages.changed.push(changed(sampleStage))],
    ['stages.moved', (d) => d.stages.moved.push(reordered)],
    ['lanes.added', (d) => d.lanes.added.push(sampleLane)],
    ['lanes.removed', (d) => d.lanes.removed.push(sampleLane)],
    ['lanes.changed', (d) => d.lanes.changed.push(changed(sampleLane))],
    ['lanes.moved', (d) => d.lanes.moved.push(reordered)],
    ['elements.added', (d) => d.elements.added.push(sampleElement)],
    ['elements.removed', (d) => d.elements.removed.push(sampleElement)],
    ['elements.changed', (d) => d.elements.changed.push(changed(sampleElement))],
    [
      'elements.moved',
      (d) => d.elements.moved.push({ id: E5, from: position, to: { ...position, slot: 1 } }),
    ],
    ['links.added', (d) => d.links.added.push(sampleLink)],
    ['links.removed', (d) => d.links.removed.push(sampleLink)],
    ['links.changed', (d) => d.links.changed.push(changed(sampleLink))],
    ['outcomes.added', (d) => d.outcomes.added.push(sampleOutcome)],
    ['outcomes.removed', (d) => d.outcomes.removed.push(sampleOutcome)],
    ['outcomes.changed', (d) => d.outcomes.changed.push(changed(sampleOutcome))],
    ['detailPages.added', (d) => d.detailPages.added.push(samplePage)],
    ['detailPages.removed', (d) => d.detailPages.removed.push(samplePage)],
    ['detailPages.changed', (d) => d.detailPages.changed.push(changed(samplePage))],
    ['purpose.added', (d) => (d.purpose.added = samplePurpose)],
    ['purpose.removed', (d) => (d.purpose.removed = samplePurpose)],
    ['purpose.changed', (d) => (d.purpose.changed = changed(samplePurpose))],
    ['hardLimits.added', (d) => d.hardLimits.added.push(sampleHardLimit)],
    ['hardLimits.removed', (d) => d.hardLimits.removed.push(sampleHardLimit)],
    ['hardLimits.changed', (d) => d.hardLimits.changed.push(changed(sampleHardLimit))],
    ['hardLimits.moved', (d) => d.hardLimits.moved.push(reordered)],
    ['touchpoints.added', (d) => d.touchpoints.added.push(sampleTouchpoint)],
    ['touchpoints.removed', (d) => d.touchpoints.removed.push(sampleTouchpoint)],
    ['touchpoints.changed', (d) => d.touchpoints.changed.push(changed(sampleTouchpoint))],
    ['cast.added', (d) => d.cast.added.push(sampleMember)],
    ['cast.removed', (d) => d.cast.removed.push(sampleMember)],
    ['cast.changed', (d) => d.cast.changed.push(changed(sampleMember))],
  ];

  it.each(parts)('is false when only %s is set', (_part, setPart) => {
    const diff = diffSnapshots(base(), base());
    setPart(diff);

    expect(isEmptyDiff(diff)).toBe(false);
  });

  it('covers every list in the diff', () => {
    // 31 lists, the journey and the three purpose keys.
    expect(parts).toHaveLength(35);
  });

  it('is false for a diff of real snapshots that differ', () => {
    expect(isEmptyDiff(diffSnapshots(base(), withParts({ links: [] })))).toBe(false);
  });
});

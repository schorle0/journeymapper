import { describe, expect, it } from 'vitest';

import { checkInvariants } from '../invariants.js';
import {
  applyInverse,
  codeOf,
  entityAt,
  fixedActor,
  fixedFreshness,
  fixtureId,
  fixtureSources,
  IDS,
  mustApply,
  richJourneySnapshot,
  smallJourneySnapshot,
  sourcedJourneyCommands,
  sourcedJourneySnapshot,
  STALE_CHECKED_AT,
} from '../testing/index.js';
import type { Command, Element, Freshness, JourneySnapshot, Source } from '../types.js';
import { apply, applyAll } from './index.js';

// Unit tests for the source commands (D38, CONTEXT-CONTRACT 2.2): addSource, updateSource and
// removeSource, and the sources that addElement carries and that removeElement, removeStage and
// removeLane take with the element and give back on undo.

const S = smallJourneySnapshot;
const R = richJourneySnapshot;
const SRC = sourcedJourneySnapshot;
const E = IDS.elements;
const { dischargePolicy, frailtyGuidance, sharingAgreement, medicinesSop } = fixtureSources;
const missing = fixtureId(999);

type SourcePatch = Extract<Command, { type: 'updateSource' }>['patch'];

function newSource(n: number, fields: Partial<Source> = {}): Source {
  return { id: fixtureId(n), label: `Source ${n}`, freshness: fixedFreshness, ...fields };
}

function sourcesOf(snapshot: JourneySnapshot, elementId: string): Source[] | undefined {
  return entityAt(snapshot.elements, elementId).sources;
}

function withElement(snapshot: JourneySnapshot, element: Element): JourneySnapshot {
  return { ...snapshot, elements: { ...snapshot.elements, [element.id]: element } };
}

/** Applies the command, then its inverse: the snapshot must come back exactly, and stay sound. */
function expectRoundTrip(snapshot: JourneySnapshot, cmd: Command): void {
  const result = mustApply(snapshot, cmd);
  expect(checkInvariants(result.snapshot)).toStrictEqual([]);
  const back = applyInverse(result.snapshot, result.inverse);
  expect(back).toStrictEqual(snapshot);
  expect(checkInvariants(back)).toStrictEqual([]);
}

function failure(snapshot: JourneySnapshot, cmd: Command): { code: string; message: string } {
  const result = apply(snapshot, cmd, fixedActor);
  if (result.ok) {
    throw new Error(`${cmd.type} was expected to fail.`);
  }
  return result.error;
}

const notFoundSource = (id: string): string =>
  `There is no source with the id ${id}. Check the id and send the command again.`;

describe('the sourced fixture', () => {
  it('adds four sources to the rich journey, in order, and stays sound', () => {
    expect(checkInvariants(SRC)).toStrictEqual([]);
    expect(sourcesOf(SRC, E.assessFrailty)).toStrictEqual([frailtyGuidance, dischargePolicy]);
    expect(sourcesOf(SRC, E.admissionCheck)).toStrictEqual([medicinesSop]);
    expect(sourcesOf(SRC, E.leaveWard)).toStrictEqual([sharingAgreement]);
    expect(sharingAgreement.freshness.verifiedAt).toBe(STALE_CHECKED_AT);
    // Everything else is the rich journey as it was.
    for (const element of Object.values(SRC.elements)) {
      const { sources, ...rest } = element;
      expect(rest).toStrictEqual(R.elements[element.id]);
      expect(sources === undefined || sources.length > 0).toBe(true);
    }
    expect({ ...SRC, elements: R.elements }).toStrictEqual(R);
  });

  it('leaves the elements without sources with no sources key at all', () => {
    expect(Object.hasOwn(entityAt(SRC.elements, E.bookTransport), 'sources')).toBe(false);
  });
});

describe('addSource', () => {
  it('adds the first source of an element and creates its sources', () => {
    const source = newSource(150, { url: 'https://example.org/p', system: 'Notion' });
    const result = mustApply(S, { type: 'addSource', elementId: E.leaveWard, source });
    expect(result.snapshot).toStrictEqual({
      ...S,
      elements: {
        ...S.elements,
        [E.leaveWard]: { ...entityAt(S.elements, E.leaveWard), sources: [source] },
      },
    });
    expect(result.events).toStrictEqual([{ type: 'changed', entity: 'element', id: E.leaveWard }]);
    expect(result.inverse).toStrictEqual([{ type: 'removeSource', sourceId: source.id }]);
  });

  it('adds at the end by default, and at an index from the front to the end', () => {
    const source = newSource(150);
    const idsAfter = (index?: number): string[] | undefined =>
      sourcesOf(
        mustApply(SRC, {
          type: 'addSource',
          elementId: E.assessFrailty,
          source,
          ...(index === undefined ? {} : { index }),
        }).snapshot,
        E.assessFrailty,
      )?.map(({ id }) => id);
    const [first, second] = [frailtyGuidance.id, dischargePolicy.id];
    expect(idsAfter()).toStrictEqual([first, second, source.id]);
    expect(idsAfter(0)).toStrictEqual([source.id, first, second]);
    expect(idsAfter(1)).toStrictEqual([first, source.id, second]);
    expect(idsAfter(2)).toStrictEqual([first, second, source.id]);
  });

  it('keeps the source as given, and leaves out a link or a system sent as undefined', () => {
    const spaced = newSource(150, { label: '  Discharge policy ', url: 'C:\\Policies\\a.docx' });
    expect(
      sourcesOf(
        mustApply(S, { type: 'addSource', elementId: E.leaveWard, source: spaced }).snapshot,
        E.leaveWard,
      ),
    ).toStrictEqual([spaced]);
    const sent = { ...newSource(151), url: undefined, system: undefined };
    const result = mustApply(S, { type: 'addSource', elementId: E.leaveWard, source: sent });
    const [stored] = sourcesOf(result.snapshot, E.leaveWard) ?? [];
    expect(stored).toStrictEqual(newSource(151));
    expect(Object.keys(stored ?? {})).toStrictEqual(['id', 'label', 'freshness']);
    expect(checkInvariants(result.snapshot)).toStrictEqual([]);
  });

  it('rejects a missing element with NOT_FOUND', () => {
    expect(
      failure(S, { type: 'addSource', elementId: missing, source: newSource(150) }),
    ).toStrictEqual({
      code: 'NOT_FOUND',
      message: `There is no element with the id ${missing}. Check the id and send the command again.`,
    });
  });

  it('rejects the id of a source on another element with DUPLICATE_ID', () => {
    const cmd: Command = {
      type: 'addSource',
      elementId: E.leaveWard,
      source: newSource(150, { id: dischargePolicy.id }),
    };
    expect(failure(SRC, cmd)).toStrictEqual({
      code: 'DUPLICATE_ID',
      message:
        `The id ${dischargePolicy.id} is already used by the source "Discharge policy" on the ` +
        'element "Ready to go home?". Give the source "Source 150" a new id.',
    });
  });

  it('rejects the id of a source on the same element with DUPLICATE_ID', () => {
    const cmd: Command = { type: 'addSource', elementId: E.assessFrailty, source: frailtyGuidance };
    expect(codeOf(apply(SRC, cmd, fixedActor))).toBe('DUPLICATE_ID');
  });

  it('takes an id that another kind of entity has: only sources must not share one', () => {
    // The contract's DUPLICATE_ID is for an id that a source of the snapshot already has.
    expectRoundTrip(SRC, {
      type: 'addSource',
      elementId: E.leaveWard,
      source: newSource(150, { id: E.assessFrailty }),
    });
  });

  it('rejects an index past the source count with INVALID_POSITION', () => {
    const cmd: Command = {
      type: 'addSource',
      elementId: E.assessFrailty,
      source: newSource(150),
      index: 3,
    };
    expect(failure(SRC, cmd)).toStrictEqual({
      code: 'INVALID_POSITION',
      message:
        'The source "Source 150" can\'t go at position 3: the element "Ready to go home?" has ' +
        '2 sources, so use a position from 0 to 2.',
    });
    expect(failure(SRC, { ...cmd, elementId: E.leaveWard, index: 2 }).message).toContain(
      'has 1 source, so use a position from 0 to 1.',
    );
    expect(failure(S, { ...cmd, elementId: E.leaveWard, index: 1 }).message).toContain(
      'has 0 sources, so use a position from 0 to 0.',
    );
  });

  it('checks NOT_FOUND, then DUPLICATE_ID, then INVALID_POSITION', () => {
    const taken = newSource(150, { id: dischargePolicy.id });
    expect(
      codeOf(
        apply(SRC, { type: 'addSource', elementId: missing, source: taken, index: 9 }, fixedActor),
      ),
    ).toBe('NOT_FOUND');
    expect(
      codeOf(
        apply(
          SRC,
          { type: 'addSource', elementId: E.leaveWard, source: taken, index: 9 },
          fixedActor,
        ),
      ),
    ).toBe('DUPLICATE_ID');
  });

  it('rejects through the schema a label with a line break, a blank label and a long system', () => {
    const add = (fields: Partial<Source>): Command => ({
      type: 'addSource',
      elementId: E.leaveWard,
      source: newSource(150, fields),
    });
    expect(failure(S, add({ label: 'Discharge\npolicy' }))).toStrictEqual({
      code: 'INVALID_COMMAND',
      message: "The command isn't valid. source.label: must be on one line, with no line breaks",
    });
    expect(failure(S, add({ label: '   ' })).message).toBe(
      "The command isn't valid. source.label: must not be blank",
    );
    expect(codeOf(apply(S, add({ system: 's'.repeat(101) }), fixedActor))).toBe('INVALID_COMMAND');
    expect(codeOf(apply(S, add({ system: 'Share\u2029Point' }), fixedActor))).toBe(
      'INVALID_COMMAND',
    );
    expect(codeOf(apply(S, add({ url: '' }), fixedActor))).toBe('INVALID_COMMAND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, { type: 'addSource', elementId: E.leaveWard, source: newSource(150) });
    for (const index of [0, 1, 2]) {
      expectRoundTrip(SRC, {
        type: 'addSource',
        elementId: E.assessFrailty,
        source: newSource(150),
        index,
      });
    }
  });
});

describe('updateSource', () => {
  const update = (sourceId: string, patch: SourcePatch): Command => ({
    type: 'updateSource',
    sourceId,
    patch,
  });
  const checked: Freshness = {
    verifiedAt: '2026-11-01T09:30:00.000Z',
    verifiedBy: { kind: 'assistant', client: 'claude-code' },
  };

  it('sets each field it is given and leaves the others, in the same place', () => {
    const result = mustApply(
      SRC,
      update(dischargePolicy.id, { label: 'Discharge policy v4', system: 'Notion' }),
    );
    expect(sourcesOf(result.snapshot, E.assessFrailty)).toStrictEqual([
      frailtyGuidance,
      { ...dischargePolicy, label: 'Discharge policy v4', system: 'Notion' },
    ]);
    expect(result.events).toStrictEqual([
      { type: 'changed', entity: 'element', id: E.assessFrailty },
    ]);
    expect(result.inverse).toStrictEqual([
      update(dischargePolicy.id, { label: 'Discharge policy', system: 'SharePoint' }),
    ]);
    expect({
      ...result.snapshot,
      elements: {
        ...result.snapshot.elements,
        [E.assessFrailty]: entityAt(SRC.elements, E.assessFrailty),
      },
    }).toStrictEqual(SRC);
  });

  it('removes the link or the system for null, and its inverse puts them back', () => {
    const result = mustApply(SRC, update(dischargePolicy.id, { url: null, system: null }));
    const [, changed] = sourcesOf(result.snapshot, E.assessFrailty) ?? [];
    expect(changed).toStrictEqual({
      id: dischargePolicy.id,
      label: 'Discharge policy',
      freshness: fixedFreshness,
    });
    expect(Object.hasOwn(changed ?? {}, 'url')).toBe(false);
    expect(result.inverse).toStrictEqual([
      update(dischargePolicy.id, {
        url: 'https://example.org/sharepoint/discharge-policy',
        system: 'SharePoint',
      }),
    ]);
  });

  it('gives null back for a link or a system the source did not have', () => {
    const result = mustApply(
      SRC,
      update(medicinesSop.id, { url: 'https://example.org/sop', system: 'Q-Pulse' }),
    );
    expect(sourcesOf(result.snapshot, E.admissionCheck)).toStrictEqual([
      { ...medicinesSop, url: 'https://example.org/sop', system: 'Q-Pulse' },
    ]);
    expect(result.inverse).toStrictEqual([update(medicinesSop.id, { url: null, system: null })]);
    // Removing what isn't there changes nothing, and its inverse still says null.
    const none = mustApply(SRC, update(medicinesSop.id, { url: null }));
    expect(none.snapshot).toBe(SRC);
    expect(none.events).toStrictEqual([]);
    expect(none.inverse).toStrictEqual([update(medicinesSop.id, { url: null })]);
  });

  it('marks a source as checked with a new freshness, and its inverse restores the old one', () => {
    const result = mustApply(SRC, update(sharingAgreement.id, { freshness: checked }));
    expect(sourcesOf(result.snapshot, E.leaveWard)).toStrictEqual([
      { ...sharingAgreement, freshness: checked },
    ]);
    expect(result.inverse).toStrictEqual([
      update(sharingAgreement.id, { freshness: sharingAgreement.freshness }),
    ]);
  });

  it('changes nothing and emits no event for the values the source already has', () => {
    const { label, url, system, freshness } = dischargePolicy;
    const result = mustApply(
      SRC,
      update(dischargePolicy.id, { label, url: url ?? null, system: system ?? null, freshness }),
    );
    expect(result.snapshot).toBe(SRC);
    expect(result.events).toStrictEqual([]);
    expect(result.inverse).toStrictEqual([
      update(dischargePolicy.id, { label, url: url ?? null, system: system ?? null, freshness }),
    ]);
  });

  it('ignores keys that hold undefined, in the patch and in its inverse', () => {
    const result = mustApply(
      SRC,
      update(dischargePolicy.id, { label: 'Policy', url: undefined, system: undefined }),
    );
    expect(result.inverse).toStrictEqual([
      update(dischargePolicy.id, { label: 'Discharge policy' }),
    ]);
    expect(sourcesOf(result.snapshot, E.assessFrailty)?.[1]).toStrictEqual({
      ...dischargePolicy,
      label: 'Policy',
    });
  });

  it('rejects a source no element has with NOT_FOUND', () => {
    expect(failure(SRC, update(missing, { label: 'x' }))).toStrictEqual({
      code: 'NOT_FOUND',
      message: notFoundSource(missing),
    });
    // An element's id is not a source's.
    expect(codeOf(apply(SRC, update(E.assessFrailty, { label: 'x' }), fixedActor))).toBe(
      'NOT_FOUND',
    );
  });

  it('rejects through the schema an empty patch, a null label and a label with a line break', () => {
    expect(codeOf(apply(SRC, update(dischargePolicy.id, {}), fixedActor))).toBe('INVALID_COMMAND');
    const nullLabel = {
      type: 'updateSource',
      sourceId: dischargePolicy.id,
      patch: { label: null },
    };
    expect(codeOf(apply(SRC, nullLabel as unknown as Command, fixedActor))).toBe('INVALID_COMMAND');
    expect(failure(SRC, update(dischargePolicy.id, { label: 'A\r\nB' })).message).toBe(
      "The command isn't valid. patch.label: must be on one line, with no line breaks",
    );
  });

  it('is undone exactly by its inverse', () => {
    for (const patch of [
      { label: 'Renamed' },
      { url: 'https://example.org/new' },
      { url: null },
      { system: 'Notion' },
      { system: null },
      { freshness: checked },
      { label: 'All', url: null, system: 'Teams', freshness: checked },
    ] satisfies SourcePatch[]) {
      for (const source of [dischargePolicy, frailtyGuidance, sharingAgreement, medicinesSop]) {
        expectRoundTrip(SRC, update(source.id, patch));
      }
    }
  });
});

describe('removeSource', () => {
  it('removes a source and keeps the others in their order', () => {
    const result = mustApply(SRC, { type: 'removeSource', sourceId: frailtyGuidance.id });
    expect(sourcesOf(result.snapshot, E.assessFrailty)).toStrictEqual([dischargePolicy]);
    expect(result.events).toStrictEqual([
      { type: 'changed', entity: 'element', id: E.assessFrailty },
    ]);
    expect(result.inverse).toStrictEqual([
      { type: 'addSource', elementId: E.assessFrailty, source: frailtyGuidance, index: 0 },
    ]);
  });

  it('gives the inverse the old index, wherever the source was', () => {
    const three = mustApply(SRC, {
      type: 'addSource',
      elementId: E.assessFrailty,
      source: newSource(150),
    }).snapshot;
    for (const [index, source] of [frailtyGuidance, dischargePolicy, newSource(150)].entries()) {
      const result = mustApply(three, { type: 'removeSource', sourceId: source.id });
      expect(result.inverse).toStrictEqual([
        { type: 'addSource', elementId: E.assessFrailty, source, index },
      ]);
      expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(three);
    }
  });

  it('removes the sources key when the last source goes', () => {
    const result = mustApply(SRC, { type: 'removeSource', sourceId: sharingAgreement.id });
    const element = entityAt(result.snapshot.elements, E.leaveWard);
    expect(Object.hasOwn(element, 'sources')).toBe(false);
    expect(element).toStrictEqual(entityAt(R.elements, E.leaveWard));
    expect(checkInvariants(result.snapshot)).toStrictEqual([]);
  });

  it('rejects a source no element has with NOT_FOUND', () => {
    expect(failure(SRC, { type: 'removeSource', sourceId: missing })).toStrictEqual({
      code: 'NOT_FOUND',
      message: notFoundSource(missing),
    });
    expect(
      codeOf(apply(R, { type: 'removeSource', sourceId: dischargePolicy.id }, fixedActor)),
    ).toBe('NOT_FOUND');
  });

  it('is undone exactly by its inverse', () => {
    for (const source of [dischargePolicy, frailtyGuidance, sharingAgreement, medicinesSop]) {
      expectRoundTrip(SRC, { type: 'removeSource', sourceId: source.id });
    }
  });

  it('frees the id for a new source', () => {
    const removed = mustApply(SRC, { type: 'removeSource', sourceId: dischargePolicy.id }).snapshot;
    expectRoundTrip(removed, {
      type: 'addSource',
      elementId: E.leaveWard,
      source: { ...dischargePolicy, label: 'Moved here' },
    });
  });
});

// --- addElement with sources -------------------------------------------------------------------

describe('addElement with sources', () => {
  const newElement = (sources?: Source[]): Command => ({
    type: 'addElement',
    element: {
      id: fixtureId(160),
      stageId: IDS.stages.goHome,
      laneId: IDS.lanes.ward,
      slot: 0,
      type: 'action',
      title: 'Call the family',
      freshness: fixedFreshness,
      ...(sources === undefined ? {} : { sources }),
    },
  });

  it('adds the element with its sources, in the order given', () => {
    const sources = [newSource(150), newSource(151, { system: 'EPR' })];
    const result = mustApply(SRC, newElement(sources));
    expect(sourcesOf(result.snapshot, fixtureId(160))).toStrictEqual(sources);
    expect(result.events).toStrictEqual([{ type: 'added', entity: 'element', id: fixtureId(160) }]);
    expect(result.inverse).toStrictEqual([{ type: 'removeElement', elementId: fixtureId(160) }]);
    expectRoundTrip(SRC, newElement(sources));
  });

  it('rejects the id of a source on another element with DUPLICATE_ID', () => {
    const cmd = newElement([newSource(150), newSource(151, { id: medicinesSop.id })]);
    expect(failure(SRC, cmd)).toStrictEqual({
      code: 'DUPLICATE_ID',
      message:
        `The id ${medicinesSop.id} is already used by the source "Medicines reconciliation ` +
        'procedure" on the element "Admission check". Give the source "Source 151" a new id.',
    });
  });

  it('rejects two of its own sources with one id, with DUPLICATE_ID', () => {
    const cmd = newElement([newSource(150), newSource(151, { id: fixtureId(150) })]);
    expect(failure(S, cmd)).toStrictEqual({
      code: 'DUPLICATE_ID',
      message: `The element "Call the family" carries two sources with the id ${fixtureId(150)}. Give each source its own id.`,
    });
  });

  it("checks the element's own id first, then its sources' ids, then where it goes", () => {
    const taken = [newSource(150, { id: dischargePolicy.id })];
    const element = (fields: Partial<Element>): Command => {
      const cmd = newElement(taken);
      return cmd.type === 'addElement' ? { ...cmd, element: { ...cmd.element, ...fields } } : cmd;
    };
    expect(failure(SRC, element({ id: E.leaveWard })).message).toContain(
      'is already used by the element "Leave the ward"',
    );
    expect(failure(SRC, element({ stageId: missing })).message).toContain(
      'is already used by the source "Discharge policy"',
    );
  });

  it('rejects an empty list through the schema: an element without sources leaves them out', () => {
    expect(failure(S, newElement([]))).toStrictEqual({
      code: 'INVALID_COMMAND',
      message:
        "The command isn't valid. element.sources: must hold at least one source; leave sources out when there are none",
    });
  });

  it('adds an element without sources as before, with no sources key', () => {
    const result = mustApply(S, newElement());
    expect(Object.hasOwn(entityAt(result.snapshot.elements, fixtureId(160)), 'sources')).toBe(
      false,
    );
  });
});

// --- Removing elements with their sources, and undo ---------------------------------------------

describe('removing elements with sources', () => {
  it('removeElement takes the sources with the element, and its inverse carries them as they were', () => {
    const result = mustApply(SRC, { type: 'removeElement', elementId: E.assessFrailty });
    expect(result.snapshot.elements[E.assessFrailty]).toBeUndefined();
    const [addBack] = result.inverse;
    expect(addBack?.type === 'addElement' && addBack.element.sources).toStrictEqual([
      frailtyGuidance,
      dischargePolicy,
    ]);
    expect(addBack?.type === 'addElement' && Object.hasOwn(addBack.element, 'detailIds')).toBe(
      false,
    );
    expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(SRC);
  });

  it('frees the ids of the sources it removed', () => {
    const removed = mustApply(SRC, { type: 'removeElement', elementId: E.assessFrailty }).snapshot;
    expect(
      codeOf(
        apply(
          removed,
          { type: 'addSource', elementId: E.leaveWard, source: dischargePolicy },
          fixedActor,
        ),
      ),
    ).toBe('OK');
  });

  it('removeStage with cascade takes the sources of its elements, and its inverse gives them back', () => {
    const result = mustApply(SRC, {
      type: 'removeStage',
      stageId: IDS.stages.assess,
      cascade: true,
    });
    const carried = result.inverse.flatMap((cmd) =>
      cmd.type === 'addElement' && cmd.element.sources !== undefined
        ? [[cmd.element.id, cmd.element.sources] as const]
        : [],
    );
    expect(carried).toStrictEqual([[E.assessFrailty, [frailtyGuidance, dischargePolicy]]]);
    expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(SRC);
  });

  it('removeLane with cascade takes the sources of its elements, and its inverse gives them back', () => {
    const result = mustApply(SRC, { type: 'removeLane', laneId: IDS.lanes.ward, cascade: true });
    const carried = result.inverse.flatMap((cmd) =>
      cmd.type === 'addElement' && cmd.element.sources !== undefined
        ? [[cmd.element.id, cmd.element.sources] as const]
        : [],
    );
    expect(carried).toStrictEqual([
      [E.admissionCheck, [medicinesSop]],
      [E.assessFrailty, [frailtyGuidance, dischargePolicy]],
    ]);
    expect(applyInverse(result.snapshot, result.inverse)).toStrictEqual(SRC);
  });

  it('gives the sources back in their order after it was changed', () => {
    // Reorder: remove the first source and add it back at the end.
    const reordered = applyAll(
      SRC,
      [
        { type: 'removeSource', sourceId: frailtyGuidance.id },
        { type: 'addSource', elementId: E.assessFrailty, source: frailtyGuidance },
      ],
      fixedActor,
    );
    if (!reordered.ok) {
      throw new Error(reordered.error.message);
    }
    expect(sourcesOf(reordered.snapshot, E.assessFrailty)).toStrictEqual([
      dischargePolicy,
      frailtyGuidance,
    ]);
    for (const cmd of [
      { type: 'removeElement', elementId: E.assessFrailty },
      { type: 'removeStage', stageId: IDS.stages.assess, cascade: true },
      { type: 'removeLane', laneId: IDS.lanes.ward, cascade: true },
    ] satisfies Command[]) {
      expectRoundTrip(reordered.snapshot, cmd);
    }
  });
});

// --- Older snapshots and the canonical form ----------------------------------------------------

describe('snapshots without sources, and an empty list', () => {
  it('applies to a snapshot from before sources, read back from JSON', () => {
    const older = JSON.parse(JSON.stringify(R)) as JourneySnapshot;
    expect(Object.values(older.elements).some((element) => 'sources' in element)).toBe(false);
    expect(checkInvariants(older)).toStrictEqual([]);
    const built = applyAll(older, [...sourcedJourneyCommands], fixedActor);
    expect(built.ok && built.snapshot).toStrictEqual(SRC);
  });

  it('refuses an empty sources, as it does an empty detailIds: the invariants catch it', () => {
    const element = { ...entityAt(S.elements, E.leaveWard), sources: [] };
    const broken = withElement(S, element);
    const result = apply(
      broken,
      { type: 'renameStage', stageId: IDS.stages.arrive, name: 'A' },
      fixedActor,
    );
    expect(codeOf(result)).toBe('INVARIANT_VIOLATION');
    expect(result.ok ? '' : result.error.message).toContain('SOURCES_EMPTY');
    const pages = withElement(S, { ...entityAt(S.elements, E.leaveWard), detailIds: [] });
    const same = apply(
      pages,
      { type: 'renameStage', stageId: IDS.stages.arrive, name: 'A' },
      fixedActor,
    );
    expect(codeOf(same)).toBe('INVARIANT_VIOLATION');
  });
});

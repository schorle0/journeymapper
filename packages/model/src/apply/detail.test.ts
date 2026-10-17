import { describe, expect, it } from 'vitest';

import { checkInvariants } from '../invariants.js';
import {
  applyInverse,
  codeOf,
  detailedJourneySnapshot,
  entityAt,
  fixedActor,
  fixedFreshness,
  fixtureId,
  fixtureNote,
  fixtureOutcome,
  fixturePages,
  IDS,
  mustApply,
  richJourneySnapshot,
  RICH_IDS,
  smallJourneySnapshot,
} from '../testing/index.js';
import type { Command, DetailPage, Element, Freshness, JourneySnapshot } from '../types.js';
import { apply } from './index.js';

// Unit tests for the detail commands (contract section 3.4): detail pages and child journeys.

const S = smallJourneySnapshot;
const D = detailedJourneySnapshot;
const R = richJourneySnapshot;
const E = IDS.elements;
const { howToAssess, frailtyData } = fixturePages;

type PagePatch = Extract<Command, { type: 'updateDetailPage' }>['patch'];

function messageOf(result: { ok: true } | { ok: false; error: { message: string } }): string {
  return result.ok ? '' : result.error.message;
}

function expectRoundTrip(snapshot: JourneySnapshot, cmd: Command): void {
  const result = mustApply(snapshot, cmd);
  const back = applyInverse(result.snapshot, result.inverse);
  expect(back).toStrictEqual(snapshot);
  expect(checkInvariants(back)).toStrictEqual([]);
}

function notFoundMessage(kind: string, id: string): string {
  return `There is no ${kind} with the id ${id}. Check the id and send the command again.`;
}

function newPage(n: number, fields: Partial<DetailPage> = {}): DetailPage {
  return {
    id: fixtureId(n),
    elementId: E.assessFrailty,
    kind: 'note',
    title: `Page ${n}`,
    body: 'Some text.',
    audienceRoles: [],
    refs: [],
    freshness: fixedFreshness,
    ...fields,
  };
}

function detailIdsOf(snapshot: JourneySnapshot, elementId: string): string[] | undefined {
  return entityAt(snapshot.elements, elementId).detailIds;
}

describe('the detailed and rich fixtures', () => {
  it('build the detailed journey from commands with the content it always had', () => {
    expect(D).toStrictEqual({
      ...S,
      elements: {
        ...S.elements,
        [E.assessFrailty]: {
          ...entityAt(S.elements, E.assessFrailty),
          detailIds: [howToAssess.id, frailtyData.id],
        },
      },
      outcomes: { [fixtureOutcome.id]: fixtureOutcome },
      detailPages: { [howToAssess.id]: howToAssess, [frailtyData.id]: frailtyData },
    });
    expect(checkInvariants(D)).toStrictEqual([]);
  });

  it('add a purpose, hard limits, outcomes, pages, a binding and a child journey', () => {
    expect(checkInvariants(R)).toStrictEqual([]);
    expect(R.purpose?.hardLimits).toHaveLength(2);
    expect(Object.keys(R.outcomes)).toHaveLength(2);
    expect(Object.keys(R.detailPages)).toHaveLength(3);
    expect(entityAt(R.elements, E.bookTransport).agent).toBeDefined();
    expect(entityAt(R.elements, E.admissionCheck).childJourneyId).toBe(RICH_IDS.childJourney);
  });
});

describe('addDetailPage', () => {
  it('adds the first page of an element and creates its detailIds', () => {
    const page = newPage(150);
    const result = mustApply(S, { type: 'addDetailPage', page });
    expect(result.snapshot).toStrictEqual({
      ...S,
      elements: {
        ...S.elements,
        [E.assessFrailty]: { ...entityAt(S.elements, E.assessFrailty), detailIds: [page.id] },
      },
      detailPages: { [page.id]: page },
    });
    expect(result.events).toStrictEqual([
      { type: 'added', entity: 'detailPage', id: page.id },
      { type: 'changed', entity: 'element', id: E.assessFrailty },
    ]);
    expect(result.inverse).toStrictEqual([{ type: 'removeDetailPage', pageId: page.id }]);
  });

  it('adds at the end by default, and at an index from the front to the end', () => {
    const page = newPage(150);
    const idsAfter = (index?: number): string[] | undefined =>
      detailIdsOf(
        mustApply(D, { type: 'addDetailPage', page, ...(index === undefined ? {} : { index }) })
          .snapshot,
        E.assessFrailty,
      );
    expect(idsAfter()).toStrictEqual([howToAssess.id, frailtyData.id, page.id]);
    expect(idsAfter(0)).toStrictEqual([page.id, howToAssess.id, frailtyData.id]);
    expect(idsAfter(1)).toStrictEqual([howToAssess.id, page.id, frailtyData.id]);
    expect(idsAfter(2)).toStrictEqual([howToAssess.id, frailtyData.id, page.id]);
  });

  it('leaves out reference fields sent as undefined', () => {
    const page = newPage(150, { refs: [{ label: 'Guide', url: undefined, system: undefined }] });
    const result = mustApply(S, { type: 'addDetailPage', page });
    expect(result.snapshot.detailPages[page.id]?.refs).toStrictEqual([{ label: 'Guide' }]);
    expect(checkInvariants(result.snapshot)).toStrictEqual([]);
  });

  it('rejects an id used anywhere in the snapshot with DUPLICATE_ID', () => {
    const cmd: Command = { type: 'addDetailPage', page: newPage(150, { id: E.leaveWard }) };
    expect(apply(S, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'DUPLICATE_ID',
        message: `The id ${E.leaveWard} is already used by the element "Leave the ward". Give the detail page "Page 150" a new id.`,
      },
    });
    const samePage: Command = { type: 'addDetailPage', page: howToAssess };
    expect(codeOf(apply(D, samePage, fixedActor))).toBe('DUPLICATE_ID');
  });

  it('rejects a missing element with NOT_FOUND', () => {
    const missing = fixtureId(999);
    const cmd: Command = { type: 'addDetailPage', page: newPage(150, { elementId: missing }) };
    expect(apply(S, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('element', missing) },
    });
  });

  it('rejects an index past the page count with INVALID_POSITION', () => {
    const cmd: Command = { type: 'addDetailPage', page: newPage(150), index: 3 };
    expect(apply(D, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'INVALID_POSITION',
        message:
          'The detail page "Page 150" can\'t go at position 3: the element "Ready to go home?" has 2 detail pages, so use a position from 0 to 2.',
      },
    });
    expect(messageOf(apply(S, { ...cmd, index: 1 }, fixedActor))).toContain('has 0 detail pages');
  });

  it('checks DUPLICATE_ID, then NOT_FOUND, then INVALID_POSITION', () => {
    const duplicate: Command = {
      type: 'addDetailPage',
      page: newPage(150, { id: E.leaveWard, elementId: fixtureId(999) }),
      index: 9,
    };
    expect(codeOf(apply(S, duplicate, fixedActor))).toBe('DUPLICATE_ID');
    const missing: Command = {
      type: 'addDetailPage',
      page: newPage(150, { elementId: fixtureId(999) }),
      index: 9,
    };
    expect(codeOf(apply(S, missing, fixedActor))).toBe('NOT_FOUND');
  });

  it('rejects a blank title through the schema', () => {
    const cmd: Command = { type: 'addDetailPage', page: newPage(150, { title: '  ' }) };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('INVALID_COMMAND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, { type: 'addDetailPage', page: newPage(150) });
    expectRoundTrip(D, { type: 'addDetailPage', page: newPage(150) });
    expectRoundTrip(D, { type: 'addDetailPage', page: newPage(150), index: 0 });
    expectRoundTrip(D, { type: 'addDetailPage', page: newPage(150), index: 1 });
  });
});

describe('updateDetailPage', () => {
  const fresh: Freshness = {
    verifiedAt: '2026-11-01T09:30:00.000Z',
    verifiedBy: { kind: 'feed', source: 'EPR' },
  };

  it('sets only the keys in the patch, and the inverse restores exactly those keys', () => {
    const cmd: Command = {
      type: 'updateDetailPage',
      pageId: howToAssess.id,
      patch: { title: 'How to assess frailty well', body: 'Score it twice.' },
    };
    const result = mustApply(D, cmd);
    expect(result.snapshot).toStrictEqual({
      ...D,
      detailPages: {
        ...D.detailPages,
        [howToAssess.id]: {
          ...howToAssess,
          title: 'How to assess frailty well',
          body: 'Score it twice.',
        },
      },
    });
    expect(result.events).toStrictEqual([
      { type: 'changed', entity: 'detailPage', id: howToAssess.id },
    ]);
    expect(result.inverse).toStrictEqual([
      {
        type: 'updateDetailPage',
        pageId: howToAssess.id,
        patch: { title: howToAssess.title, body: howToAssess.body },
      },
    ]);
  });

  it('can set every field at once', () => {
    const patch: PagePatch = {
      kind: 'technical',
      title: 'Scoring',
      body: '',
      audienceRoles: ['Registrar'],
      refs: [{ label: 'Score sheet', system: 'EPR' }],
      freshness: fresh,
    };
    const result = mustApply(D, { type: 'updateDetailPage', pageId: howToAssess.id, patch });
    expect(result.snapshot.detailPages[howToAssess.id]).toStrictEqual({
      ...howToAssess,
      ...patch,
    });
    expect(result.inverse).toStrictEqual([
      {
        type: 'updateDetailPage',
        pageId: howToAssess.id,
        patch: {
          kind: howToAssess.kind,
          title: howToAssess.title,
          body: howToAssess.body,
          audienceRoles: howToAssess.audienceRoles,
          refs: howToAssess.refs,
          freshness: howToAssess.freshness,
        },
      },
    ]);
  });

  it('treats a key sent as undefined as absent', () => {
    const cmd: Command = {
      type: 'updateDetailPage',
      pageId: howToAssess.id,
      patch: { title: 'Retitled', body: undefined, refs: undefined, kind: undefined },
    };
    const result = mustApply(D, cmd);
    expect(result.snapshot.detailPages[howToAssess.id]).toStrictEqual({
      ...howToAssess,
      title: 'Retitled',
    });
    expect(result.inverse).toStrictEqual([
      { type: 'updateDetailPage', pageId: howToAssess.id, patch: { title: howToAssess.title } },
    ]);
  });

  it('leaves out reference fields sent as undefined', () => {
    const cmd: Command = {
      type: 'updateDetailPage',
      pageId: howToAssess.id,
      patch: { refs: [{ label: 'Guide', url: undefined }] },
    };
    const result = mustApply(D, cmd);
    expect(result.snapshot.detailPages[howToAssess.id]?.refs).toStrictEqual([{ label: 'Guide' }]);
    expect(checkInvariants(result.snapshot)).toStrictEqual([]);
  });

  it('succeeds with no events when nothing changes', () => {
    const cmd: Command = {
      type: 'updateDetailPage',
      pageId: howToAssess.id,
      patch: { title: howToAssess.title, refs: howToAssess.refs },
    };
    const result = mustApply(D, cmd);
    expect(result.snapshot).toStrictEqual(D);
    expect(result.events).toStrictEqual([]);
    expect(result.inverse).toStrictEqual([cmd]);
  });

  it('rejects a missing page with NOT_FOUND', () => {
    const missing = fixtureId(999);
    const cmd: Command = { type: 'updateDetailPage', pageId: missing, patch: { title: 'X' } };
    expect(apply(D, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('detail page', missing) },
    });
  });

  it('rejects an empty patch, a patch of undefined values and a blank title through the schema', () => {
    const empty: Command = { type: 'updateDetailPage', pageId: howToAssess.id, patch: {} };
    expect(codeOf(apply(D, empty, fixedActor))).toBe('INVALID_COMMAND');
    const undefinedOnly: Command = {
      type: 'updateDetailPage',
      pageId: howToAssess.id,
      patch: { body: undefined },
    };
    expect(codeOf(apply(D, undefinedOnly, fixedActor))).toBe('INVALID_COMMAND');
    const blank: Command = {
      type: 'updateDetailPage',
      pageId: howToAssess.id,
      patch: { title: ' ' },
    };
    expect(codeOf(apply(D, blank, fixedActor))).toBe('INVALID_COMMAND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(D, {
      type: 'updateDetailPage',
      pageId: frailtyData.id,
      patch: { body: 'New text', audienceRoles: ['Nurse', 'Doctor'] },
    });
    expectRoundTrip(D, {
      type: 'updateDetailPage',
      pageId: howToAssess.id,
      patch: {
        kind: 'note',
        title: 'Changed',
        body: 'Changed',
        audienceRoles: [],
        refs: [],
        freshness: fresh,
      },
    });
  });
});

describe('removeDetailPage', () => {
  it('removes a page and its id from detailIds, and the inverse keeps its index', () => {
    const first = mustApply(D, { type: 'removeDetailPage', pageId: howToAssess.id });
    expect(first.snapshot).toStrictEqual({
      ...D,
      elements: {
        ...D.elements,
        [E.assessFrailty]: {
          ...entityAt(D.elements, E.assessFrailty),
          detailIds: [frailtyData.id],
        },
      },
      detailPages: { [frailtyData.id]: frailtyData },
    });
    expect(first.events).toStrictEqual([
      { type: 'removed', entity: 'detailPage', id: howToAssess.id },
      { type: 'changed', entity: 'element', id: E.assessFrailty },
    ]);
    expect(first.inverse).toStrictEqual([{ type: 'addDetailPage', page: howToAssess, index: 0 }]);

    const second = mustApply(D, { type: 'removeDetailPage', pageId: frailtyData.id });
    expect(detailIdsOf(second.snapshot, E.assessFrailty)).toStrictEqual([howToAssess.id]);
    expect(second.inverse).toStrictEqual([{ type: 'addDetailPage', page: frailtyData, index: 1 }]);
  });

  it('drops detailIds when the last page goes', () => {
    const result = mustApply(R, { type: 'removeDetailPage', pageId: fixtureNote.id });
    const element: Element = entityAt(result.snapshot.elements, E.arriveOnWard);
    expect(element).not.toHaveProperty('detailIds');
    const { detailIds, ...withoutIds } = entityAt(R.elements, E.arriveOnWard);
    expect(detailIds).toStrictEqual([fixtureNote.id]);
    expect(element).toStrictEqual(withoutIds);
    expect(result.inverse).toStrictEqual([{ type: 'addDetailPage', page: fixtureNote, index: 0 }]);
  });

  it('rejects a missing page with NOT_FOUND', () => {
    const missing = fixtureId(999);
    expect(apply(D, { type: 'removeDetailPage', pageId: missing }, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('detail page', missing) },
    });
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(D, { type: 'removeDetailPage', pageId: howToAssess.id });
    expectRoundTrip(D, { type: 'removeDetailPage', pageId: frailtyData.id });
    expectRoundTrip(R, { type: 'removeDetailPage', pageId: fixtureNote.id });
  });
});

describe('attachChildJourney', () => {
  const child = fixtureId(900);

  it('sets the child journey, and the inverse detaches it', () => {
    const cmd: Command = {
      type: 'attachChildJourney',
      elementId: E.bookTransport,
      childJourneyId: child,
    };
    const result = mustApply(S, cmd);
    expect(result.snapshot).toStrictEqual({
      ...S,
      elements: {
        ...S.elements,
        [E.bookTransport]: { ...entityAt(S.elements, E.bookTransport), childJourneyId: child },
      },
    });
    expect(result.events).toStrictEqual([
      { type: 'changed', entity: 'element', id: E.bookTransport },
    ]);
    expect(result.inverse).toStrictEqual([
      { type: 'detachChildJourney', elementId: E.bookTransport },
    ]);
  });

  it('replaces the child journey, and the inverse restores the old one', () => {
    const cmd: Command = {
      type: 'attachChildJourney',
      elementId: E.admissionCheck,
      childJourneyId: child,
    };
    const result = mustApply(R, cmd);
    expect(result.snapshot.elements[E.admissionCheck]?.childJourneyId).toBe(child);
    expect(result.inverse).toStrictEqual([
      {
        type: 'attachChildJourney',
        elementId: E.admissionCheck,
        childJourneyId: RICH_IDS.childJourney,
      },
    ]);
  });

  it('succeeds with no events when the child journey is the same', () => {
    const cmd: Command = {
      type: 'attachChildJourney',
      elementId: E.admissionCheck,
      childJourneyId: RICH_IDS.childJourney,
    };
    const result = mustApply(R, cmd);
    expect(result.snapshot).toStrictEqual(R);
    expect(result.events).toStrictEqual([]);
  });

  it("does not look the child journey up: that is the workspace's rule", () => {
    const cmd: Command = {
      type: 'attachChildJourney',
      elementId: E.leaveWard,
      childJourneyId: fixtureId(997),
    };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('OK');
  });

  it('rejects a missing element with NOT_FOUND', () => {
    const missing = fixtureId(999);
    const cmd: Command = { type: 'attachChildJourney', elementId: missing, childJourneyId: child };
    expect(apply(S, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('element', missing) },
    });
  });

  it("rejects the journey's own id with CHILD_JOURNEY_SELF", () => {
    const cmd: Command = {
      type: 'attachChildJourney',
      elementId: E.admissionCheck,
      childJourneyId: IDS.journey,
    };
    expect(apply(S, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'CHILD_JOURNEY_SELF',
        message:
          'The element "Admission check" can\'t open its own journey as a child journey. Choose another journey.',
      },
    });
    expect(codeOf(apply(S, { ...cmd, elementId: fixtureId(999) }, fixedActor))).toBe('NOT_FOUND');
  });

  it('rejects an id that is not a ULID through the schema', () => {
    const cmd = {
      type: 'attachChildJourney',
      elementId: E.leaveWard,
      childJourneyId: 'child',
    } as Command;
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('INVALID_COMMAND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, {
      type: 'attachChildJourney',
      elementId: E.bookTransport,
      childJourneyId: child,
    });
    expectRoundTrip(R, {
      type: 'attachChildJourney',
      elementId: E.admissionCheck,
      childJourneyId: child,
    });
  });
});

describe('detachChildJourney', () => {
  it('removes the child journey, and the inverse attaches it again', () => {
    const result = mustApply(R, { type: 'detachChildJourney', elementId: E.admissionCheck });
    const { childJourneyId, ...detached } = entityAt(R.elements, E.admissionCheck);
    expect(childJourneyId).toBe(RICH_IDS.childJourney);
    expect(result.snapshot).toStrictEqual({
      ...R,
      elements: { ...R.elements, [E.admissionCheck]: detached },
    });
    expect(result.snapshot.elements[E.admissionCheck]).not.toHaveProperty('childJourneyId');
    expect(result.events).toStrictEqual([
      { type: 'changed', entity: 'element', id: E.admissionCheck },
    ]);
    expect(result.inverse).toStrictEqual([
      {
        type: 'attachChildJourney',
        elementId: E.admissionCheck,
        childJourneyId: RICH_IDS.childJourney,
      },
    ]);
  });

  it('rejects a missing element with NOT_FOUND', () => {
    const missing = fixtureId(999);
    expect(apply(R, { type: 'detachChildJourney', elementId: missing }, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('element', missing) },
    });
  });

  it('rejects an element with no child journey with NOT_ATTACHED', () => {
    expect(
      apply(R, { type: 'detachChildJourney', elementId: E.leaveWard }, fixedActor),
    ).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_ATTACHED',
        message:
          'The element "Leave the ward" has no child journey, so there is nothing to detach.',
      },
    });
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(R, { type: 'detachChildJourney', elementId: E.admissionCheck });
  });
});

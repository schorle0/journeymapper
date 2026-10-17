import { capitalize, describeEntity, fail, notFound, plural } from '../errors.js';
import type { CommandOf } from '../schemas/commands.js';
import {
  canonical,
  deepEqual,
  duplicateIdFailure,
  insertAt,
  removeAt,
  withoutKeys,
} from '../snapshot.js';
import type {
  ApplyResult,
  Command,
  DetailPage,
  DomainEvent,
  Element,
  JourneySnapshot,
} from '../types.js';
import type { HandlerTable } from './index.js';
import { elementChange } from './meaning.js';

// Detail commands (contract section 3.4): detail pages on elements, and child journeys. An
// element's `detailIds` lists its pages in order and is absent when it has none.

// --- Detail pages ------------------------------------------------------------------------------

function addDetailPage(snapshot: JourneySnapshot, cmd: CommandOf<'addDetailPage'>): ApplyResult {
  const page: DetailPage = canonical(cmd.page);
  const duplicate = duplicateIdFailure(snapshot, 'detailPage', page.id, page.title);
  if (duplicate !== undefined) {
    return duplicate;
  }
  const element = snapshot.elements[page.elementId];
  if (element === undefined) {
    return notFound('element', page.elementId);
  }
  const listed = element.detailIds ?? [];
  const index = cmd.index ?? listed.length;
  if (index > listed.length) {
    return fail(
      'INVALID_POSITION',
      `${capitalize(describeEntity('detailPage', page.id, page.title))} can't go at position ${index}: ` +
        `${describeEntity('element', element.id, element.title)} has ${plural(listed.length, 'detail page')}, ` +
        `so use a position from 0 to ${listed.length}.`,
    );
  }
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      elements: {
        ...snapshot.elements,
        [element.id]: { ...element, detailIds: insertAt(listed, index, page.id) },
      },
      detailPages: { ...snapshot.detailPages, [page.id]: page },
    },
    events: [
      { type: 'added', entity: 'detailPage', id: page.id },
      { type: 'changed', entity: 'element', id: element.id },
    ],
    inverse: [{ type: 'removeDetailPage', pageId: page.id }],
  };
}

type PagePatch = CommandOf<'updateDetailPage'>['patch'];

function updateDetailPage(
  snapshot: JourneySnapshot,
  cmd: CommandOf<'updateDetailPage'>,
): ApplyResult {
  const old = snapshot.detailPages[cmd.pageId];
  if (old === undefined) {
    return notFound('detailPage', cmd.pageId);
  }
  // Only the keys that hold a value are set; the inverse restores exactly those keys.
  const patch = canonical(cmd.patch);
  const next: DetailPage = { ...old };
  const undo: PagePatch = {};
  if (patch.kind !== undefined) {
    undo.kind = old.kind;
    next.kind = patch.kind;
  }
  if (patch.title !== undefined) {
    undo.title = old.title;
    next.title = patch.title;
  }
  if (patch.body !== undefined) {
    undo.body = old.body;
    next.body = patch.body;
  }
  if (patch.audienceRoles !== undefined) {
    undo.audienceRoles = old.audienceRoles;
    next.audienceRoles = patch.audienceRoles;
  }
  if (patch.refs !== undefined) {
    undo.refs = old.refs;
    next.refs = patch.refs;
  }
  if (patch.freshness !== undefined) {
    undo.freshness = old.freshness;
    next.freshness = patch.freshness;
  }

  const inverse: Command[] = [{ type: 'updateDetailPage', pageId: old.id, patch: undo }];
  if (deepEqual(old, next)) {
    return { ok: true, snapshot, events: [], inverse };
  }
  return {
    ok: true,
    snapshot: { ...snapshot, detailPages: { ...snapshot.detailPages, [next.id]: next } },
    events: [{ type: 'changed', entity: 'detailPage', id: next.id }],
    inverse,
  };
}

function removeDetailPage(
  snapshot: JourneySnapshot,
  cmd: CommandOf<'removeDetailPage'>,
): ApplyResult {
  const page = snapshot.detailPages[cmd.pageId];
  if (page === undefined) {
    return notFound('detailPage', cmd.pageId);
  }
  // A valid snapshot always has the element and lists the page. If it doesn't, only the page goes.
  const element = snapshot.elements[page.elementId];
  const listed = element?.detailIds ?? [];
  const index = listed.indexOf(page.id);
  const remaining = index >= 0 ? removeAt(listed, index) : listed;
  const elements = { ...snapshot.elements };
  const events: DomainEvent[] = [{ type: 'removed', entity: 'detailPage', id: page.id }];
  if (element !== undefined) {
    const next: Element = { ...element };
    if (remaining.length === 0) {
      delete next.detailIds;
    } else {
      next.detailIds = remaining;
    }
    elements[element.id] = next;
    events.push({ type: 'changed', entity: 'element', id: element.id });
  }
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      elements,
      detailPages: withoutKeys(snapshot.detailPages, [page.id]),
    },
    events,
    inverse: [{ type: 'addDetailPage', page, ...(index >= 0 ? { index } : {}) }],
  };
}

// --- Child journeys ----------------------------------------------------------------------------

function attachChildJourney(
  snapshot: JourneySnapshot,
  cmd: CommandOf<'attachChildJourney'>,
): ApplyResult {
  const element = snapshot.elements[cmd.elementId];
  if (element === undefined) {
    return notFound('element', cmd.elementId);
  }
  if (cmd.childJourneyId === snapshot.journey.id) {
    return fail(
      'CHILD_JOURNEY_SELF',
      `${capitalize(describeEntity('element', element.id, element.title))} can't open its own journey ` +
        `as a child journey. Choose another journey.`,
    );
  }
  const inverse: Command[] =
    element.childJourneyId === undefined
      ? [{ type: 'detachChildJourney', elementId: element.id }]
      : [
          {
            type: 'attachChildJourney',
            elementId: element.id,
            childJourneyId: element.childJourneyId,
          },
        ];
  return elementChange(
    snapshot,
    element,
    { ...element, childJourneyId: cmd.childJourneyId },
    inverse,
  );
}

function detachChildJourney(
  snapshot: JourneySnapshot,
  cmd: CommandOf<'detachChildJourney'>,
): ApplyResult {
  const element = snapshot.elements[cmd.elementId];
  if (element === undefined) {
    return notFound('element', cmd.elementId);
  }
  if (element.childJourneyId === undefined) {
    return fail(
      'NOT_ATTACHED',
      `${capitalize(describeEntity('element', element.id, element.title))} has no child journey, so there is nothing to detach.`,
    );
  }
  const next: Element = { ...element };
  delete next.childJourneyId;
  return elementChange(snapshot, element, next, [
    { type: 'attachChildJourney', elementId: element.id, childJourneyId: element.childJourneyId },
  ]);
}

export const detailHandlers = {
  addDetailPage,
  updateDetailPage,
  removeDetailPage,
  attachChildJourney,
  detachChildJourney,
} satisfies HandlerTable;

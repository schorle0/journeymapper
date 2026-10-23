import { capitalize, describeEntity, fail, notFound, plural } from '../errors.js';
import type { Failure } from '../errors.js';
import type { CommandOf } from '../schemas/commands.js';
import { canonical, describeSource, findSource, insertAt, removeAt } from '../snapshot.js';
import type { ApplyResult, Element, Id, JourneySnapshot, Source } from '../types.js';
import type { HandlerTable } from './index.js';
import { elementChange } from './meaning.js';

// Source commands (D38, CONTEXT-CONTRACT 2.2): the sources on a step, in the order shown. An
// element's `sources` is absent when it has none, and source ids are unique across the snapshot.
// Each command emits one `changed` event for the element that holds the source.

// --- Shared with `addElement` ------------------------------------------------------------------

/** The NOT_FOUND failure for a source id that no element of the snapshot has. */
function sourceNotFound(sourceId: Id): Failure {
  return fail(
    'NOT_FOUND',
    `There is no source with the id ${sourceId}. Check the id and send the command again.`,
  );
}

/**
 * The DUPLICATE_ID failure for new sources on `element` whose id a source of the snapshot already
 * has, or that repeat an id among themselves, or `undefined` when every id is free. Used by
 * `addSource`, and by `addElement` when the new element carries sources.
 */
export function sourceIdsFailure(
  snapshot: JourneySnapshot,
  element: Pick<Element, 'id' | 'title'>,
  sources: readonly Source[],
): Failure | undefined {
  const seen = new Set<Id>();
  for (const source of sources) {
    const owner = findSource(snapshot, source.id);
    if (owner !== undefined) {
      return fail(
        'DUPLICATE_ID',
        `The id ${source.id} is already used by ${describeSource(owner.source)} on ` +
          `${describeEntity('element', owner.element.id, owner.element.title)}. ` +
          `Give ${describeSource(source)} a new id.`,
      );
    }
    if (seen.has(source.id)) {
      return fail(
        'DUPLICATE_ID',
        `${capitalize(describeEntity('element', element.id, element.title))} carries two sources ` +
          `with the id ${source.id}. Give each source its own id.`,
      );
    }
    seen.add(source.id);
  }
  return undefined;
}

// --- Handlers ----------------------------------------------------------------------------------

function addSource(snapshot: JourneySnapshot, cmd: CommandOf<'addSource'>): ApplyResult {
  const element = snapshot.elements[cmd.elementId];
  if (element === undefined) {
    return notFound('element', cmd.elementId);
  }
  const source: Source = canonical(cmd.source);
  const duplicate = sourceIdsFailure(snapshot, element, [source]);
  if (duplicate !== undefined) {
    return duplicate;
  }
  const listed = element.sources ?? [];
  const index = cmd.index ?? listed.length;
  if (index > listed.length) {
    return fail(
      'INVALID_POSITION',
      `${capitalize(describeSource(source))} can't go at position ${index}: ` +
        `${describeEntity('element', element.id, element.title)} has ${plural(listed.length, 'source')}, ` +
        `so use a position from 0 to ${listed.length}.`,
    );
  }
  return elementChange(
    snapshot,
    element,
    { ...element, sources: insertAt(listed, index, source) },
    [{ type: 'removeSource', sourceId: source.id }],
  );
}

type SourcePatch = CommandOf<'updateSource'>['patch'];

function updateSource(snapshot: JourneySnapshot, cmd: CommandOf<'updateSource'>): ApplyResult {
  const found = findSource(snapshot, cmd.sourceId);
  if (found === undefined) {
    return sourceNotFound(cmd.sourceId);
  }
  const { element, index, source: old } = found;
  // Only the keys that hold a value are set; the inverse restores exactly those keys, with null
  // for a link or a system the source didn't have.
  const patch = canonical(cmd.patch);
  const next: Source = { ...old };
  const undo: SourcePatch = {};
  if (patch.label !== undefined) {
    undo.label = old.label;
    next.label = patch.label;
  }
  if (patch.url !== undefined) {
    undo.url = old.url ?? null;
    if (patch.url === null) {
      delete next.url;
    } else {
      next.url = patch.url;
    }
  }
  if (patch.system !== undefined) {
    undo.system = old.system ?? null;
    if (patch.system === null) {
      delete next.system;
    } else {
      next.system = patch.system;
    }
  }
  if (patch.freshness !== undefined) {
    undo.freshness = old.freshness;
    next.freshness = patch.freshness;
  }
  const sources = [...(element.sources ?? [])];
  sources[index] = next;
  return elementChange(snapshot, element, { ...element, sources }, [
    { type: 'updateSource', sourceId: old.id, patch: undo },
  ]);
}

function removeSource(snapshot: JourneySnapshot, cmd: CommandOf<'removeSource'>): ApplyResult {
  const found = findSource(snapshot, cmd.sourceId);
  if (found === undefined) {
    return sourceNotFound(cmd.sourceId);
  }
  const { element, index, source } = found;
  const remaining = removeAt(element.sources ?? [], index);
  const next: Element = { ...element };
  if (remaining.length === 0) {
    delete next.sources;
  } else {
    next.sources = remaining;
  }
  return elementChange(snapshot, element, next, [
    { type: 'addSource', elementId: element.id, source, index },
  ]);
}

export const sourceHandlers = {
  addSource,
  updateSource,
  removeSource,
} satisfies HandlerTable;

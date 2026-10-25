import { capitalize, describeEntity, fail } from '../errors.js';
import type { Failure } from '../errors.js';
import { findCastMember, findTouchpoint, pictureCastIds } from '../snapshot.js';
import type { Element, JourneySnapshot, StepStatus } from '../types.js';

// The checks on a step's M8 fields (VISUAL-CONTRACT 2.2), shared by `addElement` and
// `updateElement`, which run them on the element as it would be after the command: its
// touchpoints must exist and appear once each, the people its picture names must be in the cast,
// and only a planned step has a `plannedFor`.

/** The plain word for a status, as the lines and messages say it. */
export const STATUS_WORDS: Record<StepStatus, string> = {
  proposed: 'proposed',
  planned: 'planned',
  built: 'built',
  live: 'live',
  atRisk: 'at risk',
  retired: 'retired',
};

/** The touchpoint by its name when the snapshot has it, or by its id. */
function touchpointName(snapshot: JourneySnapshot, id: string): string {
  return describeEntity('touchpoint', id, findTouchpoint(snapshot, id)?.name);
}

/**
 * The first rule the element breaks among its M8 fields, or `undefined`. In order: a touchpoint
 * placed twice (INVALID_VALUE), a touchpoint that doesn't exist (NOT_FOUND), a person in its
 * picture who isn't in the cast (NOT_FOUND), and a `plannedFor` on a step that isn't planned
 * (INVALID_VALUE).
 */
export function visualFieldsFailure(
  snapshot: JourneySnapshot,
  element: Element,
): Failure | undefined {
  const name = describeEntity('element', element.id, element.title);
  const placed = element.touchpointIds ?? [];
  const repeated = placed.find((id, index) => placed.indexOf(id) !== index);
  if (repeated !== undefined) {
    return fail(
      'INVALID_VALUE',
      `${capitalize(name)} would place ${touchpointName(snapshot, repeated)} twice. ` +
        `Place each touchpoint on a step once.`,
    );
  }
  const unknown = placed.find((id) => findTouchpoint(snapshot, id) === undefined);
  if (unknown !== undefined) {
    return fail(
      'NOT_FOUND',
      `There is no touchpoint with the id ${unknown}. Check the id, or add the touchpoint ` +
        `with addTouchpoint before placing it on ${name}.`,
    );
  }
  const missing = pictureCastIds(element.picture).find(
    (id) => findCastMember(snapshot, id) === undefined,
  );
  if (missing !== undefined) {
    return fail(
      'NOT_FOUND',
      `There is no cast member with the id ${missing}. The picture for ${name} names them: ` +
        `check the id, or add them to the cast with addCastMember first.`,
    );
  }
  if (element.plannedFor !== undefined && element.status !== 'planned') {
    return fail(
      'INVALID_VALUE',
      `${capitalize(name)} is ${STATUS_WORDS[element.status ?? 'live']}, so it can't be planned ` +
        `for "${element.plannedFor}". Mark it as planned in the same change, or leave plannedFor out.`,
    );
  }
  return undefined;
}

/**
 * The element in its canonical M8 form: a status of `live` is left out, since an element without
 * a status is live.
 */
export function withCanonicalStatus<T extends Pick<Element, 'status'>>(element: T): T {
  if (element.status !== 'live') {
    return element;
  }
  const copy = { ...element };
  delete copy.status;
  return copy;
}

import type { Element, Id, JourneySnapshot, StepStatus } from '@journeymapper/model';

// The status filter (VISUAL-CONTRACT 5.3): a way of looking at the grid that leaves out the steps
// not in use. It is part of the view, not of the blueprint, and not of the URL: a link names a
// place (a level and a focus), which opens whatever the filter is. Pure.

/** What the grid shows: every step, today's and the planned ones, or today's only. */
export type StatusFilter = 'everything' | 'todayAndPlanned' | 'today';

/** The three, in the order the toolbar's menu lists them; `everything` is the default. */
export const STATUS_FILTERS: readonly StatusFilter[] = Object.freeze([
  'everything',
  'todayAndPlanned',
  'today',
]);

/** What each is called in the toolbar's menu. */
export const STATUS_FILTER_LABELS: Readonly<Record<StatusFilter, string>> = Object.freeze({
  everything: 'Everything',
  todayAndPlanned: 'Today and planned',
  today: 'Today',
});

/** The statuses each leaves out, as the layout's `hide` takes them. */
export const STATUS_FILTER_HIDES: Readonly<Record<StatusFilter, readonly StepStatus[]>> =
  Object.freeze({
    everything: Object.freeze([]),
    todayAndPlanned: Object.freeze(['retired'] as const),
    today: Object.freeze(['proposed', 'planned', 'retired'] as const),
  });

/** The statuses a filter hides, or `undefined` when it hides none (no filter is `everything`). */
export function hiddenStatuses(
  filter: StatusFilter | undefined,
): readonly StepStatus[] | undefined {
  const hides = STATUS_FILTER_HIDES[filter ?? 'everything'];
  return hides.length === 0 ? undefined : hides;
}

/** Whether the filter leaves a step out. A step without a status is live, which is never hidden. */
export function isHiddenBy(
  filter: StatusFilter | undefined,
  element: Pick<Element, 'status'>,
): boolean {
  return STATUS_FILTER_HIDES[filter ?? 'everything'].includes(element.status ?? 'live');
}

/** Whether the filter leaves out the step with this id in the snapshot; an unknown id isn't hidden. */
export function isHiddenElement(
  snapshot: JourneySnapshot,
  elementId: Id,
  filter: StatusFilter | undefined,
): boolean {
  const element = snapshot.elements[elementId];
  return element !== undefined && isHiddenBy(filter, element);
}

/**
 * The snapshot as the filter shows it: the hidden steps left out, with the links that touch them.
 * The same snapshot when nothing is hidden. Only for finding the way around what is shown (the
 * arrow keys); commands are always built against the real snapshot, whose slots count every step.
 */
export function shownSnapshot(
  snapshot: JourneySnapshot,
  filter: StatusFilter | undefined,
): JourneySnapshot {
  if (hiddenStatuses(filter) === undefined) {
    return snapshot;
  }
  const hidden = new Set(
    Object.values(snapshot.elements)
      .filter((element) => isHiddenBy(filter, element))
      .map((element) => element.id),
  );
  if (hidden.size === 0) {
    return snapshot;
  }
  return {
    ...snapshot,
    elements: Object.fromEntries(
      Object.entries(snapshot.elements).filter(([id]) => !hidden.has(id)),
    ),
    links: Object.fromEntries(
      Object.entries(snapshot.links).filter(
        ([, link]) => !hidden.has(link.from) && !hidden.has(link.to),
      ),
    ),
  };
}

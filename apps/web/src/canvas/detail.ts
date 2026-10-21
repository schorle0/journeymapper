import type { Element, Id, JourneySnapshot, WorkspaceState } from '@journeymapper/model';

// Which steps have detail (docs/DEPTH-CONTRACT.md 6.3): the detail pages and the child journey
// that level 4 shows. It makes the test `layoutDetail` makes, so a card's marker and the expanded
// card's Open detail button show exactly when `levelLayout(state, 4, …)` has something to draw.
// Pure.

/** What level 4 would show for an element. */
export interface DetailContents {
  /** The element's detail pages that exist, in its `detailIds` order. */
  pageIds: Id[];
  /** Its child journey, when that journey exists; else `null`. */
  childJourneyId: Id | null;
}

/**
 * The pages and the child journey level 4 would show for an element of `snapshot`. A page id that
 * names no page of the snapshot, and a child journey that isn't in `journeys`, don't count.
 */
export function detailContents(
  journeys: WorkspaceState['journeys'],
  snapshot: JourneySnapshot,
  element: Element,
): DetailContents {
  const pageIds = (element.detailIds ?? []).filter((pageId) =>
    Object.hasOwn(snapshot.detailPages, pageId),
  );
  const childId = element.childJourneyId;
  const child = childId === undefined ? undefined : journeys[childId]?.draft;
  return {
    pageIds,
    childJourneyId: child !== undefined && child.journey.id === childId ? childId : null,
  };
}

/** Whether there is anything to show at level 4: a page or a child journey. */
export function hasDetail(contents: DetailContents): boolean {
  return contents.pageIds.length > 0 || contents.childJourneyId !== null;
}

/**
 * No element has detail: one shared set, so a level that has none doesn't hand its memoised
 * renderer a new value on every render.
 */
export const NO_DETAIL: ReadonlySet<Id> = Object.freeze(new Set<Id>());

/** The elements of `snapshot` that have detail, by id; `NO_DETAIL` when none has. */
export function elementsWithDetail(
  journeys: WorkspaceState['journeys'],
  snapshot: JourneySnapshot,
): ReadonlySet<Id> {
  const ids = new Set<Id>();
  for (const element of Object.values(snapshot.elements)) {
    if (hasDetail(detailContents(journeys, snapshot, element))) {
      ids.add(element.id);
    }
  }
  return ids.size === 0 ? NO_DETAIL : ids;
}

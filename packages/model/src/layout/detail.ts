import type { Id, JourneySnapshot } from '../types.js';
import { layoutGrid } from './grid.js';
import { LEVEL_METRICS } from './metrics.js';
import type { DetailLayout, Rect } from './types.js';

// Detail geometry for zoom level 4 (docs/DEPTH-CONTRACT.md section 2.2): one step's detail
// pages and the child journey that blueprints it, stacked from the top and left-aligned at the
// padding. The pages are fixed boxes whose bodies scroll (B72), so the layout depends on how
// many pages there are, never on what they say. Pure, and every edge is an integer.

/**
 * Lays out an element's detail: a header, then each detail page in the element's `detailIds`
 * order, then its child journey as a heading band over the child's grid at level 1 metrics.
 * The header, the pages and the child journey are `pageGap` apart; the band sits right on top of
 * the grid and spans the content's width, as wide as the pages or the grid, whichever is wider.
 *
 * `child` is the child journey's snapshot, and counts only when it is the element's own child
 * journey. `null` when the element doesn't exist, or has neither detail pages nor that child.
 */
export function layoutDetail(
  snapshot: JourneySnapshot,
  elementId: Id,
  child?: JourneySnapshot,
): DetailLayout | null {
  const element = Object.hasOwn(snapshot.elements, elementId)
    ? snapshot.elements[elementId]
    : undefined;
  if (element === undefined) {
    return null;
  }
  // `detailIds` only ever names pages of the snapshot; a page that isn't there has no box.
  const pageIds = (element.detailIds ?? []).filter((pageId) =>
    Object.hasOwn(snapshot.detailPages, pageId),
  );
  const childSnapshot =
    child !== undefined && child.journey.id === element.childJourneyId ? child : undefined;
  if (pageIds.length === 0 && childSnapshot === undefined) {
    return null;
  }

  const m = LEVEL_METRICS[4];
  const x = m.padding;

  // --- The header and the pages, from the top ----------------------------------------------------
  const header: Rect = { x, y: m.padding, width: m.width, height: m.headerHeight };
  let bottom = header.y + header.height;
  const pages = pageIds.map((pageId) => {
    const rect: Rect = { x, y: bottom + m.pageGap, width: m.width, height: m.pageHeight };
    bottom = rect.y + rect.height;
    return { pageId, rect };
  });

  // --- The child journey: a heading band, then its grid at level 1 metrics -----------------------
  if (childSnapshot === undefined) {
    return {
      elementId,
      bounds: { x: 0, y: 0, width: 2 * m.padding + m.width, height: bottom + m.padding },
      header,
      pages,
    };
  }
  const grid = layoutGrid(childSnapshot, { metrics: LEVEL_METRICS[1] });
  const contentWidth = Math.max(m.width, grid.bounds.width);
  const heading: Rect = {
    x,
    y: bottom + m.pageGap,
    width: contentWidth,
    height: m.childHeadingHeight,
  };
  const origin = { x, y: heading.y + heading.height };
  return {
    elementId,
    bounds: {
      x: 0,
      y: 0,
      width: 2 * m.padding + contentWidth,
      height: origin.y + grid.bounds.height + m.padding,
    },
    header,
    pages,
    child: { journeyId: childSnapshot.journey.id, heading, origin, grid },
  };
}

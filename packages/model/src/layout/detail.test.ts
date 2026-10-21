import { describe, expect, it } from 'vitest';

import {
  deepFreeze,
  emptyJourneySnapshot,
  fixtureId,
  fixtureNote,
  fixturePages,
  IDS,
  mustApply,
  RICH_IDS,
  richJourneySnapshot,
  smallJourneySnapshot,
} from '../testing/index.js';
import type { Id, JourneySnapshot } from '../types.js';
import { layoutDetail } from './detail.js';
import { layoutGrid } from './grid.js';
import { LEVEL_METRICS } from './metrics.js';
import type { DetailLayout, Rect } from './types.js';

// Detail geometry (docs/DEPTH-CONTRACT.md section 2.2), with every number worked out by hand.
//
// Level 4 metrics: padding 32, width 720, headerHeight 96, pageHeight 520, pageGap 24,
// childHeadingHeight 56. Everything is left-aligned at x 32, and from the top:
//
//   header        y 32, 96 tall                        (bottom 128)
//   page 1        y 128 + 24 = 152, 520 tall           (bottom 672)
//   page 2        y 672 + 24 = 696, 520 tall           (bottom 1216)
//   child band    the last bottom + 24, 56 tall
//   child grid    right under the band, at level 1 metrics
//   bounds        2 × 32 + max(720, grid width) wide; the last bottom + 32 tall
//
// The child journeys are the small journey (its level 1 grid is 856 × 408, as grid.test.ts works
// out) and the empty journey (184 × 88: the lane header column, a gutter, the stage header row
// and a gutter), each under the rich journey's child journey id.

const { elements: E } = IDS;

/** A journey's snapshot under another id, as the child journey of an element. */
function asJourney(snapshot: JourneySnapshot, id: Id): JourneySnapshot {
  return deepFreeze({ ...snapshot, journey: { ...snapshot.journey, id } });
}

const child = asJourney(smallJourneySnapshot, RICH_IDS.childJourney);
const emptyChild = asJourney(emptyJourneySnapshot, RICH_IDS.childJourney);

/** The rich journey with its child journey also on "Ready to go home?", which has two pages. */
const both = deepFreeze(
  mustApply(richJourneySnapshot, {
    type: 'attachChildJourney',
    elementId: E.assessFrailty,
    childJourneyId: RICH_IDS.childJourney,
  }).snapshot,
);

const rect = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});

function must(layout: DetailLayout | null): DetailLayout {
  if (layout === null) {
    throw new Error('Expected a detail layout.');
  }
  return layout;
}

/** Every number anywhere in a value. */
function numbersIn(value: unknown): number[] {
  if (typeof value === 'number') {
    return [value];
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value).flatMap(numbersIn);
  }
  return [];
}

describe('layoutDetail', () => {
  it('lays out an element with one page: the header, then the page', () => {
    // "Arrive on the ward" holds the welcome note.
    expect(layoutDetail(richJourneySnapshot, E.arriveOnWard)).toStrictEqual({
      elementId: E.arriveOnWard,
      bounds: rect(0, 0, 784, 704),
      header: rect(32, 32, 720, 96),
      pages: [{ pageId: fixtureNote.id, rect: rect(32, 152, 720, 520) }],
    });
  });

  it('lays out an element with two pages in its detailIds order, pageGap apart', () => {
    expect(layoutDetail(richJourneySnapshot, E.assessFrailty)).toStrictEqual({
      elementId: E.assessFrailty,
      bounds: rect(0, 0, 784, 1248),
      header: rect(32, 32, 720, 96),
      pages: [
        { pageId: fixturePages.howToAssess.id, rect: rect(32, 152, 720, 520) },
        { pageId: fixturePages.frailtyData.id, rect: rect(32, 696, 720, 520) },
      ],
    });
    // Moved to the front, the second page comes first.
    const reordered = mustApply(richJourneySnapshot, {
      type: 'removeDetailPage',
      pageId: fixturePages.frailtyData.id,
    }).snapshot;
    const back = mustApply(reordered, {
      type: 'addDetailPage',
      page: fixturePages.frailtyData,
      index: 0,
    }).snapshot;
    expect(
      must(layoutDetail(back, E.assessFrailty)).pages.map((page) => page.pageId),
    ).toStrictEqual([fixturePages.frailtyData.id, fixturePages.howToAssess.id]);
  });

  it('lays out an element with only a child journey: the header, the band, then the grid', () => {
    // "Admission check" opens the child journey and has no pages. The grid is 856 wide, wider
    // than the pages would be, so the bounds and the band take its width.
    const layout = must(layoutDetail(richJourneySnapshot, E.admissionCheck, child));
    expect(layout).toStrictEqual({
      elementId: E.admissionCheck,
      bounds: rect(0, 0, 920, 648),
      header: rect(32, 32, 720, 96),
      pages: [],
      child: {
        journeyId: RICH_IDS.childJourney,
        heading: rect(32, 152, 856, 56),
        origin: { x: 32, y: 208 },
        grid: layoutGrid(child, { metrics: LEVEL_METRICS[1] }),
      },
    });
    // 208 + 408 + 32 tall.
    expect(layout.child?.grid.bounds).toStrictEqual(rect(0, 0, 856, 408));
  });

  it('lays out an element with pages and a child journey: the pages, then the child', () => {
    expect(layoutDetail(both, E.assessFrailty, child)).toStrictEqual({
      elementId: E.assessFrailty,
      bounds: rect(0, 0, 920, 1736),
      header: rect(32, 32, 720, 96),
      pages: [
        { pageId: fixturePages.howToAssess.id, rect: rect(32, 152, 720, 520) },
        { pageId: fixturePages.frailtyData.id, rect: rect(32, 696, 720, 520) },
      ],
      child: {
        journeyId: RICH_IDS.childJourney,
        heading: rect(32, 1240, 856, 56),
        origin: { x: 32, y: 1296 },
        grid: layoutGrid(child, { metrics: LEVEL_METRICS[1] }),
      },
    });
  });

  it('keeps the width of the pages for a child grid narrower than them', () => {
    // The empty journey's grid is 184 × 88: the band is as wide as the pages, and so are the
    // bounds. 208 + 88 + 32 tall.
    expect(layoutDetail(richJourneySnapshot, E.admissionCheck, emptyChild)).toStrictEqual({
      elementId: E.admissionCheck,
      bounds: rect(0, 0, 784, 328),
      header: rect(32, 32, 720, 96),
      pages: [],
      child: {
        journeyId: RICH_IDS.childJourney,
        heading: rect(32, 152, 720, 56),
        origin: { x: 32, y: 208 },
        grid: layoutGrid(emptyChild, { metrics: LEVEL_METRICS[1] }),
      },
    });
  });

  it("places the child's grid at the origin: each of its boxes, moved by the origin, lies under the band", () => {
    const layout = must(layoutDetail(both, E.assessFrailty, child));
    if (layout.child === undefined) {
      throw new Error('Expected the child journey.');
    }
    const { heading, origin, grid } = layout.child;
    expect(origin).toStrictEqual({ x: heading.x, y: heading.y + heading.height });
    const placed = grid.cards.map((card) => ({
      x: card.rect.x + origin.x,
      y: card.rect.y + origin.y,
      right: card.rect.x + card.rect.width + origin.x,
      bottom: card.rect.y + card.rect.height + origin.y,
    }));
    expect(placed).toHaveLength(6);
    for (const box of placed) {
      expect(box.y).toBeGreaterThan(heading.y + heading.height);
      expect(box.x).toBeGreaterThan(layout.bounds.x);
      expect(box.right).toBeLessThan(layout.bounds.width);
      expect(box.bottom).toBeLessThan(layout.bounds.height);
    }
    // The grid's bottom edge is the padding away from the bounds' bottom edge.
    expect(origin.y + grid.bounds.height + LEVEL_METRICS[4].padding).toBe(layout.bounds.height);
  });

  it('lays out the page part alone when the child journey is not given', () => {
    const layout = must(layoutDetail(both, E.assessFrailty));
    expect(layout).toStrictEqual(layoutDetail(richJourneySnapshot, E.assessFrailty));
    expect('child' in layout).toBe(false);
  });

  it('gives integers everywhere', () => {
    for (const layout of [
      layoutDetail(richJourneySnapshot, E.arriveOnWard),
      layoutDetail(richJourneySnapshot, E.assessFrailty),
      layoutDetail(richJourneySnapshot, E.admissionCheck, child),
      layoutDetail(richJourneySnapshot, E.admissionCheck, emptyChild),
      layoutDetail(both, E.assessFrailty, child),
    ]) {
      const numbers = numbersIn(must(layout));
      expect(numbers.length).toBeGreaterThan(8);
      for (const value of numbers) {
        expect(Number.isInteger(value)).toBe(true);
      }
    }
  });

  it('is null for an element that does not exist', () => {
    expect(layoutDetail(richJourneySnapshot, fixtureId(99_999))).toBeNull();
    expect(layoutDetail(richJourneySnapshot, fixtureId(99_999), child)).toBeNull();
    // A key every object has is not an element.
    expect(layoutDetail(richJourneySnapshot, '__proto__')).toBeNull();
    expect(layoutDetail(richJourneySnapshot, 'constructor')).toBeNull();
  });

  it('is null for an element with neither pages nor its child journey', () => {
    // "Leave the ward" has no detail at all, given a child journey or not.
    expect(layoutDetail(richJourneySnapshot, E.leaveWard)).toBeNull();
    expect(layoutDetail(richJourneySnapshot, E.leaveWard, child)).toBeNull();
    // "Admission check" has a child journey, but it isn't given...
    expect(layoutDetail(richJourneySnapshot, E.admissionCheck)).toBeNull();
    // ...or what is given is another journey.
    expect(
      layoutDetail(
        richJourneySnapshot,
        E.admissionCheck,
        asJourney(smallJourneySnapshot, fixtureId(91)),
      ),
    ).toBeNull();
    expect(layoutDetail(richJourneySnapshot, E.admissionCheck, smallJourneySnapshot)).toBeNull();
  });

  it('leaves out the child journey when what is given is not the element’s own', () => {
    expect('child' in must(layoutDetail(both, E.assessFrailty, smallJourneySnapshot))).toBe(false);
  });

  it('gives no box to a page id that names no page, and is null when none is left', () => {
    const element = richJourneySnapshot.elements[E.arriveOnWard];
    if (element === undefined) {
      throw new Error('Expected "Arrive on the ward".');
    }
    const broken = (detailIds: Id[]): JourneySnapshot => ({
      ...richJourneySnapshot,
      elements: { ...richJourneySnapshot.elements, [E.arriveOnWard]: { ...element, detailIds } },
    });
    expect(
      must(layoutDetail(broken([fixtureId(98), fixtureNote.id]), E.arriveOnWard)).pages,
    ).toStrictEqual([{ pageId: fixtureNote.id, rect: rect(32, 152, 720, 520) }]);
    expect(layoutDetail(broken([fixtureId(98)]), E.arriveOnWard)).toBeNull();
    expect(layoutDetail(broken([]), E.arriveOnWard)).toBeNull();
  });

  it('changes nothing it is given', () => {
    // The fixtures are deep-frozen, so a change would throw; the result is fresh every time.
    const first = layoutDetail(both, E.assessFrailty, child);
    expect(layoutDetail(both, E.assessFrailty, child)).toStrictEqual(first);
    expect(layoutDetail(both, E.assessFrailty, child)).not.toBe(first);
  });
});

import { cellElements, orderedLanes, orderedStages, orderedTouchpoints } from '../snapshot.js';
import type { Element, Id, JourneySnapshot, Lane, LaneKind, Stage, StepStatus } from '../types.js';
import { pictureFrameHeight } from './metrics.js';
import type {
  CardBox,
  CellBox,
  GridLayout,
  GridLayoutOptions,
  GridMetrics,
  Gutter,
  LaneRow,
  Rect,
  StageColumn,
} from './types.js';

// Grid geometry for zoom levels 1 to 3 (docs/APP-CONTRACT.md section 4.3, with M8's additions
// from docs/VISUAL-CONTRACT.md section 5.2). Stages are columns and lanes are rows; a gutter sits
// before every column and row and after the last of each, so no card ever touches a gutter. The
// feeling row and the touchpoint row are rows of their own, each with its own gutter, so they
// touch no lane either. Pure: the same snapshot and options give the same boxes.

type GridLine = GridLayout['lines'][number];
type LineKind = GridLine['kind'];

/** The labels of the four lines, in the order lines sharing a gutter are listed. */
const LINE_LABELS: Readonly<Record<LineKind, string>> = {
  interaction: 'Line of interaction',
  visibility: 'Line of visibility',
  internal: 'Line of internal interaction',
  automation: 'Line of automation',
};

/** The stages to show, in journey order: all of them, or those in `stageIds` that are stages. */
function visibleStages(snapshot: JourneySnapshot, stageIds: readonly Id[] | undefined): Stage[] {
  const stages = orderedStages(snapshot);
  if (stageIds === undefined) {
    return stages;
  }
  const keep = new Set(stageIds);
  return stages.filter((stage) => keep.has(stage.id));
}

/** The elements to lay out: all of them, less those whose status is hidden. No status is live. */
function shownElements(
  snapshot: JourneySnapshot,
  hide: readonly StepStatus[] | undefined,
): Readonly<Record<Id, Element>> {
  if (hide === undefined || hide.length === 0) {
    return snapshot.elements;
  }
  const hidden = new Set<StepStatus>(hide);
  return Object.fromEntries(
    Object.entries(snapshot.elements).filter(
      ([, element]) => !hidden.has(element.status ?? 'live'),
    ),
  );
}

/** What a card looks like: its height and where its picture goes, if anywhere. */
interface CardShape {
  height: number;
  expanded: boolean;
  picture: 'frame' | 'thumb' | null;
}

/**
 * The shape of an element's card. The expanded card is `expandedCardHeight` tall and shows its
 * picture in its body, so it gets no picture box. Otherwise a picture is a frame on top of a card
 * in a person lane, which makes the card taller by the frame, or a thumbnail on any other card.
 */
function cardShape(
  metrics: GridMetrics,
  element: Element,
  laneKind: LaneKind,
  expandedId: Id | undefined,
): CardShape {
  if (element.id === expandedId) {
    return { height: metrics.expandedCardHeight, expanded: true, picture: null };
  }
  if (element.picture === undefined) {
    return { height: metrics.cardHeight, expanded: false, picture: null };
  }
  if (laneKind === 'person') {
    return {
      height: metrics.cardHeight + pictureFrameHeight(metrics),
      expanded: false,
      picture: 'frame',
    };
  }
  return { height: metrics.cardHeight, expanded: false, picture: 'thumb' };
}

/** The height a cell's cards need: padding above and below, the cards, and the gaps between. */
function contentHeight(metrics: GridMetrics, cards: readonly { shape: CardShape }[]): number {
  const heights = cards.reduce((sum, card) => sum + card.shape.height, 0);
  return 2 * metrics.cellPadding + heights + Math.max(cards.length - 1, 0) * metrics.cardGap;
}

/** The box of a card's picture: the top of the card, or a square at its left. */
function pictureRect(
  metrics: GridMetrics,
  card: Rect,
  kind: 'frame' | 'thumb',
): { kind: 'frame' | 'thumb'; rect: Rect } {
  if (kind === 'frame') {
    return {
      kind,
      rect: { x: card.x, y: card.y, width: card.width, height: pictureFrameHeight(metrics) },
    };
  }
  // Centred in the card's normal height, and as far in from the left as the cell's padding.
  const size = metrics.thumbSize;
  return {
    kind,
    rect: {
      x: card.x + metrics.cellPadding,
      y: card.y + Math.floor((metrics.cardHeight - size) / 2),
      width: size,
      height: size,
    },
  };
}

/** One horizontal band of the grid: a lane's row, the feeling row or the touchpoint row. */
type Band =
  | { kind: 'lane'; index: number; height: number }
  | { kind: 'feeling'; height: number }
  | { kind: 'touchpoints'; height: number };

/**
 * The four lines, each in the gutter just above lane row `k`, which is centred between lane
 * `k − 1` (and the rows that follow it) and lane `k`: interaction after the last person lane,
 * visibility after the last frontstage lane, internal interaction after the last backstage lane,
 * and automation before the first agent lane. A line is drawn only with lanes on both sides,
 * so `k` runs from 1 to `L − 1`. Lines come top to bottom; two in one gutter keep the order above.
 */
function linesOf(lanes: readonly Lane[], gutters: readonly Gutter[], width: number): GridLine[] {
  const lastOf = (kind: LaneKind): number => lanes.findLastIndex((lane) => lane.kind === kind);
  const firstAgent = lanes.findIndex((lane) => lane.kind === 'agent');
  const places: [LineKind, number][] = [
    ['interaction', lastOf('person') + 1],
    ['visibility', lastOf('frontstage') + 1],
    ['internal', lastOf('backstage') + 1],
    ['automation', firstAgent],
  ];
  return places
    .filter(([, k]) => k >= 1 && k <= lanes.length - 1)
    .sort(([, a], [, b]) => a - b)
    .flatMap(([kind, k]) => {
      const gutter = gutters[k];
      return gutter === undefined
        ? []
        : [{ kind, y: gutter.start + gutter.size / 2, x: 0, width, label: LINE_LABELS[kind] }];
    });
}

/**
 * Lays out a journey's grid: stage columns, lane rows, every cell, a card for every shown element
 * of a visible stage, the gutters between them, the four lines, and the feeling and touchpoint
 * rows when there is something to show in them. Every lane is shown; `stageIds` limits the
 * stages (levels 2 and 3), `expandedElementId` makes one card `expandedCardHeight` tall, and
 * `hide` leaves out the elements with those statuses.
 */
export function layoutGrid(snapshot: JourneySnapshot, options: GridLayoutOptions): GridLayout {
  const m = options.metrics;
  const expandedId = options.expandedElementId;
  const stages = visibleStages(snapshot, options.stageIds);
  const lanes = orderedLanes(snapshot);
  const elements = shownElements(snapshot, options.hide);

  // --- Columns ---------------------------------------------------------------------------------
  const step = m.columnWidth + m.gutter;
  const columnX = (i: number): number => m.laneHeaderWidth + m.gutter + i * step;
  const width = m.laneHeaderWidth + m.gutter + stages.length * step;
  const rowLeft = m.laneHeaderWidth + m.gutter;
  const rowWidth = stages.length === 0 ? 0 : stages.length * step - m.gutter;

  // --- What each cell holds, and how tall each lane's row is -----------------------------------
  const contents = lanes.map((lane) =>
    stages.map((stage) =>
      cellElements(elements, stage.id, lane.id).map((element) => ({
        element,
        shape: cardShape(m, element, lane.kind, expandedId),
      })),
    ),
  );
  const minRowHeight = 2 * m.cellPadding + m.cardHeight;
  const rowHeights = contents.map((cellsInLane) =>
    cellsInLane.reduce(
      (tallest, cards) => Math.max(tallest, contentHeight(m, cards)),
      minRowHeight,
    ),
  );

  // --- The feeling row and the touchpoint row: whether they show, and after which lane ---------
  const lastPerson = lanes.findLastIndex((lane) => lane.kind === 'person');
  const lastFrontstage = lanes.findLastIndex((lane) => lane.kind === 'frontstage');
  const hasFeelings = contents.some(
    (cellsInLane, j) =>
      lanes[j]?.kind === 'person' &&
      cellsInLane.some((cards) => cards.some((card) => card.element.feeling !== undefined)),
  );
  const registry = orderedTouchpoints(snapshot);
  const placedByStage = stages.map((_, i) => {
    const placed = new Set<Id>();
    for (const cellsInLane of contents) {
      for (const card of cellsInLane[i] ?? []) {
        for (const id of card.element.touchpointIds ?? []) {
          placed.add(id);
        }
      }
    }
    return registry
      .filter((touchpoint) => placed.has(touchpoint.id))
      .map((touchpoint) => touchpoint.id);
  });
  const hasTouchpoints = placedByStage.some((ids) => ids.length > 0);
  // After the last frontstage lane; else after the person lanes and the feeling row; else on top.
  const touchpointAnchor = lastFrontstage >= 0 ? lastFrontstage : lastPerson;

  // --- Bands, top to bottom, each followed by a gutter -----------------------------------------
  const bands: Band[] = [];
  if (hasTouchpoints && touchpointAnchor < 0) {
    bands.push({ kind: 'touchpoints', height: m.touchpointRowHeight });
  }
  lanes.forEach((_, j) => {
    bands.push({ kind: 'lane', index: j, height: rowHeights[j] ?? minRowHeight });
    if (hasFeelings && j === lastPerson) {
      bands.push({ kind: 'feeling', height: m.feelingRowHeight });
    }
    if (hasTouchpoints && j === touchpointAnchor) {
      bands.push({ kind: 'touchpoints', height: m.touchpointRowHeight });
    }
  });
  const rowTops: number[] = [];
  let feelingTop: number | undefined;
  let touchpointTop: number | undefined;
  let y = m.stageHeaderHeight + m.gutter;
  for (const band of bands) {
    if (band.kind === 'lane') {
      rowTops[band.index] = y;
    } else if (band.kind === 'feeling') {
      feelingTop = y;
    } else {
      touchpointTop = y;
    }
    y += band.height + m.gutter;
  }
  const height = y;

  // --- Gutters: gutter j sits just above lane row j; the last sits below everything -------------
  const verticalGutters: Gutter[] = Array.from({ length: stages.length + 1 }, (_, i) => ({
    index: i,
    start: m.laneHeaderWidth + i * step,
    size: m.gutter,
  }));
  const horizontalGutters: Gutter[] = Array.from({ length: lanes.length + 1 }, (_, j) => ({
    index: j,
    start: (rowTops[j] ?? height) - m.gutter,
    size: m.gutter,
  }));

  // --- Headers, columns and rows ---------------------------------------------------------------
  const columnTop = m.stageHeaderHeight + m.gutter;
  const columnHeight = bands.length === 0 ? 0 : height - m.gutter - columnTop;

  const stageColumns: StageColumn[] = stages.map((stage, i) => ({
    stageId: stage.id,
    index: i,
    header: { x: columnX(i), y: 0, width: m.columnWidth, height: m.stageHeaderHeight },
    column: { x: columnX(i), y: columnTop, width: m.columnWidth, height: columnHeight },
  }));
  const laneRows: LaneRow[] = lanes.map((lane, j) => {
    const top = rowTops[j] ?? 0;
    const rowHeight = rowHeights[j] ?? 0;
    return {
      laneId: lane.id,
      index: j,
      header: { x: 0, y: top, width: m.laneHeaderWidth, height: rowHeight },
      row: { x: rowLeft, y: top, width: rowWidth, height: rowHeight },
    };
  });

  // --- Cells and cards: stage by stage, then lane by lane, then slot ---------------------------
  const cells: CellBox[] = [];
  const cards: CardBox[] = [];
  const cardWidth = m.columnWidth - 2 * m.cellPadding;
  stages.forEach((stage, i) => {
    const x = columnX(i);
    lanes.forEach((lane, j) => {
      const top = rowTops[j] ?? 0;
      cells.push({
        stageId: stage.id,
        laneId: lane.id,
        rect: { x, y: top, width: m.columnWidth, height: rowHeights[j] ?? 0 },
      });
      let cardY = top + m.cellPadding;
      for (const { element, shape } of contents[j]?.[i] ?? []) {
        const rect = { x: x + m.cellPadding, y: cardY, width: cardWidth, height: shape.height };
        cards.push({
          elementId: element.id,
          stageId: stage.id,
          laneId: lane.id,
          slot: element.slot,
          rect,
          expanded: shape.expanded,
          ...(shape.picture === null ? {} : { picture: pictureRect(m, rect, shape.picture) }),
        });
        cardY += shape.height + m.cardGap;
      }
    });
  });

  // --- The feeling row and the touchpoint row --------------------------------------------------
  // Each spans the lane header column, where its label goes, and every visible column.
  const bandRect = (top: number, bandHeight: number): Rect => ({
    x: 0,
    y: top,
    width: rowLeft + rowWidth,
    height: bandHeight,
  });
  const personLaneId = lanes[lastPerson]?.id;
  const feelingRow =
    feelingTop === undefined || personLaneId === undefined
      ? undefined
      : {
          rect: bandRect(feelingTop, m.feelingRowHeight),
          laneId: personLaneId,
          // In reading order: the cards' order, stage by stage, then lane by lane, then slot.
          points: cards
            .filter(
              (card) =>
                snapshot.lanes[card.laneId]?.kind === 'person' &&
                elements[card.elementId]?.feeling !== undefined,
            )
            .map((card) => ({ elementId: card.elementId, x: card.rect.x + card.rect.width / 2 })),
        };
  const touchpointRow =
    touchpointTop === undefined
      ? undefined
      : {
          rect: bandRect(touchpointTop, m.touchpointRowHeight),
          cells: stages.map((stage, i) => ({
            stageId: stage.id,
            rect: {
              x: columnX(i),
              y: touchpointTop,
              width: m.columnWidth,
              height: m.touchpointRowHeight,
            },
            touchpointIds: placedByStage[i] ?? [],
          })),
        };

  return {
    journeyId: snapshot.journey.id,
    metrics: m,
    bounds: { x: 0, y: 0, width, height },
    stages: stageColumns,
    lanes: laneRows,
    cells,
    cards,
    verticalGutters,
    horizontalGutters,
    lines: linesOf(lanes, horizontalGutters, width),
    ...(feelingRow === undefined ? {} : { feelingRow }),
    ...(touchpointRow === undefined ? {} : { touchpointRow }),
  };
}

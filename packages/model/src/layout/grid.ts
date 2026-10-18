import { cellElements, orderedLanes, orderedStages } from '../snapshot.js';
import type { Element, Id, JourneySnapshot, Stage } from '../types.js';
import type {
  CardBox,
  CellBox,
  GridLayout,
  GridLayoutOptions,
  GridMetrics,
  Gutter,
  LaneRow,
  StageColumn,
} from './types.js';

// Grid geometry for zoom levels 1 to 3 (docs/APP-CONTRACT.md section 4.3). Stages are columns
// and lanes are rows; a gutter sits before every column and row and after the last of each, so
// no card ever touches a gutter. Pure: the same snapshot and options give the same boxes.

/** The stages to show, in journey order: all of them, or those in `stageIds` that are stages. */
function visibleStages(snapshot: JourneySnapshot, stageIds: readonly Id[] | undefined): Stage[] {
  const stages = orderedStages(snapshot);
  if (stageIds === undefined) {
    return stages;
  }
  const keep = new Set(stageIds);
  return stages.filter((stage) => keep.has(stage.id));
}

/** The height of an element's card: taller for the expanded one. */
function cardHeightOf(metrics: GridMetrics, element: Element, expandedId: Id | undefined): number {
  return element.id === expandedId ? metrics.expandedCardHeight : metrics.cardHeight;
}

/** The height a cell's cards need: padding above and below, the cards, and the gaps between. */
function contentHeight(
  metrics: GridMetrics,
  elements: readonly Element[],
  expandedId: Id | undefined,
): number {
  const cards = elements.reduce(
    (sum, element) => sum + cardHeightOf(metrics, element, expandedId),
    0,
  );
  return 2 * metrics.cellPadding + cards + Math.max(elements.length - 1, 0) * metrics.cardGap;
}

/**
 * Lays out a journey's grid: stage columns, lane rows, every cell, a card for every element of
 * a visible stage, and the gutters between them. Every lane is shown; `stageIds` limits the
 * stages (levels 2 and 3), and `expandedElementId` makes one card `expandedCardHeight` tall.
 */
export function layoutGrid(snapshot: JourneySnapshot, options: GridLayoutOptions): GridLayout {
  const m = options.metrics;
  const expandedId = options.expandedElementId;
  const stages = visibleStages(snapshot, options.stageIds);
  const lanes = orderedLanes(snapshot);

  // --- Columns ---------------------------------------------------------------------------------
  const step = m.columnWidth + m.gutter;
  const columnX = (i: number): number => m.laneHeaderWidth + m.gutter + i * step;
  const width = m.laneHeaderWidth + m.gutter + stages.length * step;

  // --- Rows: each as tall as its fullest visible cell, and room for one card at least ----------
  const contents = lanes.map((lane) =>
    stages.map((stage) => cellElements(snapshot.elements, stage.id, lane.id)),
  );
  const minRowHeight = 2 * m.cellPadding + m.cardHeight;
  const rowHeights = contents.map((cellsInLane) =>
    cellsInLane.reduce(
      (tallest, elements) => Math.max(tallest, contentHeight(m, elements, expandedId)),
      minRowHeight,
    ),
  );
  const rowTops: number[] = [];
  let y = m.stageHeaderHeight + m.gutter;
  for (const rowHeight of rowHeights) {
    rowTops.push(y);
    y += rowHeight + m.gutter;
  }
  const height = y;

  // --- Gutters ---------------------------------------------------------------------------------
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
  const columnHeight = lanes.length === 0 ? 0 : height - m.gutter - columnTop;
  const rowLeft = m.laneHeaderWidth + m.gutter;
  const rowWidth = stages.length === 0 ? 0 : stages.length * step - m.gutter;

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
      (contents[j]?.[i] ?? []).forEach((element, slot) => {
        const cardHeight = cardHeightOf(m, element, expandedId);
        cards.push({
          elementId: element.id,
          stageId: stage.id,
          laneId: lane.id,
          slot,
          rect: { x: x + m.cellPadding, y: cardY, width: cardWidth, height: cardHeight },
          expanded: element.id === expandedId,
        });
        cardY += cardHeight + m.cardGap;
      });
    });
  });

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
  };
}

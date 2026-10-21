import type { Id, Link } from '../types.js';

// The layout's types (docs/APP-CONTRACT.md section 4.1). Every box is in world pixels with the
// origin at the top left and y growing downwards. Metrics are integers, so every edge is too.

export interface Point {
  x: number;
  y: number;
}
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Anything the views can point at, select or zoom into. */
export type LayoutEntity =
  | { kind: 'journey'; journeyId: Id }
  | { kind: 'segment'; journeyId: Id; stageId: Id } // a stage in a journey's row at level 0
  | { kind: 'stage'; stageId: Id }
  | { kind: 'lane'; laneId: Id }
  | { kind: 'cell'; stageId: Id; laneId: Id }
  | { kind: 'element'; elementId: Id };

export interface GridMetrics {
  laneHeaderWidth: number; // the left column with lane names
  stageHeaderHeight: number; // the top row with stage names
  columnWidth: number; // each stage column
  gutter: number; // between columns, between rows, and after the last of each
  cellPadding: number; // inside a cell, around its cards
  cardHeight: number;
  cardGap: number; // between cards in a cell
  expandedCardHeight: number; // the expanded card at level 3
}

export interface ServiceMetrics {
  padding: number; // around everything
  nameWidth: number; // the journey's name block
  segmentWidth: number; // one stage in the strip
  summaryWidth: number; // health, gaps, decisions
  rowHeight: number;
  rowGap: number;
}

export interface StageColumn {
  stageId: Id;
  index: number;
  header: Rect;
  column: Rect;
}
export interface LaneRow {
  laneId: Id;
  index: number;
  header: Rect;
  row: Rect;
}
export interface CellBox {
  stageId: Id;
  laneId: Id;
  rect: Rect;
}
export interface CardBox {
  elementId: Id;
  stageId: Id;
  laneId: Id;
  slot: number;
  rect: Rect;
  expanded: boolean;
}
export interface Gutter {
  index: number;
  start: number;
  size: number;
} // x and width, or y and height

export interface GridLayout {
  journeyId: Id;
  metrics: GridMetrics;
  bounds: Rect; // always x 0, y 0
  stages: StageColumn[]; // the visible stages, in journey order
  lanes: LaneRow[]; // every lane, in journey order
  cells: CellBox[]; // stage by stage, then lane by lane
  cards: CardBox[]; // stage, then lane, then slot
  verticalGutters: Gutter[]; // gutter i sits left of visible column i; the last sits right of the last column
  horizontalGutters: Gutter[]; // gutter j sits above lane row j; the last sits below the last row
}

export interface GridLayoutOptions {
  metrics: GridMetrics;
  stageIds?: Id[]; // show only these stages (levels 2 and 3); default every stage
  expandedElementId?: Id; // level 3: this card is expandedCardHeight tall
}

export interface ServiceRow {
  journeyId: Id;
  index: number;
  row: Rect;
  name: Rect;
  strip: Rect;
  summary: Rect;
  segments: { stageId: Id; index: number; rect: Rect }[];
}
export interface ServiceLayout {
  metrics: ServiceMetrics;
  bounds: Rect;
  rows: ServiceRow[];
}

// Level 4 (docs/DEPTH-CONTRACT.md section 2.2): a step's detail pages and its child journey.

export interface DetailMetrics {
  padding: number; // around everything
  width: number; // the header and each page
  headerHeight: number;
  pageHeight: number; // each page's box; its body scrolls inside
  pageGap: number; // between the header, the pages and the child journey
  childHeadingHeight: number; // the band over the child journey's grid
}

export interface DetailLayout {
  elementId: Id;
  bounds: Rect; // x 0, y 0
  header: Rect;
  pages: { pageId: Id; rect: Rect }[]; // in the element's detailIds order
  child?: { journeyId: Id; heading: Rect; origin: Point; grid: GridLayout }; // the child journey at level 1 metrics
}

export interface Connector {
  linkId: Id;
  kind: Link['kind'];
  from: Id;
  to: Id;
  points: Point[];
}
export interface DropTarget {
  stageId: Id;
  laneId: Id;
  slot: number;
}

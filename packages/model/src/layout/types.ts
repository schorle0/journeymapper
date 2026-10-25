import type { Id, Link, StepStatus } from '../types.js';

// The layout's types (docs/APP-CONTRACT.md section 4.1, with M8's additions from
// docs/VISUAL-CONTRACT.md section 5.2). Every box is in world pixels with the origin at the top
// left and y growing downwards. Metrics are integers, so every edge is too.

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
  thumbSize: number; // the side of a picture's square thumbnail on a card outside a person lane
  feelingRowHeight: number; // the feeling row
  touchpointRowHeight: number; // the touchpoint row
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
  /**
   * Where the step's picture goes, when it has one and the card isn't expanded (the expanded card
   * shows it in its body): a frame across the top of a card in a person lane, which makes the
   * card taller by the frame, or a square thumbnail at the left of a card in any other lane.
   */
  picture?: { kind: 'frame' | 'thumb'; rect: Rect };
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
  horizontalGutters: Gutter[]; // gutter j sits just above lane row j; the last sits below the last row of all
  /**
   * The lines between kinds of lane, drawn from the lanes and never stored, each centred in the
   * gutter just above a lane row, across the whole width. Top to bottom; two in one gutter come
   * in the order interaction, visibility, internal, automation.
   */
  lines: {
    kind: 'interaction' | 'visibility' | 'internal' | 'automation';
    y: number;
    x: number;
    width: number;
    label: string;
  }[];
  /**
   * How the person feels, when a shown step in a person lane has a feeling: a row after the last
   * person lane (`laneId`), with each such step's card centre x, in the cards' order.
   */
  feelingRow?: { rect: Rect; laneId: Id; points: { elementId: Id; x: number }[] };
  /**
   * The touchpoints, when a shown step places one: a row after the last frontstage lane, or after
   * the person lanes and the feeling row, with a cell per visible stage listing its touchpoints
   * in registry order.
   */
  touchpointRow?: { rect: Rect; cells: { stageId: Id; rect: Rect; touchpointIds: Id[] }[] };
}

export interface GridLayoutOptions {
  metrics: GridMetrics;
  stageIds?: Id[]; // show only these stages (levels 2 and 3); default every stage
  expandedElementId?: Id; // level 3: this card is expandedCardHeight tall
  hide?: StepStatus[]; // leave out the steps with these statuses; a step without one is live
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

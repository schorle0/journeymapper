import { audit } from '@journeymapper/model';
import type {
  Element,
  Feeling,
  GridLayout,
  GridMetrics,
  Id,
  JourneyRecords,
  JourneySnapshot,
  Lane,
  Point,
  StepStatus,
  Touchpoint,
} from '@journeymapper/model';

import { STATUS_LABELS, statusOf } from '../../details';
import { LANE_KIND_LABELS } from '../../labels';

// What the redesigned grid draws beyond its cards (VISUAL-CONTRACT 5.2): the lines between kinds
// of lane and the dividers between the other rows, the feeling row's faces, words and curve, the
// touchpoint row's chips, each card's status word and its findings. Pure, and shared by the grid
// and the SVG export, so the file shows what the grid shows.

// --- The status of a step -----------------------------------------------------------------------

/** How a card shows its status: the word, and whether it is red (only at risk is). */
export interface StatusWord {
  status: StepStatus;
  /** "Proposed", "Planned · Q1 2027", "Built", "At risk", "Retired". */
  text: string;
  /** Only at risk needs fixing, so only its word is red. */
  fix: boolean;
}

/** The word a card shows for its step's status; none for a live step, which needs no label. */
export function statusWord(element: Pick<Element, 'status' | 'plannedFor'>): StatusWord | null {
  const status = statusOf(element);
  if (status === 'live') {
    return null;
  }
  const label = STATUS_LABELS[status];
  const text =
    status === 'planned' && element.plannedFor !== undefined
      ? `${label} · ${element.plannedFor}`
      : label;
  return { status, text, fix: status === 'atRisk' };
}

/** Whether a status draws the card's outline dashed: an idea or a plan, not yet in use. */
export function isDashedStatus(status: StepStatus): boolean {
  return status === 'proposed' || status === 'planned';
}

// --- A lane's kind ------------------------------------------------------------------------------

/**
 * The kind a lane's header shows under its name (VISUAL-CONTRACT 5.2), or none when the name is
 * the kind's own word, ignoring case and the spaces around it: a lane called "Frontstage" doesn't
 * say "Frontstage" twice.
 */
export function laneKindText(lane: Pick<Lane, 'name' | 'kind'>): string | null {
  const kind = LANE_KIND_LABELS[lane.kind];
  return lane.name.trim().toLowerCase() === kind.toLowerCase() ? null : kind;
}

// --- Findings -----------------------------------------------------------------------------------

/** No step has findings: the default, shared, so a level given none keeps its memo. */
export const NO_FINDINGS: ReadonlyMap<Id, number> = Object.freeze(new Map<Id, number>());

/**
 * How many of the audit's findings are about each step (CONTEXT-CONTRACT 3.2): the one marker a
 * card carries (VISUAL-CONTRACT 5.2). Steps without findings are left out.
 */
export function findingsByElement(
  snapshot: JourneySnapshot,
  records: JourneyRecords,
  now: string,
): ReadonlyMap<Id, number> {
  const counts = new Map<Id, number>();
  for (const finding of audit(snapshot, records, now)) {
    if (finding.target.kind === 'element') {
      counts.set(finding.target.id, (counts.get(finding.target.id) ?? 0) + 1);
    }
  }
  return counts;
}

/** "1 finding", "3 findings": a card's marker in words. */
export function findingsText(count: number): string {
  return count === 1 ? '1 finding' : `${count} findings`;
}

// --- Rows, dividers and lines -------------------------------------------------------------------

/** One horizontal band of the grid: a lane's row, the feeling row or the touchpoint row. */
export interface Band {
  kind: 'lane' | 'feeling' | 'touchpoints';
  y: number;
  height: number;
  /** The lane's id, for a lane's row. */
  laneId?: Id;
}

/** The grid's bands, top to bottom: every lane's row, and the feeling and touchpoint rows. */
export function gridBands(layout: GridLayout): Band[] {
  const bands: Band[] = layout.lanes.map((lane) => ({
    kind: 'lane',
    y: lane.header.y,
    height: lane.header.height,
    laneId: lane.laneId,
  }));
  if (layout.feelingRow !== undefined) {
    const { rect } = layout.feelingRow;
    bands.push({ kind: 'feeling', y: rect.y, height: rect.height });
  }
  if (layout.touchpointRow !== undefined) {
    const { rect } = layout.touchpointRow;
    bands.push({ kind: 'touchpoints', y: rect.y, height: rect.height });
  }
  return bands.sort((a, b) => a.y - b.y);
}

/**
 * The y of each divider: a hairline in the gap under the stage headers and in each gap between two
 * bands that holds none of the four lines, so every boundary has a line or a divider, as the
 * mock-up draws them. Top to bottom.
 */
export function gridDividers(layout: GridLayout): number[] {
  const bands = gridBands(layout);
  const gaps: { top: number; bottom: number }[] = [];
  let top = layout.metrics.stageHeaderHeight;
  for (const band of bands) {
    gaps.push({ top, bottom: band.y });
    top = band.y + band.height;
  }
  // The gap after the last band is the grid's bottom edge, not a boundary.
  return gaps
    .filter(({ top: from, bottom }) => bottom > from)
    .filter(
      ({ top: from, bottom }) => !layout.lines.some((line) => line.y >= from && line.y <= bottom),
    )
    .map(({ top: from, bottom }) => (from + bottom) / 2);
}

type LineKind = GridLayout['lines'][number]['kind'];

/** How each line is drawn: visibility solid near-black, interaction and automation dashed grey,
 * internal interaction dotted grey (VISUAL-CONTRACT 5.2). */
export const LINE_STYLES: Readonly<
  Record<LineKind, { style: 'solid' | 'dashed' | 'dotted'; strong: boolean }>
> = Object.freeze({
  interaction: { style: 'dashed', strong: false },
  visibility: { style: 'solid', strong: true },
  internal: { style: 'dotted', strong: false },
  automation: { style: 'dashed', strong: false },
});

/** A line as drawn: two lines in one gutter sit 3 px apart, so both show. */
export interface LineMark {
  kind: LineKind;
  label: string;
  /** The hairline's y. */
  y: number;
  /** The y of the gutter centre the line belongs to, shared by lines in one gutter. */
  gutterY: number;
  /** Its place among the lines sharing the gutter, from 0. */
  index: number;
  /** How many lines share the gutter. */
  count: number;
}

/** The space between two lines that share one gutter. */
export const LINE_SPREAD = 3;

/** The layout's lines as drawn, top to bottom. */
export function lineMarks(layout: GridLayout): LineMark[] {
  return layout.lines.map((line, at, all) => {
    const sharing = all.filter((other) => other.y === line.y);
    const index = sharing.indexOf(line);
    const count = sharing.length;
    return {
      kind: line.kind,
      label: line.label,
      y: line.y + (index - (count - 1) / 2) * LINE_SPREAD,
      gutterY: line.y,
      index,
      count,
    };
  });
}

// --- The feeling row ----------------------------------------------------------------------------

/** One face in the feeling row: where it goes and what it shows. */
export interface FaceMark {
  elementId: Id;
  /** The step's title, which the face's button and the sentence name. */
  title: string;
  feeling: Feeling;
  /** The face's centre, in world pixels. */
  x: number;
  y: number;
  /** Filled unless it rests on an assumption. */
  filled: boolean;
  /** Red at -1 and below. */
  low: boolean;
  /**
   * Which side of the face its word goes: the right, as the mock-up draws it, unless the word would
   * run past the grid's right edge there.
   */
  wordSide: 'right' | 'left';
  /**
   * Where the word sits against the curve's level at the face (B107). A word on the right sits on
   * it, and the curve runs behind it. A word on the left sits just above it, or just below it when
   * the face before is higher, so the curve, which only climbs or falls from the face before,
   * arrives under or over it; the first face's word sits on it, since nothing arrives.
   */
  wordLevel: 'on' | 'above' | 'below';
  /**
   * How far the face, and its word when that sits on the curve's level, reach along the row, in
   * world pixels: from the face's left edge (or its word's start) to its right edge (or its word's
   * end). The curve runs level between the two, behind them, so it never cuts across a word.
   */
  reach: { left: number; right: number };
}

/** How wide a run of text is, roughly: 0.6 em a character. Text is never measured. */
export function textWidth(text: string, fontSize: number): number {
  return Array.from(text).length * 0.6 * fontSize;
}

/** The size of a face's word: 12 px beside a level 1 face, 14 px beside a larger one. */
export function wordSize(metrics: Pick<GridMetrics, 'feelingRowHeight'>): number {
  return faceSize(metrics) <= 24 ? 12 : 14;
}

/** The gap between a face and its word, as the grid (`--jm-space-1`) and the export draw it. */
export const FACE_WORD_GAP = 4;

/** How far a word above or below the curve's level keeps off it, as the grid and export draw it. */
export const WORD_LIFT = 3;

/** How wide a face's word is with its padding, 3 px a side. */
export function faceWordWidth(word: string, fontSize: number): number {
  return textWidth(word, fontSize) + 6;
}

/**
 * A face's width and height: a fifth of the row's height, at most 32 px, so 24 px at level 1 and
 * 32 at levels 2 and 3. At most a fifth leaves four fifths of the row for the score's swing (B107).
 */
export function faceSize(metrics: Pick<GridMetrics, 'feelingRowHeight'>): number {
  return Math.min(32, Math.floor(metrics.feelingRowHeight / 5));
}

/**
 * How far a face moves up or down for each point of its score, in whole pixels: a quarter of what
 * the row holds besides a face, so a +2 face's top meets the row's top and a -2 face's bottom
 * meets its bottom (B107). 24 px a point at level 1 and 36 at levels 2 and 3, so Scared and
 * Relieved are 96 and 144 px apart: 80% and 82% of the row.
 */
export function scoreStep(metrics: Pick<GridMetrics, 'feelingRowHeight'>): number {
  const room = metrics.feelingRowHeight - faceSize(metrics);
  return Math.max(0, Math.floor(room / 4));
}

/**
 * The faces of the feeling row, in reading order (stage, then lane, then slot), at their cards'
 * x and high or low by score. Steps in one cell share a card's x, so their faces spread out
 * across the column, the first at the left. Empty without a feeling row.
 */
export function feelingFaces(layout: GridLayout, snapshot: JourneySnapshot): FaceMark[] {
  const row = layout.feelingRow;
  if (row === undefined) {
    return [];
  }
  const { metrics } = layout;
  const middle = row.rect.y + row.rect.height / 2;
  const step = scoreStep(metrics);
  const found = row.points.flatMap((point) => {
    const element = snapshot.elements[point.elementId];
    const feeling = element?.feeling;
    return element === undefined || feeling === undefined ? [] : [{ point, element, feeling }];
  });
  // Faces sharing an x (steps in one cell) spread across the middle of the column, evenly.
  const spread = Math.min(metrics.columnWidth / 2, 160);
  const size = faceSize(metrics);
  const fontSize = wordSize(metrics);
  const ys = found.map(({ feeling }) => middle - feeling.score * step);
  return found.map(({ point, element, feeling }, at) => {
    const sharing = found.filter((other) => other.point.x === point.x);
    const index = sharing.findIndex((other) => other.point === point);
    const count = sharing.length;
    const offset = count === 1 ? 0 : (index / (count - 1) - 0.5) * spread;
    const x = point.x + offset;
    const y = ys[at] ?? middle;
    // The word, with its padding, after the face and a 4 px gap.
    const word = faceWordWidth(feeling.word, fontSize);
    const room = layout.bounds.width - (x + size / 2 + FACE_WORD_GAP);
    const wordSide = word > room ? 'left' : 'right';
    const before = ys[at - 1];
    const wordLevel =
      wordSide === 'right' || before === undefined ? 'on' : before < y ? 'below' : 'above';
    const face = { left: x - size / 2, right: x + size / 2 };
    return {
      elementId: element.id,
      title: element.title,
      feeling,
      x,
      y,
      filled: feeling.basis !== 'assumption',
      low: feeling.score <= -1,
      wordSide,
      wordLevel,
      reach:
        wordLevel !== 'on'
          ? face
          : wordSide === 'right'
            ? { left: face.left, right: face.right + FACE_WORD_GAP + word }
            : { left: face.left - FACE_WORD_GAP - word, right: face.right },
    };
  });
}

/** The y of a neutral face: the row's middle, where the dashed baseline runs. */
export function feelingBaseline(layout: GridLayout): number | null {
  const row = layout.feelingRow;
  return row === undefined ? null : row.rect.y + row.rect.height / 2;
}

function num(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** A point the feeling curve passes through: a face's centre, and how far the face reaches. */
export interface CurvePoint extends Point {
  /**
   * Where the curve arrives at the point and leaves it: it runs level from `left` to `right`, behind
   * the face and its word. Without it the curve arrives and leaves at the point's x.
   */
  reach?: { left: number; right: number };
}

/**
 * A smooth curve through the faces in order, as the mock-up draws it: level behind each face and
 * its word, and between two faces a cubic that leaves the first's reach and arrives at the next's
 * level, halfway across, so it never cuts across a word (B107). Where two reaches meet or overlap,
 * that piece runs from centre to centre instead.
 *
 * It never overshoots: a cubic whose control points sit at its ends' heights stays between them,
 * so the curve stays between the highest face and the lowest, inside the row. Empty for no face,
 * and a single point for one.
 */
export function feelingCurve(points: readonly CurvePoint[]): string {
  const [first] = points;
  if (first === undefined) {
    return '';
  }
  // Whether the piece after each point runs between the reaches, or centre to centre.
  const clear = points.map((point, index) => {
    const next = points[index + 1];
    return next !== undefined && (point.reach?.right ?? point.x) < (next.reach?.left ?? next.x);
  });
  const arrives = points.map((point, index) =>
    clear[index - 1] === true ? (point.reach?.left ?? point.x) : point.x,
  );
  const leaves = points.map((point, index) =>
    clear[index] === true ? (point.reach?.right ?? point.x) : point.x,
  );
  const level = (index: number, y: number): string => {
    const from = arrives[index] ?? 0;
    const to = leaves[index] ?? 0;
    return to > from ? ` L${num(to)} ${num(y)}` : '';
  };
  let d = `M${num(first.x)} ${num(first.y)}${level(0, first.y)}`;
  points.slice(1).forEach((point, at) => {
    const index = at + 1;
    const previous = points[at] ?? point;
    const start = leaves[at] ?? previous.x;
    const end = arrives[index] ?? point.x;
    const half = (end - start) / 2;
    d +=
      ` C${num(start + half)} ${num(previous.y)}` +
      ` ${num(end - half)} ${num(point.y)}` +
      ` ${num(end)} ${num(point.y)}` +
      level(index, point.y);
  });
  return d;
}

/** The feeling row's label beside it: how the person in the lane feels. */
export function feelingCaption(laneName: string): string {
  return `How ${laneName} feels`;
}

/** What a face says for a screen reader: its word, whether it is assumed, and its step. */
export function faceName(face: Pick<FaceMark, 'feeling' | 'title'>): string {
  const assumed = face.feeling.basis === 'assumption' ? ', assumed' : '';
  return `${face.feeling.word}${assumed}, at ${face.title}`;
}

/**
 * The row as one sentence for a screen reader: `How Older person feels: Content at "Keep up daily
 * routines", then Anxious at "Ask for help".` An assumed feeling says so.
 */
export function feelingSentence(laneName: string, faces: readonly FaceMark[]): string {
  const parts = faces.map(
    (face) =>
      `${face.feeling.word} at "${face.title}"` +
      (face.feeling.basis === 'assumption' ? ' (assumed)' : ''),
  );
  return `${feelingCaption(laneName)}: ${parts.join(', then ')}.`;
}

// --- The touchpoint row -------------------------------------------------------------------------

/** One stage's cell of the touchpoint row, with the touchpoints the registry still holds. */
export interface TouchpointCell {
  stageId: Id;
  rect: GridLayout['bounds'];
  touchpoints: Touchpoint[];
  /**
   * Whether the chips show their icons alone: when their names would not fit the column in one
   * line. Each name stays in the chip's accessible name and its title.
   */
  compact: boolean;
}

/** A chip's font size in the touchpoint row: 11.5 px at level 1, 13 px at levels 2 and 3. */
export function chipFontSize(metrics: Pick<GridMetrics, 'touchpointRowHeight'>): number {
  return metrics.touchpointRowHeight <= 32 ? 11.5 : 13;
}

/** How wide a chip is with its name: the padding, the icon, the gap and the name. */
export function chipWidth(touchpoint: Touchpoint, fontSize: number): number {
  const padding = fontSize < 12 ? 16 : 24;
  return padding + 14 + 6 + textWidth(touchpoint.name, fontSize) + 2;
}

/** How wide a chip is with its icon alone. */
export const COMPACT_CHIP_WIDTH = 32;

/** The gap between two chips. */
export const CHIP_GAP = 4;

/** The touchpoint row's cells; empty without the row. An id not in the registry is left out. */
export function touchpointCells(layout: GridLayout, snapshot: JourneySnapshot): TouchpointCell[] {
  const { metrics } = layout;
  const room = metrics.columnWidth - 2 * metrics.cellPadding;
  const fontSize = chipFontSize(metrics);
  return (layout.touchpointRow?.cells ?? []).map((cell) => {
    const touchpoints = cell.touchpointIds.flatMap((id) => {
      const touchpoint = snapshot.touchpoints?.[id];
      return touchpoint === undefined ? [] : [touchpoint];
    });
    const named =
      touchpoints.reduce((sum, touchpoint) => sum + chipWidth(touchpoint, fontSize), 0) +
      Math.max(touchpoints.length - 1, 0) * CHIP_GAP;
    return { stageId: cell.stageId, rect: cell.rect, touchpoints, compact: named > room };
  });
}

/** The touchpoint row's label beside it. */
export const TOUCHPOINT_ROW_LABEL = 'Touchpoints';

/** The feeling row's label beside it. */
export const FEELING_ROW_LABEL = 'Feeling';

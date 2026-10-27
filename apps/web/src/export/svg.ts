import { stageHealth } from '@journeymapper/model';
import type {
  CardBox,
  Connector,
  Element,
  GridLayout,
  Id,
  JourneyRecords,
  JourneySnapshot,
  Link,
  Rect,
  Touchpoint,
  TouchpointKind,
} from '@journeymapper/model';

import { iconPathFilled, TYPE_ICON_PATHS } from '../canvas/levels/TypeIcon';
import {
  chipFontSize,
  chipWidth,
  COMPACT_CHIP_WIDTH,
  CHIP_GAP,
  FACE_WORD_GAP,
  faceSize,
  faceWordWidth,
  feelingBaseline,
  feelingCaption,
  feelingCurve,
  feelingFaces,
  FEELING_ROW_LABEL,
  findingsByElement,
  gridDividers,
  isDashedStatus,
  laneKindText,
  LINE_STYLES,
  lineMarks,
  statusWord,
  textWidth,
  TOUCHPOINT_ROW_LABEL,
  touchpointCells,
  WORD_LIFT,
  wordSize,
} from '../canvas/levels/visual';
import { HEALTH_WORDS, mouthPath } from '../details';

// Export as SVG (contract 10, B27, VISUAL-CONTRACT 5.6). The file is built from the computed
// layout alone, so what you export is what the grid shows at that level, as round 4 draws it: the
// stage headers with their health and intended outcome, the lanes, the four lines and the
// dividers, the feeling row with its faces, words and curve, the touchpoint row's chips, the cards
// with their pictures, status and findings, and the connectors. It is self-contained: no CSS
// variables, no links, the fonts and the pictures inline as data URLs. Pure: the same input always
// gives the same string.

/**
 * The design tokens' colours (VISUAL-CONTRACT 5.1), written out as values because a saved file has
 * no stylesheet to resolve `var(--jm-color-…)`. A test keeps them equal to `tokens.css`.
 */
export const SVG_COLORS = {
  canvas: '#f5f5f5', // --jm-color-canvas
  surface: '#ffffff', // --jm-color-surface
  border: '#e5e5e5', // --jm-color-border
  greyLine: '#a1a1a1', // --jm-color-grey-line
  text: '#0a0a0a', // --jm-color-text
  textMuted: '#6b6b6b', // --jm-color-text-muted
  fix: '#c81e1e', // --jm-color-fix
} as const;

/** How wide an average character is, as a share of the font size. Text is never measured. */
export const CHAR_WIDTH_EM = 0.56;

const FONT_FAMILY = "'Libre Franklin', 'Trebuchet MS', 'Segoe UI', system-ui, sans-serif";
const PROSE_FAMILY = "'Lora', Georgia, 'Times New Roman', serif";
const RADIUS = 2; // --jm-radius-1
const ELLIPSIS = '…';

/** How a connector is drawn by kind: escalations dashed, the rest solid (VISUAL-CONTRACT 5.2). */
const CONNECTOR_DASHES: Record<Link['kind'], string | null> = {
  flow: null,
  handoff: null,
  escalation: '4 4',
};

/** The dash pattern of each line's style, in a 1 px line. */
const LINE_DASHES = { solid: null, dashed: '4 4', dotted: '1 3' } as const;

/** The touchpoint kinds' icons, in a 16 px box, as the chips draw them (details/TouchpointChip). */
export const TOUCHPOINT_ICON_SHAPES: Readonly<Record<TouchpointKind, string>> = Object.freeze({
  channel:
    '<path d="M3.5 2h3l1 3.2-1.7 1.2a8 8 0 0 0 3.8 3.8l1.2-1.7 3.2 1v3c0 .8-.7 1.5-1.5 1.5A11 11 0 0 1 2 3.5C2 2.7 2.7 2 3.5 2z"/>',
  system: '<rect x="2" y="2.5" width="12" height="8.5" rx="1"/><path d="M5.5 14h5M8 11v3"/>',
  document: '<path d="M4 1.8h6l3 3v9.4H4z"/><path d="M10 1.8v3h3M6 8.5h5M6 11h5"/>',
  place: '<path d="M2.5 7.5L8 2.5l5.5 5V14h-11z"/><path d="M6.5 14v-4h3v4"/>',
  device: '<circle cx="8" cy="9.5" r="4"/><path d="M8 5.5V1.5M6.5 9.5h3"/>',
});

export interface JourneySvgInput {
  snapshot: JourneySnapshot;
  layout: GridLayout;
  connectors: readonly Connector[];
  /** `@font-face` rules from `loadFontCss`. Without them the file falls back to system fonts. */
  fontCss?: string;
  /**
   * The journey's records: with `now`, the stage headers' health and the cards' findings come from
   * them. Without them every stage says "No data" and no card has findings.
   */
  records?: JourneyRecords;
  /** The time the findings are judged at, as an ISO date and time. */
  now?: string;
  /**
   * Each step's picture as a data URL (`loadPictures`), by element id. A step with a picture and
   * no entry here, a drawing not made yet, leaves its muted box.
   */
  pictures?: ReadonlyMap<Id, string>;
}

// --- Escaping and wrapping ---------------------------------------------------------------------

/** XML 1.0 forbids most control characters and lone surrogates, even escaped. */
function isXmlChar(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

function escapeChar(char: string): string {
  switch (char) {
    case '&':
      return '&amp;';
    case '<':
      return '&lt;';
    case '>':
      return '&gt;';
    case '"':
      return '&quot;';
    case "'":
      return '&#39;';
    default:
      return char;
  }
}

/**
 * Escapes text for an XML text node or attribute. Characters XML can't hold at all are dropped,
 * so one odd title can't make the whole file unreadable.
 */
export function escapeXml(text: string): string {
  let escaped = '';
  for (const char of text) {
    if (isXmlChar(char.codePointAt(0) ?? 0)) {
      escaped += escapeChar(char);
    }
  }
  return escaped;
}

/** How many characters fit on a line of this width, by the estimate of 0.56 em per character. */
export function charsPerLine(widthPx: number, fontSizePx: number): number {
  // The nudge keeps a width that is an exact multiple from rounding down to one character less.
  return Math.max(1, Math.floor(widthPx / (CHAR_WIDTH_EM * fontSizePx) + 1e-9));
}

/** Greedy word wrap with no limit on the lines. Words longer than a line are cut. */
function breakIntoLines(text: string, limit: number): string[] {
  const lines: string[] = [];
  let line = '';
  let lineLength = 0; // in characters, not UTF-16 units
  for (const word of text.split(/\s+/)) {
    if (word === '') {
      continue;
    }
    let chars = Array.from(word);
    if (chars.length > limit) {
      // Too long for any line: it starts a fresh one and is cut into full lines.
      if (lineLength > 0) {
        lines.push(line);
      }
      while (chars.length > limit) {
        lines.push(chars.slice(0, limit).join(''));
        chars = chars.slice(limit);
      }
      line = chars.join('');
      lineLength = chars.length;
    } else if (lineLength === 0) {
      line = word;
      lineLength = chars.length;
    } else if (lineLength + 1 + chars.length <= limit) {
      line += ` ${word}`;
      lineLength += 1 + chars.length;
    } else {
      lines.push(line);
      line = word;
      lineLength = chars.length;
    }
  }
  if (lineLength > 0) {
    lines.push(line);
  }
  return lines;
}

/**
 * Wraps `text` into at most `maxLines` lines of at most `maxChars` characters. Words break at
 * spaces; a word longer than a line is cut. When the text needs more lines, the last line kept
 * ends with an ellipsis (which counts towards `maxChars`). Whitespace is collapsed.
 */
export function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const limit = Math.max(1, Math.floor(maxChars));
  const lineCount = Math.max(1, Math.floor(maxLines));
  const lines = breakIntoLines(text, limit);
  if (lines.length <= lineCount) {
    return lines;
  }
  const kept = lines.slice(0, lineCount);
  const last = Array.from(kept.pop() ?? '');
  // Make room for the ellipsis when the last line is already full.
  const room = last.slice(0, limit - 1).join('');
  kept.push(`${room.trimEnd()}${ELLIPSIS}`);
  return kept;
}

// --- Drawing -----------------------------------------------------------------------------------

/** Whole numbers stay whole; anything else is rounded to two places so the output is stable. */
function num(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function rectAttributes(rect: Rect): string {
  return `x="${num(rect.x)}" y="${num(rect.y)}" width="${num(rect.width)}" height="${num(rect.height)}"`;
}

/** A `<text>` of one line at a baseline, with its class and any attributes. */
function text(className: string, x: number, baseline: number, words: string, extra = ''): string {
  return words === ''
    ? ''
    : `<text class="${className}" x="${num(x)}" y="${num(baseline)}"${extra}>${escapeXml(words)}</text>`;
}

/** Cuts text to fit a width at a size, by the estimate, ending with an ellipsis when cut. */
function fit(words: string, width: number, fontSize: number): string {
  return wrapText(words, charsPerLine(width, fontSize), 1)[0] ?? '';
}

/** A group's parts, without the empty ones, one per line. */
function group(className: string, parts: readonly string[]): string {
  return [`<g class="${className}">`, ...parts.filter((part) => part !== ''), '</g>'].join('\n');
}

function styleBlock(fontCss: string | undefined): string {
  const c = SVG_COLORS;
  const rules = [
    `text{font-family:${FONT_FAMILY};fill:${c.text}}`,
    `.jm-background{fill:${c.canvas}}`,
    `.jm-divider{stroke:${c.border};stroke-width:1}`,
    `.jm-line{stroke:${c.greyLine};stroke-width:1}`,
    `.jm-line--strong{stroke:${c.text}}`,
    `.jm-line-label-box{fill:${c.canvas}}`,
    `.jm-line-label{font-size:10.5px;font-weight:600;letter-spacing:0.06em;fill:${c.textMuted}}`,
    `.jm-line-label--strong{fill:${c.text}}`,
    `.jm-stage-name{font-size:15px;font-weight:600}`,
    `.jm-stage-health{font-size:12px;fill:${c.textMuted}}`,
    `.jm-stage-dot{fill:${c.greyLine}}`,
    `.jm-stage-dot--on-target{fill:${c.textMuted}}`,
    `.jm-stage-dot--off-target{fill:${c.fix}}`,
    `.jm-stage-outcome{font-family:${PROSE_FAMILY};font-size:12.5px;fill:${c.textMuted}}`,
    `.jm-lane-name{font-size:13px;font-weight:600}`,
    `.jm-lane-kind{font-size:12px;fill:${c.textMuted}}`,
    `.jm-row-title{font-size:13px;font-weight:600}`,
    `.jm-row-caption{font-size:12px;fill:${c.textMuted}}`,
    `.jm-feeling-baseline{stroke:${c.border};stroke-width:1;stroke-dasharray:4 4}`,
    `.jm-feeling-curve{fill:none;stroke:${c.text};stroke-width:1.75;stroke-linecap:round}`,
    `.jm-face{stroke-width:2}`,
    `.jm-face-word{font-weight:600}`,
    `.jm-face-word-box{fill:${c.canvas}}`,
    `.jm-low{fill:${c.fix}}`,
    `.jm-chip{fill:${c.surface};stroke:${c.border};stroke-width:1}`,
    `.jm-chip-icon{fill:none;stroke:${c.textMuted};stroke-width:1.5;stroke-linejoin:round}`,
    `.jm-chip-name{font-weight:500}`,
    `.jm-card-box{fill:${c.surface};stroke:${c.border};stroke-width:1}`,
    `.jm-card-box--dashed{stroke:${c.greyLine};stroke-width:1.5;stroke-dasharray:4 3}`,
    `.jm-card-box--retired{fill-opacity:0.55;stroke-opacity:0.55}`,
    `.jm-picture-box{fill:${c.canvas}}`,
    `.jm-card-icon{fill:none;stroke:${c.textMuted};stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round}`,
    `.jm-card-icon .jm-filled{fill:${c.textMuted}}`,
    `.jm-card-title{font-size:13px;font-weight:600}`,
    `.jm-card-title--retired{fill:${c.textMuted};text-decoration:line-through}`,
    `.jm-card-owner{font-size:11.5px;fill:${c.textMuted}}`,
    `.jm-card-status{font-size:11.5px;font-weight:600;fill:${c.textMuted}}`,
    `.jm-card-status--fix,.jm-card-findings{font-size:11.5px;font-weight:600;fill:${c.fix}}`,
    `.jm-findings-dot{fill:${c.fix}}`,
    `.jm-retired{opacity:0.55}`,
    `.jm-connector{fill:none;stroke:${c.greyLine};stroke-width:1.25;stroke-linejoin:round}`,
    `.jm-arrow{fill:${c.greyLine}}`,
  ];
  const css = [...(fontCss === undefined || fontCss === '' ? [] : [fontCss]), ...rules].join('\n');
  // CDATA, so nothing in the CSS needs escaping; a "]]>" inside it can't end the section early.
  return `<style><![CDATA[\n${css.replaceAll(']]>', ']]]]><![CDATA[>')}\n]]></style>`;
}

/** One small arrowhead for every connector, in the connectors' grey. */
function markers(): string {
  return [
    '<defs>',
    '<marker id="jm-arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" markerUnits="userSpaceOnUse" orient="auto"><path class="jm-arrow" d="M0 0L10 5L0 10z"/></marker>',
    '</defs>',
  ].join('\n');
}

// --- Lines and dividers ------------------------------------------------------------------------

function rules(layout: GridLayout): string[] {
  const { width } = layout.bounds;
  const dividers = gridDividers(layout).map(
    (y) => `<line class="jm-divider" x1="0" x2="${num(width)}" y1="${num(y)}" y2="${num(y)}"/>`,
  );
  const marks = lineMarks(layout);
  const lines = marks.map((mark) => {
    const { style, strong } = LINE_STYLES[mark.kind];
    const dash = LINE_DASHES[style];
    return `<line class="jm-line${strong ? ' jm-line--strong' : ''}" data-kind="${mark.kind}" x1="0" x2="${num(width)}" y1="${num(mark.y)}" y2="${num(mark.y)}"${dash === null ? '' : ` stroke-dasharray="${dash}"`}/>`;
  });
  // The labels at the left of each gutter, side by side, each on the canvas colour.
  const labels = [...new Set(marks.map((mark) => mark.gutterY))].flatMap((y) => {
    let x = 0;
    return marks
      .filter((mark) => mark.gutterY === y)
      .flatMap((mark) => {
        const label = mark.label.toUpperCase();
        const labelWidth = textWidth(label, 10.5) + Array.from(label).length * 0.63 + 8;
        const strong = LINE_STYLES[mark.kind].strong;
        const parts = [
          `<rect class="jm-line-label-box" x="${num(x)}" y="${num(y - 7)}" width="${num(labelWidth)}" height="14"/>`,
          text(`jm-line-label${strong ? ' jm-line-label--strong' : ''}`, x, y + 4, label),
        ];
        x += labelWidth + 16;
        return parts;
      });
  });
  return [group('jm-lines', [...dividers, ...lines, ...labels])];
}

// --- Headers -----------------------------------------------------------------------------------

function stageHeaders(
  snapshot: JourneySnapshot,
  layout: GridLayout,
  records: JourneyRecords | undefined,
): string[] {
  return layout.stages.map(({ stageId, header }) => {
    const stage = snapshot.stages[stageId];
    if (stage === undefined) {
      throw new Error(`The layout has the stage ${stageId}, which the snapshot doesn't have.`);
    }
    const health =
      records === undefined ? 'unknown' : stageHealth(snapshot, records, stageId).status;
    const word = HEALTH_WORDS[health];
    const left = header.x + 12;
    const right = header.x + header.width - 12;
    const outcomeBaseline = header.y + header.height - 15;
    const nameBaseline = outcomeBaseline - 19;
    const healthWidth = textWidth(word, 12) * 0.85;
    const intended = stage.intendedOutcome.trim();
    return group('jm-stage', [
      `<title>${escapeXml(stage.name)}</title>`,
      text(
        'jm-stage-name',
        left,
        nameBaseline,
        fit(stage.name, right - left - healthWidth - 14, 15),
      ),
      `<circle class="jm-stage-dot jm-stage-dot--${health}" cx="${num(right - healthWidth - 9)}" cy="${num(nameBaseline - 4)}" r="3"/>`,
      text('jm-stage-health', right, nameBaseline, word, ' text-anchor="end"'),
      text(
        'jm-stage-outcome',
        left,
        outcomeBaseline,
        fit(intended === '' ? 'No intended outcome yet' : intended, right - left, 12.5),
      ),
    ]);
  });
}

function laneHeaders(snapshot: JourneySnapshot, layout: GridLayout): string[] {
  return layout.lanes.map(({ laneId, header }) => {
    const lane = snapshot.lanes[laneId];
    if (lane === undefined) {
      throw new Error(`The layout has the lane ${laneId}, which the snapshot doesn't have.`);
    }
    const width = header.width - 12;
    const kind = laneKindText(lane);
    return group('jm-lane', [
      `<title>${escapeXml(lane.name)}</title>`,
      text('jm-lane-name', header.x, header.y + 25, fit(lane.name, width, 13)),
      ...(kind === null
        ? []
        : [text('jm-lane-kind', header.x, header.y + 41, fit(kind, width, 12))]),
    ]);
  });
}

// --- The feeling and touchpoint rows -----------------------------------------------------------

/** A row's label at the left: its title, with a caption in grey under it when it has one. */
function rowLabel(rect: Rect, width: number, title: string, caption: string | null): string[] {
  const middle = rect.y + rect.height / 2;
  return caption === null
    ? [text('jm-row-caption', rect.x, middle + 4, fit(title, width, 12))]
    : [
        text('jm-row-title', rect.x, middle - 3, fit(title, width, 13)),
        text('jm-row-caption', rect.x, middle + 13, fit(caption, width, 12)),
      ];
}

function feelingRow(snapshot: JourneySnapshot, layout: GridLayout): string[] {
  const row = layout.feelingRow;
  const baseline = feelingBaseline(layout);
  if (row === undefined || baseline === null) {
    return [];
  }
  const { metrics } = layout;
  const faces = feelingFaces(layout, snapshot);
  const size = faceSize(metrics);
  const fontSize = wordSize(metrics);
  const scale = size / 40;
  const lane = snapshot.lanes[row.laneId]?.name ?? '';
  const parts = [
    ...rowLabel(row.rect, metrics.laneHeaderWidth - 12, FEELING_ROW_LABEL, feelingCaption(lane)),
    `<line class="jm-feeling-baseline" x1="${num(metrics.laneHeaderWidth + metrics.gutter)}" x2="${num(row.rect.width)}" y1="${num(baseline)}" y2="${num(baseline)}"/>`,
  ];
  if (faces.length > 1) {
    parts.push(`<path class="jm-feeling-curve" d="${feelingCurve(faces)}"/>`);
  }
  for (const face of faces) {
    const colour = face.low ? SVG_COLORS.fix : SVG_COLORS.text;
    const ink = face.filled ? SVG_COLORS.surface : colour;
    const head = face.filled ? colour : SVG_COLORS.surface;
    const wordWidth = faceWordWidth(face.feeling.word, fontSize);
    // After the face, or before it at the right edge, 4 px from it. The curve runs level behind a
    // word on its level, the face's reach, so it never cuts across one.
    const right = face.wordSide === 'right';
    const wordX = right
      ? face.x + size / 2 + FACE_WORD_GAP
      : face.x - size / 2 - FACE_WORD_GAP - wordWidth;
    // On the curve's level, or just above or below it (B107), as the grid draws it.
    const wordY =
      face.wordLevel === 'on'
        ? face.y
        : face.y + (face.wordLevel === 'above' ? -1 : 1) * (WORD_LIFT + fontSize * 0.75);
    parts.push(
      group('jm-face-mark', [
        `<title>${escapeXml(`${face.feeling.word}, at ${face.title}`)}</title>`,
        `<g transform="translate(${num(face.x)} ${num(face.y)}) scale(${num(scale)})">`,
        `<circle class="jm-face" r="17" fill="${head}" stroke="${colour}"/>`,
        `<circle cx="-6" cy="-4" r="2.2" fill="${ink}"/>`,
        `<circle cx="6" cy="-4" r="2.2" fill="${ink}"/>`,
        `<path d="${mouthPath(face.feeling.score)}" fill="none" stroke="${ink}" stroke-width="2.2" stroke-linecap="round"/>`,
        '</g>',
        `<rect class="jm-face-word-box" x="${num(wordX)}" y="${num(wordY - fontSize * 0.75)}" width="${num(wordWidth)}" height="${num(fontSize * 1.5)}"/>`,
        text(
          `jm-face-word${face.low ? ' jm-low' : ''}`,
          right ? wordX + 3 : wordX + wordWidth - 3,
          wordY + fontSize * 0.36,
          face.feeling.word,
          ` font-size="${fontSize}"${right ? '' : ' text-anchor="end"'}`,
        ),
      ]),
    );
  }
  return [group('jm-feeling-row', parts)];
}

/** One chip: a pill with the kind's icon and, unless compact, the name cut to fit. */
function chip(
  touchpoint: Touchpoint,
  x: number,
  middle: number,
  width: number,
  compact: boolean,
  fontSize: number,
  height: number,
): string {
  const top = middle - height / 2;
  const padding = fontSize < 12 ? 8 : 12;
  const iconX = compact ? x + (width - 14) / 2 : x + padding;
  const nameX = iconX + 14 + 6;
  return group('jm-touchpoint', [
    `<title>${escapeXml(touchpoint.name)}</title>`,
    `<rect class="jm-chip" x="${num(x)}" y="${num(top)}" width="${num(width)}" height="${num(height)}" rx="${num(height / 2)}"/>`,
    `<g class="jm-chip-icon" transform="translate(${num(iconX)} ${num(middle - 7)}) scale(0.875)">${TOUCHPOINT_ICON_SHAPES[touchpoint.kind]}</g>`,
    compact
      ? ''
      : text(
          'jm-chip-name',
          nameX,
          middle + fontSize * 0.36,
          fit(touchpoint.name, x + width - padding - nameX, fontSize),
          ` font-size="${fontSize}"`,
        ),
  ]);
}

function touchpointRow(snapshot: JourneySnapshot, layout: GridLayout): string[] {
  const row = layout.touchpointRow;
  if (row === undefined) {
    return [];
  }
  const { metrics } = layout;
  const fontSize = chipFontSize(metrics);
  const height = fontSize < 12 ? 24 : 32;
  const middle = row.rect.y + row.rect.height / 2;
  const parts = rowLabel(row.rect, metrics.laneHeaderWidth - 12, TOUCHPOINT_ROW_LABEL, null);
  for (const cell of touchpointCells(layout, snapshot)) {
    const room = cell.rect.width - 2 * metrics.cellPadding;
    const named = cell.touchpoints.map((touchpoint) => chipWidth(touchpoint, fontSize));
    // Named chips that still overflow share the room, as the grid's give way.
    const total = named.reduce((sum, width) => sum + width, 0);
    const gaps = Math.max(cell.touchpoints.length - 1, 0) * CHIP_GAP;
    const shrink = total + gaps > room ? (room - gaps) / total : 1;
    let x = cell.rect.x + metrics.cellPadding;
    cell.touchpoints.forEach((touchpoint, index) => {
      const width = cell.compact ? COMPACT_CHIP_WIDTH : (named[index] ?? 0) * shrink;
      parts.push(chip(touchpoint, x, middle, width, cell.compact, fontSize, height));
      x += width + CHIP_GAP;
    });
  }
  return [group('jm-touchpoint-row', parts)];
}

// --- Cards -------------------------------------------------------------------------------------

/** A picture in its box: the image cut to the box, or the muted box when there is none yet. */
function picture(box: Rect, clipId: string, data: string | undefined, retired: boolean): string[] {
  if (data === undefined) {
    return [`<rect class="jm-picture-box${retired ? ' jm-retired' : ''}" ${rectAttributes(box)}/>`];
  }
  return [
    `<clipPath id="${clipId}"><rect ${rectAttributes(box)} rx="${RADIUS}"/></clipPath>`,
    `<image class="jm-picture${retired ? ' jm-retired' : ''}" ${rectAttributes(box)} preserveAspectRatio="xMidYMid slice" clip-path="url(#${clipId})" href="${escapeXml(data)}"/>`,
  ];
}

/** The type's icon, 14 px, at its top left corner. */
function typeIcon(element: Element, x: number, y: number, retired: boolean): string {
  const paths = TYPE_ICON_PATHS[element.type].map(
    (d, index) =>
      `<path d="${d}"${iconPathFilled(element.type, index) ? ' class="jm-filled"' : ''}/>`,
  );
  return `<g class="jm-card-icon${retired ? ' jm-retired' : ''}" transform="translate(${num(x)} ${num(y)}) scale(0.875)">${paths.join('')}</g>`;
}

function cards(
  snapshot: JourneySnapshot,
  layout: GridLayout,
  findings: ReadonlyMap<Id, number>,
  pictures: ReadonlyMap<Id, string>,
): string[] {
  const { metrics } = layout;
  return layout.cards.map((card: CardBox, index) => {
    const element = snapshot.elements[card.elementId];
    if (element === undefined) {
      throw new Error(
        `The layout has the element ${card.elementId}, which the snapshot doesn't have.`,
      );
    }
    const { rect } = card;
    const status = element.status ?? 'live';
    const retired = status === 'retired';
    const frame = card.picture?.kind === 'frame' ? card.picture.rect : undefined;
    const thumb = card.picture?.kind === 'thumb' ? card.picture.rect : undefined;
    // The words sit in the card's normal height, under the frame and after the thumbnail.
    const top = rect.y + (frame?.height ?? 0);
    const bottom = rect.y + rect.height;
    const inset = metrics.cellPadding;
    const left = thumb === undefined ? rect.x + inset : thumb.x + thumb.width + inset;
    const right = rect.x + rect.width - inset;
    const word = statusWord(element);
    const count = findings.get(element.id) ?? 0;
    const findingsWidth = count === 0 ? 0 : 10 + textWidth(String(count), 11.5);
    const statusWidth = word === null ? 0 : textWidth(word.text, 11.5) * 0.95;
    const footBaseline = bottom - 9;
    const ownerRoom = right - left - findingsWidth - statusWidth - (word === null ? 0 : 6);
    const owner = element.ownerRole?.trim() ?? '';
    const titleLines = rect.height - (frame?.height ?? 0) >= 100 ? 2 : 1;
    const titleWidth = right - left - 20;
    const lines = wrapText(element.title, charsPerLine(titleWidth, 13), titleLines);
    const boxClasses = [
      'jm-card-box',
      ...(isDashedStatus(status) ? ['jm-card-box--dashed'] : []),
      ...(retired ? ['jm-card-box--retired'] : []),
    ].join(' ');
    const parts = [
      `<title>${escapeXml(element.title)}</title>`,
      `<rect class="${boxClasses}" ${rectAttributes(rect)} rx="${RADIUS}"/>`,
      ...(frame === undefined
        ? []
        : picture(frame, `jm-picture-${index}`, pictures.get(element.id), retired)),
      ...(thumb === undefined
        ? []
        : picture(thumb, `jm-picture-${index}`, pictures.get(element.id), retired)),
      typeIcon(element, left, top + 7, retired),
      lines
        .map((line, at) =>
          text(
            `jm-card-title${retired ? ' jm-card-title--retired' : ''}`,
            left + 20,
            top + 18 + at * 17,
            line,
          ),
        )
        .join(''),
      text('jm-card-owner', left, footBaseline, owner === '' ? '' : fit(owner, ownerRoom, 11.5)),
      word === null
        ? ''
        : text(
            `jm-card-status${word.fix ? ' jm-card-status--fix' : ''}`,
            right - findingsWidth - (count === 0 ? 0 : 6),
            footBaseline,
            word.text,
            ' text-anchor="end"',
          ),
      count === 0
        ? ''
        : `<circle class="jm-findings-dot" cx="${num(right - findingsWidth + 3)}" cy="${num(footBaseline - 4)}" r="3"/>` +
          text('jm-card-findings', right, footBaseline, String(count), ' text-anchor="end"'),
    ];
    return group(`jm-card jm-card--${status}`, parts);
  });
}

function connectorPaths(connectors: readonly Connector[]): string[] {
  return connectors.flatMap(({ kind, points }) => {
    const [first, ...rest] = points;
    if (first === undefined || rest.length === 0) {
      return [];
    }
    const dash = CONNECTOR_DASHES[kind];
    const d = `M${num(first.x)} ${num(first.y)}${rest.map((p) => `L${num(p.x)} ${num(p.y)}`).join('')}`;
    const dashAttribute = dash === null ? '' : ` stroke-dasharray="${dash}"`;
    return [
      `<path class="jm-connector" data-kind="${kind}" d="${d}"${dashAttribute} marker-end="url(#jm-arrow)"/>`,
    ];
  });
}

/** No pictures: the default, shared. */
const NO_PICTURES: ReadonlyMap<Id, string> = new Map();

/**
 * The journey's grid as a self-contained SVG, as the grid draws it (VISUAL-CONTRACT 5.6): the
 * stage headers with their health and intended outcome, the lane headers, the four lines and the
 * dividers, the feeling row, the touchpoint row, the cards with their pictures, status and
 * findings, and the connectors. `layout` decides the size (the app passes level 1's metrics); the
 * snapshot supplies the words, `records` and `now` the health and the findings, and `pictures` the
 * pictures. Throws when the layout names a stage, lane or element the snapshot doesn't hold, since
 * the two then don't belong together.
 */
export function buildJourneySvg(input: JourneySvgInput): string {
  const { snapshot, layout, connectors, fontCss, records, now, pictures = NO_PICTURES } = input;
  const { bounds } = layout;
  const findings =
    records === undefined || now === undefined
      ? new Map<Id, number>()
      : findingsByElement(snapshot, records, now);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(bounds.width)}" height="${num(bounds.height)}" viewBox="${num(bounds.x)} ${num(bounds.y)} ${num(bounds.width)} ${num(bounds.height)}">`,
    `<title>${escapeXml(snapshot.journey.name)}</title>`,
    styleBlock(fontCss),
    markers(),
    `<rect class="jm-background" ${rectAttributes(bounds)}/>`,
    ...rules(layout),
    ...stageHeaders(snapshot, layout, records),
    ...laneHeaders(snapshot, layout),
    ...feelingRow(snapshot, layout),
    ...touchpointRow(snapshot, layout),
    ...cards(snapshot, layout, findings, pictures),
    ...connectorPaths(connectors),
    '</svg>',
  ].join('\n');
}

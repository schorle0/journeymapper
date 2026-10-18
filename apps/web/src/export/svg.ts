import type { Connector, GridLayout, JourneySnapshot, Link, Rect } from '@journeymapper/model';

import { LANE_KIND_LABELS } from '../labels';

// Export as SVG (contract 10, B27). The file is built from the computed layout alone, so what
// you export is what the grid shows at that level. It is self-contained: no CSS variables, no
// links, the fonts inline. Pure: the same input always gives the same string.

/**
 * The design tokens' colours (contract 6.2), written out as values because a saved file has no
 * stylesheet to resolve `var(--jm-color-…)`. A test keeps them equal to `tokens.css`.
 */
export const SVG_COLORS = {
  background: '#f4f4f2', // --jm-color-bg
  surface: '#ffffff', // --jm-color-surface
  surfaceMuted: '#ebebe8', // --jm-color-surface-muted
  border: '#cfcfca', // --jm-color-border
  borderStrong: '#8a8a84', // --jm-color-border-strong
  text: '#1d1d1b', // --jm-color-text
  textMuted: '#55554f', // --jm-color-text-muted
  accent: '#0e6b62', // --jm-color-accent
  connector: '#6b6b66', // --jm-color-connector
} as const;

/** How wide an average character is, as a share of the font size. Text is never measured. */
export const CHAR_WIDTH_EM = 0.56;

const FONT_FAMILY = "'IBM Plex Sans', sans-serif";
const PADDING = 8; // --jm-space-2: inside a card or a header, each side
const RADIUS = 4; // --jm-radius-1
const ACCENT_BAR_WIDTH = 4; // --jm-space-1
const MAX_LINES = 2;
const ELLIPSIS = '…';

interface TextStyle {
  className: string;
  fontSize: number; // px, from the type scale (--jm-text-xs to --jm-text-md)
  fontWeight: 400 | 600;
  lineHeight: number;
  baseline: number; // from the top of a line to its baseline
}

const CARD_TITLE: TextStyle = {
  className: 'jm-card-title',
  fontSize: 13,
  fontWeight: 400,
  lineHeight: 16,
  baseline: 12,
};
const STAGE_NAME: TextStyle = {
  className: 'jm-stage-name',
  fontSize: 14,
  fontWeight: 600,
  lineHeight: 18,
  baseline: 13,
};
const LANE_NAME: TextStyle = {
  className: 'jm-lane-name',
  fontSize: 13,
  fontWeight: 600,
  lineHeight: 16,
  baseline: 12,
};
const LANE_KIND: TextStyle = {
  className: 'jm-lane-kind',
  fontSize: 12,
  fontWeight: 400,
  lineHeight: 16,
  baseline: 12,
};

/** How a connector is drawn by kind: a dash pattern (none is solid) and an arrowhead marker. */
const CONNECTOR_STYLES: Record<Link['kind'], { dash: string | null; marker: string }> = {
  flow: { dash: null, marker: 'jm-arrow-flow' },
  handoff: { dash: '6 4', marker: 'jm-arrow-handoff' },
  escalation: { dash: '2 3', marker: 'jm-arrow-escalation' },
};

export interface JourneySvgInput {
  snapshot: JourneySnapshot;
  layout: GridLayout;
  connectors: readonly Connector[];
  /** `@font-face` rules from `loadFontCss`. Without them the file falls back to sans-serif. */
  fontCss?: string;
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

/** A `<text>` with one `<tspan>` per line, each placed exactly so no renderer re-flows it. */
function textElement(style: TextStyle, x: number, top: number, lines: readonly string[]): string {
  if (lines.length === 0) {
    return '';
  }
  const spans = lines.map(
    (line, index) =>
      `<tspan x="${num(x)}" y="${num(top + index * style.lineHeight + style.baseline)}">${escapeXml(line)}</tspan>`,
  );
  return `<text class="${style.className}">${spans.join('')}</text>`;
}

function wrapped(name: string, width: number, style: TextStyle): string[] {
  return wrapText(name, charsPerLine(width - 2 * PADDING, style.fontSize), MAX_LINES);
}

/** The `y` where a block of `blockHeight` starts to sit in the middle of `rect`. */
function centredTop(rect: Rect, blockHeight: number): number {
  return rect.y + (rect.height - blockHeight) / 2;
}

function styleBlock(fontCss: string | undefined): string {
  const c = SVG_COLORS;
  const sizes = [CARD_TITLE, STAGE_NAME, LANE_NAME, LANE_KIND].map(
    (s) => `.${s.className}{font-size:${s.fontSize}px;font-weight:${s.fontWeight}}`,
  );
  const rules = [
    `text{font-family:${FONT_FAMILY};fill:${c.text}}`,
    `.jm-background{fill:${c.background}}`,
    `.jm-header{fill:${c.surfaceMuted}}`,
    `.jm-cell{fill:${c.surfaceMuted};stroke:${c.border};stroke-width:1}`,
    `.jm-card-box{fill:${c.surface};stroke:${c.borderStrong};stroke-width:1}`,
    `.jm-card-accent{fill:${c.accent}}`,
    ...sizes,
    `.jm-lane-kind{fill:${c.textMuted}}`,
    `.jm-connector{fill:none;stroke:${c.connector};stroke-width:1.5;stroke-linejoin:round}`,
    `.jm-arrow{fill:${c.connector}}`,
  ];
  const css = [...(fontCss === undefined || fontCss === '' ? [] : [fontCss]), ...rules].join('\n');
  // CDATA, so nothing in the CSS needs escaping; a "]]>" inside it can't end the section early.
  return `<style><![CDATA[\n${css.replaceAll(']]>', ']]]]><![CDATA[>')}\n]]></style>`;
}

function markers(): string {
  const arrows = Object.values(CONNECTOR_STYLES).map(
    ({ marker }) =>
      `<marker id="${marker}" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path class="jm-arrow" d="M0 0L8 4L0 8z"/></marker>`,
  );
  return `<defs>\n${arrows.join('\n')}\n</defs>`;
}

function stageHeaders(snapshot: JourneySnapshot, layout: GridLayout): string[] {
  return layout.stages.map(({ stageId, header }) => {
    const stage = snapshot.stages[stageId];
    if (stage === undefined) {
      throw new Error(`The layout has the stage ${stageId}, which the snapshot doesn't have.`);
    }
    const lines = wrapped(stage.name, header.width, STAGE_NAME);
    const top = centredTop(header, lines.length * STAGE_NAME.lineHeight);
    return [
      '<g class="jm-stage">',
      `<title>${escapeXml(stage.name)}</title>`,
      `<rect class="jm-header" ${rectAttributes(header)} rx="${RADIUS}"/>`,
      textElement(STAGE_NAME, header.x + PADDING, top, lines),
      '</g>',
    ]
      .filter((part) => part !== '')
      .join('\n');
  });
}

function laneHeaders(snapshot: JourneySnapshot, layout: GridLayout): string[] {
  return layout.lanes.map(({ laneId, header }) => {
    const lane = snapshot.lanes[laneId];
    if (lane === undefined) {
      throw new Error(`The layout has the lane ${laneId}, which the snapshot doesn't have.`);
    }
    const lines = wrapped(lane.name, header.width, LANE_NAME);
    const nameHeight = lines.length * LANE_NAME.lineHeight;
    const top = centredTop(header, nameHeight + LANE_KIND.lineHeight);
    const x = header.x + PADDING;
    return [
      '<g class="jm-lane">',
      `<title>${escapeXml(lane.name)}</title>`,
      `<rect class="jm-header" ${rectAttributes(header)} rx="${RADIUS}"/>`,
      textElement(LANE_NAME, x, top, lines),
      textElement(LANE_KIND, x, top + nameHeight, [LANE_KIND_LABELS[lane.kind]]),
      '</g>',
    ]
      .filter((part) => part !== '')
      .join('\n');
  });
}

function cells(layout: GridLayout): string[] {
  return layout.cells.map(
    ({ rect }) => `<rect class="jm-cell" ${rectAttributes(rect)} rx="${RADIUS}"/>`,
  );
}

/** A bar down the left edge of a decision card, rounded to follow the card's corners. */
function accentBar(rect: Rect): string {
  const { x, y, height } = rect;
  const r = RADIUS;
  const d = `M${num(x + ACCENT_BAR_WIDTH)} ${num(y)}A${r} ${r} 0 0 0 ${num(x)} ${num(y + r)}V${num(y + height - r)}A${r} ${r} 0 0 0 ${num(x + ACCENT_BAR_WIDTH)} ${num(y + height)}z`;
  return `<path class="jm-card-accent" d="${d}"/>`;
}

function cards(snapshot: JourneySnapshot, layout: GridLayout): string[] {
  return layout.cards.map(({ elementId, rect }) => {
    const element = snapshot.elements[elementId];
    if (element === undefined) {
      throw new Error(`The layout has the element ${elementId}, which the snapshot doesn't have.`);
    }
    const lines = wrapped(element.title, rect.width, CARD_TITLE);
    const top = centredTop(rect, lines.length * CARD_TITLE.lineHeight);
    return [
      '<g class="jm-card">',
      `<title>${escapeXml(element.title)}</title>`,
      `<rect class="jm-card-box" ${rectAttributes(rect)} rx="${RADIUS}"/>`,
      element.type === 'decision' ? accentBar(rect) : '',
      textElement(CARD_TITLE, rect.x + PADDING, top, lines),
      '</g>',
    ]
      .filter((part) => part !== '')
      .join('\n');
  });
}

function connectorPaths(connectors: readonly Connector[]): string[] {
  return connectors.flatMap(({ kind, points }) => {
    const [first, ...rest] = points;
    if (first === undefined || rest.length === 0) {
      return [];
    }
    const { dash, marker } = CONNECTOR_STYLES[kind];
    const d = `M${num(first.x)} ${num(first.y)}${rest.map((p) => `L${num(p.x)} ${num(p.y)}`).join('')}`;
    const dashAttribute = dash === null ? '' : ` stroke-dasharray="${dash}"`;
    return [`<path class="jm-connector" d="${d}"${dashAttribute} marker-end="url(#${marker})"/>`];
  });
}

/**
 * The journey's grid as a self-contained SVG: stage and lane headers, cells, cards with titles,
 * and connectors with arrowheads by kind. `layout` decides the size (the app passes level 1's
 * metrics); the snapshot supplies the words. Throws when the layout names a stage, lane or
 * element the snapshot doesn't hold, since the two then don't belong together.
 */
export function buildJourneySvg(input: JourneySvgInput): string {
  const { snapshot, layout, connectors, fontCss } = input;
  const { bounds } = layout;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${num(bounds.width)}" height="${num(bounds.height)}" viewBox="${num(bounds.x)} ${num(bounds.y)} ${num(bounds.width)} ${num(bounds.height)}">`,
    `<title>${escapeXml(snapshot.journey.name)}</title>`,
    styleBlock(fontCss),
    markers(),
    `<rect class="jm-background" ${rectAttributes(bounds)}/>`,
    ...stageHeaders(snapshot, layout),
    ...laneHeaders(snapshot, layout),
    ...cells(layout),
    ...cards(snapshot, layout),
    ...connectorPaths(connectors),
    '</svg>',
  ].join('\n');
}

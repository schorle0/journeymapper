import { LEVEL_METRICS, layoutGrid, routeConnectors } from '@journeymapper/model';
import type {
  CardBox,
  Connector,
  GridLayout,
  GridMetrics,
  Id,
  JourneyRecords,
  JourneySnapshot,
  OverlayMarks,
} from '@journeymapper/model';

import { buildJourneySvg, escapeXml, SVG_COLORS } from '../../../apps/web/src/export/svg';

// The blueprint panel's drawing (demo/artifact/README.md): the grid at level 1, drawn by the app's
// own SVG export, so it shows what the app shows: the stage headers, lanes, the four lines, the
// feeling row and its curve, touchpoints, pictures, statuses and findings. With a branch, the
// display is the model's overlay and the marks are drawn over the cards as the app's overlay
// draws them: "New" and "Changed" tags, an accent edge round a new card, the accent on a new link,
// and "Removed", "Moved" and "Was here" for what a branch takes away or moves.

/** One mark per item, by the app's precedence (canvas/marks.ts): ghost, added, removed, moved, changed. */
export type Mark = 'added' | 'changed' | 'removed' | 'moved' | 'ghost';

/** The tag's word for each mark, as the app's ReviewTag writes it (canvas/levels/words.ts). */
export const MARK_WORDS: Readonly<Record<Mark, string>> = {
  added: 'New',
  changed: 'Changed',
  removed: 'Removed',
  moved: 'Moved',
  ghost: 'Was here',
};

export function markOf(marks: OverlayMarks, id: Id): Mark | null {
  if (marks.ghosts.has(id)) {
    return 'ghost';
  }
  if (marks.added.has(id)) {
    return 'added';
  }
  if (marks.removed.has(id)) {
    return 'removed';
  }
  if (marks.moved.has(id)) {
    return 'moved';
  }
  return marks.changed.has(id) ? 'changed' : null;
}

/**
 * Level 1's metrics with more room between cards, so connectors read at the Fit zoom: a gap
 * between stacked cards that holds a straight arrow (24, from 8), wider gutters for the tracks
 * between columns and rows (32, from 24), and more padding (12, from 8), with a column 8 px
 * wider so a card keeps its width (184) and the touchpoint chips their names. Settled by looking
 * (ID-04): a 48 gutter added height without spreading the gutters' tracks further, which the
 * router caps at 6 px apart, and shrank everything at Fit. The app's own level 1 is unchanged;
 * everything the SVG export draws reads its sizes from the layout these give.
 */
export const DEMO_METRICS: GridMetrics = Object.freeze({
  ...LEVEL_METRICS[1],
  columnWidth: 208,
  gutter: 32,
  cardGap: 24,
  cellPadding: 12,
});

export interface BlueprintInput {
  snapshot: JourneySnapshot;
  records: JourneyRecords;
  /** The time the findings are judged at. */
  now: string;
  /** Each pictured step's drawing, by element id, as a URL beside the page. */
  pictures: Readonly<Record<Id, string>>;
  /** The overlay's marks, when a branch is shown. */
  marks?: OverlayMarks;
  /** The layout's metrics; `DEMO_METRICS` unless given. */
  metrics?: GridMetrics;
}

export interface BlueprintDrawing {
  svg: string;
  width: number;
  height: number;
  /** How many cards carry each mark. */
  counts: Readonly<Record<Mark, number>>;
}

const ACCENT = SVG_COLORS.text;
const TAG_HEIGHT = 15;
/** How far a tag rises above its card's top edge: into the gap above, clear of the title. */
const TAG_RISE = 9;
const TAG_FONT = 10.5;

function num(value: number): string {
  return String(Math.round(value * 100) / 100);
}

function pathOf(connector: Connector): string {
  const [first, ...rest] = connector.points;
  if (first === undefined) {
    return '';
  }
  return `M${num(first.x)} ${num(first.y)}${rest.map((p) => `L${num(p.x)} ${num(p.y)}`).join('')}`;
}

/** A tag's width by the export's own estimate of a character's width (0.56 em), plus padding. */
function tagWidth(word: string, dot: boolean): number {
  return Math.ceil(Array.from(word).length * TAG_FONT * 0.6) + 12 + (dot ? 10 : 0);
}

/**
 * A card's tag, across its top edge at the right, so it covers neither the title nor the status:
 * "New" white on the accent, "Changed" the accent on white after an accent dot, "Moved" the accent
 * on white, "Removed" white on the muted grey, "Was here" muted on white. Colours are inline
 * styles, since the export's stylesheet colours every `text` and would win over an attribute.
 */
function tag(mark: Mark, right: number, top: number): string {
  const word = MARK_WORDS[mark];
  const dot = mark === 'changed';
  const width = tagWidth(word, dot);
  const x = right - 8 - width;
  const y = top - TAG_RISE;
  const middle = y + TAG_HEIGHT / 2;
  const filled = mark === 'added' || mark === 'removed';
  const fill = mark === 'added' ? ACCENT : mark === 'removed' ? SVG_COLORS.textMuted : '#ffffff';
  const ink = filled ? '#fafafa' : mark === 'ghost' ? SVG_COLORS.textMuted : ACCENT;
  const edge = filled ? fill : mark === 'ghost' ? SVG_COLORS.greyLine : ACCENT;
  const parts = [
    `<rect x="${num(x)}" y="${num(y)}" width="${num(width)}" height="${TAG_HEIGHT}" rx="2" style="fill:${fill};stroke:${edge};stroke-width:1${mark === 'ghost' ? ';stroke-dasharray:3 2' : ''}"/>`,
    dot ? `<circle cx="${num(x + 9)}" cy="${num(middle)}" r="3" style="fill:${ACCENT}"/>` : '',
    `<text x="${num(x + (dot ? 16 : 6))}" y="${num(middle + TAG_FONT * 0.36)}" style="font-size:${TAG_FONT}px;font-weight:600;fill:${ink}">${escapeXml(word)}</text>`,
  ];
  return `<g class="jmd-tag" data-mark="${mark}" aria-hidden="true">${parts.join('')}</g>`;
}

/** The marks layer: links the branch adds or removes, the cards' edges and their tags. */
function marksLayer(
  cards: ReturnType<typeof layoutGrid>['cards'],
  connectors: readonly Connector[],
  marks: OverlayMarks,
): string {
  const parts: string[] = [
    '<defs><marker id="jmd-arrow-accent" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" markerUnits="userSpaceOnUse" orient="auto">',
    `<path d="M0 0L10 5L0 10z" fill="${ACCENT}"/></marker></defs>`,
  ];
  for (const connector of connectors) {
    const d = pathOf(connector);
    if (d === '') {
      continue;
    }
    const dash = connector.kind === 'escalation' ? ' stroke-dasharray="4 4"' : '';
    if (marks.added.has(connector.linkId)) {
      parts.push(
        `<path class="jmd-link" data-mark="added" d="${d}" fill="none" stroke="${ACCENT}" stroke-width="1.75" stroke-linejoin="round"${dash} marker-end="url(#jmd-arrow-accent)"/>`,
      );
    } else if (marks.removed.has(connector.linkId)) {
      parts.push(
        `<path class="jmd-link" data-mark="removed" d="${d}" fill="none" stroke="${SVG_COLORS.greyLine}" stroke-width="1.25" stroke-dasharray="8 6" opacity="0.5" marker-end="url(#jm-arrow)"/>`,
      );
    }
  }
  const tags: string[] = [];
  for (const card of cards) {
    const mark = markOf(marks, card.elementId);
    if (mark === null) {
      continue;
    }
    const { x, y, width, height } = card.rect;
    if (mark === 'added') {
      parts.push(
        `<rect x="${num(x + 0.5)}" y="${num(y + 0.5)}" width="${num(width - 1)}" height="${num(height - 1)}" rx="2" fill="none" stroke="${ACCENT}" stroke-width="2"/>`,
      );
    } else if (mark === 'removed') {
      // Faded: the canvas shows through half the card, and its edge goes muted.
      parts.push(
        `<rect x="${num(x)}" y="${num(y)}" width="${num(width)}" height="${num(height)}" rx="2" fill="${SVG_COLORS.canvas}" fill-opacity="0.55" stroke="${SVG_COLORS.border}"/>`,
      );
    } else if (mark === 'ghost') {
      parts.push(
        `<rect x="${num(x + 0.5)}" y="${num(y + 0.5)}" width="${num(width - 1)}" height="${num(height - 1)}" rx="2" fill="${SVG_COLORS.canvas}" fill-opacity="0.6" stroke="${SVG_COLORS.greyLine}" stroke-dasharray="4 3"/>`,
      );
    }
    tags.push(tag(mark, x + width, y));
  }
  return `<g class="jmd-marks">${[...parts, ...tags].join('')}</g>`;
}

/** How far a connector inside a cell keeps from the card it enters, so its arrowhead shows. */
const ARROW_ROOM = 8;
/** And from the cell's edge on the other side. */
const STRIP_EDGE = 2;

/**
 * The connectors within one cell, drawn so each reads at the Fit zoom. The model routes every
 * link between two cards of one cell through the padding strip on their right, its tracks a few
 * pixels apart (routeConnectors). Here a link from a card to the card right below it becomes a
 * short straight arrow down the gap between them, as in a flowchart; any other link in the cell
 * keeps the strip, the strip's tracks spread evenly across it in the model's order and clear of
 * the cards' edges. Links between cells are as the model routes them.
 */
export function tidyCellConnectors(
  layout: GridLayout,
  connectors: readonly Connector[],
): Connector[] {
  const cards = new Map(layout.cards.map((card) => [card.elementId, card]));
  const cellOf = (card: CardBox): string => `${card.stageId}|${card.laneId}`;
  const cells = new Map<string, CardBox[]>();
  for (const card of layout.cards) {
    const cell = cells.get(cellOf(card)) ?? [];
    cell.push(card);
    cells.set(cellOf(card), cell);
  }
  const below = new Map<Id, Id>();
  for (const cell of cells.values()) {
    cell.sort((a, b) => a.rect.y - b.rect.y);
    cell.forEach((card, index) => {
      const next = cell[index + 1];
      if (next !== undefined) {
        below.set(card.elementId, next.elementId);
      }
    });
  }

  const straight = new Set<string>();
  const strips = new Map<string, number[]>();
  const result = connectors.map((connector, index) => {
    const from = cards.get(connector.from);
    const to = cards.get(connector.to);
    if (from === undefined || to === undefined || cellOf(from) !== cellOf(to)) {
      return connector;
    }
    const pair = `${connector.from}>${connector.to}`;
    if (below.get(connector.from) === connector.to && !straight.has(pair)) {
      straight.add(pair);
      const x = from.rect.x + from.rect.width / 2;
      return {
        ...connector,
        points: [
          { x, y: from.rect.y + from.rect.height },
          { x, y: to.rect.y },
        ],
      };
    }
    const strip = strips.get(cellOf(from)) ?? [];
    strip.push(index);
    strips.set(cellOf(from), strip);
    return connector;
  });

  const padding = layout.metrics.cellPadding;
  for (const indices of strips.values()) {
    const trackOf = (index: number): number => result[index]?.points[1]?.x ?? 0;
    const ordered = [...indices].sort((a, b) => trackOf(a) - trackOf(b));
    ordered.forEach((index, rank) => {
      const connector = result[index];
      const card = connector === undefined ? undefined : cards.get(connector.from);
      if (connector === undefined || card === undefined) {
        return;
      }
      const edge = card.rect.x + card.rect.width;
      const near = edge + Math.min(ARROW_ROOM, padding / 2);
      const far = edge + padding - STRIP_EDGE;
      const x =
        ordered.length === 1
          ? (near + far) / 2
          : near + ((far - near) * rank) / (ordered.length - 1);
      const last = connector.points.length - 1;
      result[index] = {
        ...connector,
        points: connector.points.map((point, at) =>
          at === 0 || at === last ? point : { ...point, x },
        ),
      };
    });
  }
  return result;
}

/** The grid at level 1 as an SVG string, with a branch's marks when `marks` is given. */
export function drawBlueprint(input: BlueprintInput): BlueprintDrawing {
  const { snapshot, records, now, pictures, marks, metrics = DEMO_METRICS } = input;
  const layout = layoutGrid(snapshot, { metrics });
  const connectors = tidyCellConnectors(
    layout,
    routeConnectors(layout, Object.values(snapshot.links)),
  );
  const marked = (connector: Connector): boolean =>
    marks !== undefined &&
    (marks.added.has(connector.linkId) || marks.removed.has(connector.linkId));
  let svg = buildJourneySvg({
    snapshot,
    layout,
    // The links the branch adds or removes are drawn with their marks, over the rest.
    connectors: connectors.filter((connector) => !marked(connector)),
    records,
    now,
    pictures: new Map(Object.entries(pictures)),
  });
  const counts: Record<Mark, number> = { added: 0, changed: 0, removed: 0, moved: 0, ghost: 0 };
  if (marks !== undefined) {
    for (const card of layout.cards) {
      const mark = markOf(marks, card.elementId);
      if (mark !== null) {
        counts[mark] += 1;
      }
    }
    const layer = marksLayer(layout.cards, connectors.filter(marked), marks);
    svg = svg.replace(/<\/svg>$/, `${layer}\n</svg>`);
  }
  return { svg, width: layout.bounds.width, height: layout.bounds.height, counts };
}

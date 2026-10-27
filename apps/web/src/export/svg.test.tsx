import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { LEVEL_METRICS, layoutGrid, routeConnectors } from '@journeymapper/model';
import type {
  Connector,
  GridLayout,
  Id,
  JourneyRecords,
  JourneySnapshot,
  Rect,
} from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TYPE_ICON_PATHS } from '../canvas/levels/TypeIcon';
import { feelingCurve, feelingFaces, lineMarks } from '../canvas/levels/visual';
import { dressed, RECORD, STEPS, stepTitled } from '../canvas/levels/visual-fixture';
import { TouchpointIcon } from '../details';
import { LANE_KIND_LABELS } from '../labels';
import { bareSeedWorkspace, seedWorkspace } from '../test/seed-state';
import {
  SVG_COLORS,
  TOUCHPOINT_ICON_SHAPES,
  buildJourneySvg,
  charsPerLine,
  escapeXml,
  wrapText,
} from './svg';

// --- Fixtures ----------------------------------------------------------------------------------

const FRAILTY = seedId('journey.frailty');
const NOW = '2026-10-17T12:00:00.000Z';

function frailtyDraft(): JourneySnapshot {
  const journey = bareSeedWorkspace().journeys[FRAILTY];
  if (journey === undefined) {
    throw new Error('Expected the seed workspace to hold the frailty journey.');
  }
  return journey.draft;
}

/** The frailty journey with M8's fields: pictures, feelings, touchpoints and every status. */
function dressedJourney(): { draft: JourneySnapshot; records: JourneyRecords } {
  const journey = dressed(bareSeedWorkspace(), FRAILTY).journeys[FRAILTY];
  if (journey === undefined) {
    throw new Error('Expected the dressed workspace to hold the frailty journey.');
  }
  return { draft: journey.draft, records: journey.records };
}

interface Drawing {
  snapshot: JourneySnapshot;
  layout: GridLayout;
  connectors: Connector[];
  svg: string;
}

/** Lays out and draws a snapshot at level 1, the way the app exports it. */
function draw(
  snapshot: JourneySnapshot,
  extra: { fontCss?: string; records?: JourneyRecords; pictures?: Map<Id, string> } = {},
): Drawing {
  const layout = layoutGrid(snapshot, { metrics: LEVEL_METRICS[1] });
  const connectors = routeConnectors(layout, Object.values(snapshot.links));
  const svg = buildJourneySvg({
    snapshot,
    layout,
    connectors,
    ...(extra.fontCss === undefined ? {} : { fontCss: extra.fontCss }),
    ...(extra.records === undefined ? {} : { records: extra.records, now: NOW }),
    ...(extra.pictures === undefined ? {} : { pictures: extra.pictures }),
  });
  return { snapshot, layout, connectors, svg };
}

function parse(svg: string): Document {
  return new DOMParser().parseFromString(svg, 'image/svg+xml');
}

/** Every element with this class, in document order (class selectors in XML need the attribute). */
function byClass(doc: Document | Element, className: string): Element[] {
  return [...doc.querySelectorAll(`[class~="${className}"]`)];
}

function rectOf(element: Element): Rect {
  const read = (name: string): number => Number(element.getAttribute(name));
  return { x: read('x'), y: read('y'), width: read('width'), height: read('height') };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function titleOf(element: Element): string {
  const title = [...element.children].find((child) => child.localName === 'title');
  if (title === undefined) {
    throw new Error('Expected the element to have a <title> child.');
  }
  return title.textContent;
}

/** The card group of the step with this title. */
function cardTitled(doc: Document, title: string): Element {
  const card = byClass(doc, 'jm-card').find((group) => titleOf(group) === title);
  if (card === undefined) {
    throw new Error(`Expected a card titled "${title}".`);
  }
  return card;
}

// --- Escaping ----------------------------------------------------------------------------------

describe('escapeXml', () => {
  it('escapes ampersands, angle brackets and both kinds of quote', () => {
    expect(escapeXml(`<a href="x">Tom & Jerry's</a>`)).toBe(
      '&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&#39;s&lt;/a&gt;',
    );
  });

  it('escapes an ampersand once, even in something that looks escaped already', () => {
    expect(escapeXml('&amp;')).toBe('&amp;amp;');
  });

  it('leaves ordinary text, accents and emoji alone', () => {
    expect(escapeXml('Café – 😀 100%')).toBe('Café – 😀 100%');
  });

  it('drops characters XML cannot hold, which would make the file unreadable', () => {
    expect(escapeXml('a\u0000b\u0008c\u000bd￾e')).toBe('abcde');
    expect(escapeXml('x\ud800y')).toBe('xy'); // a lone surrogate
    expect(escapeXml('tab\there\nand\rmore')).toBe('tab\there\nand\rmore');
  });
});

// --- Wrapping ----------------------------------------------------------------------------------

describe('charsPerLine', () => {
  it('fits a width by 0.56 em per character', () => {
    // A level 1 card at 13 px: (200 - 16) wide, less 8 px each side, over 7.28 px a character.
    expect(charsPerLine(168, 13)).toBe(23);
    expect(charsPerLine(184, 14)).toBe(23);
    expect(charsPerLine(144, 13)).toBe(19);
  });

  it('does not lose a character to rounding when the width is an exact multiple', () => {
    expect(charsPerLine(0.56 * 10 * 7, 10)).toBe(7);
    expect(charsPerLine(0.56 * 13 * 23, 13)).toBe(23);
  });

  it('is at least one, however narrow the width', () => {
    expect(charsPerLine(0, 13)).toBe(1);
    expect(charsPerLine(-20, 13)).toBe(1);
  });
});

describe('wrapText', () => {
  it('keeps a short text on one line', () => {
    expect(wrapText('Book a visit', 23, 2)).toStrictEqual(['Book a visit']);
  });

  it('gives no lines for empty or blank text', () => {
    expect(wrapText('', 23, 2)).toStrictEqual([]);
    expect(wrapText(' \n\t ', 23, 2)).toStrictEqual([]);
  });

  it('collapses runs of whitespace, as a browser would', () => {
    expect(wrapText('  Book \n  a   visit ', 23, 2)).toStrictEqual(['Book a visit']);
  });

  it('wraps greedily onto a second line at a space', () => {
    expect(wrapText('Check whether the person can manage', 23, 2)).toStrictEqual([
      'Check whether the', // "Check whether the person" would be 24
      'person can manage',
    ]);
  });

  it('fits a line of exactly the limit', () => {
    expect(wrapText('aaaaa bbbbb', 11, 2)).toStrictEqual(['aaaaa bbbbb']);
    expect(wrapText('aaaaa bbbbb', 10, 2)).toStrictEqual(['aaaaa', 'bbbbb']);
  });

  it('ends the second line with an ellipsis when the text needs more than two lines', () => {
    const lines = wrapText(
      'Send the written plan to the person and their family doctor today',
      23,
      2,
    );
    // Line two is "to the person and their" (23 characters), so its last letter makes way.
    expect(lines).toStrictEqual(['Send the written plan', 'to the person and thei…']);
    expect(lines[1]).toHaveLength(23);
  });

  it('makes room for the ellipsis when the last line is full', () => {
    expect(wrapText('aaaaaaaaaa bbbbbbbbbb cc', 10, 2)).toStrictEqual(['aaaaaaaaaa', 'bbbbbbbbb…']);
    expect(wrapText('aaaaa bbb ccc dddddd eeee', 10, 2)).toStrictEqual(['aaaaa bbb', 'ccc ddddd…']);
  });

  it('adds the ellipsis without cutting anything when the last line has room', () => {
    expect(wrapText('aaaaa bbb cc dd eeeeeeeee', 10, 2)).toStrictEqual(['aaaaa bbb', 'cc dd…']);
  });

  it('does not add an ellipsis when the text fits exactly in the lines allowed', () => {
    expect(wrapText('aaaaa bbb cc dd', 10, 2)).toStrictEqual(['aaaaa bbb', 'cc dd']);
  });

  it('never goes beyond the limit on any line, ellipsis included', () => {
    for (const limit of [1, 2, 5, 23]) {
      const lines = wrapText('one two three four five six seven eight nine ten', limit, 2);
      expect(lines).toHaveLength(2);
      for (const line of lines) {
        expect(Array.from(line).length).toBeLessThanOrEqual(limit);
      }
      expect(lines[1]?.endsWith('…')).toBe(true);
    }
  });

  it('breaks a single word that is longer than a line', () => {
    expect(wrapText('Pneumonoultramicroscopic', 10, 3)).toStrictEqual([
      'Pneumonoul',
      'tramicrosc',
      'opic',
    ]);
  });

  it('puts an over-long word on a fresh line and carries on after it', () => {
    expect(wrapText('See Supercalifragilistic now', 12, 3)).toStrictEqual([
      'See',
      'Supercalifra',
      'gilistic now', // the rest of the long word shares its last line with the next word
    ]);
  });

  it('ellipsises a single very long word that needs more than two lines', () => {
    const word = 'x'.repeat(100);
    expect(wrapText(word, 23, 2)).toStrictEqual(['x'.repeat(23), `${'x'.repeat(22)}…`]);
  });

  it('does not split a character that takes two UTF-16 units', () => {
    expect(wrapText('😀😀😀😀😀😀', 4, 2)).toStrictEqual(['😀😀😀😀', '😀😀']);
    expect(wrapText('😀'.repeat(12), 4, 2)).toStrictEqual(['😀😀😀😀', '😀😀😀…']);
  });

  it('fits one character per line at the narrowest, with the ellipsis alone on the last', () => {
    expect(wrapText('abc', 1, 2)).toStrictEqual(['a', '…']);
  });

  it('honours a different number of lines', () => {
    expect(wrapText('aaaa bbbb cccc dddd', 4, 3)).toStrictEqual(['aaaa', 'bbbb', 'ccc…']);
    expect(wrapText('aaaa bbbb cccc dddd', 4, 4)).toStrictEqual(['aaaa', 'bbbb', 'cccc', 'dddd']);
  });
});

// --- The drawing -------------------------------------------------------------------------------

describe('buildJourneySvg on the frailty journey', () => {
  const draft = frailtyDraft();
  const { layout, connectors, svg } = draw(draft);
  const doc = parse(svg);
  const root = doc.documentElement;

  it('is well-formed SVG, which a malformed file would not be', () => {
    // Proves the check below can fail: a mismatched tag is reported as a parser error.
    const broken = parse('<svg xmlns="http://www.w3.org/2000/svg"><g></svg>');
    expect(broken.getElementsByTagName('parsererror')).not.toHaveLength(0);
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(root.localName).toBe('svg');
    expect(root.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" ')).toBe(true);
  });

  it('takes its size from the layout bounds', () => {
    const { width, height } = layout.bounds;
    expect(root.getAttribute('width')).toBe(String(width));
    expect(root.getAttribute('height')).toBe(String(height));
    expect(root.getAttribute('viewBox')).toBe(`0 0 ${width} ${height}`);
    // 5 stages and 6 lanes: the numbers the grid geometry gives at level 1.
    expect(width).toBe(160 + 24 + 5 * (200 + 24));
  });

  it('is titled with the journey name', () => {
    const first = root.firstElementChild;
    expect(first?.localName).toBe('title');
    expect(first?.textContent).toBe(draft.journey.name);
  });

  it('fills the page with the canvas grey, as the grid sits on it', () => {
    const [background] = byClass(doc, 'jm-background');
    expect(background && rectOf(background)).toStrictEqual(layout.bounds);
    expect(svg).toContain(`.jm-background{fill:${SVG_COLORS.canvas}}`);
  });

  it('draws a card for every element, each with its full title in a <title>', () => {
    const cardGroups = byClass(doc, 'jm-card');
    expect(cardGroups).toHaveLength(27);
    expect(cardGroups).toHaveLength(layout.cards.length);
    layout.cards.forEach((card, index) => {
      expect(titleOf(cardGroups[index] as Element)).toBe(draft.elements[card.elementId]?.title);
    });
  });

  it('draws every stage name and every lane name with its kind', () => {
    const stageGroups = byClass(doc, 'jm-stage');
    expect(stageGroups.map(titleOf)).toStrictEqual(
      layout.stages.map(({ stageId }) => draft.stages[stageId]?.name),
    );
    const laneGroups = byClass(doc, 'jm-lane');
    expect(laneGroups.map(titleOf)).toStrictEqual(
      layout.lanes.map(({ laneId }) => draft.lanes[laneId]?.name),
    );
    // The kind shows only where it adds something: "AI agents" says "Agent", while a lane named
    // after its kind ("Person", "Frontstage") doesn't say it twice (VISUAL-CONTRACT 5.2).
    const kinds = layout.lanes.map(({ laneId }, index) => {
      const lane = draft.lanes[laneId];
      const kind = laneGroups[index]?.querySelector('[class~="jm-lane-kind"]');
      expect(kind?.textContent ?? null).toBe(
        lane === undefined || lane.name.toLowerCase() === LANE_KIND_LABELS[lane.kind].toLowerCase()
          ? null
          : LANE_KIND_LABELS[lane.kind],
      );
      return [lane?.name, kind?.textContent ?? null];
    });
    expect(kinds).toContainEqual(['AI agents', 'Agent']);
    expect(kinds).toContainEqual(['Person', null]);
    expect(kinds).toContainEqual(['Frontstage', null]);
  });

  it('shows the short stage names whole, with the health word and the outcome under them', () => {
    const group = byClass(doc, 'jm-stage').find((g) => titleOf(g) === 'Stay well');
    expect(group?.querySelector('[class~="jm-stage-name"]')?.textContent).toBe('Stay well');
    // No records: no data, and a grey dot.
    expect(group?.querySelector('[class~="jm-stage-health"]')?.textContent).toBe('No data');
    expect(group?.querySelector('circle')?.getAttribute('class')).toBe(
      'jm-stage-dot jm-stage-dot--unknown',
    );
    const outcome = group?.querySelector('[class~="jm-stage-outcome"]')?.textContent ?? '';
    expect(outcome.length).toBeGreaterThan(0);
    expect(svg).toContain(".jm-stage-outcome{font-family:'Lora'");
  });

  it('puts every card rectangle where the layout does, and draws no box for a cell', () => {
    const cardRects = byClass(doc, 'jm-card-box').map(rectOf);
    expect(cardRects).toStrictEqual(layout.cards.map((card) => card.rect));
    // Cells have no box of their own (VISUAL-CONTRACT 5.2), so nothing else is drawn as one.
    expect(byClass(doc, 'jm-cell')).toHaveLength(0);
  });

  it('draws each card’s type as the grid’s icon, and nothing for decisions besides', () => {
    for (const card of layout.cards) {
      const element = draft.elements[card.elementId];
      if (element === undefined) throw new Error('Expected the card’s element.');
      const icon = cardTitled(doc, element.title).querySelector('[class~="jm-card-icon"]');
      expect([...(icon?.querySelectorAll('path') ?? [])].map((p) => p.getAttribute('d'))).toEqual(
        TYPE_ICON_PATHS[element.type],
      );
    }
    expect(byClass(doc, 'jm-card-accent')).toHaveLength(0);
  });

  it('draws one path per connector, in order, through its points', () => {
    expect(connectors.length).toBeGreaterThan(0);
    const paths = byClass(doc, 'jm-connector');
    expect(paths).toHaveLength(connectors.length);
    connectors.forEach((connector, index) => {
      // Coordinates are written to two decimal places, so the router's fractions stay short.
      const d = paths[index]?.getAttribute('d');
      const expected = connector.points
        .map((p, i) => `${i === 0 ? 'M' : 'L'}${round2(p.x)} ${round2(p.y)}`)
        .join('');
      expect(d).toBe(expected);
    });
  });

  it('draws escalations dashed and the rest solid, in grey at 1.25 px, each with the small arrowhead', () => {
    const paths = byClass(doc, 'jm-connector');
    const kinds = new Set<string>();
    connectors.forEach((connector, index) => {
      const path = paths[index] as Element;
      kinds.add(connector.kind);
      expect(path.getAttribute('marker-end')).toBe('url(#jm-arrow)');
      expect(path.getAttribute('stroke-dasharray')).toBe(
        connector.kind === 'escalation' ? '4 4' : null,
      );
    });
    // The demo uses all three, so each style is checked against real connectors.
    expect([...kinds].sort()).toStrictEqual(['escalation', 'flow', 'handoff']);
    expect(svg).toContain(
      `.jm-connector{fill:none;stroke:${SVG_COLORS.greyLine};stroke-width:1.25`,
    );
    const markers = [...doc.querySelectorAll('defs > marker')];
    expect(markers.map((m) => m.getAttribute('id'))).toStrictEqual(['jm-arrow']);
    expect(markers[0]?.getAttribute('markerWidth')).toBe('6');
  });

  it('draws the four lines the layout gives, each as the grid draws it, with its label', () => {
    const marks = lineMarks(layout);
    expect(marks.map((mark) => mark.kind)).toStrictEqual([
      'interaction',
      'visibility',
      'internal',
      'automation',
    ]);
    const lines = byClass(doc, 'jm-line');
    expect(lines.map((line) => line.getAttribute('data-kind'))).toStrictEqual(
      marks.map((mark) => mark.kind),
    );
    const style = Object.fromEntries(
      lines.map((line) => [
        line.getAttribute('data-kind') ?? '',
        {
          dash: line.getAttribute('stroke-dasharray'),
          strong: line.classList.contains('jm-line--strong'),
        },
      ]),
    );
    expect(style).toStrictEqual({
      interaction: { dash: '4 4', strong: false },
      visibility: { dash: null, strong: true },
      internal: { dash: '1 3', strong: false },
      automation: { dash: '4 4', strong: false },
    });
    lines.forEach((line, index) => {
      expect(Number(line.getAttribute('y1'))).toBe(marks[index]?.y);
      expect(Number(line.getAttribute('x2'))).toBe(layout.bounds.width);
    });
    expect(byClass(doc, 'jm-line-label').map((label) => label.textContent)).toStrictEqual([
      'LINE OF INTERACTION',
      'LINE OF VISIBILITY',
      'LINE OF INTERNAL INTERACTION',
      'LINE OF AUTOMATION',
    ]);
    expect(byClass(doc, 'jm-line-label--strong').map((label) => label.textContent)).toStrictEqual([
      'LINE OF VISIBILITY',
    ]);
  });

  it('draws a divider where two rows meet without a line, and under the stage headers', () => {
    const dividers = byClass(doc, 'jm-divider').map((line) => Number(line.getAttribute('y1')));
    // Under the headers, and between support and data, the only lanes with no line between them.
    expect(dividers).toHaveLength(2);
    expect(dividers[0]).toBe((64 + (layout.lanes[0]?.header.y ?? 0)) / 2);
  });

  it('has no feeling or touchpoint row in a journey without feelings or touchpoints', () => {
    expect(byClass(doc, 'jm-feeling-row')).toHaveLength(0);
    expect(byClass(doc, 'jm-touchpoint-row')).toHaveLength(0);
  });

  it('has no CSS variables, links or scripts, so it is self-contained', () => {
    expect(svg).not.toContain('var(');
    expect(svg).not.toContain('--jm-');
    expect(svg).not.toMatch(/\bhref=|<image|<script|<use|@import/);
    // The only address in the file is the SVG namespace.
    expect(svg.replace('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:|\/\/\w/);
  });

  it('uses only colours from the design tokens, written as values', () => {
    const used = new Set(svg.match(/#[0-9a-f]{3,8}\b/gi));
    expect(used.size).toBeGreaterThan(0);
    for (const colour of used) {
      expect(Object.values(SVG_COLORS)).toContain(colour);
    }
  });

  it('sets text in Libre Franklin, with the design system’s fallbacks behind it (B91)', () => {
    expect(svg).toContain(
      "text{font-family:'Libre Franklin', 'Trebuchet MS', 'Segoe UI', system-ui, sans-serif;",
    );
  });

  it('gives exactly the same string for the same input', () => {
    expect(draw(draft).svg).toBe(svg);
    expect(draw(structuredClone(draft)).svg).toBe(svg);
    const again = buildJourneySvg({ snapshot: draft, layout, connectors });
    expect(again).toBe(svg);
  });
});

describe('buildJourneySvg with M8’s fields (VISUAL-CONTRACT 5.6)', () => {
  const { draft, records } = dressedJourney();
  const { layout, svg } = draw(draft, { records });
  const doc = parse(svg);
  const title = (key: keyof typeof STEPS) => STEPS[key];

  it('is well formed', () => {
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
  });

  it('draws the feeling row: a label, a face per feeling at the grid’s place, and its word', () => {
    const faces = feelingFaces(layout, draft);
    expect(faces.map((face) => face.feeling.word)).toStrictEqual([
      'Content',
      'Anxious',
      'Listened to',
      'Worried',
    ]);
    const row = byClass(doc, 'jm-feeling-row')[0];
    if (row === undefined) throw new Error('Expected the feeling row.');
    expect(byClass(row, 'jm-row-title').map((t) => t.textContent)).toStrictEqual(['Feeling']);
    expect(byClass(row, 'jm-row-caption').map((t) => t.textContent)).toStrictEqual([
      'How Person feels',
    ]);
    const marks = byClass(row, 'jm-face-mark');
    expect(marks.map(titleOf)).toStrictEqual([
      `Content, at ${title('routines')}`,
      `Anxious, at ${title('ask')}`,
      `Listened to, at ${title('matters')}`,
      `Worried, at ${title('harder')}`,
    ]);
    marks.forEach((mark, index) => {
      const face = faces[index];
      if (face === undefined) throw new Error('Expected a face.');
      expect(mark.querySelector('g')?.getAttribute('transform')).toBe(
        `translate(${round2(face.x)} ${round2(face.y)}) scale(0.6)`,
      );
      expect(mark.querySelector('[class~="jm-face-word"]')?.textContent).toBe(face.feeling.word);
    });
  });

  it('fills a face unless it rests on an assumption, and draws it red at -1 and below', () => {
    const row = byClass(doc, 'jm-feeling-row')[0];
    if (row === undefined) throw new Error('Expected the feeling row.');
    const heads = byClass(row, 'jm-face').map((head) => ({
      fill: head.getAttribute('fill'),
      stroke: head.getAttribute('stroke'),
    }));
    expect(heads).toStrictEqual([
      { fill: SVG_COLORS.text, stroke: SVG_COLORS.text }, // content, qualitative
      { fill: SVG_COLORS.fix, stroke: SVG_COLORS.fix }, // anxious, -2
      { fill: SVG_COLORS.surface, stroke: SVG_COLORS.text }, // listened to, assumed: hollow
      { fill: SVG_COLORS.fix, stroke: SVG_COLORS.fix }, // worried, -1
    ]);
    expect(byClass(row, 'jm-low').map((word) => word.textContent)).toStrictEqual([
      'Anxious',
      'Worried',
    ]);
  });

  it('joins the faces with the grid’s curve, in reading order, level behind each word', () => {
    const curve = byClass(doc, 'jm-feeling-curve')[0];
    expect(curve?.getAttribute('d')).toBe(feelingCurve(feelingFaces(layout, draft)));
    // From the first face's centre, level to its word's end, then a cubic to each next face's
    // edge and level across it and its word (B107).
    expect(curve?.getAttribute('d')).toMatch(
      /^M[\d.]+ [\d.]+ L[\d.]+ [\d.]+( C[\d. ]+ L[\d.]+ [\d.]+){3}$/,
    );
  });

  it('draws the faces over the row’s whole height, as the grid does (B107)', () => {
    const row = layout.feelingRow?.rect;
    if (row === undefined) throw new Error('Expected a feeling row.');
    const middle = row.y + row.height / 2;
    const marks = byClass(byClass(doc, 'jm-feeling-row')[0] ?? doc, 'jm-face-mark');
    // 24 px faces (scale 0.6 of 40), 24 px a point: Content +1, Anxious -2, Listened to +1,
    // Worried -1. Anxious, at -2, touches the row's bottom.
    expect(row.height).toBe(120);
    expect(marks.map((mark) => mark.querySelector('g')?.getAttribute('transform'))).toStrictEqual(
      feelingFaces(layout, draft).map(
        (face) => `translate(${round2(face.x)} ${round2(face.y)}) scale(0.6)`,
      ),
    );
    expect(feelingFaces(layout, draft).map((face) => face.y - middle)).toStrictEqual([
      -24, 48, -24, 24,
    ]);
    expect(middle + 48 + 12).toBe(row.y + row.height);
    // Each word's box starts 4 px after its face, on the face's level, and ends where the curve
    // leaves the face's reach.
    const faces = feelingFaces(layout, draft);
    marks.forEach((mark, index) => {
      const face = faces[index];
      if (face === undefined) throw new Error('Expected a face.');
      const box = rectOf(mark.querySelector('[class~="jm-face-word-box"]') as Element);
      expect(box.x).toBe(round2(face.x + 12 + 4));
      expect(round2(box.x + box.width)).toBe(round2(face.reach.right));
      expect(box.y + box.height / 2).toBe(round2(face.y));
    });
  });

  it('lifts a word at the right edge off the curve, as the grid does (B107)', () => {
    // The seed's frailty journey ends on "Relieved and unsure", too long for the room at the
    // right, after "Worried", lower: its word goes on the left, above the curve's level.
    const seed = seedWorkspace().journeys[FRAILTY]?.draft;
    if (seed === undefined) throw new Error('Expected the frailty journey.');
    const drawn = draw(seed);
    const faces = feelingFaces(drawn.layout, seed);
    const last = faces.at(-1);
    if (last === undefined) throw new Error('Expected a face.');
    expect([last.feeling.word, last.wordSide, last.wordLevel]).toStrictEqual([
      'Relieved and unsure',
      'left',
      'above',
    ]);
    const marks = byClass(parse(drawn.svg), 'jm-face-mark');
    const box = rectOf(marks.at(-1)?.querySelector('[class~="jm-face-word-box"]') as Element);
    // Its box ends 4 px before the face and 3 px above the face's centre.
    expect(round2(box.x + box.width)).toBe(round2(last.x - 12 - 4));
    expect(round2(box.y + box.height)).toBe(round2(last.y - 3));
  });

  it('draws the touchpoint row: a chip for each placed touchpoint in each stage', () => {
    const row = byClass(doc, 'jm-touchpoint-row')[0];
    if (row === undefined) throw new Error('Expected the touchpoint row.');
    expect(byClass(row, 'jm-row-caption').map((t) => t.textContent)).toStrictEqual(['Touchpoints']);
    // In registry order within each stage: Stay well's home, Access care's record and phone line,
    // and Return home's record and plan.
    expect(byClass(row, 'jm-touchpoint').map(titleOf)).toStrictEqual([
      'Home',
      'Shared care record',
      'GP phone line',
      'Shared care record',
      'Care plan',
    ]);
    const record = byClass(row, 'jm-touchpoint').find((chip) => titleOf(chip) === RECORD.name);
    const icon = record?.querySelector('[class~="jm-chip-icon"]');
    expect([...(icon?.children ?? [])].map((shape) => shape.localName)).toStrictEqual([
      'rect',
      'path',
    ]);
    expect(TOUCHPOINT_ICON_SHAPES.system).toContain('<rect');
  });

  it('marks proposed and planned steps with a dashed outline and their words', () => {
    for (const [key, word] of [
      ['medicines', 'Planned · Q1 2027'],
      ['rank', 'Proposed'],
    ] as const) {
      const card = cardTitled(doc, title(key));
      expect(card.querySelector('[class~="jm-card-box"]')?.getAttribute('class')).toBe(
        'jm-card-box jm-card-box--dashed',
      );
      expect(card.querySelector('[class~="jm-card-status"]')?.textContent).toBe(word);
    }
    expect(svg).toContain(
      `.jm-card-box--dashed{stroke:${SVG_COLORS.greyLine};stroke-width:1.5;stroke-dasharray:4 3}`,
    );
  });

  it('says built in grey and at risk in red, and draws nothing for a live step', () => {
    const built = cardTitled(doc, title('equipment')).querySelector('[class~="jm-card-status"]');
    expect(built?.textContent).toBe('Built');
    expect(built?.getAttribute('class')).toBe('jm-card-status');
    const risk = cardTitled(doc, title('sameDay')).querySelector('[class~="jm-card-status"]');
    expect(risk?.textContent).toBe('At risk');
    expect(risk?.getAttribute('class')).toBe('jm-card-status jm-card-status--fix');
    const live = cardTitled(doc, title('firstCall'));
    expect(live.querySelector('[class~="jm-card-status"]')).toBeNull();
    expect(live.querySelector('[class~="jm-card-box"]')?.getAttribute('class')).toBe('jm-card-box');
  });

  it('fades a retired step and strikes its title through', () => {
    const card = cardTitled(doc, title('transport'));
    expect(card.getAttribute('class')).toBe('jm-card jm-card--retired');
    expect(card.querySelector('[class~="jm-card-box"]')?.getAttribute('class')).toBe(
      'jm-card-box jm-card-box--retired',
    );
    expect(card.querySelector('[class~="jm-card-title"]')?.getAttribute('class')).toBe(
      'jm-card-title jm-card-title--retired',
    );
    expect(svg).toContain('.jm-card-box--retired{fill-opacity:0.55;stroke-opacity:0.55}');
    expect(svg).toContain(
      `.jm-card-title--retired{fill:${SVG_COLORS.textMuted};text-decoration:line-through}`,
    );
  });

  it('marks a card’s findings with a red dot and the count, with the records', () => {
    const card = cardTitled(doc, 'Decide if they are ready to go home');
    expect(card.querySelector('[class~="jm-card-findings"]')?.textContent).toBe('2');
    expect(card.querySelector('[class~="jm-findings-dot"]')).not.toBeNull();
    // Without the records, no findings.
    const bare = parse(draw(draft).svg);
    expect(byClass(bare, 'jm-card-findings')).toHaveLength(0);
  });

  it('draws the stages’ health from the records, the dot red only when off target', () => {
    const access = byClass(doc, 'jm-stage').find((g) => titleOf(g) === 'Access care');
    expect(access?.querySelector('[class~="jm-stage-health"]')?.textContent).toBe('Off target');
    expect(access?.querySelector('circle')?.getAttribute('class')).toBe(
      'jm-stage-dot jm-stage-dot--off-target',
    );
  });

  it('leaves a muted box where a picture has no drawing or image yet', () => {
    const boxes = byClass(doc, 'jm-picture-box').map(rectOf);
    const pictured = layout.cards.filter((card) => card.picture !== undefined);
    expect(pictured).toHaveLength(3);
    expect(boxes).toStrictEqual(pictured.map((card) => card.picture?.rect));
    expect(doc.getElementsByTagName('image')).toHaveLength(0);
  });

  it('embeds a drawing as a data URL, cut to the frame or the thumbnail', () => {
    const routines = stepTitled(dressed(bareSeedWorkspace(), FRAILTY), FRAILTY, title('routines'));
    const checkIn = stepTitled(dressed(bareSeedWorkspace(), FRAILTY), FRAILTY, title('checkIn'));
    const pictures = new Map([
      [routines.id, 'data:image/png;base64,QUJD'],
      [checkIn.id, 'data:image/png;base64,REVG'],
    ]);
    const drawing = draw(draft, { records, pictures });
    const embedded = parse(drawing.svg);
    expect(embedded.getElementsByTagName('parsererror')).toHaveLength(0);
    const images = [...embedded.getElementsByTagName('image')];
    expect(images.map((image) => image.getAttribute('href'))).toStrictEqual([
      'data:image/png;base64,QUJD',
      'data:image/png;base64,REVG',
    ]);
    const frame = drawing.layout.cards.find((card) => card.elementId === routines.id)?.picture;
    const thumb = drawing.layout.cards.find((card) => card.elementId === checkIn.id)?.picture;
    expect(frame?.kind).toBe('frame');
    expect(thumb?.kind).toBe('thumb');
    expect(images.map(rectOf)).toStrictEqual([frame?.rect, thumb?.rect]);
    for (const image of images) {
      expect(image.getAttribute('preserveAspectRatio')).toBe('xMidYMid slice');
      const clip = /url\(#([^)]+)\)/.exec(image.getAttribute('clip-path') ?? '')?.[1];
      expect(embedded.getElementById(clip ?? '')?.localName).toBe('clipPath');
    }
    // The image on asking for help isn't there: its muted box stays.
    expect(byClass(embedded, 'jm-picture-box')).toHaveLength(1);
    // Data is the only address in the file besides the namespace.
    expect(drawing.svg.replace('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:|\/\/\w/);
  });
});

describe('SVG_COLORS', () => {
  // Read from disk: Vitest gives an empty string for a CSS file imported with ?raw.
  const tokens = readFileSync(resolve(import.meta.dirname, '../styles/tokens.css'), 'utf8');
  const token = (name: string): string | undefined =>
    new RegExp(`--jm-color-${name}:\\s*(#[0-9a-f]+);`).exec(tokens)?.[1];

  it('matches the values in tokens.css', () => {
    expect(SVG_COLORS).toStrictEqual({
      canvas: token('canvas'),
      surface: token('surface'),
      border: token('border'),
      greyLine: token('grey-line'),
      text: token('text'),
      textMuted: token('text-muted'),
      fix: token('fix'),
    });
  });
});

describe('TOUCHPOINT_ICON_SHAPES', () => {
  /** Each child shape's tag and attributes, in order. */
  function shapes(parent: Element): string[] {
    return [...parent.children].map(
      (child) =>
        `${child.localName} ${[...child.attributes]
          .filter((attribute) => attribute.name !== 'xmlns')
          .map((attribute) => `${attribute.name}=${attribute.value}`)
          .sort()
          .join(' ')}`,
    );
  }

  it.each(['channel', 'system', 'document', 'place', 'device'] as const)(
    'draws a %s as the chips in the app do',
    (kind) => {
      const { container } = render(<TouchpointIcon kind={kind} />);
      const icon = container.querySelector('svg');
      if (icon === null) throw new Error('Expected the icon.');
      const drawn = parse(
        `<svg xmlns="http://www.w3.org/2000/svg">${TOUCHPOINT_ICON_SHAPES[kind]}</svg>`,
      ).documentElement;
      expect(shapes(drawn)).toStrictEqual(shapes(icon));
    },
  );
});

describe('buildJourneySvg text', () => {
  const awkward = `Check <b>"both"</b> & 'all' of it`;

  function withTitle(title: string): Drawing {
    const snapshot = structuredClone(frailtyDraft());
    const element = Object.values(snapshot.elements)[0];
    if (element === undefined) {
      throw new Error('Expected the frailty journey to have elements.');
    }
    element.title = title;
    return draw(snapshot);
  }

  it('escapes a title with angle brackets, ampersands and quotes', () => {
    const { svg, layout } = withTitle(awkward);
    const doc = parse(svg);
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(doc.getElementsByTagName('b')).toHaveLength(0);
    expect(svg).toContain(
      '<title>Check &lt;b&gt;&quot;both&quot;&lt;/b&gt; &amp; &#39;all&#39; of it</title>',
    );
    expect(svg).not.toContain('<b>');
    const titles = byClass(doc, 'jm-card').map(titleOf);
    expect(titles).toContain(awkward);
    expect(titles).toHaveLength(layout.cards.length);
  });

  it('escapes the journey, stage and lane names too', () => {
    const snapshot = structuredClone(frailtyDraft());
    snapshot.journey.name = 'A & B <demo>';
    const [stage] = Object.values(snapshot.stages);
    const [lane] = Object.values(snapshot.lanes);
    if (stage === undefined || lane === undefined) {
      throw new Error('Expected the frailty journey to have a stage and a lane.');
    }
    stage.name = `"Quoted" & <tagged>`;
    lane.name = `Tom's <lane>`;
    const doc = parse(draw(snapshot).svg);
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(doc.documentElement.firstElementChild?.textContent).toBe('A & B <demo>');
    expect(byClass(doc, 'jm-stage').map(titleOf)).toContain(`"Quoted" & <tagged>`);
    expect(byClass(doc, 'jm-lane').map(titleOf)).toContain(`Tom's <lane>`);
  });

  it('survives a title with characters XML cannot hold', () => {
    const { svg } = withTitle('Broken\u0000 title\u0008 here');
    expect(parse(svg).getElementsByTagName('parsererror')).toHaveLength(0);
  });

  function titleText(doc: Document, title: string): string[] {
    return [...cardTitled(doc, title).querySelectorAll('[class~="jm-card-title"]')].map(
      (t) => t.textContent,
    );
  }

  it('keeps a short title on one line, after the type’s icon', () => {
    const { svg, layout } = withTitle('Book a visit');
    const doc = parse(svg);
    expect(titleText(doc, 'Book a visit')).toStrictEqual(['Book a visit']);
    const card = layout.cards[0] as (typeof layout.cards)[number];
    const line = cardTitled(doc, 'Book a visit').querySelector('[class~="jm-card-title"]');
    // A level 1 card: 8 px in, then the 14 px icon and 6 px of air; the baseline 18 px down.
    expect(Number(line?.getAttribute('x'))).toBe(card.rect.x + 8 + 20);
    expect(Number(line?.getAttribute('y'))).toBe(card.rect.y + 18);
  });

  it('ends a title too long for the compact card’s one line with an ellipsis, and keeps it whole in the <title>', () => {
    const title = 'Send the written plan to the person and their family doctor today';
    const doc = parse(withTitle(title).svg);
    const [line, ...more] = titleText(doc, title);
    expect(more).toHaveLength(0);
    expect(line?.endsWith('…')).toBe(true);
    expect(title.startsWith(line?.slice(0, -1).trimEnd() ?? 'x')).toBe(true);
  });

  it('breaks a single very long word', () => {
    const title = 'x'.repeat(80);
    const doc = parse(withTitle(title).svg);
    const [line] = titleText(doc, title);
    expect(line).toMatch(/^x+…$/);
    expect(Array.from(line ?? '').length).toBe(charsPerLine(200 - 16 - 8 - 8 - 20, 13));
  });

  it('cuts a long stage name to its header, and keeps it whole in the <title>', () => {
    const snapshot = structuredClone(frailtyDraft());
    const [stage] = Object.values(snapshot.stages);
    if (stage === undefined) {
      throw new Error('Expected the frailty journey to have a stage.');
    }
    stage.name = 'Identify who is at risk of frailty and offer a review';
    const doc = parse(draw(snapshot).svg);
    const group = byClass(doc, 'jm-stage').find((g) => titleOf(g) === stage.name);
    const name = group?.querySelector('[class~="jm-stage-name"]')?.textContent ?? '';
    expect(name.endsWith('…')).toBe(true);
    expect(stage.name.startsWith(name.slice(0, -1).trimEnd())).toBe(true);
  });

  it('leaves out the kind of a lane named after it, whatever the case and spaces', () => {
    const snapshot = structuredClone(frailtyDraft());
    const lanes = Object.values(snapshot.lanes);
    const [first, second] = lanes;
    if (first === undefined || second === undefined) {
      throw new Error('Expected the frailty journey to have two lanes.');
    }
    first.name = `  ${LANE_KIND_LABELS[first.kind].toUpperCase()} `;
    second.name = `${LANE_KIND_LABELS[second.kind]} team`;
    const doc = parse(draw(snapshot).svg);
    const kindOf = (name: string) =>
      byClass(doc, 'jm-lane')
        .find((g) => titleOf(g) === name)
        ?.querySelector('[class~="jm-lane-kind"]') ?? null;
    expect(kindOf(first.name)).toBeNull();
    expect(kindOf(second.name)?.textContent).toBe(LANE_KIND_LABELS[second.kind]);
  });

  it('cuts a long lane name and still shows its kind beneath', () => {
    const snapshot = structuredClone(frailtyDraft());
    const [lane] = Object.values(snapshot.lanes);
    if (lane === undefined) {
      throw new Error('Expected the frailty journey to have a lane.');
    }
    lane.name = 'Community health and care team';
    const doc = parse(draw(snapshot).svg);
    const group = byClass(doc, 'jm-lane').find((g) => titleOf(g) === lane.name);
    const name = group?.querySelector('[class~="jm-lane-name"]')?.textContent ?? '';
    expect(name.endsWith('…')).toBe(true);
    expect(group?.querySelector('[class~="jm-lane-kind"]')?.textContent).toBe(
      LANE_KIND_LABELS[lane.kind],
    );
  });
});

describe('buildJourneySvg fonts and layouts', () => {
  const { snapshot, layout, connectors } = draw(frailtyDraft());
  const fontCss = "@font-face{font-family:'Libre Franklin';src:url(data:font/woff2;base64,AAAA)}";

  it('puts the given font CSS in the <style>, ahead of the drawing classes', () => {
    const svg = buildJourneySvg({ snapshot, layout, connectors, fontCss });
    const css = parse(svg).querySelector('style')?.textContent ?? '';
    expect(css).toContain(fontCss);
    expect(css.indexOf(fontCss)).toBeLessThan(css.indexOf('.jm-background'));
    expect(parse(svg).getElementsByTagName('parsererror')).toHaveLength(0);
  });

  it('leaves out the font rules when none are given, or an empty string', () => {
    const none = buildJourneySvg({ snapshot, layout, connectors });
    const empty = buildJourneySvg({ snapshot, layout, connectors, fontCss: '' });
    expect(none).not.toContain('@font-face');
    expect(empty).toBe(none);
    expect(parse(none).querySelector('style')?.textContent).toContain('.jm-card-box');
  });

  it('keeps font CSS holding markup characters from breaking the file', () => {
    const svg = buildJourneySvg({ snapshot, layout, connectors, fontCss: 'a<b&c]]>d' });
    const doc = parse(svg);
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(doc.querySelector('style')?.textContent).toContain('a<b&c]]>d');
  });

  it('draws a layout limited to some stages, with only the connectors that fit', () => {
    const stageIds = Object.keys(snapshot.stages).slice(1, 3);
    const part = layoutGrid(snapshot, { metrics: LEVEL_METRICS[1], stageIds });
    const partConnectors = routeConnectors(part, Object.values(snapshot.links));
    const doc = parse(buildJourneySvg({ snapshot, layout: part, connectors: partConnectors }));
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(byClass(doc, 'jm-stage')).toHaveLength(2);
    expect(byClass(doc, 'jm-card')).toHaveLength(part.cards.length);
    expect(byClass(doc, 'jm-connector')).toHaveLength(partConnectors.length);
    expect(doc.documentElement.getAttribute('width')).toBe(String(part.bounds.width));
  });

  it('draws a journey with no stages and no lanes, just the page', () => {
    const empty = structuredClone(snapshot);
    empty.stages = {};
    empty.lanes = {};
    empty.elements = {};
    empty.links = {};
    empty.journey.stageIds = [];
    empty.journey.laneIds = [];
    const doc = parse(draw(empty).svg);
    expect(doc.getElementsByTagName('parsererror')).toHaveLength(0);
    expect(byClass(doc, 'jm-card')).toHaveLength(0);
    expect(byClass(doc, 'jm-connector')).toHaveLength(0);
  });

  it('draws a connector with fewer than two points as nothing', () => {
    const svg = buildJourneySvg({
      snapshot,
      layout,
      connectors: [{ linkId: 'x', kind: 'flow', from: 'a', to: 'b', points: [{ x: 1, y: 2 }] }],
    });
    expect(byClass(parse(svg), 'jm-connector')).toHaveLength(0);
  });

  it('throws a plain error when the layout holds something the snapshot does not', () => {
    const smaller = structuredClone(snapshot);
    const [elementId] = Object.keys(smaller.elements);
    const [stageId] = Object.keys(smaller.stages);
    const [laneId] = Object.keys(smaller.lanes);
    if (elementId === undefined || stageId === undefined || laneId === undefined) {
      throw new Error('Expected the frailty journey to have elements, stages and lanes.');
    }
    const without = (key: 'elements' | 'stages' | 'lanes', id: string): JourneySnapshot => {
      const copy = structuredClone(snapshot);
      return {
        ...copy,
        [key]: Object.fromEntries(Object.entries(copy[key]).filter(([k]) => k !== id)),
      };
    };
    const build = (s: JourneySnapshot): string =>
      buildJourneySvg({ snapshot: s, layout, connectors });
    expect(() => build(without('elements', elementId))).toThrow(`the element ${elementId}`);
    expect(() => build(without('stages', stageId))).toThrow(`the stage ${stageId}`);
    expect(() => build(without('lanes', laneId))).toThrow(`the lane ${laneId}`);
  });
});

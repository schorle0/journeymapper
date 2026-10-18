import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { LEVEL_METRICS, layoutGrid, rectContains, routeConnectors } from '@journeymapper/model';
import type { Connector, GridLayout, JourneySnapshot, Link, Rect } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { LANE_KIND_LABELS } from '../labels';
import { seedWorkspace } from '../test/seed-state';
import { SVG_COLORS, buildJourneySvg, charsPerLine, escapeXml, wrapText } from './svg';

// --- Fixtures ----------------------------------------------------------------------------------

function frailtyDraft(): JourneySnapshot {
  const journey = seedWorkspace().journeys[seedId('journey.frailty')];
  if (journey === undefined) {
    throw new Error('Expected the seed workspace to hold the frailty journey.');
  }
  return journey.draft;
}

interface Drawing {
  snapshot: JourneySnapshot;
  layout: GridLayout;
  connectors: Connector[];
  svg: string;
}

/** Lays out and draws a snapshot at level 1, the way the app exports it. */
function draw(snapshot: JourneySnapshot, fontCss?: string): Drawing {
  const layout = layoutGrid(snapshot, { metrics: LEVEL_METRICS[1] });
  const connectors = routeConnectors(layout, Object.values(snapshot.links));
  const svg = buildJourneySvg({ snapshot, layout, connectors, ...(fontCss && { fontCss }) });
  return { snapshot, layout, connectors, svg };
}

function parse(svg: string): Document {
  return new DOMParser().parseFromString(svg, 'image/svg+xml');
}

/** Every element with this class, in document order (class selectors in XML need the attribute). */
function byClass(doc: Document, className: string): Element[] {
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

  it('fills the page with the background colour', () => {
    const [background] = byClass(doc, 'jm-background');
    expect(background && rectOf(background)).toStrictEqual(layout.bounds);
    expect(svg).toContain(`.jm-background{fill:${SVG_COLORS.background}}`);
  });

  it('draws a card for every element, each with its full title in a <title>', () => {
    const cardGroups = byClass(doc, 'jm-card');
    expect(cardGroups).toHaveLength(27);
    expect(cardGroups).toHaveLength(layout.cards.length);
    layout.cards.forEach((card, index) => {
      expect(titleOf(cardGroups[index] as Element)).toBe(draft.elements[card.elementId]?.title);
    });
    const titles = new Set(cardGroups.map(titleOf));
    for (const element of Object.values(draft.elements)) {
      expect(titles).toContain(element.title);
    }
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
    layout.lanes.forEach(({ laneId }, index) => {
      const lane = draft.lanes[laneId];
      const kind = laneGroups[index]?.querySelector('[class~="jm-lane-kind"]');
      expect(kind?.textContent).toBe(lane && LANE_KIND_LABELS[lane.kind]);
    });
  });

  it('shows the short names whole on the page, not only in the tooltip', () => {
    for (const { stageId } of layout.stages) {
      const name = draft.stages[stageId]?.name ?? '';
      expect(stageText(name)).toContain(name);
    }

    function stageText(name: string): string {
      const group = byClass(doc, 'jm-stage').find((g) => titleOf(g) === name);
      return group?.querySelector('[class~="jm-stage-name"]')?.textContent ?? '';
    }
  });

  it('puts every card rectangle inside the rectangle of its own cell', () => {
    const cellRects = byClass(doc, 'jm-cell').map(rectOf);
    const cardRects = byClass(doc, 'jm-card-box').map(rectOf);
    expect(cellRects).toStrictEqual(layout.cells.map((cell) => cell.rect));
    expect(cardRects).toStrictEqual(layout.cards.map((card) => card.rect));
    layout.cards.forEach((card, index) => {
      const cellIndex = layout.cells.findIndex(
        (cell) => cell.stageId === card.stageId && cell.laneId === card.laneId,
      );
      expect(cellIndex).toBeGreaterThanOrEqual(0);
      expect(rectContains(cellRects[cellIndex] as Rect, cardRects[index] as Rect)).toBe(true);
    });
  });

  it('draws a cell for every stage and lane, empty or not', () => {
    expect(layout.cells).toHaveLength(5 * 6);
    expect(byClass(doc, 'jm-cell')).toHaveLength(30);
  });

  it('gives each decision an accent bar down its left edge, and nothing else one', () => {
    const decisionCount = Object.values(draft.elements).filter((e) => e.type === 'decision').length;
    expect(decisionCount).toBeGreaterThan(0);
    const bars = byClass(doc, 'jm-card-accent');
    expect(bars).toHaveLength(decisionCount);
    const accentedTitles = bars.map((bar) => titleOf(bar.parentElement as Element));
    expect(accentedTitles.sort()).toStrictEqual(
      Object.values(draft.elements)
        .filter((e) => e.type === 'decision')
        .map((e) => e.title)
        .sort(),
    );
    expect(svg).toContain(`.jm-card-accent{fill:${SVG_COLORS.accent}}`);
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

  it('draws flow solid, handoff dashed and escalation dotted, each with its own arrowhead', () => {
    const paths = byClass(doc, 'jm-connector');
    const kinds = new Set<Link['kind']>();
    connectors.forEach((connector, index) => {
      const path = paths[index] as Element;
      kinds.add(connector.kind);
      expect(path.getAttribute('marker-end')).toBe(`url(#jm-arrow-${connector.kind})`);
      expect(path.getAttribute('stroke-dasharray')).toBe(
        { flow: null, handoff: '6 4', escalation: '2 3' }[connector.kind],
      );
    });
    // The demo uses all three, so each style is checked against real connectors.
    expect([...kinds].sort()).toStrictEqual(['escalation', 'flow', 'handoff']);
  });

  it('defines an arrowhead marker for each kind in <defs>', () => {
    const ids = [...doc.querySelectorAll('defs > marker')].map((m) => m.getAttribute('id'));
    expect(ids).toStrictEqual(['jm-arrow-flow', 'jm-arrow-handoff', 'jm-arrow-escalation']);
    for (const path of byClass(doc, 'jm-connector')) {
      const target = /url\(#([^)]+)\)/.exec(path.getAttribute('marker-end') ?? '')?.[1] ?? '';
      expect(ids).toContain(target);
    }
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

  it('sets text in IBM Plex Sans with sans-serif behind it', () => {
    expect(svg).toContain("text{font-family:'IBM Plex Sans', sans-serif;");
  });

  it('gives exactly the same string for the same input', () => {
    expect(draw(draft).svg).toBe(svg);
    expect(draw(structuredClone(draft)).svg).toBe(svg);
    const again = buildJourneySvg({ snapshot: draft, layout, connectors });
    expect(again).toBe(svg);
  });
});

describe('SVG_COLORS', () => {
  // Read from disk: Vitest gives an empty string for a CSS file imported with ?raw.
  const tokens = readFileSync(resolve(import.meta.dirname, '../styles/tokens.css'), 'utf8');
  const token = (name: string): string | undefined =>
    new RegExp(`--jm-color-${name}:\\s*(#[0-9a-f]+);`).exec(tokens)?.[1];

  it('matches the values in tokens.css', () => {
    expect(SVG_COLORS).toStrictEqual({
      background: token('bg'),
      surface: token('surface'),
      surfaceMuted: token('surface-muted'),
      border: token('border'),
      borderStrong: token('border-strong'),
      text: token('text'),
      textMuted: token('text-muted'),
      accent: token('accent'),
      connector: token('connector'),
    });
  });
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

  function linesOf(doc: Document, title: string): string[] {
    const group = byClass(doc, 'jm-card').find((g) => titleOf(g) === title);
    return [...(group?.querySelectorAll('tspan') ?? [])].map((t) => t.textContent);
  }

  it('keeps a short title on one line, in the middle of the card', () => {
    const { svg, layout } = withTitle('Book a visit');
    const doc = parse(svg);
    expect(linesOf(doc, 'Book a visit')).toStrictEqual(['Book a visit']);
    const card = layout.cards[0] as (typeof layout.cards)[number];
    const tspan = doc.querySelector('[class~="jm-card-title"] > tspan');
    expect(Number(tspan?.getAttribute('x'))).toBe(card.rect.x + 8);
    // A 48 px card with one 16 px line: the line starts 16 px down, and the baseline is 12 below.
    expect(Number(tspan?.getAttribute('y'))).toBe(card.rect.y + 16 + 12);
  });

  it('wraps a longer title onto two lines inside the card width', () => {
    const title = 'Check whether the person can manage';
    const doc = parse(withTitle(title).svg);
    expect(linesOf(doc, title)).toStrictEqual(['Check whether the', 'person can manage']);
  });

  it('ends an over-long title with an ellipsis on the second line, and keeps it whole in the <title>', () => {
    const title = 'Send the written plan to the person and their family doctor today';
    const doc = parse(withTitle(title).svg);
    expect(linesOf(doc, title)).toStrictEqual(['Send the written plan', 'to the person and thei…']);
  });

  it('breaks a single very long word', () => {
    const title = 'x'.repeat(80);
    const doc = parse(withTitle(title).svg);
    expect(linesOf(doc, title)).toStrictEqual(['x'.repeat(23), `${'x'.repeat(22)}…`]);
  });

  it('wraps a long stage name by the header width, and keeps it whole in the <title>', () => {
    const snapshot = structuredClone(frailtyDraft());
    const [stage] = Object.values(snapshot.stages);
    if (stage === undefined) {
      throw new Error('Expected the frailty journey to have a stage.');
    }
    stage.name = 'Identify who is at risk of frailty and offer a review';
    const doc = parse(draw(snapshot).svg);
    const group = byClass(doc, 'jm-stage').find((g) => titleOf(g) === stage.name);
    const lines = [...(group?.querySelectorAll('tspan') ?? [])].map((t) => t.textContent);
    expect(lines).toStrictEqual(['Identify who is at risk', 'of frailty and offer a…']);
  });

  it('wraps a long lane name and still shows its kind beneath', () => {
    const snapshot = structuredClone(frailtyDraft());
    const [lane] = Object.values(snapshot.lanes);
    if (lane === undefined) {
      throw new Error('Expected the frailty journey to have a lane.');
    }
    lane.name = 'Community health and care team';
    const doc = parse(draw(snapshot).svg);
    const group = byClass(doc, 'jm-lane').find((g) => titleOf(g) === lane.name);
    const nameLines = [...(group?.querySelectorAll('[class~="jm-lane-name"] > tspan') ?? [])];
    expect(nameLines.map((t) => t.textContent)).toStrictEqual([
      'Community health',
      'and care team',
    ]);
    expect(group?.querySelector('[class~="jm-lane-kind"]')?.textContent).toBe(
      LANE_KIND_LABELS[lane.kind],
    );
  });
});

describe('buildJourneySvg fonts and layouts', () => {
  const { snapshot, layout, connectors } = draw(frailtyDraft());
  const fontCss = "@font-face{font-family:'IBM Plex Sans';src:url(data:font/woff2;base64,AAAA)}";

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

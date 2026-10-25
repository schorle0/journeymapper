import { sortById } from '../snapshot.js';
import type { Id, Link } from '../types.js';
import type { CardBox, Connector, GridLayout, Gutter, Point } from './types.js';

// Orthogonal connector routing through the grid's gutters (docs/APP-CONTRACT.md section 4.6,
// B19). No card ever sits in a gutter or in the padding strip on a card's right, so a connector
// that leaves a card's side, runs along those channels and enters the other card's side never
// crosses a card. The feeling and touchpoint rows (VISUAL-CONTRACT 5.2) are rows of their own
// between gutters, and the horizontal gutters a connector may run along are those just above a
// lane row and the last one, never inside a row, so a connector crosses those rows only in a
// vertical gutter, clear of their cells and faces. A line runs along the centre of the gutter it
// sits in, so connectors along such a gutter keep to the part below the line. Pure and
// deterministic: the same layout and links give the same points.

type Side = 'left' | 'right';

/** The four cases of section 4.6. */
type RouteCase = 'same-cell' | 'same-column' | 'forward' | 'backward';

/** A card with its visible column index and lane row index. */
interface Placed {
  card: CardBox;
  column: number;
  row: number;
}

/** One end of a connector on one side of a card. `y` follows from `rank` among `count` ports. */
interface Port {
  card: CardBox;
  side: Side;
  rank: number;
  count: number;
  y: number;
}

interface Route {
  link: Link;
  from: Placed;
  to: Placed;
  routeCase: RouteCase;
  start: Port;
  end: Port;
}

/** A gutter or padding strip a connector runs along, with its own track for that connector. */
interface Leg {
  key: string;
  centre: number;
  size: number;
  strip: boolean;
}

/** Most sweeps when settling the port order; it settles in a few, this only bounds the work. */
const MAX_SWEEPS = 32;
/** Track spacing caps and the room kept free at the channel's edges (section 4.6). */
const GUTTER_SPACING = 6;
const GUTTER_ROOM = 4;
const STRIP_SPACING = 3;
const STRIP_ROOM = 2;
/** Costs closer than this count as a tie when choosing a horizontal gutter. */
const TIE = 1e-6;

function compareIds(a: Id, b: Id): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// --- Ports -------------------------------------------------------------------------------------

/** A port's y: the `rank`-th of `count` points spread evenly along the card's side. */
function portY(port: Port): number {
  const { y, height } = port.card.rect;
  // One division of whole numbers, so ports that are equal on paper are equal as numbers.
  return (y * (port.count + 1) + height * (port.rank + 1)) / (port.count + 1);
}

function newPort(card: CardBox, side: Side): Port {
  return { card, side, rank: -1, count: 1, y: card.rect.y + card.rect.height / 2 };
}

interface PortEntry {
  port: Port;
  other: Port;
  linkId: Id;
}

/** Ranks a side's ports by `key`, then by link id. Says whether any rank changed. */
function rankBy(entries: readonly PortEntry[], key: (entry: PortEntry) => number): boolean {
  const sorted = [...entries].sort((a, b) => key(a) - key(b) || compareIds(a.linkId, b.linkId));
  let changed = false;
  sorted.forEach((entry, rank) => {
    if (entry.port.rank !== rank) {
      entry.port.rank = rank;
      changed = true;
    }
    entry.port.y = portY(entry.port);
  });
  return changed;
}

/**
 * Spreads each card side's ports evenly and orders them by the other end's port y, then by link
 * id. The order on one side depends on the ports on the other sides, so it starts from the
 * other cards' middles and re-sorts side by side until nothing moves.
 */
function placePorts(routes: readonly Route[]): void {
  const sides = new Map<string, PortEntry[]>();
  const add = (port: Port, other: Port, linkId: Id): void => {
    const key = `${port.card.elementId}|${port.side}`;
    const entries = sides.get(key) ?? [];
    entries.push({ port, other, linkId });
    sides.set(key, entries);
  };
  for (const route of routes) {
    add(route.start, route.end, route.link.id);
    add(route.end, route.start, route.link.id);
  }
  for (const entries of sides.values()) {
    for (const entry of entries) {
      entry.port.count = entries.length;
    }
    rankBy(entries, (entry) => entry.other.card.rect.y + entry.other.card.rect.height / 2);
  }
  for (let sweep = 0; sweep < MAX_SWEEPS; sweep += 1) {
    let changed = false;
    for (const entries of sides.values()) {
      changed = rankBy(entries, (entry) => entry.other.y) || changed;
    }
    if (!changed) {
      break;
    }
  }
}

// --- Channels ----------------------------------------------------------------------------------

function gutterAt(gutters: readonly Gutter[], index: number, which: string): Gutter {
  const gutter = gutters[index];
  if (gutter === undefined) {
    throw new Error(
      `The layout has no ${which} gutter ${index}. Pass a layout made by layoutGrid.`,
    );
  }
  return gutter;
}

function verticalLeg(layout: GridLayout, index: number): Leg {
  const gutter = gutterAt(layout.verticalGutters, index, 'vertical');
  return {
    key: `v${index}`,
    centre: gutter.start + gutter.size / 2,
    size: gutter.size,
    strip: false,
  };
}

/**
 * The horizontal gutter closest to both ports, by its centre; on a tie, the one higher up. When
 * lines run along it (VISUAL-CONTRACT 5.2), the connectors' tracks keep to the part of the gutter
 * below the lowest line, so none runs on a line: with the line on the centre, that is the lower
 * half, its tracks spread around the centre plus a quarter of the gutter.
 */
function horizontalLeg(layout: GridLayout, fromY: number, toY: number): Leg {
  let best: Gutter | undefined;
  let bestCost = Infinity;
  for (const gutter of layout.horizontalGutters) {
    const centre = gutter.start + gutter.size / 2;
    const cost = Math.abs(centre - fromY) + Math.abs(centre - toY);
    if (cost < bestCost - TIE) {
      best = gutter;
      bestCost = cost;
    }
  }
  const gutter = best ?? gutterAt(layout.horizontalGutters, 0, 'horizontal');
  const end = gutter.start + gutter.size;
  const lineYs = layout.lines.map((line) => line.y).filter((y) => y > gutter.start && y < end);
  const top = lineYs.length === 0 ? gutter.start : Math.max(...lineYs);
  return {
    key: `h${gutter.index}`,
    centre: (top + end) / 2,
    size: end - top,
    strip: false,
  };
}

/** The padding strip on the right of a cell's cards. */
function stripLeg(layout: GridLayout, card: CardBox): Leg {
  const padding = layout.metrics.cellPadding;
  return {
    key: `s${card.stageId}|${card.laneId}`,
    centre: card.rect.x + card.rect.width + padding / 2,
    size: padding,
    strip: true,
  };
}

/** The channels a route runs along, in order from its start to its end. */
function legsOf(layout: GridLayout, route: Route): Leg[] {
  const { from, to, start, end } = route;
  switch (route.routeCase) {
    case 'same-cell':
      return [stripLeg(layout, from.card)];
    case 'same-column':
      return [verticalLeg(layout, from.column + 1)];
    case 'forward':
      if (to.column === from.column + 1) {
        return start.y === end.y ? [] : [verticalLeg(layout, from.column + 1)];
      }
      return [
        verticalLeg(layout, from.column + 1),
        horizontalLeg(layout, start.y, end.y),
        verticalLeg(layout, to.column),
      ];
    case 'backward':
      if (to.column === from.column - 1) {
        return start.y === end.y ? [] : [verticalLeg(layout, from.column)];
      }
      return [
        verticalLeg(layout, from.column),
        horizontalLeg(layout, start.y, end.y),
        verticalLeg(layout, to.column + 1),
      ];
  }
}

/** Where the `track`-th of `count` connectors in a channel runs: spread around its centre line. */
function trackAt(leg: Leg, track: number, count: number): number {
  const spacing = leg.strip
    ? Math.min(STRIP_SPACING, (leg.size - STRIP_ROOM) / count)
    : Math.min(GUTTER_SPACING, (leg.size - GUTTER_ROOM) / count);
  return leg.centre + (track - (count - 1) / 2) * spacing;
}

// --- Points ------------------------------------------------------------------------------------

function samePoint(a: Point, b: Point): boolean {
  return a.x === b.x && a.y === b.y;
}

function collinear(a: Point, b: Point, c: Point): boolean {
  return (a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y);
}

/** Drops repeated points and the middle of any three points on one line. */
function simplify(points: readonly Point[]): Point[] {
  const result: Point[] = [];
  for (const point of points) {
    result.push(point);
    for (;;) {
      const n = result.length;
      const [a, b, c] = [result[n - 3], result[n - 2], result[n - 1]];
      if (b !== undefined && c !== undefined && samePoint(b, c)) {
        result.splice(n - 2, 1);
      } else if (a !== undefined && b !== undefined && c !== undefined && collinear(a, b, c)) {
        result.splice(n - 2, 1);
      } else {
        break;
      }
    }
  }
  return result;
}

function sideX(port: Port): number {
  const { x, width } = port.card.rect;
  return port.side === 'right' ? x + width : x;
}

/** The route's points: from its start port, along each channel's track, to its end port. */
function pointsOf(route: Route, tracks: readonly number[]): Point[] {
  const start = { x: sideX(route.start), y: route.start.y };
  const end = { x: sideX(route.end), y: route.end.y };
  const [first, middle, last] = tracks;
  if (first === undefined) {
    return simplify([start, end]);
  }
  if (middle === undefined || last === undefined) {
    return simplify([start, { x: first, y: start.y }, { x: first, y: end.y }, end]);
  }
  return simplify([
    start,
    { x: first, y: start.y },
    { x: first, y: middle },
    { x: last, y: middle },
    { x: last, y: end.y },
    end,
  ]);
}

// --- Routing -----------------------------------------------------------------------------------

function routeCaseOf(from: Placed, to: Placed): RouteCase {
  if (from.column === to.column) {
    return from.row === to.row ? 'same-cell' : 'same-column';
  }
  return to.column > from.column ? 'forward' : 'backward';
}

/** The sides a route leaves from and enters by. */
function sidesOf(routeCase: RouteCase): [Side, Side] {
  switch (routeCase) {
    case 'same-cell':
    case 'same-column':
      return ['right', 'right'];
    case 'forward':
      return ['right', 'left'];
    case 'backward':
      return ['left', 'right'];
  }
}

/**
 * Routes a connector for every link whose two ends both have a card in the layout. Each runs
 * from the source card's port to the target card's port through the gutters (or, within one
 * cell, the padding strip on the cards' right), with horizontal and vertical segments only.
 * Connectors come out sorted by link id.
 */
export function routeConnectors(layout: GridLayout, links: readonly Link[]): Connector[] {
  const columns = new Map(layout.stages.map((stage, index) => [stage.stageId, index]));
  const rows = new Map(layout.lanes.map((lane, index) => [lane.laneId, index]));
  const placed = new Map<Id, Placed>();
  for (const card of layout.cards) {
    const column = columns.get(card.stageId);
    const row = rows.get(card.laneId);
    if (column !== undefined && row !== undefined) {
      placed.set(card.elementId, { card, column, row });
    }
  }

  // A link to itself can't exist (invariant 6), so it gets no connector either.
  const routes: Route[] = sortById(links).flatMap((link) => {
    const from = placed.get(link.from);
    const to = placed.get(link.to);
    if (from === undefined || to === undefined || link.from === link.to) {
      return [];
    }
    const routeCase = routeCaseOf(from, to);
    const [startSide, endSide] = sidesOf(routeCase);
    return [
      {
        link,
        from,
        to,
        routeCase,
        start: newPort(from.card, startSide),
        end: newPort(to.card, endSide),
      },
    ];
  });
  placePorts(routes);

  // Tracks: connectors sharing a channel take distinct tracks, in link id order.
  const legs = routes.map((route) => legsOf(layout, route));
  const users = new Map<string, number[]>();
  legs.forEach((routeLegs, index) => {
    for (const leg of routeLegs) {
      const sharing = users.get(leg.key);
      if (sharing === undefined) {
        users.set(leg.key, [index]);
      } else {
        sharing.push(index);
      }
    }
  });

  return routes.map((route, index) => {
    const tracks = (legs[index] ?? []).map((leg) => {
      const sharing = users.get(leg.key) ?? [index];
      return trackAt(leg, sharing.indexOf(index), sharing.length);
    });
    return {
      linkId: route.link.id,
      kind: route.link.kind,
      from: route.link.from,
      to: route.link.to,
      points: pointsOf(route, tracks),
    };
  });
}

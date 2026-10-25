import { describe, expect, it } from 'vitest';

import {
  deepFreeze,
  emptyJourneySnapshot,
  fixedFreshness,
  fixtureId,
  IDS,
  mustApplyAll,
  smallJourneySnapshot,
  visualJourneySnapshot,
} from '../testing/index.js';
import type { Command, Id, JourneySnapshot, Link } from '../types.js';
import { layoutGrid } from './grid.js';
import { LEVEL_METRICS } from './metrics.js';
import { routeConnectors } from './route.js';
import type { Connector, GridLayout, Point } from './types.js';

// Connector routing (docs/APP-CONTRACT.md section 4.6), with every point worked out by hand at
// level 1 metrics: laneHeaderWidth 160, stageHeaderHeight 64, columnWidth 200, gutter 24,
// cellPadding 8, cardHeight 48, cardGap 8.
//
// Column i starts at x = 184 + 224i, so its cards span x = 192 + 224i to 376 + 224i. Vertical
// gutter i starts at 160 + 224i, so its centre is 172 + 224i: 172, 396, 620, 844. With one-card
// rows, row j starts at y = 88 + 88j, its slot-0 card spans 96 + 88j to 144 + 88j (a single port
// in the middle at 120 + 88j), and horizontal gutter j has its centre at 76 + 88j.

const L1 = LEVEL_METRICS[1];

const stageId = (k: number): Id => fixtureId(1000 + k);
const laneId = (k: number): Id => fixtureId(1100 + k);
const elementId = (n: number): Id => fixtureId(1200 + n);
const linkId = (n: number): Id => fixtureId(1300 + n);

/**
 * A journey with `stages` stages and `lanes` lanes. Element `n` goes into the cell at
 * `elements[n]` (stage, lane), after the elements before it there; link `n` joins the elements
 * at `links[n]` (from, to). Built with the real commands, so it is valid.
 */
function journey(
  stages: number,
  lanes: number,
  elements: readonly (readonly [number, number])[],
  links: readonly (readonly [number, number])[],
): JourneySnapshot {
  const commands: Command[] = [];
  for (let k = 0; k < stages; k += 1) {
    commands.push({
      type: 'addStage',
      stage: { id: stageId(k), name: `Stage ${k}`, intendedOutcome: '', order: k },
    });
  }
  for (let k = 0; k < lanes; k += 1) {
    commands.push({
      type: 'addLane',
      lane: { id: laneId(k), kind: 'frontstage', name: `Lane ${k}`, order: k },
    });
  }
  const filled = new Map<string, number>();
  elements.forEach(([stage, lane], n) => {
    const key = `${stage}|${lane}`;
    const slot = filled.get(key) ?? 0;
    filled.set(key, slot + 1);
    commands.push({
      type: 'addElement',
      element: {
        id: elementId(n),
        stageId: stageId(stage),
        laneId: laneId(lane),
        slot,
        type: 'action',
        title: `Element ${n}`,
        freshness: fixedFreshness,
      },
    });
  });
  links.forEach(([from, to], n) => {
    commands.push({
      type: 'linkElements',
      link: { id: linkId(n), from: elementId(from), to: elementId(to), kind: 'flow' },
    });
  });
  return deepFreeze(mustApplyAll(emptyJourneySnapshot, commands));
}

function layoutOf(snapshot: JourneySnapshot): GridLayout {
  return deepFreeze(layoutGrid(snapshot, { metrics: L1 }));
}

/** Routes every link of the snapshot at level 1 and returns the points by link id. */
function routes(snapshot: JourneySnapshot): Record<Id, Point[]> {
  const connectors = routeConnectors(layoutOf(snapshot), Object.values(snapshot.links));
  return Object.fromEntries(connectors.map((connector) => [connector.linkId, connector.points]));
}

const pts = (...pairs: [number, number][]): Point[] => pairs.map(([x, y]) => ({ x, y }));

describe('routeConnectors: the four cases', () => {
  it('runs a link within one cell down the padding strip on the cards’ right', () => {
    // Cards at y 96 and 152 in one cell; the strip's centre is 376 + 8 / 2 = 380.
    const snapshot = journey(
      1,
      1,
      [
        [0, 0],
        [0, 0],
      ],
      [[0, 1]],
    );
    expect(routes(snapshot)).toStrictEqual({
      [linkId(0)]: pts([376, 120], [380, 120], [380, 176], [376, 176]),
    });
  });

  it('runs a link to another lane in the same column through the gutter on the column’s right', () => {
    const snapshot = journey(
      1,
      2,
      [
        [0, 0],
        [0, 1],
      ],
      [[0, 1]],
    );
    expect(routes(snapshot)).toStrictEqual({
      [linkId(0)]: pts([376, 120], [396, 120], [396, 208], [376, 208]),
    });
  });

  it('runs a forward link to the next column straight down the gutter between them', () => {
    const snapshot = journey(
      2,
      2,
      [
        [0, 0],
        [1, 1],
      ],
      [[0, 1]],
    );
    expect(routes(snapshot)).toStrictEqual({
      [linkId(0)]: pts([376, 120], [396, 120], [396, 208], [416, 208]),
    });
  });

  it('draws a forward link to the next column at the same height as one straight line', () => {
    const snapshot = journey(
      2,
      1,
      [
        [0, 0],
        [1, 0],
      ],
      [[0, 1]],
    );
    expect(routes(snapshot)).toStrictEqual({ [linkId(0)]: pts([376, 120], [416, 120]) });
  });

  it('runs a forward link across columns through a horizontal gutter, picking the higher on a tie', () => {
    // Both ports are at 120. Gutter 0 (centre 76) and gutter 1 (centre 164) both cost 88.
    const snapshot = journey(
      3,
      1,
      [
        [0, 0],
        [2, 0],
      ],
      [[0, 1]],
    );
    expect(routes(snapshot)).toStrictEqual({
      [linkId(0)]: pts([376, 120], [396, 120], [396, 76], [620, 76], [620, 120], [640, 120]),
    });
  });

  it('picks the horizontal gutter closest to both ports', () => {
    // Two cards in each end cell: the row is 120 tall and the second cards' ports are at 176.
    // Gutter 0 (centre 76) costs 200; gutter 1 (starts at 208, centre 220) costs 88.
    const snapshot = journey(
      3,
      1,
      [
        [0, 0],
        [0, 0],
        [2, 0],
        [2, 0],
      ],
      [[1, 3]],
    );
    expect(routes(snapshot)).toStrictEqual({
      [linkId(0)]: pts([376, 176], [396, 176], [396, 220], [620, 220], [620, 176], [640, 176]),
    });
  });

  it('picks a horizontal gutter between the rows when the ends are in different rows', () => {
    // Ports at 120 (row 0) and 296 (row 2): gutters 1 and 2 both cost 176, so gutter 1 wins.
    const snapshot = journey(
      3,
      3,
      [
        [0, 0],
        [2, 2],
      ],
      [[0, 1]],
    );
    expect(routes(snapshot)).toStrictEqual({
      [linkId(0)]: pts([376, 120], [396, 120], [396, 164], [620, 164], [620, 296], [640, 296]),
    });
  });

  it('runs a backward link to the previous column from the left side into the right side', () => {
    const snapshot = journey(
      2,
      2,
      [
        [1, 0],
        [0, 1],
      ],
      [[0, 1]],
    );
    expect(routes(snapshot)).toStrictEqual({
      [linkId(0)]: pts([416, 120], [396, 120], [396, 208], [376, 208]),
    });
  });

  it('draws a backward link to the previous column at the same height as one straight line', () => {
    const snapshot = journey(
      2,
      1,
      [
        [1, 0],
        [0, 0],
      ],
      [[0, 1]],
    );
    expect(routes(snapshot)).toStrictEqual({ [linkId(0)]: pts([416, 120], [376, 120]) });
  });

  it('runs a backward link across columns through a horizontal gutter', () => {
    // From the left side of the card in column 2, row 1 (port 208) into gutter 2 (centre 620),
    // along gutter 1 (centre 164, cost 88), down gutter 1 (centre 396) to the right side at 120.
    const snapshot = journey(
      3,
      2,
      [
        [2, 1],
        [0, 0],
      ],
      [[0, 1]],
    );
    expect(routes(snapshot)).toStrictEqual({
      [linkId(0)]: pts([640, 208], [620, 208], [620, 164], [396, 164], [396, 120], [376, 120]),
    });
  });
});

describe('routeConnectors: ports and tracks', () => {
  it('spreads the ports on a side evenly, ordered by the other end’s port, not by link id', () => {
    // One card in row 1 of column 0 links to a card in each row of column 1. Its right side
    // has three ports at 184 + 48 × k / 4: 196, 208 and 220. Link 0 goes to row 2, link 1 to
    // row 0 and link 2 to row 1, so they take the ports in the order 1, 2, 0.
    const snapshot = journey(
      2,
      3,
      [
        [0, 1],
        [1, 0],
        [1, 1],
        [1, 2],
      ],
      [
        [0, 3],
        [0, 1],
        [0, 2],
      ],
    );
    // Links 0 and 1 share gutter 1 (centre 396): spacing min(6, (24 − 4) / 2) = 6, so tracks
    // at 393 and 399 in link id order. Link 2 runs straight at 208 and takes no track.
    expect(routes(snapshot)).toStrictEqual({
      [linkId(0)]: pts([376, 220], [393, 220], [393, 296], [416, 296]),
      [linkId(1)]: pts([376, 196], [399, 196], [399, 120], [416, 120]),
      [linkId(2)]: pts([376, 208], [416, 208]),
    });
  });

  it('orders ports by link id when the other ends are level, and spreads tracks in a padding strip', () => {
    // Two links between the same two cards, one each way. Each right side has two ports, at
    // y + 16 and y + 32. Both sides put link 0 first. The strip has two tracks: spacing
    // min(3, (8 − 2) / 2) = 3 around 380, so 378.5 and 381.5.
    const snapshot = journey(
      1,
      1,
      [
        [0, 0],
        [0, 0],
      ],
      [
        [0, 1],
        [1, 0],
      ],
    );
    expect(routes(snapshot)).toStrictEqual({
      [linkId(0)]: pts([376, 112], [378.5, 112], [378.5, 168], [376, 168]),
      [linkId(1)]: pts([376, 184], [381.5, 184], [381.5, 128], [376, 128]),
    });
  });

  it('gives connectors that share a gutter distinct tracks around its centre, in link id order', () => {
    // The small journey: "Book transport" → "Leave the ward" (forward to the next column) and
    // "Draft the discharge letter" → "Ready to go home?" (same column) both run in gutter 2
    // (start 608, centre 620): tracks at 617 and 623. "Admission check" → "Ready to go home?"
    // runs straight at 208.
    expect(routes(smallJourneySnapshot)).toStrictEqual({
      [IDS.links.checkToAssess]: pts([376, 208], [416, 208]),
      [IDS.links.transportToLeave]: pts([600, 264], [617, 264], [617, 120], [640, 120]),
      [IDS.links.letterToAssess]: pts([600, 352], [623, 352], [623, 208], [600, 208]),
    });
  });

  it('narrows the track spacing when many connectors share a gutter, keeping them inside it', () => {
    // Five cards in column 0, row 0 each link to the one card in column 1, row 1: five tracks
    // in gutter 1, spacing min(6, (24 − 4) / 5) = 4, at 388, 392, 396, 400 and 404.
    const snapshot = journey(
      2,
      2,
      [
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
        [0, 0],
        [1, 1],
      ],
      [
        [0, 5],
        [1, 5],
        [2, 5],
        [3, 5],
        [4, 5],
      ],
    );
    const connectors = routeConnectors(layoutOf(snapshot), Object.values(snapshot.links));
    expect(connectors.map((connector) => connector.points[1]?.x)).toStrictEqual([
      388, 392, 396, 400, 404,
    ]);
    for (const connector of connectors) {
      const x = connector.points[1]?.x ?? 0;
      expect(x > 384 && x < 408).toBe(true);
    }
  });
});

describe('routeConnectors: which links get a connector', () => {
  it('skips links whose ends are not both visible', () => {
    // Only Assess is shown: its own link from the letter to the decision is the only one left.
    const layout = deepFreeze(
      layoutGrid(smallJourneySnapshot, { metrics: L1, stageIds: [IDS.stages.assess] }),
    );
    const missing: Link = {
      id: fixtureId(1399),
      from: IDS.elements.assessFrailty,
      to: fixtureId(1398),
      kind: 'flow',
    };
    const connectors = routeConnectors(layout, [
      ...Object.values(smallJourneySnapshot.links),
      missing,
    ]);
    expect(connectors.map((connector) => connector.linkId)).toStrictEqual([
      IDS.links.letterToAssess,
    ]);
  });

  it('gives no connector for a link from an element to itself', () => {
    const layout = layoutOf(smallJourneySnapshot);
    const self: Link = {
      id: fixtureId(1397),
      from: IDS.elements.leaveWard,
      to: IDS.elements.leaveWard,
      kind: 'flow',
    };
    expect(routeConnectors(layout, [self])).toStrictEqual([]);
  });

  it('carries each link’s kind and ends, sorted by link id whatever order the links come in', () => {
    const layout = layoutOf(smallJourneySnapshot);
    const links = Object.values(smallJourneySnapshot.links);
    const forward = routeConnectors(layout, links);
    const backward = routeConnectors(layout, [...links].reverse());
    expect(backward).toStrictEqual(forward);
    expect(
      forward.map((connector: Connector) => [
        connector.linkId,
        connector.kind,
        connector.from,
        connector.to,
      ]),
    ).toStrictEqual([
      [IDS.links.checkToAssess, 'flow', IDS.elements.admissionCheck, IDS.elements.assessFrailty],
      [IDS.links.transportToLeave, 'handoff', IDS.elements.bookTransport, IDS.elements.leaveWard],
      [
        IDS.links.letterToAssess,
        'escalation',
        IDS.elements.draftLetter,
        IDS.elements.assessFrailty,
      ],
    ]);
  });

  it('routes nothing for no links', () => {
    expect(routeConnectors(layoutOf(smallJourneySnapshot), [])).toStrictEqual([]);
  });
});

describe('routeConnectors around the feeling and touchpoint rows (M8)', () => {
  it('crosses the rows only in a vertical gutter, on the visual journey', () => {
    // The visual journey at level 1 (visual.test.ts): the feeling row 283–339 and the touchpoint
    // row 507–539. "Leave the ward" is 155 tall with its frame, so its one port is at
    // 96 + 155 / 2 = 173.5. Vertical gutter 2 (608–632, centre 620) carries two connectors, on
    // tracks 617 and 623; both cross both rows there and nowhere else.
    expect(routes(visualJourneySnapshot)).toStrictEqual({
      [IDS.links.checkToAssess]: pts([376, 395], [416, 395]),
      [IDS.links.transportToLeave]: pts([600, 451], [617, 451], [617, 173.5], [640, 173.5]),
      [IDS.links.letterToAssess]: pts([600, 595], [623, 595], [623, 395], [600, 395]),
    });
  });

  /**
   * Three stages, a frontstage lane (Seen) and a backstage lane (Unseen), with a step in stage 0
   * of Seen that places a touchpoint and one in stage 2 of Unseen, linked; `second` adds another
   * step under the first in Seen, linked to the same step. The line of visibility runs along
   * the gutter just above Unseen.
   */
  function seenAndUnseen(second: boolean): JourneySnapshot {
    const touchpoint = fixtureId(1400);
    const step = (n: number, stage: number, lane: number, slot: number): Command => ({
      type: 'addElement',
      element: {
        id: elementId(n),
        stageId: stageId(stage),
        laneId: laneId(lane),
        slot,
        type: 'action',
        title: `Step ${n}`,
        freshness: fixedFreshness,
        ...(n === 0 ? { touchpointIds: [touchpoint] } : {}),
      },
    });
    const link = (n: number, from: number): Command => ({
      type: 'linkElements',
      link: { id: linkId(n), from: elementId(from), to: elementId(1), kind: 'flow' },
    });
    return deepFreeze(
      mustApplyAll(emptyJourneySnapshot, [
        ...[0, 1, 2].map((k): Command => ({
          type: 'addStage',
          stage: { id: stageId(k), name: `Stage ${k}`, intendedOutcome: '', order: k },
        })),
        { type: 'addLane', lane: { id: laneId(0), kind: 'frontstage', name: 'Seen', order: 0 } },
        { type: 'addLane', lane: { id: laneId(1), kind: 'backstage', name: 'Unseen', order: 1 } },
        { type: 'addTouchpoint', touchpoint: { id: touchpoint, name: 'Phone', kind: 'channel' } },
        step(0, 0, 0, 0),
        step(1, 2, 1, 0),
        link(0, 0),
        ...(second ? [step(2, 0, 0, 1), link(1, 2)] : []),
      ]),
    );
  }

  it('runs a long link along the gutter below the touchpoint row, clear of its line', () => {
    // Seen 88–152, the touchpoint row 176–208, Unseen 232–296. Gutter 1 (208–232, centre 220) is
    // just above Unseen: |220 − 120| + |220 − 264| = 144 beats gutter 0 (76: 44 + 188 = 232) and
    // gutter 2 (308: 188 + 44 = 232). The line of visibility runs along its centre, so the
    // connector keeps to the half below it, 220–232, on its centre: 226.
    const snapshot = seenAndUnseen(false);
    const layout = layoutOf(snapshot);
    expect(layout.touchpointRow?.rect).toStrictEqual({ x: 0, y: 176, width: 832, height: 32 });
    expect(layout.lines.map((line) => [line.kind, line.y])).toStrictEqual([['visibility', 220]]);
    expect(routes(snapshot)).toStrictEqual({
      [linkId(0)]: pts([376, 120], [396, 120], [396, 226], [620, 226], [620, 264], [640, 264]),
    });
  });

  it('spreads connectors along a gutter with a line over the half below the line', () => {
    // Seen holds two steps now (88–208), the touchpoint row 232–264, Unseen 288–352, and the
    // line of visibility at 276, the centre of gutter 1 (264–288). Both links take gutter 1:
    // ports 120 and 312 cost 156 + 36 = 192 there, ports 176 and 328 cost 100 + 52 = 152. Their
    // half, 276–288, is 12 high: spacing min(6, (12 − 4) / 2) = 4, so tracks 280 and 284.
    // Vertical gutters 1 and 2 give them 393 and 399, 617 and 623.
    const snapshot = seenAndUnseen(true);
    expect(layoutOf(snapshot).lines.map((line) => line.y)).toStrictEqual([276]);
    expect(routes(snapshot)).toStrictEqual({
      [linkId(0)]: pts([376, 120], [393, 120], [393, 280], [617, 280], [617, 312], [640, 312]),
      [linkId(1)]: pts([376, 176], [399, 176], [399, 284], [623, 284], [623, 328], [640, 328]),
    });
  });
});

import { describe, expect, it } from 'vitest';

import {
  deepFreeze,
  FIXTURE_IMAGE_ID,
  fixedFreshness,
  fixtureId,
  IDS,
  mustApplyAll,
  emptyJourneySnapshot,
  smallJourneySnapshot,
  VISUAL_IDS,
  visualJourneySnapshot,
} from '../testing/index.js';
import type {
  Command,
  Element,
  Feeling,
  Id,
  JourneySnapshot,
  LaneKind,
  Picture,
  StepStatus,
} from '../types.js';
import { layoutGrid } from './grid.js';
import { LEVEL_METRICS } from './metrics.js';
import { routeConnectors } from './route.js';
import type { GridLayout, GridLayoutOptions, GridMetrics, Rect } from './types.js';

// M8's grid (docs/VISUAL-CONTRACT.md section 5.2): picture frames and thumbnails, the four
// lines, the feeling row, the touchpoint row and the status filter, with every number worked
// out by hand.
//
// Picture frames are round((columnWidth − 2 × cellPadding) × 7 / 12) tall: round(184 × 7 / 12)
// = 107 at level 1, round(376 × 7 / 12) = 219 at level 2 and round(656 × 7 / 12) = 383 at
// level 3. So a person-lane card with a picture is 48 + 107 = 155, 136 + 219 = 355 and
// 136 + 383 = 519 tall. Thumbnails are 32 px at level 1 and 48 px at levels 2 and 3, centred in
// the card's 48 or 136 px, so 8 or 44 px down, and a cell's padding (8 or 12 px) in from the left.
//
// The visual journey at level 1 (the small journey with pictures, feelings, statuses and
// touchpoints; Patient is a person lane, Ward staff frontstage, Agents an agent lane):
//
//   y   0– 64  stage headers
//   y  88–259  Patient: "Arrive on the ward" and "Leave the ward", both with frames (155 tall)
//   y 283–403  the feeling row (120): Welcomed, Anxious
//   y 427–547  Ward staff: "Admission check"; "Ready to go home?" (thumbnail), "Book transport"
//   y 571–603  the touchpoint row (32)
//   y 627–691  Agents: "Draft the discharge letter"
//   y 691–715  the last gutter
//
// The lines sit in the gutters above Ward staff (interaction, y 415) and above Agents
// (visibility and automation together, y 615).

const L1 = LEVEL_METRICS[1];
const L2 = LEVEL_METRICS[2];
const L3 = LEVEL_METRICS[3];
const { stages: S, lanes: L, elements: E, links: K } = IDS;
const T = VISUAL_IDS.touchpoints;

function options(metrics: GridMetrics, rest: Omit<GridLayoutOptions, 'metrics'> = {}) {
  return deepFreeze({ metrics, ...rest });
}

function cardOf(layout: GridLayout, elementId: Id) {
  return layout.cards.find((card) => card.elementId === elementId);
}

const LABELS = {
  interaction: 'Line of interaction',
  visibility: 'Line of visibility',
  internal: 'Line of internal interaction',
  automation: 'Line of automation',
} as const;

function line(kind: keyof typeof LABELS, y: number, width: number) {
  return { kind, y, x: 0, width, label: LABELS[kind] };
}

// --- A journey made to order -------------------------------------------------------------------

const stageId = (k: number): Id => fixtureId(2000 + k);
const laneId = (k: number): Id => fixtureId(2100 + k);
const elementId = (n: number): Id => fixtureId(2200 + n);
const touchpointId = (n: number): Id => fixtureId(2300 + n);

const IMAGE: Picture = deepFreeze({
  kind: 'image',
  imageId: FIXTURE_IMAGE_ID,
  description: 'A picture of the step.',
});
const FEELING: Feeling = deepFreeze({ score: -1, word: 'Worried', basis: 'anecdote' });

interface Placed {
  stage: number;
  lane: number;
  picture?: boolean;
  feeling?: boolean;
  status?: StepStatus;
  touchpoints?: number[];
}

/**
 * A journey with `stages` stages, lanes of the given kinds and the elements in order (each after
 * the elements before it in its cell), with touchpoints 0 to `touchpoints − 1` in the registry.
 * Built with the real commands, so it is valid.
 */
function journey(
  stages: number,
  kinds: readonly LaneKind[],
  elements: readonly Placed[] = [],
  touchpoints = 0,
): JourneySnapshot {
  const commands: Command[] = [];
  for (let k = 0; k < stages; k += 1) {
    commands.push({
      type: 'addStage',
      stage: { id: stageId(k), name: `Stage ${k}`, intendedOutcome: '', order: k },
    });
  }
  kinds.forEach((kind, k) => {
    commands.push({
      type: 'addLane',
      lane: { id: laneId(k), kind, name: `Lane ${k}`, order: k },
    });
  });
  for (let n = 0; n < touchpoints; n += 1) {
    commands.push({
      type: 'addTouchpoint',
      touchpoint: { id: touchpointId(n), name: `Touchpoint ${n}`, kind: 'channel' },
    });
  }
  const filled = new Map<string, number>();
  elements.forEach((placed, n) => {
    const key = `${placed.stage}|${placed.lane}`;
    const slot = filled.get(key) ?? 0;
    filled.set(key, slot + 1);
    const element: Element = {
      id: elementId(n),
      stageId: stageId(placed.stage),
      laneId: laneId(placed.lane),
      slot,
      type: 'action',
      title: `Element ${n}`,
      freshness: fixedFreshness,
      ...(placed.picture === true ? { picture: IMAGE } : {}),
      ...(placed.feeling === true ? { feeling: FEELING } : {}),
      ...(placed.status === undefined ? {} : { status: placed.status }),
      ...(placed.touchpoints === undefined
        ? {}
        : { touchpointIds: placed.touchpoints.map(touchpointId) }),
    };
    commands.push({ type: 'addElement', element });
  });
  return deepFreeze(mustApplyAll(emptyJourneySnapshot, commands));
}

// --- Picture frames and thumbnails -------------------------------------------------------------

describe('layoutGrid on the visual journey at level 1', () => {
  const layout = layoutGrid(visualJourneySnapshot, options(L1));

  it('puts a frame on top of each pictured card in the person lane, which makes it 155 tall', () => {
    expect(cardOf(layout, E.arriveOnWard)).toStrictEqual({
      elementId: E.arriveOnWard,
      stageId: S.arrive,
      laneId: L.patient,
      slot: 0,
      rect: { x: 192, y: 96, width: 184, height: 155 },
      expanded: false,
      picture: { kind: 'frame', rect: { x: 192, y: 96, width: 184, height: 107 } },
    });
    expect(cardOf(layout, E.leaveWard)?.rect).toStrictEqual({
      x: 640,
      y: 96,
      width: 184,
      height: 155,
    });
    expect(cardOf(layout, E.leaveWard)?.picture).toStrictEqual({
      kind: 'frame',
      rect: { x: 640, y: 96, width: 184, height: 107 },
    });
  });

  it('puts a 32 px thumbnail at the left of a pictured card in any other lane, centred in it', () => {
    expect(cardOf(layout, E.assessFrailty)).toStrictEqual({
      elementId: E.assessFrailty,
      stageId: S.assess,
      laneId: L.ward,
      slot: 0,
      rect: { x: 416, y: 435, width: 184, height: 48 },
      expanded: false,
      picture: { kind: 'thumb', rect: { x: 424, y: 443, width: 32, height: 32 } },
    });
  });

  it('gives cards without a picture no picture box', () => {
    for (const id of [E.admissionCheck, E.bookTransport, E.draftLetter]) {
      expect(cardOf(layout, id)).toBeDefined();
      expect(cardOf(layout, id)).not.toHaveProperty('picture');
    }
  });

  it('grows the person lane to its tallest cell, and moves every row below it down', () => {
    // Patient: 8 + 155 + 8 = 171. The feeling row follows it, and the touchpoint row Ward staff.
    expect(layout.lanes.map((lane) => [lane.header, lane.row])).toStrictEqual([
      [
        { x: 0, y: 88, width: 160, height: 171 },
        { x: 184, y: 88, width: 648, height: 171 },
      ],
      [
        { x: 0, y: 427, width: 160, height: 120 },
        { x: 184, y: 427, width: 648, height: 120 },
      ],
      [
        { x: 0, y: 627, width: 160, height: 64 },
        { x: 184, y: 627, width: 648, height: 64 },
      ],
    ]);
    expect(layout.cards.map((card) => [card.elementId, card.rect.y])).toStrictEqual([
      [E.arriveOnWard, 96],
      [E.admissionCheck, 435],
      [E.assessFrailty, 435],
      [E.bookTransport, 491],
      [E.draftLetter, 635],
      [E.leaveWard, 96],
    ]);
    expect(layout.bounds).toStrictEqual({ x: 0, y: 0, width: 856, height: 715 });
  });

  it('keeps gutter j just above lane row j, and the last below everything', () => {
    expect(layout.horizontalGutters).toStrictEqual([
      { index: 0, start: 64, size: 24 },
      { index: 1, start: 403, size: 24 },
      { index: 2, start: 603, size: 24 },
      { index: 3, start: 691, size: 24 },
    ]);
    expect(layout.verticalGutters.map((gutter) => gutter.start)).toStrictEqual([
      160, 384, 608, 832,
    ]);
  });

  it('runs each stage column through every row, the feeling and touchpoint rows included', () => {
    expect(layout.stages.map((stage) => stage.column)).toStrictEqual([
      { x: 184, y: 88, width: 200, height: 603 },
      { x: 408, y: 88, width: 200, height: 603 },
      { x: 632, y: 88, width: 200, height: 603 },
    ]);
  });

  it('places the feeling row after the person lane, 120 tall, with each feeling at its card’s centre', () => {
    // "Admission check" has a feeling too (B95), but it is a staff step, so it isn't shown.
    expect(layout.feelingRow).toStrictEqual({
      rect: { x: 0, y: 283, width: 832, height: 120 },
      laneId: L.patient,
      points: [
        { elementId: E.arriveOnWard, x: 284 },
        { elementId: E.leaveWard, x: 732 },
      ],
    });
  });

  it('places the touchpoint row after the frontstage lane, 32 tall, a cell per stage in registry order', () => {
    // Go home's "Leave the ward" places the letter, then the phone; the registry has the phone first.
    expect(layout.touchpointRow).toStrictEqual({
      rect: { x: 0, y: 571, width: 832, height: 32 },
      cells: [
        {
          stageId: S.arrive,
          rect: { x: 184, y: 571, width: 200, height: 32 },
          touchpointIds: [T.wardPhone],
        },
        {
          stageId: S.assess,
          rect: { x: 408, y: 571, width: 200, height: 32 },
          touchpointIds: [T.record],
        },
        {
          stageId: S.goHome,
          rect: { x: 632, y: 571, width: 200, height: 32 },
          touchpointIds: [T.wardPhone, T.letter],
        },
      ],
    });
  });

  it('draws the lines below the feeling row and below the touchpoint row, two of them together', () => {
    // Interaction after Patient and its feeling row; visibility after Ward staff and the
    // touchpoint row, which is also before the first agent lane, so automation shares its gutter.
    expect(layout.lines).toStrictEqual([
      line('interaction', 415, 856),
      line('visibility', 615, 856),
      line('automation', 615, 856),
    ]);
  });

  it('gives the same layout for the same input', () => {
    expect(layoutGrid(visualJourneySnapshot, options(L1))).toStrictEqual(layout);
  });
});

describe('layoutGrid on the visual journey at levels 2 and 3', () => {
  it('frames "Leave the ward" 219 px high at level 2, with 176 and 44 px rows', () => {
    const layout = layoutGrid(visualJourneySnapshot, options(L2, { stageIds: [S.goHome] }));
    expect(cardOf(layout, E.leaveWard)).toStrictEqual({
      elementId: E.leaveWard,
      stageId: S.goHome,
      laneId: L.patient,
      slot: 0,
      rect: { x: 244, y: 212, width: 376, height: 355 },
      expanded: false,
      picture: { kind: 'frame', rect: { x: 244, y: 212, width: 376, height: 219 } },
    });
    // Patient: 12 + 355 + 12 = 379, from 200 to 579. Feeling row 611–787, Ward 819–979,
    // touchpoint row 1011–1055, Agents 1087–1247, and the last gutter to 1279.
    expect(layout.lanes.map((lane) => [lane.row.y, lane.row.height])).toStrictEqual([
      [200, 379],
      [819, 160],
      [1087, 160],
    ]);
    expect(layout.feelingRow).toStrictEqual({
      rect: { x: 0, y: 611, width: 632, height: 176 },
      laneId: L.patient,
      points: [{ elementId: E.leaveWard, x: 432 }],
    });
    expect(layout.touchpointRow).toStrictEqual({
      rect: { x: 0, y: 1011, width: 632, height: 44 },
      cells: [
        {
          stageId: S.goHome,
          rect: { x: 232, y: 1011, width: 400, height: 44 },
          touchpointIds: [T.wardPhone, T.letter],
        },
      ],
    });
    expect(layout.horizontalGutters.map((gutter) => gutter.start)).toStrictEqual([
      168, 787, 1055, 1247,
    ]);
    expect(layout.lines).toStrictEqual([
      line('interaction', 803, 664),
      line('visibility', 1071, 664),
      line('automation', 1071, 664),
    ]);
    expect(layout.bounds).toStrictEqual({ x: 0, y: 0, width: 664, height: 1279 });
  });

  it('puts a 48 px thumbnail 44 px down and 12 px in at level 2, and no feeling row without a feeling', () => {
    // Assess holds no person step, so no feeling; "Book transport" places the shared care record.
    const layout = layoutGrid(visualJourneySnapshot, options(L2, { stageIds: [S.assess] }));
    expect(cardOf(layout, E.assessFrailty)?.rect).toStrictEqual({
      x: 244,
      y: 404,
      width: 376,
      height: 136,
    });
    expect(cardOf(layout, E.assessFrailty)?.picture).toStrictEqual({
      kind: 'thumb',
      rect: { x: 256, y: 448, width: 48, height: 48 },
    });
    expect(layout).not.toHaveProperty('feelingRow');
    expect(layout.touchpointRow).toStrictEqual({
      rect: { x: 0, y: 732, width: 632, height: 44 },
      cells: [
        {
          stageId: S.assess,
          rect: { x: 232, y: 732, width: 400, height: 44 },
          touchpointIds: [T.record],
        },
      ],
    });
    expect(layout.lines).toStrictEqual([
      line('interaction', 376, 664),
      line('visibility', 792, 664),
      line('automation', 792, 664),
    ]);
    expect(layout.bounds).toStrictEqual({ x: 0, y: 0, width: 664, height: 1000 });
  });

  it('frames "Leave the ward" 383 px high at level 3', () => {
    const layout = layoutGrid(visualJourneySnapshot, options(L3, { stageIds: [S.goHome] }));
    expect(cardOf(layout, E.leaveWard)?.rect).toStrictEqual({
      x: 244,
      y: 212,
      width: 656,
      height: 519,
    });
    expect(cardOf(layout, E.leaveWard)?.picture).toStrictEqual({
      kind: 'frame',
      rect: { x: 244, y: 212, width: 656, height: 383 },
    });
    // Patient 200–743, feeling row 775–951, Ward 983–1143, touchpoint row 1175–1219, Agents
    // 1251–1411, and the last gutter to 1443.
    expect(layout.feelingRow?.rect).toStrictEqual({ x: 0, y: 775, width: 912, height: 176 });
    expect(layout.feelingRow?.points).toStrictEqual([{ elementId: E.leaveWard, x: 572 }]);
    expect(layout.touchpointRow?.rect).toStrictEqual({ x: 0, y: 1175, width: 912, height: 44 });
    expect(layout.lanes.map((lane) => [lane.row.y, lane.row.height])).toStrictEqual([
      [200, 543],
      [983, 160],
      [1251, 160],
    ]);
    expect(layout.lines.map((l) => [l.kind, l.y])).toStrictEqual([
      ['interaction', 967],
      ['visibility', 1235],
      ['automation', 1235],
    ]);
    expect(layout.bounds).toStrictEqual({ x: 0, y: 0, width: 944, height: 1443 });
  });

  it('gives the expanded card no picture box: it is expandedCardHeight tall and shows it in its body', () => {
    const layout = layoutGrid(
      visualJourneySnapshot,
      options(L3, { stageIds: [S.goHome], expandedElementId: E.leaveWard }),
    );
    expect(cardOf(layout, E.leaveWard)).toStrictEqual({
      elementId: E.leaveWard,
      stageId: S.goHome,
      laneId: L.patient,
      slot: 0,
      rect: { x: 244, y: 212, width: 656, height: 560 },
      expanded: true,
    });
    // Patient: 12 + 560 + 12 = 584. The feeling row still shows the step's feeling.
    expect(layout.lanes[0]?.row).toStrictEqual({ x: 232, y: 200, width: 680, height: 584 });
    expect(layout.feelingRow?.rect).toStrictEqual({ x: 0, y: 816, width: 912, height: 176 });
    expect(layout.bounds.height).toBe(1484);

    const thumb = layoutGrid(
      visualJourneySnapshot,
      options(L3, { stageIds: [S.assess], expandedElementId: E.assessFrailty }),
    );
    expect(cardOf(thumb, E.assessFrailty)).not.toHaveProperty('picture');
    expect(cardOf(thumb, E.assessFrailty)?.rect.height).toBe(560);
  });

  it('gives an expanded level 1 card no picture box either', () => {
    const layout = layoutGrid(
      visualJourneySnapshot,
      options(L1, { expandedElementId: E.arriveOnWard }),
    );
    expect(cardOf(layout, E.arriveOnWard)).toStrictEqual({
      elementId: E.arriveOnWard,
      stageId: S.arrive,
      laneId: L.patient,
      slot: 0,
      rect: { x: 192, y: 96, width: 184, height: 48 },
      expanded: true,
    });
    // "Leave the ward" still has its frame, so Patient stays 171 tall.
    expect(layout.lanes[0]?.row.height).toBe(171);
  });
});

describe('picture frames in a cell with several cards', () => {
  it('stacks framed and plain cards and grows the row to fit them all', () => {
    const snapshot = journey(
      1,
      ['person', 'backstage'],
      [
        { stage: 0, lane: 0, picture: true },
        { stage: 0, lane: 0 },
        { stage: 0, lane: 0, picture: true },
        { stage: 0, lane: 1, picture: true },
        { stage: 0, lane: 1, picture: true },
      ],
    );
    const layout = layoutGrid(snapshot, options(L1));
    expect(
      layout.cards.map((card) => [card.rect.y, card.rect.height, card.picture?.kind ?? null]),
    ).toStrictEqual([
      [96, 155, 'frame'],
      [259, 48, null],
      [315, 155, 'frame'],
      // 8 + 155 + 8 + 48 + 8 + 155 + 8 = 390, so Backstage starts at 88 + 390 + 24 = 502.
      [510, 48, 'thumb'],
      [566, 48, 'thumb'],
    ]);
    expect(layout.cards.map((card) => card.picture?.rect)).toStrictEqual([
      { x: 192, y: 96, width: 184, height: 107 },
      undefined,
      { x: 192, y: 315, width: 184, height: 107 },
      { x: 200, y: 518, width: 32, height: 32 },
      { x: 200, y: 574, width: 32, height: 32 },
    ]);
    expect(layout.lanes.map((lane) => lane.row.height)).toStrictEqual([390, 120]);
  });
});

// --- The four lines ----------------------------------------------------------------------------

describe('the lines', () => {
  /** The lines of a journey with lanes of these kinds and nothing else, at level 1. */
  function linesFor(kinds: readonly LaneKind[]) {
    return layoutGrid(journey(0, kinds), options(L1)).lines.map((l) => [l.kind, l.y]);
  }
  /** At level 1 with no stages, lane k's row starts at 88 + 88k, so gutter k's centre is 76 + 88k. */
  const gy = (k: number): number => 76 + 88 * k;

  it('draws all four in a blueprint’s usual order', () => {
    expect(
      linesFor(['person', 'frontstage', 'backstage', 'support', 'data', 'agent']),
    ).toStrictEqual([
      ['interaction', gy(1)],
      ['visibility', gy(2)],
      ['internal', gy(3)],
      ['automation', gy(5)],
    ]);
  });

  it('labels each line and runs it from the left edge across the whole width', () => {
    const layout = layoutGrid(
      journey(2, ['person', 'frontstage', 'backstage', 'agent']),
      options(L1),
    );
    expect(layout.lines).toStrictEqual([
      line('interaction', gy(1), 632),
      line('visibility', gy(2), 632),
      line('internal', gy(3), 632),
      line('automation', gy(3), 632),
    ]);
  });

  it('draws none without lanes on both sides', () => {
    expect(linesFor([])).toStrictEqual([]);
    expect(linesFor(['person'])).toStrictEqual([]);
    expect(linesFor(['frontstage'])).toStrictEqual([]);
    expect(linesFor(['agent'])).toStrictEqual([]);
    expect(linesFor(['person', 'person'])).toStrictEqual([]);
    expect(linesFor(['agent', 'agent'])).toStrictEqual([]);
    // After the last lane, or before the first.
    expect(linesFor(['support', 'person'])).toStrictEqual([]);
    expect(linesFor(['data', 'frontstage'])).toStrictEqual([]);
    expect(linesFor(['support', 'backstage'])).toStrictEqual([]);
    expect(linesFor(['agent', 'support'])).toStrictEqual([]);
    expect(linesFor(['support', 'data'])).toStrictEqual([]);
  });

  it('draws only the lines whose lanes exist', () => {
    expect(linesFor(['frontstage', 'backstage'])).toStrictEqual([['visibility', gy(1)]]);
    expect(linesFor(['person', 'backstage', 'support'])).toStrictEqual([
      ['interaction', gy(1)],
      ['internal', gy(2)],
    ]);
    expect(linesFor(['person', 'support', 'data'])).toStrictEqual([['interaction', gy(1)]]);
    expect(linesFor(['support', 'agent'])).toStrictEqual([['automation', gy(1)]]);
  });

  it('lists two lines in one gutter in the order interaction, visibility, internal, automation', () => {
    expect(linesFor(['person', 'agent'])).toStrictEqual([
      ['interaction', gy(1)],
      ['automation', gy(1)],
    ]);
    expect(linesFor(['frontstage', 'agent'])).toStrictEqual([
      ['visibility', gy(1)],
      ['automation', gy(1)],
    ]);
    expect(linesFor(['backstage', 'agent', 'support'])).toStrictEqual([
      ['internal', gy(1)],
      ['automation', gy(1)],
    ]);
  });

  it('follows the last lane of a kind, or the first agent lane, wherever they are', () => {
    // Lanes out of the usual order.
    expect(linesFor(['frontstage', 'person', 'backstage'])).toStrictEqual([
      ['visibility', gy(1)],
      ['interaction', gy(2)],
    ]);
    expect(linesFor(['agent', 'person', 'frontstage'])).toStrictEqual([['interaction', gy(2)]]);
    expect(linesFor(['backstage', 'frontstage', 'person', 'agent'])).toStrictEqual([
      ['internal', gy(1)],
      ['visibility', gy(2)],
      ['interaction', gy(3)],
      ['automation', gy(3)],
    ]);
    // Repeated kinds: after the last person and frontstage lane, before the first agent lane.
    expect(linesFor(['person', 'frontstage', 'person', 'backstage'])).toStrictEqual([
      ['visibility', gy(2)],
      ['interaction', gy(3)],
    ]);
    expect(linesFor(['person', 'agent', 'backstage', 'agent'])).toStrictEqual([
      ['interaction', gy(1)],
      ['automation', gy(1)],
      ['internal', gy(3)],
    ]);
    expect(linesFor(['agent', 'backstage', 'agent', 'frontstage'])).toStrictEqual([
      ['internal', gy(2)],
    ]);
  });

  it('matches the rule for every order of up to four lanes of the six kinds', () => {
    const KINDS: readonly LaneKind[] = [
      'person',
      'frontstage',
      'backstage',
      'support',
      'data',
      'agent',
    ];
    const orders: LaneKind[][] = [[]];
    for (let length = 1; length <= 4; length += 1) {
      for (const order of orders.filter((o) => o.length === length - 1)) {
        for (const kind of KINDS) {
          orders.push([...order, kind]);
        }
      }
    }
    expect(orders).toHaveLength(1 + 6 + 36 + 216 + 1296);
    for (const kinds of orders) {
      // The rule as the contract states it, gutter by gutter from the top.
      const expected: [string, number][] = [];
      for (let k = 1; k < kinds.length; k += 1) {
        const above = kinds.slice(0, k);
        const below = kinds.slice(k);
        if (above.at(-1) === 'person' && !below.includes('person')) {
          expected.push(['interaction', gy(k)]);
        }
        if (above.at(-1) === 'frontstage' && !below.includes('frontstage')) {
          expected.push(['visibility', gy(k)]);
        }
        if (above.at(-1) === 'backstage' && !below.includes('backstage')) {
          expected.push(['internal', gy(k)]);
        }
        if (!above.includes('agent') && below[0] === 'agent') {
          expected.push(['automation', gy(k)]);
        }
      }
      expect([kinds, linesFor(kinds)]).toStrictEqual([kinds, expected]);
    }
  });

  it('puts the line of interaction below the feeling row and the touchpoint row when there is no frontstage', () => {
    // Person 88–152, feeling row 176–296, touchpoint row 320–352, Backstage 376–440.
    const layout = layoutGrid(
      journey(
        1,
        ['person', 'backstage'],
        [
          { stage: 0, lane: 0, feeling: true, touchpoints: [0] },
          { stage: 0, lane: 1 },
        ],
        1,
      ),
      options(L1),
    );
    expect(layout.feelingRow?.rect).toStrictEqual({ x: 0, y: 176, width: 384, height: 120 });
    expect(layout.touchpointRow?.rect).toStrictEqual({ x: 0, y: 320, width: 384, height: 32 });
    expect(layout.lanes.map((lane) => [lane.row.y, lane.row.height])).toStrictEqual([
      [88, 64],
      [376, 64],
    ]);
    expect(layout.lines).toStrictEqual([line('interaction', 364, 408)]);
    expect(layout.bounds).toStrictEqual({ x: 0, y: 0, width: 408, height: 464 });
  });
});

// --- The feeling row ---------------------------------------------------------------------------

describe('the feeling row', () => {
  it('is absent when no step in a person lane has a feeling, even when a staff step has one', () => {
    expect(layoutGrid(smallJourneySnapshot, options(L1))).not.toHaveProperty('feelingRow');
    const staffOnly = journey(
      1,
      ['person', 'frontstage'],
      [
        { stage: 0, lane: 0 },
        { stage: 0, lane: 1, feeling: true },
      ],
    );
    expect(layoutGrid(staffOnly, options(L1))).not.toHaveProperty('feelingRow');
  });

  it('belongs to the last person lane and shows the feelings of every person lane, in reading order', () => {
    // Lanes: Person 0, Frontstage 1, Person 2. Feelings: element 0 (stage 1, lane 0), element 1
    // (stage 0, lane 2), element 2 (stage 0, lane 0, slot 0), element 3 (stage 0, lane 0, slot 1).
    const snapshot = journey(
      2,
      ['person', 'frontstage', 'person'],
      [
        { stage: 1, lane: 0, feeling: true },
        { stage: 0, lane: 2, feeling: true },
        { stage: 0, lane: 0, feeling: true },
        { stage: 0, lane: 0, feeling: true },
        { stage: 0, lane: 1, feeling: true },
      ],
    );
    const layout = layoutGrid(snapshot, options(L1));
    // Person 0 is 8 + 48 + 8 + 48 + 8 = 120 tall (88–208); Frontstage 232–296; Person 2 320–384;
    // the feeling row after it, 408–528; the last gutter to 552.
    expect(layout.feelingRow).toStrictEqual({
      rect: { x: 0, y: 408, width: 608, height: 120 },
      laneId: laneId(2),
      points: [
        { elementId: elementId(2), x: 284 },
        { elementId: elementId(3), x: 284 },
        { elementId: elementId(1), x: 284 },
        { elementId: elementId(0), x: 508 },
      ],
    });
    expect(layout.bounds.height).toBe(552);
    // The line of visibility sits between Frontstage and Person 2; interaction would follow the
    // last lane, so it isn't drawn.
    expect(layout.lines).toStrictEqual([line('visibility', 308, 632)]);
  });

  it('places the touchpoint row after the frontstage lane even when that comes before the person lane', () => {
    // Frontstage 88–152, touchpoint row 176–208, Person 232–296, feeling row 320–440.
    const snapshot = journey(
      1,
      ['frontstage', 'person'],
      [
        { stage: 0, lane: 0, touchpoints: [0] },
        { stage: 0, lane: 1, feeling: true },
      ],
      1,
    );
    const layout = layoutGrid(snapshot, options(L1));
    expect(layout.touchpointRow?.rect).toStrictEqual({ x: 0, y: 176, width: 384, height: 32 });
    expect(layout.feelingRow?.rect).toStrictEqual({ x: 0, y: 320, width: 384, height: 120 });
    expect(layout.horizontalGutters.map((gutter) => gutter.start)).toStrictEqual([64, 208, 440]);
    expect(layout.lines).toStrictEqual([line('visibility', 220, 408)]);
    expect(layout.stages[0]?.column).toStrictEqual({ x: 184, y: 88, width: 200, height: 352 });
  });

  it('leaves out the feelings of steps in stages that aren’t shown', () => {
    const layout = layoutGrid(visualJourneySnapshot, options(L2, { stageIds: [S.arrive] }));
    expect(layout.feelingRow?.points).toStrictEqual([{ elementId: E.arriveOnWard, x: 432 }]);
  });
});

// --- The touchpoint row ------------------------------------------------------------------------

describe('the touchpoint row', () => {
  it('is absent when no step places a touchpoint, even with touchpoints in the registry', () => {
    const snapshot = journey(1, ['person', 'frontstage'], [{ stage: 0, lane: 1 }], 2);
    expect(layoutGrid(snapshot, options(L1))).not.toHaveProperty('touchpointRow');
    expect(layoutGrid(smallJourneySnapshot, options(L1))).not.toHaveProperty('touchpointRow');
  });

  it('goes on top when there is neither a frontstage lane nor a person lane', () => {
    // The touchpoint row 88–120, Backstage 144–208, Agents 232–296, the last gutter to 320.
    const snapshot = journey(
      2,
      ['backstage', 'agent'],
      [
        { stage: 1, lane: 0, touchpoints: [1, 0] },
        { stage: 1, lane: 1 },
      ],
      2,
    );
    const layout = layoutGrid(snapshot, options(L1));
    expect(layout.touchpointRow).toStrictEqual({
      rect: { x: 0, y: 88, width: 608, height: 32 },
      cells: [
        { stageId: stageId(0), rect: { x: 184, y: 88, width: 200, height: 32 }, touchpointIds: [] },
        {
          stageId: stageId(1),
          rect: { x: 408, y: 88, width: 200, height: 32 },
          touchpointIds: [touchpointId(0), touchpointId(1)],
        },
      ],
    });
    expect(layout.lanes.map((lane) => lane.row.y)).toStrictEqual([144, 232]);
    expect(layout.horizontalGutters.map((gutter) => gutter.start)).toStrictEqual([120, 208, 296]);
    expect(layout.stages[0]?.column).toStrictEqual({ x: 184, y: 88, width: 200, height: 208 });
    expect(layout.lines).toStrictEqual([line('internal', 220, 632), line('automation', 220, 632)]);
  });

  it('lists each touchpoint once per stage, from every lane, in registry order', () => {
    const snapshot = journey(
      1,
      ['person', 'frontstage', 'backstage'],
      [
        { stage: 0, lane: 0, touchpoints: [2, 0] },
        { stage: 0, lane: 1, touchpoints: [0] },
        { stage: 0, lane: 1, touchpoints: [1, 2] },
        { stage: 0, lane: 2, touchpoints: [3] },
      ],
      4,
    );
    const layout = layoutGrid(snapshot, options(L1));
    expect(layout.touchpointRow?.cells).toStrictEqual([
      {
        stageId: stageId(0),
        // Person 88–152, Frontstage 176–296 (two cards), the touchpoint row 320–352.
        rect: { x: 184, y: 320, width: 200, height: 32 },
        touchpointIds: [0, 1, 2, 3].map(touchpointId),
      },
    ]);
  });
});

// --- The status filter -------------------------------------------------------------------------

describe('the status filter', () => {
  const full = layoutGrid(visualJourneySnapshot, options(L1));

  it('changes nothing when it hides no status a step has', () => {
    expect(layoutGrid(visualJourneySnapshot, options(L1, { hide: [] }))).toStrictEqual(full);
    expect(layoutGrid(visualJourneySnapshot, options(L1, { hide: ['retired'] }))).toStrictEqual(
      full,
    );
  });

  it('leaves out the hidden steps, their feelings, their touchpoints and their links', () => {
    // "Leave the ward" is planned: gone are its card, its feeling and Go home's touchpoints.
    const layout = layoutGrid(visualJourneySnapshot, options(L1, { hide: ['planned'] }));
    expect(cardOf(layout, E.leaveWard)).toBeUndefined();
    expect(layout.cards).toHaveLength(5);
    expect(layout.feelingRow?.points).toStrictEqual([{ elementId: E.arriveOnWard, x: 284 }]);
    expect(layout.touchpointRow?.cells.map((cell) => cell.touchpointIds)).toStrictEqual([
      [T.wardPhone],
      [T.record],
      [],
    ]);
    // "Arrive on the ward" still has its frame, so the rows are where they were.
    expect(layout.bounds).toStrictEqual(full.bounds);
    const links = Object.values(visualJourneySnapshot.links);
    expect(routeConnectors(layout, links).map((c) => c.linkId)).toStrictEqual([
      K.checkToAssess,
      K.letterToAssess,
    ]);
    expect(routeConnectors(full, links).map((c) => c.linkId)).toStrictEqual([
      K.checkToAssess,
      K.transportToLeave,
      K.letterToAssess,
    ]);
  });

  it('counts a step without a status as live', () => {
    // Live: "Arrive on the ward" and "Draft the discharge letter", which have no status.
    const layout = layoutGrid(visualJourneySnapshot, options(L1, { hide: ['live'] }));
    expect(layout.cards.map((card) => card.elementId)).toStrictEqual([
      E.admissionCheck,
      E.assessFrailty,
      E.bookTransport,
      E.leaveWard,
    ]);
    expect(layout.feelingRow?.points).toStrictEqual([{ elementId: E.leaveWard, x: 732 }]);
  });

  it('shrinks a row whose pictured steps are hidden, and drops a row with nothing left to show', () => {
    // "Today" hides proposed, planned and retired: "Leave the ward" and "Ready to go home?".
    const today = layoutGrid(
      visualJourneySnapshot,
      options(L1, { hide: ['proposed', 'planned', 'retired'] }),
    );
    expect(today.cards.map((card) => [card.elementId, card.slot, card.rect.y])).toStrictEqual([
      [E.arriveOnWard, 0, 96],
      [E.admissionCheck, 0, 435],
      // Slot 1 in the journey; the first card of its cell on screen.
      [E.bookTransport, 1, 435],
      [E.draftLetter, 0, 579],
    ]);
    // Ward staff is one card tall now: 427–491, the touchpoint row 515–547, Agents 571–635.
    expect(today.touchpointRow?.rect).toStrictEqual({ x: 0, y: 515, width: 832, height: 32 });
    expect(today.bounds.height).toBe(659);

    const noFeelings = layoutGrid(
      visualJourneySnapshot,
      options(L1, { hide: ['live', 'planned'] }),
    );
    expect(noFeelings).not.toHaveProperty('feelingRow');
    const noTouchpoints = layoutGrid(
      visualJourneySnapshot,
      options(L1, { hide: ['live', 'planned', 'atRisk'] }),
    );
    expect(noTouchpoints).not.toHaveProperty('touchpointRow');
    // Patient lost both its frames: back to one card, 64 tall.
    expect(noTouchpoints.lanes[0]?.row.height).toBe(64);
  });
});

// --- Integer edges -----------------------------------------------------------------------------

describe('the new boxes at every grid level', () => {
  /** Every number in a value. */
  function numbersIn(value: unknown): number[] {
    if (typeof value === 'number') {
      return [value];
    }
    if (value !== null && typeof value === 'object') {
      return Object.values(value).flatMap(numbersIn);
    }
    return [];
  }

  it('are whole pixels, and inside the bounds', () => {
    for (const metrics of [L1, L2, L3]) {
      const layout = layoutGrid(visualJourneySnapshot, options(metrics));
      expect(numbersIn(layout).every(Number.isInteger)).toBe(true);
      const rects: Rect[] = [
        ...layout.cards.flatMap((card) => (card.picture === undefined ? [] : [card.picture.rect])),
        ...(layout.feelingRow === undefined ? [] : [layout.feelingRow.rect]),
        ...(layout.touchpointRow?.cells.map((cell) => cell.rect) ?? []),
      ];
      expect(rects.length).toBeGreaterThan(0);
      for (const rect of rects) {
        expect(rect.x + rect.width).toBeLessThanOrEqual(layout.bounds.width);
        expect(rect.y + rect.height).toBeLessThanOrEqual(layout.bounds.height);
      }
    }
  });
});

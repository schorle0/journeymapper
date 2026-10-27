import { layoutGrid, LEVEL_METRICS } from '@journeymapper/model';
import type {
  Command,
  Feeling,
  GridLayout,
  JourneySnapshot,
  Point,
  Touchpoint,
} from '@journeymapper/model';
import {
  emptyJourneySnapshot,
  fixedFreshness,
  fixtureId,
  mustApplyAll,
} from '@journeymapper/model/testing';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { SEED_NOW, bareSeedWorkspace, seedWorkspace } from '../../test/seed-state';
import {
  CHIP_GAP,
  chipFontSize,
  chipWidth,
  COMPACT_CHIP_WIDTH,
  FACE_WORD_GAP,
  faceName,
  faceSize,
  faceWordWidth,
  feelingBaseline,
  feelingCaption,
  feelingCurve,
  feelingFaces,
  feelingSentence,
  findingsByElement,
  findingsText,
  gridBands,
  gridDividers,
  isDashedStatus,
  laneKindText,
  LINE_SPREAD,
  LINE_STYLES,
  lineMarks,
  NO_FINDINGS,
  scoreStep,
  statusWord,
  textWidth,
  touchpointCells,
  WORD_LIFT,
  wordSize,
} from './visual';
import { dressed, HOME, PHONE_LINE, PLAN, RECORD, STEPS, stepTitled } from './visual-fixture';

// The pure parts of the redesigned grid (VISUAL-CONTRACT 5.2), shared by the grid and the export.

const FRAILTY = seedId('journey.frailty');
const plain = bareSeedWorkspace();
const workspace = dressed(plain, FRAILTY);
const journey = workspace.journeys[FRAILTY];
if (journey === undefined) throw new Error('Expected the frailty journey.');
const { draft } = journey;
const plainDraft = plain.journeys[FRAILTY]?.draft as JourneySnapshot;
const step = (title: string) => stepTitled(workspace, FRAILTY, title);

function layoutAt(level: 1 | 2 | 3, snapshot: JourneySnapshot = draft): GridLayout {
  return layoutGrid(snapshot, { metrics: LEVEL_METRICS[level] });
}

describe('statusWord and isDashedStatus', () => {
  it('says nothing for a live step, with or without the field', () => {
    expect(statusWord({})).toBeNull();
    expect(statusWord({ status: 'live' })).toBeNull();
  });

  it('writes each other status, and a plan’s date when it has one', () => {
    expect(statusWord({ status: 'proposed' })).toStrictEqual({
      status: 'proposed',
      text: 'Proposed',
      fix: false,
    });
    expect(statusWord({ status: 'planned', plannedFor: 'Q1 2027' })?.text).toBe(
      'Planned · Q1 2027',
    );
    expect(statusWord({ status: 'planned' })?.text).toBe('Planned');
    expect(statusWord({ status: 'built' })?.text).toBe('Built');
    expect(statusWord({ status: 'retired' })?.text).toBe('Retired');
  });

  it('makes only at risk red', () => {
    expect(statusWord({ status: 'atRisk' })).toStrictEqual({
      status: 'atRisk',
      text: 'At risk',
      fix: true,
    });
    for (const status of ['proposed', 'planned', 'built', 'retired'] as const) {
      expect(statusWord({ status })?.fix).toBe(false);
    }
  });

  it('dashes the outline of an idea or a plan alone', () => {
    expect(isDashedStatus('proposed')).toBe(true);
    expect(isDashedStatus('planned')).toBe(true);
    for (const status of ['live', 'built', 'atRisk', 'retired'] as const) {
      expect(isDashedStatus(status)).toBe(false);
    }
  });
});

describe('laneKindText', () => {
  it('is the kind’s word when the name says something else', () => {
    expect(laneKindText({ name: 'AI agents', kind: 'agent' })).toBe('Agent');
    expect(laneKindText({ name: 'Frontstage team', kind: 'frontstage' })).toBe('Frontstage');
    expect(laneKindText({ name: 'Frontstage', kind: 'backstage' })).toBe('Backstage');
  });

  it('is none when the name is the kind’s word, ignoring case and the spaces around it', () => {
    expect(laneKindText({ name: 'Person', kind: 'person' })).toBeNull();
    expect(laneKindText({ name: 'frontstage', kind: 'frontstage' })).toBeNull();
    expect(laneKindText({ name: '  DATA ', kind: 'data' })).toBeNull();
  });
});

describe('findingsByElement and findingsText', () => {
  it('counts the audit’s findings about each step, and leaves out the steps without', () => {
    const counts = findingsByElement(plainDraft, journey.records, SEED_NOW);
    const titled = (title: string) => stepTitled(plain, FRAILTY, title).id;
    expect(counts.get(titled('Hand over to home care'))).toBe(1);
    expect(counts.get(titled('Decide if they are ready to go home'))).toBe(2);
    expect(counts.get(titled('Book transport to the clinic'))).toBe(1);
    expect(counts.has(titled('Decide how urgent it is'))).toBe(false);
    expect([...counts.values()].every((count) => count > 0)).toBe(true);
  });

  it('has a shared empty default', () => {
    expect(NO_FINDINGS.size).toBe(0);
    expect(Object.isFrozen(NO_FINDINGS)).toBe(true);
  });

  it('says one finding in the singular', () => {
    expect(findingsText(1)).toBe('1 finding');
    expect(findingsText(2)).toBe('2 findings');
    expect(findingsText(12)).toBe('12 findings');
  });
});

describe('gridBands', () => {
  it('is every lane’s row alone without feelings or touchpoints', () => {
    const layout = layoutAt(1, plainDraft);
    expect(gridBands(layout).map((band) => band.kind)).toStrictEqual(
      layout.lanes.map(() => 'lane'),
    );
  });

  it('puts the feeling row and the touchpoint row among the lanes, top to bottom', () => {
    const layout = layoutAt(1);
    const bands = gridBands(layout);
    expect(bands).toHaveLength(layout.lanes.length + 2);
    const ys = bands.map((band) => band.y);
    expect(ys).toStrictEqual(ys.toSorted((a, b) => a - b));
    const feeling = bands.find((band) => band.kind === 'feeling');
    const touchpoints = bands.find((band) => band.kind === 'touchpoints');
    expect(feeling).toStrictEqual({
      kind: 'feeling',
      y: layout.feelingRow?.rect.y,
      height: LEVEL_METRICS[1].feelingRowHeight,
    });
    expect(touchpoints).toStrictEqual({
      kind: 'touchpoints',
      y: layout.touchpointRow?.rect.y,
      height: LEVEL_METRICS[1].touchpointRowHeight,
    });
    // The feeling row comes right after the person lane, the touchpoint row after frontstage.
    const kinds = bands.map((band) =>
      band.kind === 'lane' ? draft.lanes[band.laneId ?? '']?.kind : band.kind,
    );
    expect(kinds[kinds.indexOf('feeling') - 1]).toBe('person');
    expect(kinds[kinds.indexOf('touchpoints') - 1]).toBe('frontstage');
  });
});

describe('gridDividers and lineMarks', () => {
  it.each([1, 2, 3] as const)(
    'puts a divider or a line in every gap between bands at level %i, never both',
    (level) => {
      const layout = layoutAt(level);
      const dividers = gridDividers(layout);
      const lines = layout.lines.map((line) => line.y);
      const bands = gridBands(layout);
      const { gutter, stageHeaderHeight } = layout.metrics;
      // The gap under the headers and each gap between two bands, by its middle.
      const gaps = [stageHeaderHeight + gutter / 2, ...bands.slice(1).map((b) => b.y - gutter / 2)];
      for (const middle of gaps) {
        const ruled = lines.some((y) => Math.abs(y - middle) <= gutter / 2);
        const divided = dividers.includes(middle);
        expect(ruled !== divided).toBe(true);
      }
      expect(dividers).toHaveLength(gaps.length - new Set(lines).size);
      expect(dividers).toStrictEqual(dividers.toSorted((a, b) => a - b));
    },
  );

  it('draws the dividers alone where the layout has no lines', () => {
    const layout = { ...layoutAt(1, plainDraft), lines: [] };
    expect(gridDividers(layout)).toHaveLength(layout.lanes.length);
  });

  it('spreads lines that share a gutter 3 px apart about its centre', () => {
    const layout = layoutAt(1, plainDraft);
    const [first] = layout.lines;
    if (first === undefined) throw new Error('Expected the frailty journey to have lines.');
    const shared: GridLayout = {
      ...layout,
      lines: [first, { ...first, kind: 'automation', label: 'Line of automation' }],
    };
    const marks = lineMarks(shared);
    expect(LINE_SPREAD).toBe(3);
    expect(marks.map((mark) => mark.y)).toStrictEqual([first.y - 1.5, first.y + 1.5]);
    expect(marks.map((mark) => [mark.gutterY, mark.index, mark.count])).toStrictEqual([
      [first.y, 0, 2],
      [first.y, 1, 2],
    ]);
  });

  it('draws a line alone in its gutter on the gutter’s centre, with its kind and label', () => {
    const layout = layoutAt(1);
    expect(lineMarks(layout)).toStrictEqual(
      layout.lines.map((line) => ({
        kind: line.kind,
        label: line.label,
        y: line.y,
        gutterY: line.y,
        index: 0,
        count: 1,
      })),
    );
  });

  it('draws the line of visibility solid and strong, the rest grey, dashed or dotted', () => {
    expect(LINE_STYLES).toStrictEqual({
      interaction: { style: 'dashed', strong: false },
      visibility: { style: 'solid', strong: true },
      internal: { style: 'dotted', strong: false },
      automation: { style: 'dashed', strong: false },
    });
  });
});

describe('the feeling row’s sizes', () => {
  it('draws 24 px faces and 12 px words at level 1, 32 px and 14 px at levels 2 and 3', () => {
    expect(faceSize(LEVEL_METRICS[1])).toBe(24);
    expect(wordSize(LEVEL_METRICS[1])).toBe(12);
    for (const level of [2, 3] as const) {
      expect(faceSize(LEVEL_METRICS[level])).toBe(32);
      expect(wordSize(LEVEL_METRICS[level])).toBe(14);
    }
  });

  it('makes the row 120 px tall at level 1 and 176 at levels 2 and 3, with 24 and 36 px a point (B107)', () => {
    expect(LEVEL_METRICS[1].feelingRowHeight).toBe(120);
    expect(scoreStep(LEVEL_METRICS[1])).toBe(24);
    for (const level of [2, 3] as const) {
      expect(LEVEL_METRICS[level].feelingRowHeight).toBe(176);
      expect(scoreStep(LEVEL_METRICS[level])).toBe(36);
    }
  });

  it.each([1, 2, 3] as const)(
    'spreads the scores over the row’s whole height at level %i: +2 at the top, -2 at the bottom',
    (level) => {
      const metrics = LEVEL_METRICS[level];
      const height = metrics.feelingRowHeight;
      const half = faceSize(metrics) / 2;
      const unit = scoreStep(metrics);
      // Each face's top and bottom, from the row's top, for -2 to +2.
      const faces = [-2, -1, 0, 1, 2].map((score) => {
        const y = height / 2 - score * unit;
        return { score, top: y - half, bottom: y + half };
      });
      const highest = faces[4];
      const lowest = faces[0];
      if (highest === undefined || lowest === undefined) throw new Error('Expected five faces.');
      // +2 in the top band: its top on the row's top, or within 2 px below it.
      expect(highest.top).toBeGreaterThanOrEqual(0);
      expect(highest.top).toBeLessThanOrEqual(2);
      // -2 in the bottom band: its bottom on the row's bottom, or within 2 px above it.
      expect(lowest.bottom).toBeLessThanOrEqual(height);
      expect(lowest.bottom).toBeGreaterThanOrEqual(height - 2);
      // From Scared to Relieved, the centres swing over at least 80% of the row.
      expect(5 * (lowest.top - highest.top)).toBeGreaterThanOrEqual(4 * height);
      // Each point of score moves the face by the same whole number of pixels.
      expect(Number.isInteger(unit)).toBe(true);
      faces.slice(1).forEach((face, index) => {
        expect((faces[index]?.top ?? 0) - face.top).toBe(unit);
      });
    },
  );

  it('keeps every face and its swing inside a row of any height, and never steps below nothing', () => {
    for (let height = 0; height <= 400; height += 1) {
      const size = faceSize({ feelingRowHeight: height });
      const unit = scoreStep({ feelingRowHeight: height });
      expect(size).toBeGreaterThanOrEqual(0);
      expect(size).toBeLessThanOrEqual(Math.min(32, height / 5));
      expect(unit).toBeGreaterThanOrEqual(0);
      expect(2 * unit + size / 2).toBeLessThanOrEqual(height / 2);
    }
    expect(scoreStep({ feelingRowHeight: 0 })).toBe(0);
  });

  it('guesses a text’s width at 0.6 em a character, counting characters, not code units', () => {
    expect(textWidth('Content', 10)).toBe(42);
    expect(textWidth('', 12)).toBe(0);
    expect(textWidth('😊😊', 10)).toBe(12);
  });
});

describe('feelingFaces', () => {
  it('is none without a feeling row', () => {
    expect(feelingFaces(layoutAt(1, plainDraft), plainDraft)).toStrictEqual([]);
    expect(feelingBaseline(layoutAt(1, plainDraft))).toBeNull();
  });

  it.each([1, 2, 3] as const)(
    'puts a face on each card’s centre, in reading order, high or low by score, at level %i',
    (level) => {
      const layout = layoutAt(level);
      const row = layout.feelingRow;
      if (row === undefined) throw new Error('Expected a feeling row.');
      const faces = feelingFaces(layout, draft);
      const middle = row.rect.y + row.rect.height / 2;
      expect(feelingBaseline(layout)).toBe(middle);
      expect(faces.map((face) => face.title)).toStrictEqual([
        STEPS.routines,
        STEPS.ask,
        STEPS.matters,
        STEPS.harder,
      ]);
      const unit = scoreStep(layout.metrics);
      for (const face of faces) {
        const card = layout.cards.find((box) => box.elementId === face.elementId);
        if (card === undefined) throw new Error('Expected the face’s card.');
        expect(face.x).toBe(card.rect.x + card.rect.width / 2);
        expect(face.y).toBe(middle - face.feeling.score * unit);
      }
      expect(faces.map((face) => [face.filled, face.low])).toStrictEqual([
        [true, false],
        [true, true],
        [false, false],
        [true, true],
      ]);
    },
  );

  it('spreads the faces of steps in one cell across the column, the first at the left', () => {
    const layout = layoutAt(1);
    const [first] = feelingFaces(layout, draft);
    if (first === undefined) throw new Error('Expected a face.');
    const row = layout.feelingRow;
    if (row === undefined) throw new Error('Expected a feeling row.');
    const shared: GridLayout = {
      ...layout,
      feelingRow: {
        ...row,
        points: [
          { elementId: step(STEPS.routines).id, x: 500 },
          { elementId: step(STEPS.ask).id, x: 500 },
          { elementId: step(STEPS.matters).id, x: 500 },
        ],
      },
    };
    const spread = Math.min(layout.metrics.columnWidth / 2, 160);
    expect(feelingFaces(shared, draft).map((face) => face.x)).toStrictEqual([
      500 - spread / 2,
      500,
      500 + spread / 2,
    ]);
  });

  it('puts the word on the face’s left when it would run past the grid’s right edge', () => {
    const layout = layoutAt(1);
    const row = layout.feelingRow;
    if (row === undefined) throw new Error('Expected a feeling row.');
    const edge = layout.bounds.width;
    const near: GridLayout = {
      ...layout,
      feelingRow: {
        ...row,
        points: [
          { elementId: step(STEPS.routines).id, x: 300 },
          { elementId: step(STEPS.ask).id, x: edge - 20 },
        ],
      },
    };
    expect(feelingFaces(near, draft).map((face) => face.wordSide)).toStrictEqual(['right', 'left']);
  });

  it('leaves out a point whose step is gone or has no feeling', () => {
    const layout = layoutAt(1);
    const row = layout.feelingRow;
    if (row === undefined) throw new Error('Expected a feeling row.');
    const stray: GridLayout = {
      ...layout,
      feelingRow: {
        ...row,
        points: [
          { elementId: 'gone', x: 100 },
          { elementId: step(STEPS.checkIn).id, x: 200 },
          { elementId: step(STEPS.ask).id, x: 300 },
        ],
      },
    };
    expect(feelingFaces(stray, draft).map((face) => face.title)).toStrictEqual([STEPS.ask]);
  });
});

describe('feelingCurve', () => {
  it('is nothing for no point and a move for one', () => {
    expect(feelingCurve([])).toBe('');
    expect(feelingCurve([{ x: 10.123, y: 20 }])).toBe('M10.12 20');
  });

  it('joins the points with cubics that leave and arrive level, halfway across', () => {
    expect(
      feelingCurve([
        { x: 0, y: 40 },
        { x: 100, y: 20 },
        { x: 160, y: 60 },
      ]),
    ).toBe('M0 40 C50 40 50 20 100 20 C130 20 130 60 160 60');
  });

  it('runs level across each point’s reach, and joins the reaches halfway across (B107)', () => {
    // A face whose word is on its right, then one whose word is on its left.
    expect(
      feelingCurve([
        { x: 0, y: 40, reach: { left: -12, right: 60 } },
        { x: 200, y: 20, reach: { left: 140, right: 212 } },
      ]),
    ).toBe('M0 40 L60 40 C100 40 100 20 140 20 L200 20');
    // Three faces with their words on the right: in at the left edge, out at the word's end.
    expect(
      feelingCurve([
        { x: 0, y: 40, reach: { left: -12, right: 60 } },
        { x: 200, y: 20, reach: { left: 188, right: 250 } },
        { x: 400, y: 60, reach: { left: 388, right: 450 } },
      ]),
    ).toBe('M0 40 L60 40 C124 40 124 20 188 20 L250 20 C319 20 319 60 388 60 L400 60');
  });

  it('runs from centre to centre where two reaches meet or overlap, and between them elsewhere', () => {
    expect(
      feelingCurve([
        { x: 0, y: 40, reach: { left: -12, right: 100 } },
        { x: 100, y: 20, reach: { left: 88, right: 150 } },
      ]),
    ).toBe('M0 40 C50 40 50 20 100 20');
    expect(
      feelingCurve([
        { x: 0, y: 40, reach: { left: -12, right: 88 } },
        { x: 100, y: 20, reach: { left: 88, right: 150 } },
        { x: 300, y: 60, reach: { left: 288, right: 350 } },
      ]),
    ).toBe('M0 40 C50 40 50 20 100 20 L150 20 C219 20 219 60 288 60 L300 60');
  });
});

// --- B107: the row's whole height, a curve that can't overshoot, and words clear of it ----------

/** One person step with a feeling, for a journey made to order. */
interface Felt {
  stage: number;
  title: string;
  feeling: Feeling;
}

/**
 * A journey with `stages` stages, the demo's five lanes (Parent the person lane) and the given
 * person steps, in order (each after the ones before it in its cell). Built with the real commands.
 */
function feltJourney(stages: readonly string[], felt: readonly Felt[]): JourneySnapshot {
  const lanes = [
    ['Parent', 'person'],
    ['Helpline and clinic', 'frontstage'],
    ['Behind the scenes', 'backstage'],
    ['Records', 'data'],
    ['AI agents', 'agent'],
  ] as const;
  const commands: Command[] = [
    ...stages.map((name, order): Command => ({
      type: 'addStage',
      stage: { id: fixtureId(5000 + order), name, intendedOutcome: '', order },
    })),
    ...lanes.map(([name, kind], order): Command => ({
      type: 'addLane',
      lane: { id: fixtureId(5100 + order), kind, name, order },
    })),
  ];
  const filled = new Map<number, number>();
  felt.forEach(({ stage, title, feeling }, n) => {
    const slot = filled.get(stage) ?? 0;
    filled.set(stage, slot + 1);
    commands.push({
      type: 'addElement',
      element: {
        id: fixtureId(5200 + n),
        stageId: fixtureId(5000 + stage),
        laneId: fixtureId(5100),
        slot,
        type: 'action',
        title,
        freshness: fixedFreshness,
        feeling,
      },
    });
  });
  return mustApplyAll(emptyJourneySnapshot, commands);
}

/** The LinkedIn demo's example (demo/linkedin/STORY.md and build-example.mjs): its feelings. */
const DEMO = feltJourney(
  ['Worry at home', 'Call the helpline', 'Assessment', 'Seen at night', 'Home again'],
  [
    {
      stage: 0,
      title: 'Notice the baby is hot and crying',
      feeling: { score: -2, word: 'Scared', basis: 'qualitative' },
    },
    {
      stage: 0,
      title: 'Find the night helpline number',
      feeling: { score: -1, word: 'Unsure', basis: 'qualitative' },
    },
    {
      stage: 1,
      title: 'Call the helpline',
      feeling: { score: -1, word: 'Anxious', basis: 'qualitative' },
    },
    {
      stage: 2,
      title: 'Answer the nurse’s questions',
      feeling: { score: 0, word: 'Calmer', basis: 'anecdote' },
    },
    {
      stage: 3,
      title: 'Go to the clinic at the booked time',
      feeling: { score: -1, word: 'Tired and worried', basis: 'qualitative' },
    },
    {
      stage: 4,
      title: 'Settle back at home',
      feeling: { score: 1, word: 'Relieved', basis: 'assumption' },
    },
  ],
);

/** A journey with one person step a stage, scored in this order. */
function scoredJourney(scores: readonly Feeling['score'][]): JourneySnapshot {
  return feltJourney(
    scores.map((_, k) => `Stage ${k}`),
    scores.map((score, k) => ({
      stage: k,
      title: `Step ${k}`,
      feeling: { score, word: `Score ${score}`, basis: 'qualitative' },
    })),
  );
}

/** One piece of a curve's path: a level run or a cubic, with points along it. */
interface Piece {
  from: Point;
  to: Point;
  points: Point[];
}

/** The pieces of a feeling curve's path (M, then L and C only), each sampled `steps` times. */
function curvePieces(d: string, steps = 64): Piece[] {
  const tokens = d.match(/[MLC]|-?\d+(?:\.\d+)?/g) ?? [];
  let at = 0;
  const read = (): number => Number(tokens[at++]);
  const point = (): Point => ({ x: read(), y: read() });
  const pieces: Piece[] = [];
  let current: Point | null = null;
  while (at < tokens.length) {
    const command = tokens[at++];
    if (command === 'M') {
      current = point();
      continue;
    }
    if (current === null) throw new Error(`A path must start with a move: ${d}`);
    const from: Point = current;
    if (command === 'L') {
      const to = point();
      const points = Array.from({ length: steps + 1 }, (_, k) => ({
        x: from.x + ((to.x - from.x) * k) / steps,
        y: from.y + ((to.y - from.y) * k) / steps,
      }));
      pieces.push({ from, to, points });
      current = to;
    } else if (command === 'C') {
      const [one, two, to] = [point(), point(), point()];
      const at3 = (t: number, a: number, b: number, c: number, e: number): number =>
        (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * e;
      const points = Array.from({ length: steps + 1 }, (_, k) => {
        const t = k / steps;
        return { x: at3(t, from.x, one.x, two.x, to.x), y: at3(t, from.y, one.y, two.y, to.y) };
      });
      pieces.push({ from, to, points });
      current = to;
    } else {
      throw new Error(`Unexpected ${String(command)} in ${d}`);
    }
  }
  return pieces;
}

/** The layouts the row is drawn in: level 1, and each stage at level 2 and, expanded, level 3. */
function everyLayout(snapshot: JourneySnapshot): { name: string; layout: GridLayout }[] {
  const stageIds = Object.values(snapshot.stages)
    .toSorted((a, b) => a.order - b.order)
    .map((stage) => stage.id);
  const layouts = [{ name: 'level 1', layout: layoutAt(1, snapshot) }];
  for (const stageId of stageIds) {
    layouts.push({
      name: `level 2, ${snapshot.stages[stageId]?.name ?? stageId}`,
      layout: layoutGrid(snapshot, { metrics: LEVEL_METRICS[2], stageIds: [stageId] }),
    });
    for (const element of Object.values(snapshot.elements)) {
      if (element.stageId !== stageId || element.feeling === undefined) continue;
      layouts.push({
        name: `level 3, ${element.title}`,
        layout: layoutGrid(snapshot, {
          metrics: LEVEL_METRICS[3],
          stageIds: [stageId],
          expandedElementId: element.id,
        }),
      });
    }
  }
  return layouts;
}

describe('the feeling row over its whole height (B107)', () => {
  it.each([1, 2, 3] as const)(
    'puts each score’s face at its height at level %i, from the row’s top to its bottom',
    (level) => {
      const snapshot = scoredJourney([-2, -1, 0, 1, 2]);
      const stageIds = Object.values(snapshot.stages).map((stage) => stage.id);
      // Level 1 shows them all; levels 2 and 3 one stage at a time.
      const layouts =
        level === 1
          ? [layoutAt(1, snapshot)]
          : stageIds.map((stageId) =>
              layoutGrid(snapshot, { metrics: LEVEL_METRICS[level], stageIds: [stageId] }),
            );
      const faces = layouts.flatMap((layout) =>
        feelingFaces(layout, snapshot).map((face) => ({ face, layout })),
      );
      expect(faces.map(({ face }) => face.feeling.score)).toStrictEqual([-2, -1, 0, 1, 2]);
      const half = faceSize(LEVEL_METRICS[level]) / 2;
      const unit = scoreStep(LEVEL_METRICS[level]);
      for (const { face, layout } of faces) {
        const row = layout.feelingRow?.rect;
        if (row === undefined) throw new Error('Expected a feeling row.');
        expect(face.y).toBe(row.y + row.height / 2 - face.feeling.score * unit);
        expect(face.y - half).toBeGreaterThanOrEqual(row.y);
        expect(face.y + half).toBeLessThanOrEqual(row.y + row.height);
        if (face.feeling.score === 2) {
          expect(face.y - half - row.y).toBeLessThanOrEqual(2);
        }
        if (face.feeling.score === -2) {
          expect(row.y + row.height - (face.y + half)).toBeLessThanOrEqual(2);
        }
      }
      const ys = faces.map(({ face, layout }) => face.y - (layout.feelingRow?.rect.y ?? 0));
      const height = LEVEL_METRICS[level].feelingRowHeight;
      expect(5 * (Math.max(...ys) - Math.min(...ys))).toBeGreaterThanOrEqual(4 * height);
    },
  );

  it('gives each face its reach: its left edge to its word’s end, or its word’s start to its right edge', () => {
    const layout = layoutAt(1, DEMO);
    const faces = feelingFaces(layout, DEMO);
    const size = faceSize(layout.metrics);
    const fontSize = wordSize(layout.metrics);
    expect(FACE_WORD_GAP).toBe(4);
    for (const face of faces) {
      expect(face.wordSide).toBe('right');
      expect(face.reach).toStrictEqual({
        left: face.x - size / 2,
        right: face.x + size / 2 + 4 + faceWordWidth(face.feeling.word, fontSize),
      });
    }
    expect(faceWordWidth('Scared', 12)).toBe(textWidth('Scared', 12) + 6);
    // At the grid's right edge the word goes first.
    const row = layout.feelingRow;
    if (row === undefined) throw new Error('Expected a feeling row.');
    const [first] = row.points;
    if (first === undefined) throw new Error('Expected a point.');
    const near = feelingFaces(
      { ...layout, feelingRow: { ...row, points: [{ ...first, x: layout.bounds.width - 20 }] } },
      DEMO,
    );
    const [edge] = near;
    if (edge === undefined) throw new Error('Expected a face.');
    expect(edge.wordSide).toBe('left');
    // The first face: nothing arrives, so its word sits on the curve's level, in its reach.
    expect(edge.wordLevel).toBe('on');
    expect(edge.reach).toStrictEqual({
      left: edge.x - size / 2 - 4 - faceWordWidth(edge.feeling.word, fontSize),
      right: edge.x + size / 2,
    });
    expect(faces.map((face) => face.wordLevel)).toStrictEqual(faces.map(() => 'on'));
  });

  it('lifts a word on the left off the curve, on the side the curve doesn’t arrive from', () => {
    const layout = layoutAt(1, DEMO);
    const row = layout.feelingRow;
    if (row === undefined) throw new Error('Expected a feeling row.');
    const size = faceSize(layout.metrics);
    const edge = layout.bounds.width - 20;
    // Scared (-2), then Unsure (-1) at the edge: the curve climbs to it, so its word goes above.
    // Unsure, then Scared at the edge: the curve falls to it, so its word goes below. Unsure and
    // Anxious, both -1: the curve arrives level, so the word goes above.
    const [scared, unsure, anxious] = row.points;
    if (scared === undefined || unsure === undefined || anxious === undefined) {
      throw new Error('Expected the demo’s points.');
    }
    const lastOf = (points: typeof row.points) =>
      feelingFaces({ ...layout, feelingRow: { ...row, points } }, DEMO).at(-1);
    const cases = [
      {
        points: [
          { ...scared, x: 300 },
          { ...unsure, x: edge },
        ],
        level: 'above',
      },
      {
        points: [
          { ...unsure, x: 300 },
          { ...scared, x: edge },
        ],
        level: 'below',
      },
      {
        points: [
          { ...anxious, x: 300 },
          { ...unsure, x: edge },
        ],
        level: 'above',
      },
    ] as const;
    expect(WORD_LIFT).toBe(3);
    for (const { points, level } of cases) {
      const last = lastOf([...points]);
      if (last === undefined) throw new Error('Expected a face.');
      expect(last.wordSide).toBe('left');
      expect(last.wordLevel).toBe(level);
      // Off the level, the word isn't in the face's reach: the curve arrives at the face's edge.
      expect(last.reach).toStrictEqual({ left: last.x - size / 2, right: last.x + size / 2 });
    }
  });

  it.each([
    ['the extremes, held', [-2, 2, 2, -2, -2]],
    ['a climb', [-2, -1, 0, 1, 2]],
    ['a zigzag', [2, -2, 2, -2, 2]],
    ['a step and a hold', [0, 2, 2, 1, -2]],
  ] as const)(
    'never overshoots the faces it joins, so it stays inside the row: %s',
    (_name, scores) => {
      const snapshot = scoredJourney(scores);
      const layout = layoutAt(1, snapshot);
      const row = layout.feelingRow?.rect;
      if (row === undefined) throw new Error('Expected a feeling row.');
      const faces = feelingFaces(layout, snapshot);
      const pieces = curvePieces(feelingCurve(faces));
      expect(pieces.length).toBeGreaterThanOrEqual(faces.length - 1);
      for (const piece of pieces) {
        const low = Math.min(piece.from.y, piece.to.y);
        const high = Math.max(piece.from.y, piece.to.y);
        for (const point of piece.points) {
          expect(point.y).toBeGreaterThanOrEqual(low - 1e-9);
          expect(point.y).toBeLessThanOrEqual(high + 1e-9);
          expect(point.y).toBeGreaterThanOrEqual(row.y);
          expect(point.y).toBeLessThanOrEqual(row.y + row.height);
        }
      }
      // And it passes through every face's centre, in reading order, level there.
      const through = faces.map((face) =>
        pieces.findIndex(
          (piece) =>
            piece.from.y === face.y &&
            piece.to.y === face.y &&
            piece.from.x <= face.x &&
            face.x <= piece.to.x,
        ),
      );
      expect(through.every((index) => index >= 0)).toBe(true);
      expect(through).toStrictEqual(through.toSorted((a, b) => a - b));
    },
  );

  const journeys = [
    ['the demo journey (STORY.md)', DEMO],
    ['the frailty seed', seedWorkspace().journeys[FRAILTY]?.draft as JourneySnapshot],
  ] as const;

  it('lifts the frailty seed’s last word at level 1 above the curve, which climbs to it', () => {
    const seed = seedWorkspace().journeys[FRAILTY]?.draft as JourneySnapshot;
    const faces = feelingFaces(layoutAt(1, seed), seed);
    expect(faces.map((face) => [face.feeling.word, face.wordSide, face.wordLevel])).toStrictEqual([
      ['Content', 'right', 'on'],
      ['Anxious', 'right', 'on'],
      ['Listened to', 'right', 'on'],
      ['Worried', 'right', 'on'],
      ['Relieved and unsure', 'left', 'above'],
    ]);
  });

  it.each(journeys)(
    'keeps every word clear of the curve, of the other faces and of the other words: %s',
    (_name, snapshot) => {
      for (const { name, layout } of everyLayout(snapshot)) {
        const faces = feelingFaces(layout, snapshot);
        const size = faceSize(layout.metrics);
        const fontSize = wordSize(layout.metrics);
        // Each face's box and its word's box, as the grid and the export draw them.
        const boxes = faces.flatMap((face) => {
          const width = faceWordWidth(face.feeling.word, fontSize);
          const wordX =
            face.wordSide === 'right'
              ? face.x + size / 2 + FACE_WORD_GAP
              : face.x - size / 2 - FACE_WORD_GAP - width;
          const wordY = {
            on: face.y - fontSize * 0.75,
            above: face.y - WORD_LIFT - fontSize * 1.5,
            below: face.y + WORD_LIFT,
          }[face.wordLevel];
          return [
            {
              face,
              kind: 'face',
              x: face.x - size / 2,
              y: face.y - size / 2,
              width: size,
              height: size,
            },
            { face, kind: 'word', x: wordX, y: wordY, width, height: fontSize * 1.5 },
          ];
        });
        const inside = (box: (typeof boxes)[number], point: Point): boolean =>
          point.x > box.x &&
          point.x < box.x + box.width &&
          point.y > box.y &&
          point.y < box.y + box.height;
        // No two boxes of different faces overlap.
        for (const box of boxes) {
          for (const other of boxes) {
            if (box.face === other.face) continue;
            const apart =
              box.x + box.width <= other.x ||
              other.x + other.width <= box.x ||
              box.y + box.height <= other.y ||
              other.y + other.height <= box.y;
            expect(
              apart,
              `${name}: ${box.kind} of ${box.face.feeling.word} and ${other.kind} of ${other.face.feeling.word}`,
            ).toBe(true);
          }
        }
        // The curve crosses a face or a word only level, through its middle, behind it.
        for (const piece of curvePieces(feelingCurve(faces))) {
          for (const point of piece.points) {
            for (const box of boxes) {
              if (inside(box, point)) {
                expect(
                  point.y,
                  `${name}: the curve at ${point.x} in ${box.kind} of ${box.face.feeling.word}`,
                ).toBeCloseTo(box.face.y, 9);
              }
            }
          }
        }
      }
    },
  );
});

describe('the feeling row’s words', () => {
  const faces = feelingFaces(layoutAt(1), draft);

  it('captions the row with the lane', () => {
    expect(feelingCaption('Older person')).toBe('How Older person feels');
  });

  it('names a face by its word, whether it is assumed, and its step', () => {
    expect(faces.map(faceName)).toStrictEqual([
      `Content, at ${STEPS.routines}`,
      `Anxious, at ${STEPS.ask}`,
      `Listened to, assumed, at ${STEPS.matters}`,
      `Worried, at ${STEPS.harder}`,
    ]);
  });

  it('reads the row as one sentence', () => {
    expect(feelingSentence('Grace', faces)).toBe(
      `How Grace feels: Content at "${STEPS.routines}", then Anxious at "${STEPS.ask}", then ` +
        `Listened to at "${STEPS.matters}" (assumed), then Worried at "${STEPS.harder}".`,
    );
  });
});

describe('touchpointCells', () => {
  it('is none without a touchpoint row', () => {
    expect(touchpointCells(layoutAt(1, plainDraft), plainDraft)).toStrictEqual([]);
  });

  it('gives each stage its touchpoints in registry order, and compacts a full column', () => {
    const cells = touchpointCells(layoutAt(1), draft);
    const layout = layoutAt(1);
    expect(cells.map((cell) => cell.stageId)).toStrictEqual(
      layout.stages.map((stage) => stage.stageId),
    );
    const named = cells.map((cell) => cell.touchpoints.map((touchpoint) => touchpoint.name));
    // The registry orders them: the record first, then the line, home and the plan.
    for (const names of named) {
      const order = [RECORD, PHONE_LINE, HOME, PLAN].map((touchpoint) => touchpoint.name);
      expect(names).toStrictEqual(order.filter((name) => names.includes(name)));
    }
    expect(named.flat().toSorted()).toStrictEqual(
      [RECORD.name, PHONE_LINE.name, HOME.name, RECORD.name, PLAN.name].toSorted(),
    );
    for (const cell of cells) {
      expect(cell.rect).toStrictEqual(
        layout.touchpointRow?.cells.find((other) => other.stageId === cell.stageId)?.rect,
      );
    }
  });

  it('shows the names when they fit the column in one line, and the icons alone when not', () => {
    const layout = layoutAt(2);
    const room = layout.metrics.columnWidth - 2 * layout.metrics.cellPadding;
    const fontSize = chipFontSize(layout.metrics);
    for (const cell of touchpointCells(layout, draft)) {
      const width =
        cell.touchpoints.reduce((sum, touchpoint) => sum + chipWidth(touchpoint, fontSize), 0) +
        Math.max(cell.touchpoints.length - 1, 0) * CHIP_GAP;
      expect(cell.compact).toBe(width > room);
    }
    const one: Touchpoint = { id: 'x', name: 'Home', kind: 'place' };
    const many = Array.from({ length: 12 }, (_, at) => ({ ...one, id: `t${at}` }));
    const row = layout.touchpointRow;
    if (row === undefined) throw new Error('Expected a touchpoint row.');
    const [cell] = row.cells;
    if (cell === undefined) throw new Error('Expected a touchpoint cell.');
    const crowded = (ids: string[]) =>
      touchpointCells(
        { ...layout, touchpointRow: { ...row, cells: [{ ...cell, touchpointIds: ids }] } },
        {
          ...draft,
          touchpoints: Object.fromEntries(many.map((touchpoint) => [touchpoint.id, touchpoint])),
        },
      )[0]?.compact;
    expect(crowded(['t0'])).toBe(false);
    expect(crowded(many.map((touchpoint) => touchpoint.id))).toBe(true);
  });

  it('leaves out an id the registry no longer holds', () => {
    const layout = layoutAt(1);
    const row = layout.touchpointRow;
    if (row === undefined) throw new Error('Expected a touchpoint row.');
    const [cell] = row.cells;
    if (cell === undefined) throw new Error('Expected a touchpoint cell.');
    const stray: GridLayout = {
      ...layout,
      touchpointRow: { ...row, cells: [{ ...cell, touchpointIds: ['gone', HOME.id] }] },
    };
    expect(touchpointCells(stray, draft)[0]?.touchpoints).toStrictEqual([HOME]);
  });

  it('sizes a chip by its font, icon and name, at 11.5 px at level 1 and 13 px above', () => {
    expect(chipFontSize(LEVEL_METRICS[1])).toBe(11.5);
    expect(chipFontSize(LEVEL_METRICS[2])).toBe(13);
    expect(chipWidth(HOME, 13)).toBe(24 + 14 + 6 + textWidth('Home', 13) + 2);
    expect(chipWidth(HOME, 11.5)).toBe(16 + 14 + 6 + textWidth('Home', 11.5) + 2);
    expect(COMPACT_CHIP_WIDTH).toBeLessThan(chipWidth(HOME, 11.5));
  });
});

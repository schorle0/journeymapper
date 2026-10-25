import { layoutGrid, LEVEL_METRICS } from '@journeymapper/model';
import type { GridLayout, JourneySnapshot, Touchpoint } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { SEED_NOW, bareSeedWorkspace } from '../../test/seed-state';
import {
  CHIP_GAP,
  chipFontSize,
  chipWidth,
  COMPACT_CHIP_WIDTH,
  faceName,
  faceSize,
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

  it.each([1, 2, 3] as const)('keeps a face of +2 or -2 inside the row at level %i', (level) => {
    const metrics = LEVEL_METRICS[level];
    const half = faceSize(metrics) / 2;
    const reach = 2 * scoreStep(metrics);
    expect(reach).toBeGreaterThan(0);
    expect(metrics.feelingRowHeight / 2 - reach - half).toBeGreaterThanOrEqual(0);
  });

  it('never steps below nothing in a row too short for a face', () => {
    expect(scoreStep({ feelingRowHeight: 8 })).toBe(0);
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

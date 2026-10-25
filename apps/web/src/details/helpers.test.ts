import {
  AnyCommandSchema,
  BLUEPRINT_COMMAND_TYPES,
  metricHealth,
  RECORD_COMMAND_TYPES,
  WORKSPACE_COMMAND_TYPES,
} from '@journeymapper/model';
import type { AnyCommand, EvidenceStrength } from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import {
  elementEvidence,
  HISTORY_LABELS,
  historyLabel,
  historySource,
  metricValueText,
  orderedSeries,
  sortEvidence,
  stageOutcomes,
  STRENGTH_STEP_COUNT,
  STRENGTH_STEPS,
  targetText,
  trendCoordinates,
  trendText,
} from './helpers';
import {
  daysBefore,
  makeEntry,
  makeEvidence,
  makeMetric,
  makeOutcome,
  makeRecords,
  makeSnapshot,
} from './test-data';

describe('elementEvidence', () => {
  const records = makeRecords({
    evidence: [
      makeEvidence({ id: 'e-c', attachedTo: 'element-1' }),
      makeEvidence({ id: 'e-x', attachedTo: 'element-2' }),
      makeEvidence({ id: 'e-a', attachedTo: 'element-1' }),
      makeEvidence({ id: 'e-b', attachedTo: 'element-1' }),
    ],
  });

  it("returns only the element's evidence, in id order", () => {
    expect(elementEvidence(records, 'element-1').map((item) => item.id)).toStrictEqual([
      'e-a',
      'e-b',
      'e-c',
    ]);
  });

  it('returns nothing for an element with no evidence, or one that does not exist', () => {
    expect(elementEvidence(records, 'element-3')).toStrictEqual([]);
    expect(elementEvidence(makeRecords(), 'element-1')).toStrictEqual([]);
  });
});

describe('stageOutcomes', () => {
  const snapshot = makeSnapshot({
    outcomes: [
      makeOutcome({ id: 'o-c', stageId: 'stage-1' }),
      makeOutcome({ id: 'o-x', stageId: 'stage-2' }),
      makeOutcome({ id: 'o-a', stageId: 'stage-1' }),
    ],
  });

  it("returns only the stage's outcomes, in id order", () => {
    expect(stageOutcomes(snapshot, 'stage-1').map((outcome) => outcome.id)).toStrictEqual([
      'o-a',
      'o-c',
    ]);
    expect(stageOutcomes(snapshot, 'stage-2').map((outcome) => outcome.id)).toStrictEqual(['o-x']);
  });

  it('returns nothing for a stage with no outcomes, or one that does not exist', () => {
    expect(stageOutcomes(snapshot, 'stage-3')).toStrictEqual([]);
    expect(stageOutcomes(makeSnapshot(), 'stage-1')).toStrictEqual([]);
  });
});

describe('sortEvidence', () => {
  const STRONGEST_FIRST: EvidenceStrength[] = [
    'tested',
    'quantitative',
    'qualitative',
    'anecdote',
    'assumption',
  ];

  it('puts the strongest first, whatever order the evidence comes in', () => {
    const shuffled = ['qualitative', 'tested', 'assumption', 'quantitative', 'anecdote'].map(
      (strength, index) =>
        makeEvidence({ id: `e-${index}`, strength: strength as EvidenceStrength }),
    );
    expect(sortEvidence(shuffled).map((item) => item.strength)).toStrictEqual(STRONGEST_FIRST);
  });

  it('puts the newest first within a strength, then orders ties by id', () => {
    const sorted = sortEvidence([
      makeEvidence({ id: 'old', strength: 'anecdote', addedAt: daysBefore(50) }),
      makeEvidence({ id: 'tie-b', strength: 'anecdote', addedAt: daysBefore(10) }),
      makeEvidence({ id: 'new', strength: 'anecdote', addedAt: daysBefore(2) }),
      makeEvidence({ id: 'tie-a', strength: 'anecdote', addedAt: daysBefore(10) }),
    ]);
    expect(sorted.map((item) => item.id)).toStrictEqual(['new', 'tie-a', 'tie-b', 'old']);
  });

  it('compares times as instants, not as text', () => {
    const sorted = sortEvidence([
      makeEvidence({ id: 'a', addedAt: '2026-10-01T10:00:00Z' }),
      makeEvidence({ id: 'b', addedAt: '2026-10-01T10:00:00.500Z' }),
    ]);
    expect(sorted.map((item) => item.id)).toStrictEqual(['b', 'a']);
  });

  it('does not change the list it is given', () => {
    const input = [
      makeEvidence({ id: 'a', strength: 'assumption' }),
      makeEvidence({ id: 'b', strength: 'tested' }),
    ];
    sortEvidence(input);
    expect(input.map((item) => item.id)).toStrictEqual(['a', 'b']);
  });

  it('fills one more meter step for each strength, from 1 to the meter length', () => {
    expect(STRONGEST_FIRST.map((strength) => STRENGTH_STEPS[strength])).toStrictEqual([
      5, 4, 3, 2, 1,
    ]);
    expect(STRENGTH_STEPS.tested).toBe(STRENGTH_STEP_COUNT);
  });
});

describe('metricValueText', () => {
  it('writes the number and then the unit', () => {
    expect(metricValueText(2.7, 'minutes')).toBe('2.7 minutes');
    expect(metricValueText(82, '%')).toBe('82 %');
    expect(metricValueText(32, 'per thousand people')).toBe('32 per thousand people');
  });

  it('keeps up to three decimals and groups thousands', () => {
    expect(metricValueText(2.996, 'minutes')).toBe('2.996 minutes');
    expect(metricValueText(1234.5, 'calls')).toBe('1,234.5 calls');
  });

  it('leaves no trailing space when the unit is empty', () => {
    expect(metricValueText(7, '')).toBe('7');
  });
});

describe('targetText', () => {
  it('says "below" for < and "above" for >', () => {
    expect(targetText(makeMetric({ threshold: { op: '<', value: 3 }, unit: 'minutes' }))).toBe(
      'Target: below 3 minutes',
    );
    expect(targetText(makeMetric({ threshold: { op: '>', value: 85 }, unit: '%' }))).toBe(
      'Target: above 85 %',
    );
  });

  it('says there is no target when the metric has no threshold', () => {
    expect(targetText(makeMetric({ threshold: undefined }))).toBe('No target set');
  });

  it('writes a decimal target the way the value is written', () => {
    expect(targetText(makeMetric({ threshold: { op: '<', value: 2.5 }, unit: 'days' }))).toBe(
      'Target: below 2.5 days',
    );
  });
});

describe('orderedSeries', () => {
  it('orders points by time, oldest first, keeping the order of equal times', () => {
    const series = [
      { at: '2026-03-01T00:00:00Z', value: 3 },
      { at: '2026-01-01T00:00:00Z', value: 1 },
      { at: '2026-02-01T00:00:00Z', value: 2 },
      { at: '2026-02-01T00:00:00.000Z', value: 2.5 },
    ];
    expect(orderedSeries(series).map((point) => point.value)).toStrictEqual([1, 2, 2.5, 3]);
  });

  it('ends on the point the model calls the latest', () => {
    const metric = makeMetric({
      series: [
        { at: '2026-05-01T00:00:00Z', value: 9 },
        { at: '2026-01-01T00:00:00Z', value: 1 },
        { at: '2026-05-01T00:00:00.000Z', value: 7 },
      ],
    });
    expect(orderedSeries(metric.series).at(-1)).toStrictEqual({
      at: '2026-05-01T00:00:00.000Z',
      value: 7,
    });
    expect(metricHealth(metric).latest?.value).toBe(7);
  });

  it('does not change the series it is given', () => {
    const series = [
      { at: '2026-03-01T00:00:00Z', value: 3 },
      { at: '2026-01-01T00:00:00Z', value: 1 },
    ];
    orderedSeries(series);
    expect(series.map((point) => point.value)).toStrictEqual([3, 1]);
  });
});

describe('trendCoordinates', () => {
  it('spreads the points evenly and puts higher values higher up', () => {
    // A 100 x 20 box with an inset of 0 is easy to read: x steps of 50, y from 20 down to 0.
    expect(trendCoordinates([0, 5, 10], 100, 20, 0)).toStrictEqual([
      { x: 0, y: 20 },
      { x: 50, y: 10 },
      { x: 100, y: 0 },
    ]);
  });

  it('keeps every point inside the box, inset on all sides', () => {
    const points = trendCoordinates([4.2, 4, 3.9, 3.7, 2.7], 120, 32, 3);
    for (const { x, y } of points) {
      expect(x).toBeGreaterThanOrEqual(3);
      expect(x).toBeLessThanOrEqual(117);
      expect(y).toBeGreaterThanOrEqual(3);
      expect(y).toBeLessThanOrEqual(29);
    }
    expect(points[0]).toStrictEqual({ x: 3, y: 3 });
    expect(points.at(-1)).toStrictEqual({ x: 117, y: 29 });
  });

  it('draws a flat series across the middle', () => {
    expect(trendCoordinates([5, 5, 5], 100, 20, 0).map((point) => point.y)).toStrictEqual([
      10, 10, 10,
    ]);
  });

  it('puts a single point in the middle, and gives nothing for no points', () => {
    expect(trendCoordinates([5], 100, 20, 3)).toStrictEqual([{ x: 50, y: 10 }]);
    expect(trendCoordinates([], 100, 20, 3)).toStrictEqual([]);
  });
});

describe('trendText', () => {
  it('names the number of points and the first and last values, in time order', () => {
    const series = Array.from({ length: 12 }, (_, index) => ({
      at: daysBefore(30 * (11 - index)),
      value: index === 0 ? 4.2 : index === 11 ? 2.7 : 3.5,
    }));
    expect(trendText(series.toReversed())).toBe('Trend over 12 points, from 4.2 to 2.7');
  });

  it('says so for a single point and for none', () => {
    expect(trendText([{ at: daysBefore(0), value: 4.2 }])).toBe('Only one point so far, at 4.2');
    expect(trendText([])).toBe('No data yet');
  });
});

describe('historyLabel', () => {
  // The words, written out a second time so a changed label fails here (contract 9.5).
  const EXPECTED: Record<AnyCommand['type'], string> = {
    addStage: 'Added a stage',
    renameStage: 'Renamed a stage',
    moveStage: 'Moved a stage',
    removeStage: 'Removed a stage',
    addLane: 'Added a lane',
    moveLane: 'Moved a lane',
    removeLane: 'Removed a lane',
    addElement: 'Added',
    updateElement: 'Edited',
    moveElement: 'Moved',
    removeElement: 'Removed',
    linkElements: 'Linked',
    unlinkElements: 'Unlinked',
    setIntendedOutcome: 'Set the intended outcome',
    addOutcome: 'Added an outcome',
    removeOutcome: 'Removed an outcome',
    attachMetric: 'Attached a metric',
    detachMetric: 'Detached a metric',
    verifyElement: 'Verified',
    bindAgent: 'Bound an agent',
    unbindAgent: 'Unbound the agent',
    setPurpose: 'Set the purpose',
    clearPurpose: 'Cleared the purpose',
    addHardLimit: 'Added a hard limit',
    removeHardLimit: 'Removed a hard limit',
    addDetailPage: 'Added a detail page',
    updateDetailPage: 'Edited a detail page',
    removeDetailPage: 'Removed a detail page',
    addSource: 'Added a source',
    updateSource: 'Edited a source',
    removeSource: 'Removed a source',
    attachChildJourney: 'Attached a child journey',
    detachChildJourney: 'Detached the child journey',
    addTouchpoint: 'Added a touchpoint',
    updateTouchpoint: 'Edited a touchpoint',
    removeTouchpoint: 'Removed a touchpoint',
    addCastMember: 'Added someone to the cast',
    updateCastMember: 'Edited someone in the cast',
    removeCastMember: 'Removed someone from the cast',
    addEvidence: 'Added evidence',
    removeEvidence: 'Removed evidence',
    addMetric: 'Added a metric',
    removeMetric: 'Removed a metric',
    setMetricSeries: "Updated a metric's data",
    createService: 'Created the service',
    createJourney: 'Created the journey',
    releaseVersion: 'Released a version',
  };

  const ALL_TYPES = [
    ...BLUEPRINT_COMMAND_TYPES,
    ...RECORD_COMMAND_TYPES,
    ...WORKSPACE_COMMAND_TYPES,
  ];

  it('has a label for every command type the model knows, and no others', () => {
    // The `Record` type makes tsc fail on a missing label; this checks the same at run time,
    // against the schema's own list of command types.
    const schemaTypes = AnyCommandSchema.options.map((option) => option.shape.type.value);
    expect(schemaTypes).toHaveLength(47);
    expect(Object.keys(HISTORY_LABELS).toSorted()).toStrictEqual(schemaTypes.toSorted());
    expect(ALL_TYPES.toSorted()).toStrictEqual(schemaTypes.toSorted());
  });

  it('uses the words the contract gives', () => {
    expect(HISTORY_LABELS).toStrictEqual(EXPECTED);
  });

  describe.each(Object.entries(HISTORY_LABELS) as [AnyCommand['type'], string][])(
    'for %s',
    (type, label) => {
      it('labels an entry of that one command', () => {
        expect(historyLabel(makeEntry(1, [type]))).toBe(label);
      });

      it('starts an undo with "Undid: " and a redo with "Redid: "', () => {
        expect(historyLabel(makeEntry(2, [type], { kind: 'undo', targetSeq: 1 }))).toBe(
          `Undid: ${label}`,
        );
        expect(historyLabel(makeEntry(3, [type], { kind: 'redo', targetSeq: 2 }))).toBe(
          `Redid: ${label}`,
        );
      });
    },
  );

  it('labels an entry of several commands by the first and counts the rest', () => {
    expect(historyLabel(makeEntry(1, ['moveElement', 'updateElement', 'verifyElement']))).toBe(
      'Moved and 2 more changes',
    );
    expect(historyLabel(makeEntry(1, ['addStage', 'addLane', 'addElement', 'linkElements']))).toBe(
      'Added a stage and 3 more changes',
    );
  });

  it('says "1 more change", not "1 more changes", for two commands', () => {
    expect(historyLabel(makeEntry(1, ['removeElement', 'unlinkElements']))).toBe(
      'Removed and 1 more change',
    );
  });

  it('puts the undo or redo prefix before the count as well', () => {
    expect(historyLabel(makeEntry(4, ['removeElement', 'unlinkElements'], { kind: 'undo' }))).toBe(
      'Undid: Removed and 1 more change',
    );
    expect(
      historyLabel(makeEntry(5, ['addElement', 'linkElements', 'linkElements'], { kind: 'redo' })),
    ).toBe('Redid: Added and 2 more changes');
  });

  it('still says something for an entry with no commands', () => {
    expect(historyLabel(makeEntry(1, []))).toBe('Changed the journey');
    expect(historyLabel(makeEntry(2, [], { kind: 'undo' }))).toBe('Undid: Changed the journey');
  });

  it('reads nothing from the entry but its kind and commands', () => {
    const entry = makeEntry(1, ['verifyElement'], { actor: { kind: 'assistant', client: 'x' } });
    expect(historyLabel(entry)).toBe('Verified');
  });
});

describe('historySource', () => {
  const SOURCE = { kind: 'suggestion', suggestionId: 'suggestion-1' } as const;

  it("says the change was from Claude's suggestion when the entry has that source", () => {
    expect(historySource(makeEntry(1, ['addStage'], { source: SOURCE }))).toBe(
      "From Claude's suggestion",
    );
  });

  it('says the change was from a merged proposal when a decision wrote the entry', () => {
    const decision = { kind: 'decision', decisionId: 'decision-1' } as const;

    expect(historySource(makeEntry(1, ['addStage'], { source: decision }))).toBe(
      'From a merged proposal',
    );
    expect(historySource(makeEntry(2, ['releaseVersion'], { source: decision }))).toBe(
      'From a merged proposal',
    );
  });

  it('is null for an entry with no source', () => {
    expect(historySource(makeEntry(1, ['addStage']))).toBeNull();
    expect(historySource(makeEntry(2, ['addStage'], { source: undefined }))).toBeNull();
  });

  it('reads nothing from the entry but its source', () => {
    // The person who accepted it is the actor, so who did it and what it did don't matter.
    expect(historySource(makeEntry(1, [], { source: SOURCE }))).toBe("From Claude's suggestion");
    expect(
      historySource(
        makeEntry(2, ['moveElement', 'linkElements'], { kind: 'undo', source: SOURCE }),
      ),
    ).toBe("From Claude's suggestion");
    expect(
      historySource(
        makeEntry(3, ['addElement'], { actor: { kind: 'assistant', client: 'claude-code' } }),
      ),
    ).toBeNull();
  });

  it('leaves historyLabel alone', () => {
    const entry = makeEntry(1, ['addStage', 'addLane'], { source: SOURCE });

    expect(historyLabel(entry)).toBe('Added a stage and 1 more change');
  });
});

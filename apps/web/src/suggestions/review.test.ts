import { applyAll, emptyRecords, emptySnapshot, LOCAL_USER } from '@journeymapper/model';
import type { Command, Suggestion, SuggestionPreview, WorkspaceState } from '@journeymapper/model';
import { deepFreeze } from '@journeymapper/model/testing';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { seedWorkspace } from '../test/seed-state';
import {
  acceptLines,
  reviewBase,
  reviewPreview,
  reviewProblems,
  setAll,
  startReview,
  toggleLine,
} from './review';
import type { Review } from './review';
import {
  brokenSuggestion,
  draftOf,
  draftSuggestion,
  kitId,
  NEW,
  newJourneySuggestion,
  stageIdNamed,
  suggestionOf,
} from './test-kit';
import { NO_REASON_TEXT } from './words';

// The review model (MCP contract 8.2) on the frailty demo. The draft suggestion has seven
// lines; see test-kit.ts for how they depend on each other:
//
//   0 addStage     1 addLane      2 addElement (0, 1)   3 addElement (0)
//   4 linkElements (2, 3)         5 renameStage         6 addOutcome (0)

const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');

const state = seedWorkspace();
const SERVICE = Object.keys(state.services)[0] ?? '';
const base = draftOf(state, FRAILTY);
const STAY_WELL = stageIdNamed(base, 'Stay well');

const draft = draftSuggestion(state, FRAILTY);
const fresh = newJourneySuggestion(SERVICE);

/** A review with these lines ticked and the rest not. */
function ticked(suggestion: Suggestion, lines: number[], hovered: number | null = null): Review {
  return {
    suggestionId: suggestion.id,
    selected: suggestion.commands.map((_command, index) => lines.includes(index)),
    hovered,
  };
}

/** The preview of a suggestion (all lines ticked unless a review is given), which must exist. */
function show(
  suggestion: Suggestion,
  review: Review = startReview(suggestion),
  workspace: WorkspaceState = state,
) {
  const result = reviewPreview(workspace, suggestion, review);
  if (result === null) {
    throw new Error('Expected the suggestion to have a preview.');
  }
  return result;
}

function sorted(ids: ReadonlySet<string>): string[] {
  return [...ids].sort();
}

describe('startReview', () => {
  it('ticks every line and points at none', () => {
    expect(startReview(draft)).toStrictEqual({
      suggestionId: draft.id,
      selected: [true, true, true, true, true, true, true],
      hovered: null,
    });
  });

  it('has an entry for each of the suggestion’s lines', () => {
    expect(startReview(fresh).selected).toHaveLength(3);
  });
});

describe('toggleLine: unticking', () => {
  const all = startReview(draft);

  it('also unticks the lines in a stage, and their links, when the stage line is unticked', () => {
    const result = toggleLine(draft, base, all, 0);

    expect(result.alsoChanged).toStrictEqual([2, 3, 4, 6]);
    expect(result.review.selected).toStrictEqual([false, true, false, false, false, true, false]);
  });

  it('also unticks the link when one of its elements is unticked', () => {
    const result = toggleLine(draft, base, all, 3);

    expect(result.alsoChanged).toStrictEqual([4]);
    expect(result.review.selected).toStrictEqual([true, true, true, false, false, true, true]);
  });

  it('also unticks everything that needs a lane when the lane is unticked', () => {
    const result = toggleLine(draft, base, all, 1);

    expect(result.alsoChanged).toStrictEqual([2, 4]);
    expect(result.review.selected).toStrictEqual([true, false, false, true, false, true, true]);
  });

  it('changes only the line itself when nothing needs it', () => {
    const result = toggleLine(draft, base, all, 5);

    expect(result.alsoChanged).toStrictEqual([]);
    expect(result.review.selected).toStrictEqual([true, true, true, true, true, false, true]);
  });

  it('lists only the lines that really changed, not ones already unticked', () => {
    const result = toggleLine(draft, base, ticked(draft, [0, 1, 3, 4, 5, 6]), 0);

    // Line 2 is already unticked, so unticking the stage doesn't change it.
    expect(result.alsoChanged).toStrictEqual([3, 4, 6]);
  });
});

describe('toggleLine: ticking', () => {
  const none = setAll(startReview(draft), false);

  it('also ticks both elements, their stage and their lane when a link is ticked', () => {
    const result = toggleLine(draft, base, none, 4);

    expect(result.alsoChanged).toStrictEqual([0, 1, 2, 3]);
    expect(result.review.selected).toStrictEqual([true, true, true, true, true, false, false]);
  });

  it('also ticks only what the line needs', () => {
    const result = toggleLine(draft, base, none, 3);

    expect(result.alsoChanged).toStrictEqual([0]);
    expect(result.review.selected).toStrictEqual([true, false, false, true, false, false, false]);
  });

  it('also ticks the stage an outcome belongs to', () => {
    const result = toggleLine(draft, base, none, 6);

    expect(result.alsoChanged).toStrictEqual([0]);
    expect(result.review.selected).toStrictEqual([true, false, false, false, false, false, true]);
  });

  it('lists only the lines that really changed, not ones already ticked', () => {
    const result = toggleLine(draft, base, ticked(draft, [0, 3]), 4);

    expect(result.alsoChanged).toStrictEqual([1, 2]);
    expect(result.review.selected).toStrictEqual([true, true, true, true, true, false, false]);
  });

  it('ticks a line that needs nothing by itself', () => {
    const result = toggleLine(draft, base, none, 5);

    expect(result.alsoChanged).toStrictEqual([]);
    expect(result.review.selected).toStrictEqual([false, false, false, false, false, true, false]);
  });
});

describe('toggleLine: the review it returns', () => {
  it('keeps the suggestion id and the hovered line', () => {
    const start = { ...startReview(draft), hovered: 3 };

    const result = toggleLine(draft, base, start, 5);

    expect(result.review.suggestionId).toBe(draft.id);
    expect(result.review.hovered).toBe(3);
  });

  it('leaves the review it was given alone', () => {
    const frozen = deepFreeze(startReview(draft));

    const result = toggleLine(deepFreeze(draft), deepFreeze(base), frozen, 0);

    expect(result.review).not.toBe(frozen);
    expect(frozen.selected).toStrictEqual([true, true, true, true, true, true, true]);
  });

  it('ticks a line again when it is toggled twice, without bringing back what went with it', () => {
    const start = startReview(draft);

    const once = toggleLine(draft, base, start, 3).review;
    const twice = toggleLine(draft, base, once, 3);

    // Line 4 (the link) was unticked with line 3 and isn't brought back by ticking line 3.
    expect(twice.review.selected).toStrictEqual([true, true, true, true, false, true, true]);
    expect(twice.alsoChanged).toStrictEqual([]);
  });

  it('changes nothing for a line that is not there', () => {
    const start = startReview(draft);

    expect(toggleLine(draft, base, start, 7)).toStrictEqual({ review: start, alsoChanged: [] });
    expect(toggleLine(draft, base, start, -1)).toStrictEqual({ review: start, alsoChanged: [] });
  });
});

describe('setAll', () => {
  it('ticks every line', () => {
    expect(setAll(ticked(draft, [2]), true).selected).toStrictEqual(Array<boolean>(7).fill(true));
  });

  it('unticks every line', () => {
    expect(setAll(startReview(draft), false).selected).toStrictEqual(Array<boolean>(7).fill(false));
  });

  it('keeps the suggestion id and the hovered line, and leaves its input alone', () => {
    const start = deepFreeze({ ...startReview(draft), hovered: 2 });

    const result = setAll(start, false);

    expect(result.suggestionId).toBe(draft.id);
    expect(result.hovered).toBe(2);
    expect(start.selected.every(Boolean)).toBe(true);
  });
});

describe('acceptLines', () => {
  it('lists the ticked lines, ascending', () => {
    expect(acceptLines(ticked(draft, [6, 0, 3]))).toStrictEqual([0, 3, 6]);
  });

  it('lists every line for a new review and none for an empty one', () => {
    expect(acceptLines(startReview(draft))).toStrictEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(acceptLines(setAll(startReview(draft), false))).toStrictEqual([]);
  });
});

describe('reviewBase', () => {
  it('is the journey’s draft for a draft suggestion', () => {
    expect(reviewBase(state, draft)).toBe(state.journeys[FRAILTY]?.draft);
  });

  it('is null when the journey is gone', () => {
    const gone = { ...draft, journeyId: kitId(77) };

    expect(reviewBase(state, gone)).toBeNull();
  });

  it('is an empty journey with the suggestion’s id, service and name for a new journey', () => {
    expect(reviewBase(state, fresh)).toStrictEqual(
      emptySnapshot({
        id: NEW.journey,
        serviceId: SERVICE,
        name: 'Leaving hospital',
        stageIds: [],
        laneIds: [],
        gapThreshold: 3,
      }),
    );
  });

  it('has nothing in a new journey’s base', () => {
    const snapshot = reviewBase(state, fresh);

    expect(snapshot?.journey.stageIds).toStrictEqual([]);
    expect(snapshot?.journey.laneIds).toStrictEqual([]);
    expect(Object.keys(snapshot?.elements ?? {})).toStrictEqual([]);
    expect(snapshot?.purpose).toBeUndefined();
  });

  it('does not need the journey to be in the workspace for a new journey', () => {
    expect(reviewBase({ services: {}, journeys: {}, versions: {} }, fresh)?.journey.id).toBe(
      NEW.journey,
    );
  });

  it('is null for a branch, which comes in M3', () => {
    const branch: Suggestion = { ...draft, target: { kind: 'branch', branchId: kitId(78) } };

    expect(reviewBase(state, branch)).toBeNull();
  });
});

describe('reviewPreview: a draft', () => {
  it('is null when the journey is gone', () => {
    const gone = { ...draft, journeyId: kitId(77) };

    expect(reviewPreview(state, gone, startReview(gone))).toBeNull();
    expect(
      reviewPreview({ services: {}, journeys: {}, versions: {} }, draft, startReview(draft)),
    ).toBeNull();
  });

  it('shows the journey with every ticked line applied', () => {
    const result = show(draft);

    const after = result.display.journeys[FRAILTY]?.draft;
    expect(after).toStrictEqual(result.preview.after);
    expect(after?.stages[NEW.stage]?.name).toBe('Review');
    expect(after?.lanes[NEW.lane]?.name).toBe('Review team');
    expect(after?.stages[STAY_WELL]?.name).toBe('Stay well and independent');
    expect(Object.keys(after?.elements ?? {})).toHaveLength(Object.keys(base.elements).length + 2);
    expect(result.preview.failed).toStrictEqual([]);
  });

  it('shows exactly what the model makes of the ticked commands', () => {
    const result = show(draft, ticked(draft, [0, 1, 2, 3, 4]));

    const expected = applyAll(base, draft.commands.slice(0, 5), LOCAL_USER);
    expect(expected.ok).toBe(true);
    expect(result.display.journeys[FRAILTY]?.draft).toStrictEqual(
      expected.ok ? expected.snapshot : null,
    );
    expect(result.display.journeys[FRAILTY]?.draft.stages[STAY_WELL]?.name).toBe('Stay well');
  });

  it('leaves out the lines that are not ticked', () => {
    const after = show(draft, ticked(draft, [0, 3])).display.journeys[FRAILTY]?.draft;

    expect(after?.stages[NEW.stage]?.name).toBe('Review');
    expect(after?.elements[NEW.callFamily]?.title).toBe('Call the family');
    expect(after?.lanes[NEW.lane]).toBeUndefined();
    expect(after?.elements[NEW.checkPlan]).toBeUndefined();
    expect(after?.outcomes[NEW.outcome]).toBeUndefined();
    expect(after?.stages[STAY_WELL]?.name).toBe('Stay well');
  });

  it('applies the lines it can past a ticked line it can’t', () => {
    // Line 2 needs the lane (line 1) and line 4 needs line 2, but line 1 isn't ticked.
    const result = show(draft, ticked(draft, [0, 2, 3, 4, 5, 6]));

    expect(result.preview.failed).toStrictEqual([2, 4]);
    expect(result.display.journeys[FRAILTY]?.draft.elements[NEW.callFamily]?.title).toBe(
      'Call the family',
    );
    expect(result.display.journeys[FRAILTY]?.draft.elements[NEW.checkPlan]).toBeUndefined();
  });

  it('changes nothing else in the workspace', () => {
    const result = show(draft);

    expect(result.display.services).toBe(state.services);
    expect(result.display.journeys[MEDICINES]).toBe(state.journeys[MEDICINES]);
    expect(result.display.journeys[FRAILTY]?.records).toBe(state.journeys[FRAILTY]?.records);
    expect(Object.keys(result.display.journeys)).toStrictEqual(Object.keys(state.journeys));
  });

  it('is the very same workspace when no line is ticked', () => {
    const result = show(draft, setAll(startReview(draft), false));

    expect(result.display).toBe(state);
    expect(result.preview.after).toBe(base);
  });

  it('never changes what it is given', () => {
    const frozenState = deepFreeze(seedWorkspace());
    const frozenSuggestion = deepFreeze(draftSuggestion(frozenState, FRAILTY));
    const frozenReview = deepFreeze(startReview(frozenSuggestion));

    expect(() => reviewPreview(frozenState, frozenSuggestion, frozenReview)).not.toThrow();
    expect(frozenState).toStrictEqual(state);
  });

  it('works the answer out each time and caches nothing', () => {
    const first = show(draft);
    const second = show(draft);

    expect(second).not.toBe(first);
    expect(second.display).toStrictEqual(first.display);
    expect(second.marks).toStrictEqual(first.marks);
  });
});

describe('reviewPreview: a new journey', () => {
  const result = show(fresh);

  it('adds the journey with empty records', () => {
    const added = result.display.journeys[NEW.journey];

    expect(added?.records).toStrictEqual(emptyRecords());
    expect(added?.draft).toStrictEqual(result.preview.after);
    expect(added?.draft.journey.name).toBe('Leaving hospital');
    expect(added?.draft.stages[NEW.stage]?.name).toBe('Assess');
    expect(added?.draft.elements[NEW.checkPlan]?.title).toBe('Check the plan');
  });

  it('lists the journey last in its service', () => {
    const before = state.services[SERVICE]?.journeyIds ?? [];

    expect(result.display.services[SERVICE]?.journeyIds).toStrictEqual([...before, NEW.journey]);
  });

  it('changes nothing else', () => {
    const service = state.services[SERVICE];
    const shown = result.display.services[SERVICE];

    expect({ ...shown, journeyIds: [] }).toStrictEqual({ ...service, journeyIds: [] });
    expect(result.display.journeys[FRAILTY]).toBe(state.journeys[FRAILTY]);
    expect(result.display.journeys[MEDICINES]).toBe(state.journeys[MEDICINES]);
    expect(Object.keys(result.display.journeys)).toStrictEqual([
      ...Object.keys(state.journeys),
      NEW.journey,
    ]);
  });

  it('leaves the workspace it was given without the journey', () => {
    expect(state.journeys[NEW.journey]).toBeUndefined();
    expect(state.services[SERVICE]?.journeyIds).not.toContain(NEW.journey);
  });

  it('does not list the journey twice when the workspace already has it', () => {
    const again = show(fresh, startReview(fresh), result.display);

    expect(again.display.services[SERVICE]?.journeyIds).toStrictEqual(
      result.display.services[SERVICE]?.journeyIds,
    );
  });

  it('is an empty journey when no line is ticked', () => {
    const none = show(fresh, setAll(startReview(fresh), false));

    expect(none.display.journeys[NEW.journey]?.draft).toStrictEqual(reviewBase(state, fresh));
    expect(none.display.services[SERVICE]?.journeyIds).toContain(NEW.journey);
  });

  it('never changes what it is given', () => {
    const frozenState = deepFreeze(seedWorkspace());
    const frozenSuggestion = deepFreeze(newJourneySuggestion(SERVICE));

    expect(() =>
      reviewPreview(frozenState, frozenSuggestion, deepFreeze(startReview(frozenSuggestion))),
    ).not.toThrow();
  });

  it('copes with a service that is not in the workspace', () => {
    const lost = newJourneySuggestion(kitId(79));

    const shown = show(lost);

    expect(shown.display.journeys[NEW.journey]).toBeDefined();
    expect(shown.display.services).toBe(state.services);
  });
});

describe('reviewPreview: marks', () => {
  it('marks what a draft suggestion adds, and the journey as changed', () => {
    const { marks } = show(draft);

    expect(sorted(marks.added)).toStrictEqual(
      [NEW.stage, NEW.lane, NEW.checkPlan, NEW.callFamily, NEW.link, NEW.outcome].sort(),
    );
    expect(sorted(marks.changed)).toStrictEqual([STAY_WELL, FRAILTY].sort());
    expect(marks.hovered.size).toBe(0);
  });

  it('marks the journey as added, not changed, for a new journey', () => {
    const { marks } = show(fresh);

    expect(sorted(marks.added)).toStrictEqual(
      [NEW.journey, NEW.stage, NEW.lane, NEW.checkPlan].sort(),
    );
    expect(marks.changed.size).toBe(0);
  });

  it('marks the new journey as added even with no line ticked', () => {
    const { marks } = show(fresh, setAll(startReview(fresh), false));

    expect([...marks.added]).toStrictEqual([NEW.journey]);
    expect(marks.changed.size).toBe(0);
  });

  it('marks nothing for a draft when no line is ticked', () => {
    const { marks } = show(draft, setAll(startReview(draft), false));

    expect(marks.added.size).toBe(0);
    expect(marks.changed.size).toBe(0);
    expect(marks.hovered.size).toBe(0);
  });

  it('marks the journey as changed as soon as one line applies', () => {
    const { marks } = show(draft, ticked(draft, [5]));

    expect(marks.added.size).toBe(0);
    expect(sorted(marks.changed)).toStrictEqual([STAY_WELL, FRAILTY].sort());
  });

  it('marks the journey as changed for a line that adds something, too', () => {
    const { marks } = show(draft, ticked(draft, [0]));

    expect([...marks.added]).toStrictEqual([NEW.stage]);
    expect([...marks.changed]).toStrictEqual([FRAILTY]);
  });

  it('does not mark a line that was ticked but could not apply', () => {
    const broken = brokenSuggestion(state, FRAILTY);

    const { marks } = show(broken);

    expect(sorted(marks.changed)).toStrictEqual([STAY_WELL, FRAILTY].sort());
    expect(marks.added.size).toBe(0);
  });

  it('marks the ids of the hovered line', () => {
    const { marks } = show(draft);
    const element = show(draft, { ...startReview(draft), hovered: 2 }).marks;
    const link = show(draft, { ...startReview(draft), hovered: 4 }).marks;

    expect([...element.hovered]).toStrictEqual([NEW.checkPlan]);
    expect([...link.hovered]).toStrictEqual([NEW.link]);
    // Pointing at a line doesn't change what is added or changed.
    expect(element.added).toStrictEqual(marks.added);
    expect(element.changed).toStrictEqual(marks.changed);
  });

  it('marks nothing as hovered for an unticked line, whose ids are not in the preview', () => {
    const { marks } = show(draft, ticked(draft, [0, 1, 2, 3, 4, 6], 5));

    expect(marks.hovered.size).toBe(0);
  });

  it('marks nothing as hovered for a line that is not there', () => {
    const { marks } = show(draft, { ...startReview(draft), hovered: 40 });

    expect(marks.hovered.size).toBe(0);
  });

  it('counts a moved thing as changed, and a thing added then changed as added only', () => {
    const lines: Command[] = [
      { type: 'moveStage', stageId: STAY_WELL, toIndex: 2 },
      { type: 'addStage', stage: { id: NEW.stage, name: 'Review', intendedOutcome: '', order: 5 } },
      { type: 'renameStage', stageId: NEW.stage, name: 'Review again' },
    ];
    const moving = suggestionOf(base, lines, {
      id: kitId(60),
      journeyId: FRAILTY,
      target: { kind: 'draft' },
    });

    const { marks } = show(moving);

    expect([...marks.added]).toStrictEqual([NEW.stage]);
    expect(marks.changed.has(NEW.stage)).toBe(false);
    expect(marks.changed.has(STAY_WELL)).toBe(true);
    expect(marks.changed.has(FRAILTY)).toBe(true);
  });

  it('does not mark a thing the suggestion removes', () => {
    const element = Object.values(base.elements)[0];
    expect(element).toBeDefined();
    const lines: Command[] = [{ type: 'removeElement', elementId: element?.id ?? '' }];
    const removing = suggestionOf(base, lines, {
      id: kitId(61),
      journeyId: FRAILTY,
      target: { kind: 'draft' },
    });

    const { marks } = show(removing);

    expect(marks.added.size).toBe(0);
    expect(marks.changed.has(element?.id ?? '')).toBe(false);
    expect(marks.changed.has(FRAILTY)).toBe(true);
  });
});

describe('reviewProblems', () => {
  it('lists each ticked line that failed with the model’s message', () => {
    const broken = brokenSuggestion(state, FRAILTY);
    const { preview } = show(broken);

    const problems = reviewProblems(preview);

    expect(problems).toHaveLength(1);
    expect(problems[0]?.index).toBe(1);
    expect(problems[0]?.message).toBe(preview.lines[1]?.error?.message);
    expect(problems[0]?.message).toContain('There is no stage with the id');
    expect(problems[0]?.message).toContain(NEW.missingStage);
  });

  it('lists the lines in order, as the preview failed them', () => {
    const { preview } = show(draft, ticked(draft, [2, 4, 6]));

    expect(reviewProblems(preview).map((problem) => problem.index)).toStrictEqual([2, 4, 6]);
    expect(preview.failed).toStrictEqual([2, 4, 6]);
  });

  it('is empty when every ticked line applies', () => {
    expect(reviewProblems(show(draft).preview)).toStrictEqual([]);
  });

  it('leaves out a failing line that is not ticked', () => {
    const broken = brokenSuggestion(state, FRAILTY);

    expect(reviewProblems(show(broken, ticked(broken, [0])).preview)).toStrictEqual([]);
  });

  it('gives a reason when a failed line has none', () => {
    const preview: SuggestionPreview = {
      after: base,
      failed: [0],
      lines: [
        {
          index: 0,
          selected: true,
          status: 'failed',
          command: { type: 'renameStage', stageId: STAY_WELL, name: 'x' },
          events: [],
          touched: [],
        },
      ],
    };

    expect(reviewProblems(preview)).toStrictEqual([{ index: 0, message: NO_REASON_TEXT }]);
  });
});

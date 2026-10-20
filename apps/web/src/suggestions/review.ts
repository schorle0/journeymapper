import {
  dependencyClosure,
  emptyRecords,
  emptySnapshot,
  lineDependencies,
  LOCAL_USER,
  previewSuggestion,
} from '@journeymapper/model';
import type {
  Id,
  JourneySnapshot,
  Suggestion,
  SuggestionPreview,
  WorkspaceState,
} from '@journeymapper/model';

import type { CanvasMarks } from '../canvas';
import { NO_REASON_TEXT } from './words';

// The review model (MCP contract 8.2): which lines of a suggestion are ticked, what the journey
// looks like with only those lines applied, and what to mark on the canvas. Pure: no React, no
// clock, nothing cached (the shell memoises), and no input is ever changed.

/** The state of one review: a tick per line, and the line the person is pointing at, if any. */
export interface Review {
  suggestionId: Id;
  /** One entry per line of the suggestion, in order. */
  selected: boolean[];
  /** The line being hovered or focused; its ids get the canvas's hover mark. */
  hovered: number | null;
}

/** A review of the suggestion with every line ticked and nothing hovered. */
export function startReview(suggestion: Suggestion): Review {
  return {
    suggestionId: suggestion.id,
    selected: suggestion.commands.map(() => true),
    hovered: null,
  };
}

/**
 * Ticks or unticks one line, with the lines it goes with. Unticking a line also unticks every
 * line that needs it, and ticking a line also ticks every line it needs, so a person can't leave
 * a link without the elements it joins. `base` is what `reviewBase` gives for the suggestion.
 *
 * `alsoChanged` lists the other lines whose tick really changed, ascending, so the panel can say
 * so. An index outside the suggestion changes nothing.
 */
export function toggleLine(
  suggestion: Suggestion,
  base: JourneySnapshot,
  review: Review,
  index: number,
): { review: Review; alsoChanged: number[] } {
  const current = review.selected[index];
  if (current === undefined) {
    return { review, alsoChanged: [] };
  }
  const value = !current;
  const deps = lineDependencies(base, suggestion.commands);
  const closure = dependencyClosure(deps, index, value ? 'needs' : 'neededBy');

  const selected = [...review.selected];
  selected[index] = value;
  const alsoChanged: number[] = [];
  for (const line of closure) {
    if (selected[line] !== value) {
      selected[line] = value;
      alsoChanged.push(line);
    }
  }
  return { review: { ...review, selected }, alsoChanged };
}

/** Ticks every line, or unticks every line. */
export function setAll(review: Review, value: boolean): Review {
  return { ...review, selected: review.selected.map(() => value) };
}

/** The 0-based positions of the ticked lines, ascending: what the app sends to accept. */
export function acceptLines(review: Review): number[] {
  return review.selected.flatMap((ticked, index) => (ticked ? [index] : []));
}

/** The ticked lines the preview couldn't apply, in order, each with the model's own message. */
export function reviewProblems(preview: SuggestionPreview): { index: number; message: string }[] {
  return preview.lines.flatMap((line) =>
    line.status === 'failed'
      ? [{ index: line.index, message: line.error?.message ?? NO_REASON_TEXT }]
      : [],
  );
}

/**
 * The journey the suggestion applies to: the journey's draft for a `draft` target, or `null`
 * when that journey is gone. For a `newJourney` target, an empty journey with the suggestion's
 * `journeyId`, service and name (default gap threshold 3), since the journey exists only once
 * the suggestion is accepted. A `branch` target is M3, so it has no base yet.
 */
export function reviewBase(state: WorkspaceState, suggestion: Suggestion): JourneySnapshot | null {
  const { target } = suggestion;
  switch (target.kind) {
    case 'draft':
      return state.journeys[suggestion.journeyId]?.draft ?? null;
    case 'newJourney':
      return emptySnapshot({
        id: suggestion.journeyId,
        serviceId: target.serviceId,
        name: target.name,
        stageIds: [],
        laneIds: [],
        gapThreshold: 3,
      });
    case 'branch':
      return null;
  }
}

/** The workspace with the preview's journey in place of the journey's draft (a new journey is added). */
function displayState(
  state: WorkspaceState,
  suggestion: Suggestion,
  after: JourneySnapshot,
): WorkspaceState {
  const { journeyId, target } = suggestion;
  // Nothing applied: the workspace is the very same one, so a canvas has nothing to redraw.
  if (target.kind === 'draft' && state.journeys[journeyId]?.draft === after) {
    return state;
  }
  const journeys = {
    ...state.journeys,
    [journeyId]: { draft: after, records: state.journeys[journeyId]?.records ?? emptyRecords() },
  };
  if (target.kind !== 'newJourney') {
    return { ...state, journeys };
  }

  const service = state.services[target.serviceId];
  if (service === undefined || service.journeyIds.includes(journeyId)) {
    return { ...state, journeys };
  }
  return {
    ...state,
    services: {
      ...state.services,
      [service.id]: { ...service, journeyIds: [...service.journeyIds, journeyId] },
    },
    journeys,
  };
}

/** What to mark on the canvas for the preview; see `reviewPreview`. */
function marksOf(
  suggestion: Suggestion,
  preview: SuggestionPreview,
  hovered: number | null,
): CanvasMarks {
  const added = new Set<Id>();
  const moved = new Set<Id>();
  if (suggestion.target.kind === 'newJourney') {
    added.add(suggestion.journeyId);
  }
  for (const line of preview.lines) {
    for (const event of line.events) {
      if (event.type === 'added') {
        added.add(event.id);
      } else if (event.type === 'changed' || event.type === 'moved') {
        moved.add(event.id);
      }
    }
  }
  const changed = new Set([...moved].filter((id) => !added.has(id)));
  if (
    suggestion.target.kind === 'draft' &&
    preview.lines.some((line) => line.status === 'applied')
  ) {
    changed.add(suggestion.journeyId);
  }

  const touched = hovered === null ? [] : (preview.lines[hovered]?.touched ?? []);
  return { added, changed, hovered: new Set(touched) };
}

/**
 * Applies the ticked lines to the base and works out what the canvas shows: the preview itself,
 * `display` (the workspace with the preview's journey in place of the draft, so the canvas draws
 * it with its usual renderers) and `marks` (MCP contract 8.2). `null` when the suggestion has no
 * base (its journey is gone).
 *
 * `review.selected` must hold one entry per line, as `startReview` makes it; the model throws
 * for any other length. Nothing is cached and no input is changed.
 */
export function reviewPreview(
  state: WorkspaceState,
  suggestion: Suggestion,
  review: Review,
): { preview: SuggestionPreview; display: WorkspaceState; marks: CanvasMarks } | null {
  const base = reviewBase(state, suggestion);
  if (base === null) {
    return null;
  }
  const preview = previewSuggestion(base, suggestion.commands, review.selected, LOCAL_USER);
  return {
    preview,
    display: displayState(state, suggestion, preview.after),
    marks: marksOf(suggestion, preview, review.hovered),
  };
}

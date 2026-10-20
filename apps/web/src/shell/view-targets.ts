import type { Id, WorkspaceState } from '@journeymapper/model';

import { goTo, select } from '../view/index.js';
import type { ViewState } from '../view/index.js';

// Where the grid goes when a mode opens on something (BRANCH-CONTRACT 6.6, DECISION-CONTRACT 6.3
// to 6.5): a journey at level 1, an element at level 3 or a stage at level 2, each fitted as
// `goTo` fits it, in whatever workspace the view runs against. Shared by the branch modes and the
// decision flow's modes.

/** The view at a journey's level 1, fitted (`goTo`), in `state`; the view as it is otherwise. */
export function journeyView(view: ViewState, state: WorkspaceState, journeyId: Id): ViewState {
  const journey = state.journeys[journeyId]?.draft.journey;
  return journey === undefined
    ? view
    : goTo(view, state, 1, {
        serviceId: journey.serviceId,
        journeyId: journey.id,
        stageId: null,
        elementId: null,
      });
}

/** The view at an element at level 3, selected, in `state`; its journey's level 1 without it. */
export function elementView(
  view: ViewState,
  state: WorkspaceState,
  journeyId: Id,
  elementId: Id,
): ViewState {
  const snapshot = state.journeys[journeyId]?.draft;
  const element = snapshot?.elements[elementId];
  if (snapshot === undefined || element === undefined) {
    return journeyView(view, state, journeyId);
  }
  const next = goTo(view, state, 3, {
    serviceId: snapshot.journey.serviceId,
    journeyId,
    stageId: element.stageId,
    elementId,
  });
  return select(next, state, { kind: 'element', elementId });
}

/** The view at a stage at level 2, the stage selected, in `state`; its journey's level 1 without it. */
export function stageView(
  view: ViewState,
  state: WorkspaceState,
  journeyId: Id,
  stageId: Id,
): ViewState {
  const snapshot = state.journeys[journeyId]?.draft;
  if (snapshot?.stages[stageId] === undefined) {
    return journeyView(view, state, journeyId);
  }
  const next = goTo(view, state, 2, {
    serviceId: snapshot.journey.serviceId,
    journeyId,
    stageId,
    elementId: null,
  });
  return select(next, state, { kind: 'stage', stageId });
}

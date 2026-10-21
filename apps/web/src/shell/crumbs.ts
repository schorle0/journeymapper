import type { WorkspaceState } from '@journeymapper/model';

import type { Level, ViewState } from '../view';
import { DETAIL_CRUMB } from './words';

// The path from the service down to the view's level (docs/APP-CONTRACT.md 9.1, and level 4 from
// docs/DEPTH-CONTRACT.md 6.1): the breadcrumb draws it, the announcer reads its last step and the
// page title takes the journey's name. Pure.

/** One step of the path: a level and the name of what is in focus there. */
export interface Crumb {
  level: Level;
  /** The service's, journey's or stage's name, the element's title, or "Detail" at level 4. */
  name: string;
}

/**
 * The service, journey, stage and element the view is focused on, as far as its level goes and
 * as far as they exist in `state`, then "Detail" at level 4: "… › <element> › Detail". Empty when
 * the view has no service.
 */
export function focusCrumbs(state: WorkspaceState, view: ViewState): Crumb[] {
  const { serviceId, journeyId, stageId, elementId } = view.focus;
  const service = serviceId === null ? undefined : state.services[serviceId];
  if (service === undefined) {
    return [];
  }
  const crumbs: Crumb[] = [{ level: 0, name: service.name }];
  const draft = view.level < 1 || journeyId === null ? undefined : state.journeys[journeyId]?.draft;
  if (draft === undefined) {
    return crumbs;
  }
  crumbs.push({ level: 1, name: draft.journey.name });
  const stage = view.level < 2 || stageId === null ? undefined : draft.stages[stageId];
  if (stage === undefined) {
    return crumbs;
  }
  crumbs.push({ level: 2, name: stage.name });
  const element = view.level < 3 || elementId === null ? undefined : draft.elements[elementId];
  if (element === undefined) {
    return crumbs;
  }
  crumbs.push({ level: 3, name: element.title });
  if (view.level === 4) {
    crumbs.push({ level: 4, name: DETAIL_CRUMB });
  }
  return crumbs;
}

/** The name of the journey in focus, or `null` at level 0 or when it doesn't exist. */
export function focusJourneyName(state: WorkspaceState, view: ViewState): string | null {
  return focusCrumbs(state, view).find((crumb) => crumb.level === 1)?.name ?? null;
}

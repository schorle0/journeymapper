import { layoutGrid, LEVEL_METRICS } from '@journeymapper/model';
import type {
  Element,
  GridLayout,
  Id,
  JourneySnapshot,
  Lane,
  Stage,
  Touchpoint,
  WorkspaceState,
} from '@journeymapper/model';

import { gridBands, laneKindText } from '../canvas/levels/visual';
import type { Crumb } from '../shell/crumbs';
import type { ViewState } from '../view';
import { entityStageId } from '../view/entities';

// What the phone's reading view shows (VISUAL-CONTRACT 7): one journey a stage at a time, read
// from the same view state as the grid, and a stage's lanes stacked in order with the four lines
// between them, as the grid draws them. Pure: no React, no DOM.

/** What the phone shows for a view. */
export type PhoneShown =
  /** Level 0: the service's journeys, to choose one. */
  | { kind: 'service'; journeys: { id: Id; name: string }[] }
  /**
   * Levels 1 to 4: a journey, with the stage its tab shows (`null` for a journey with no stage)
   * and, at levels 3 and 4, the step whose sheet is open.
   */
  | { kind: 'journey'; journeyId: Id; stageId: Id | null; elementId: Id | null };

/** The stages of a journey in journey order (its `stageIds`), as the grid's columns go. */
export function stagesOf(snapshot: JourneySnapshot): Stage[] {
  return snapshot.journey.stageIds.flatMap((id) => {
    const stage = snapshot.stages[id];
    return stage === undefined ? [] : [stage];
  });
}

/**
 * What the phone shows for the view: at level 0 the focus service's journeys, in the service's
 * order; deeper, the focus journey and the stage the view points at. At levels 2 to 4 that is the
 * focus stage. At level 1, which focuses no stage, it is the selection's stage, else the first, so
 * the phone never moves the view by itself: only choosing a tab moves the stage focus. At levels
 * 3 and 4 the focus step's sheet is open.
 */
export function phoneShown(state: WorkspaceState, view: ViewState): PhoneShown {
  const { focus } = view;
  const snapshot =
    view.level === 0 || focus.journeyId === null
      ? undefined
      : state.journeys[focus.journeyId]?.draft;
  if (snapshot === undefined || focus.journeyId === null) {
    const service = focus.serviceId === null ? undefined : state.services[focus.serviceId];
    const journeys = (service?.journeyIds ?? []).flatMap((id) => {
      const draft = state.journeys[id]?.draft;
      return draft === undefined ? [] : [{ id, name: draft.journey.name }];
    });
    return { kind: 'service', journeys };
  }
  const stages = stagesOf(snapshot);
  const known = (id: Id | null): id is Id => id !== null && snapshot.stages[id] !== undefined;
  const selected = view.selection === null ? null : entityStageId(snapshot, view.selection);
  const stageId =
    view.level >= 2 && known(focus.stageId)
      ? focus.stageId
      : known(selected)
        ? selected
        : (stages[0]?.id ?? null);
  const elementId =
    view.level >= 3 &&
    focus.elementId !== null &&
    snapshot.elements[focus.elementId]?.stageId === stageId
      ? focus.elementId
      : null;
  return { kind: 'journey', journeyId: focus.journeyId, stageId, elementId };
}

/**
 * The breadcrumb on a phone: the service, then the journey. The stage shows as the chosen tab and
 * the step as its sheet, so the crumbs stop at the journey.
 */
export function phoneCrumbs(crumbs: readonly Crumb[]): Crumb[] {
  return crumbs.filter((crumb) => crumb.level <= 1);
}

/** One of the four lines between kinds of lane, as the grid draws it. */
export interface PhoneLine {
  kind: GridLayout['lines'][number]['kind'];
  /** "Line of visibility". */
  label: string;
}

/** One row of a stage on a phone, top to bottom. */
export type PhoneRow =
  | { kind: 'line'; line: PhoneLine }
  | {
      kind: 'lane';
      lane: Lane;
      /** The lane's kind beside its name, or `null` when the name is the kind's word. */
      kindText: string | null;
      /** The lane's steps in the stage, in slot order. */
      steps: Element[];
    }
  | { kind: 'touchpoints'; touchpoints: Touchpoint[] };

/**
 * A stage's rows, as the grid stacks them at level 2: every lane in journey order with its steps
 * in the stage, the four lines between lanes (each only where the grid draws it: lanes on both
 * sides), and the stage's touchpoints where the grid's touchpoint row goes, when the stage has
 * any. The feeling row is left out: on a phone each person step's card shows its own face. Empty
 * for a stage the journey doesn't have.
 */
export function stageRows(snapshot: JourneySnapshot, stageId: Id): PhoneRow[] {
  if (snapshot.stages[stageId] === undefined) {
    return [];
  }
  // The grid's own layout of the stage, so the lines and the touchpoints sit where it puts them.
  const layout = layoutGrid(snapshot, { metrics: LEVEL_METRICS[2], stageIds: [stageId] });
  const lines = [...layout.lines];
  const rows: PhoneRow[] = [];
  for (const band of gridBands(layout)) {
    // The lines in the gutter above this band.
    while (lines[0] !== undefined && lines[0].y < band.y) {
      const line = lines.shift();
      if (line !== undefined) {
        rows.push({ kind: 'line', line: { kind: line.kind, label: line.label } });
      }
    }
    if (band.kind === 'lane') {
      const lane = band.laneId === undefined ? undefined : snapshot.lanes[band.laneId];
      if (lane === undefined) {
        continue;
      }
      const steps = layout.cards
        .filter((card) => card.stageId === stageId && card.laneId === lane.id)
        .flatMap((card) => {
          const element = snapshot.elements[card.elementId];
          return element === undefined ? [] : [element];
        });
      rows.push({ kind: 'lane', lane, kindText: laneKindText(lane), steps });
    } else if (band.kind === 'touchpoints') {
      const cell = layout.touchpointRow?.cells.find((entry) => entry.stageId === stageId);
      const touchpoints = (cell?.touchpointIds ?? []).flatMap((id) => {
        const touchpoint = snapshot.touchpoints?.[id];
        return touchpoint === undefined ? [] : [touchpoint];
      });
      if (touchpoints.length > 0) {
        rows.push({ kind: 'touchpoints', touchpoints });
      }
    }
  }
  return rows;
}

/** The text of a lane's label: its kind, then its name ("Person · Older person"), or its name. */
export function laneLabel(row: { lane: Lane; kindText: string | null }): string {
  return row.kindText === null ? row.lane.name : `${row.kindText} · ${row.lane.name}`;
}

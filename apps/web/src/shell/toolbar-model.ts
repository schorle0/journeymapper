import type { Id, JourneySnapshot, LayoutEntity, WorkspaceState } from '@journeymapper/model';

import { keyZoomPoint } from '../canvas/geometry';
import { KEY_ZOOM_IN, KEY_ZOOM_OUT } from '../canvas/input';
import { insertionPoint } from '../editing/commands';
import { goTo, levelLayout, select, setStatusFilter, zoomAt } from '../view';
import type { Focus, Level, ViewState } from '../view';
import type { ToolbarLevel, ToolbarProps } from './Toolbar';
import type { SetView } from './use-view';
import {
  ADD_LANE_BELOW_LABEL,
  ADD_LANE_END_LABEL,
  ADD_LINK_FORM_LABEL,
  ADD_STAGE_AFTER_LABEL,
  ADD_STAGE_END_LABEL,
} from './words';

// What the canvas toolbar can do from where the view is (VISUAL-CONTRACT 5.3). Every tool is one
// the app already has: the zoom keys, N, `goTo`, the status filter, and the side panel's own forms
// for a stage, a lane and a link, which the toolbar opens by selecting what they belong to and
// pressing the panel's button.

/** A control of the side panel's for the toolbar to press once the panel shows it. */
export type PanelRequest = { kind: 'press'; label: string } | { kind: 'link' };

/** The stage an entity is in or is: an element's, a cell's, a stage itself; else none. */
export function stageOf(snapshot: JourneySnapshot, entity: LayoutEntity | null): Id | null {
  switch (entity?.kind) {
    case 'element':
      return snapshot.elements[entity.elementId]?.stageId ?? null;
    case 'cell':
    case 'stage':
    case 'segment':
      return snapshot.stages[entity.stageId] === undefined ? null : entity.stageId;
    default:
      return null;
  }
}

/** The lane an entity is in or is: an element's, a cell's, a lane itself; else none. */
export function laneOf(snapshot: JourneySnapshot, entity: LayoutEntity | null): Id | null {
  switch (entity?.kind) {
    case 'element':
      return snapshot.elements[entity.elementId]?.laneId ?? null;
    case 'cell':
    case 'lane':
      return snapshot.lanes[entity.laneId] === undefined ? null : entity.laneId;
    default:
      return null;
  }
}

/**
 * Presses the side panel's control: a button by its words, or the first field of the form for a
 * link. Nothing when the panel doesn't show it.
 */
export function pressInPanel(request: PanelRequest, root: ParentNode = document): void {
  const panel = root.querySelector<HTMLElement>('.jm-panel');
  if (panel === null) {
    return;
  }
  if (request.kind === 'link') {
    const form = Array.from(panel.querySelectorAll('form')).find(
      (candidate) => candidate.getAttribute('aria-label') === ADD_LINK_FORM_LABEL,
    );
    form?.querySelector<HTMLElement>('select, input')?.focus();
    return;
  }
  const button = Array.from(panel.querySelectorAll<HTMLButtonElement>('button')).find(
    (candidate) => candidate.textContent.trim() === request.label,
  );
  button?.click();
}

export interface ToolbarInput {
  view: ViewState;
  /** The workspace the canvas shows. */
  state: WorkspaceState;
  /** Whether the canvas can't be changed now: a preview, an overlay or a compare. */
  readOnly: boolean;
  /** Whether the side panel shows, which holds the forms for a stage, a lane and a link. */
  detailsShown: boolean;
  setView: SetView;
  /** The workspace the canvas shows, at the moment a tool is used. */
  shownState: () => WorkspaceState;
  /** Opens the canvas's new-step input, as N does. */
  onAddStep: () => void;
  /** Asks for a control of the side panel's to be pressed once it is drawn. */
  onPanel: (request: PanelRequest) => void;
}

/** The toolbar's props for the view: each tool, and whether it can be used here. */
export function toolbarProps({
  view,
  state,
  readOnly,
  detailsShown,
  setView,
  shownState,
  onAddStep,
  onPanel,
}: ToolbarInput): ToolbarProps {
  const { level, focus, selection } = view;
  const journeyId = level === 0 ? null : focus.journeyId;
  const snapshot = journeyId === null ? undefined : state.journeys[journeyId]?.draft;
  // Something can be added or linked on the grid itself, levels 1 to 3, when it can be changed.
  const editable = !readOnly && snapshot !== undefined && level >= 1 && level <= 3;
  const inPanel = editable && detailsShown;

  const stageId = snapshot === undefined ? null : stageOf(snapshot, selection);
  const laneId = snapshot === undefined ? null : laneOf(snapshot, selection);
  const go = (to: Level, partial: Partial<Focus>) => () => {
    setView((current) => goTo(current, shownState(), to, partial));
  };
  /** Selects what a panel form belongs to (or nothing, for the journey's), then presses it. */
  const viaPanel = (entity: LayoutEntity | null, request: PanelRequest) => () => {
    setView((current) => select(current, shownState(), entity));
    onPanel(request);
  };

  // The zoom level menu: the service, the journey (the selected one at level 0), the stage of the
  // selection or the focus, the selected or focus step, and that step's detail when it has some.
  const levelJourney =
    level === 0
      ? selection?.kind === 'journey' || selection?.kind === 'segment'
        ? selection.journeyId
        : null
      : focus.journeyId;
  const levelStage = stageId ?? (level >= 2 ? focus.stageId : null);
  const levelElement =
    selection?.kind === 'element' ? selection.elementId : level >= 3 ? focus.elementId : null;
  const element =
    levelElement === null || snapshot === undefined ? undefined : snapshot.elements[levelElement];
  const elementFocus: Focus | null =
    element === undefined ? null : { ...focus, stageId: element.stageId, elementId: element.id };
  const levels: ToolbarLevel[] = [
    { level: 0, enabled: true, go: go(0, {}) },
    { level: 1, enabled: levelJourney !== null, go: go(1, { journeyId: levelJourney }) },
    {
      level: 2,
      enabled: snapshot !== undefined && levelStage !== null,
      go: go(2, { stageId: levelStage }),
    },
    {
      level: 3,
      enabled: elementFocus !== null,
      go: go(3, {
        stageId: elementFocus?.stageId ?? null,
        elementId: elementFocus?.elementId ?? null,
      }),
    },
    {
      level: 4,
      enabled: elementFocus !== null && levelLayout(state, 4, elementFocus) !== null,
      go: go(4, {
        stageId: elementFocus?.stageId ?? null,
        elementId: elementFocus?.elementId ?? null,
      }),
    },
  ];

  const zoom = (factor: number) => () => {
    setView((current) => {
      const now = shownState();
      return zoomAt(current, now, factor, keyZoomPoint(current, now));
    });
  };

  const canAddStep =
    snapshot !== undefined &&
    editable &&
    level <= 2 &&
    insertionPoint(snapshot, selection) !== null;

  return {
    level,
    scale: view.camera.scale,
    levels,
    onZoomOut: zoom(KEY_ZOOM_OUT),
    onZoomIn: zoom(KEY_ZOOM_IN),
    filter: view.filter ?? 'everything',
    onFilter: (filter) => {
      setView((current) => setStatusFilter(current, shownState(), filter));
    },
    add: {
      step: canAddStep ? onAddStep : null,
      stage: !inPanel
        ? null
        : stageId === null
          ? viaPanel(null, { kind: 'press', label: ADD_STAGE_END_LABEL })
          : viaPanel({ kind: 'stage', stageId }, { kind: 'press', label: ADD_STAGE_AFTER_LABEL }),
      lane: !inPanel
        ? null
        : laneId === null
          ? viaPanel(null, { kind: 'press', label: ADD_LANE_END_LABEL })
          : viaPanel({ kind: 'lane', laneId }, { kind: 'press', label: ADD_LANE_BELOW_LABEL }),
    },
    link:
      inPanel && selection?.kind === 'element'
        ? () => {
            onPanel({ kind: 'link' });
          }
        : null,
  };
}

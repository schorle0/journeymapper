import { useEffect, useRef } from 'react';
import type {
  Actor,
  Command,
  Element as BlueprintElement,
  Id,
  Investigation,
  JourneySnapshot,
  JourneyState,
  Lane,
  LayoutEntity,
  Stage,
  WorkspaceState,
} from '@journeymapper/model';

import type { ExpandedCardHistory } from '../details';
import type { PanelGaps } from './BranchesAndGaps';
import { CellPanel } from './CellPanel';
import { PanelTitle } from './controls';
import { ElementPanel } from './ElementPanel';
import type { SelectInvestigation, SetInvestigationStatus } from './ElementInvestigations';
import { JourneyPanel } from './JourneyPanel';
import { LanePanel } from './LanePanel';
import { StagePanel } from './StagePanel';
import { TouchpointPanel } from './TouchpointPanel';
import type { PanelActions, PanelSendResult } from './types';
import './SidePanel.css';

export type { PanelSendResult } from './types';

export interface SidePanelProps {
  state: WorkspaceState;
  /** The focus journey. At level 0 a selected journey is used instead. */
  journeyId: Id | null;
  selection: LayoutEntity | null;
  /** The current time, as an ISO date and time. */
  now: string;
  /** The selected element's history, loaded by the shell. */
  history: ExpandedCardHistory;
  /** Sends to the journey the panel shows (see `panelJourneyId`). */
  send: (commands: Command[]) => Promise<PanelSendResult>;
  /** The shell opens the confirmation dialog. */
  onRequestDelete: (entity: LayoutEntity) => void;
  /** Selects something new, such as what was just added. */
  onSelect: (entity: LayoutEntity) => void;
  /** Increases when the canvas asks to edit: the element's title field takes focus. */
  editRequest: number;
  newId: () => Id;
  actor: Actor;
  /**
   * At level 3, the gaps on the journey's official version and a way to show the branches behind
   * them (BRANCH-CONTRACT 6.3): the element panel lists those on its element under `Branches and
   * gaps`. Left out elsewhere.
   */
  gaps?: PanelGaps;
  /**
   * At level 3, every investigation and what to do with one (DECISION-CONTRACT 6.5): the element
   * panel lists those on its element under `Investigations`, with their status buttons, and
   * leaves the section out when there are none. Left out elsewhere.
   */
  investigations?: readonly Investigation[];
  onSetInvestigationStatus?: SetInvestigationStatus;
  onSelectInvestigation?: SelectInvestigation;
  /**
   * The touchpoint chosen from its chip in the grid's touchpoint row (VISUAL-CONTRACT 5.2, 5.5):
   * while there is one, the panel shows it in place of the selection, with every step that places
   * it, each leading to its step through `onSelect`. None by default.
   */
  touchpointId?: Id | null;
}

/**
 * The journey the panel shows: the journey of a selected `journey` or `segment` (level 0), else
 * the focus journey. The shell sends to this journey, so it uses the same rule.
 */
export function panelJourneyId(selection: LayoutEntity | null, journeyId: Id | null): Id | null {
  return selection?.kind === 'journey' || selection?.kind === 'segment'
    ? selection.journeyId
    : journeyId;
}

/** What the panel shows for a selection, with the records it found. */
type Resolved =
  | { kind: 'element'; element: BlueprintElement }
  | { kind: 'stage'; stage: Stage }
  | { kind: 'lane'; lane: Lane }
  | { kind: 'cell'; stage: Stage; lane: Lane }
  | { kind: 'journey' };

/**
 * Finds the selection in the journey. Nothing selected, a selected journey or segment, and a
 * selection that is no longer there (it was deleted, say) all show the journey.
 */
function resolve(draft: JourneySnapshot, selection: LayoutEntity | null): Resolved {
  switch (selection?.kind) {
    case 'element': {
      const element = draft.elements[selection.elementId];
      return element === undefined ? { kind: 'journey' } : { kind: 'element', element };
    }
    case 'stage': {
      const stage = draft.stages[selection.stageId];
      return stage === undefined ? { kind: 'journey' } : { kind: 'stage', stage };
    }
    case 'lane': {
      const lane = draft.lanes[selection.laneId];
      return lane === undefined ? { kind: 'journey' } : { kind: 'lane', lane };
    }
    case 'cell': {
      const stage = draft.stages[selection.stageId];
      const lane = draft.lanes[selection.laneId];
      return stage === undefined || lane === undefined
        ? { kind: 'journey' }
        : { kind: 'cell', stage, lane };
    }
    case 'journey':
    case 'segment':
    case undefined:
      return { kind: 'journey' };
  }
}

/** Tells one thing the panel shows from another; each is mounted with it as its `key`. */
function resolvedKey(resolved: Resolved, journeyId: Id): string {
  switch (resolved.kind) {
    case 'element':
      return `element-${resolved.element.id}`;
    case 'stage':
      return `stage-${resolved.stage.id}`;
    case 'lane':
      return `lane-${resolved.lane.id}`;
    case 'cell':
      return `cell-${resolved.stage.id}-${resolved.lane.id}`;
    case 'journey':
      return `journey-${journeyId}`;
  }
}

interface ShownProps extends PanelActions {
  state: WorkspaceState;
  journey: JourneyState;
  resolved: Resolved;
  shownKey: string;
  history: ExpandedCardHistory;
  editRequest: number;
  gaps: PanelGaps | undefined;
  investigations: readonly Investigation[] | undefined;
  onSetInvestigationStatus: SetInvestigationStatus | undefined;
  onSelectInvestigation: SelectInvestigation | undefined;
}

/** The panel for what was resolved. A new key starts fresh forms. */
function Shown({
  state,
  journey,
  resolved,
  shownKey,
  history,
  editRequest,
  gaps,
  investigations,
  onSetInvestigationStatus,
  onSelectInvestigation,
  ...actions
}: ShownProps) {
  const { draft, records } = journey;
  switch (resolved.kind) {
    case 'element':
      return (
        <ElementPanel
          key={shownKey}
          element={resolved.element}
          state={state}
          snapshot={draft}
          records={records}
          history={history}
          editRequest={editRequest}
          gaps={gaps}
          investigations={investigations}
          onSetInvestigationStatus={onSetInvestigationStatus}
          onSelectInvestigation={onSelectInvestigation}
          {...actions}
        />
      );
    case 'stage':
      return (
        <StagePanel
          key={shownKey}
          stage={resolved.stage}
          snapshot={draft}
          records={records}
          {...actions}
        />
      );
    case 'lane':
      return <LanePanel key={shownKey} lane={resolved.lane} snapshot={draft} {...actions} />;
    case 'cell':
      return (
        <CellPanel
          key={shownKey}
          stage={resolved.stage}
          lane={resolved.lane}
          snapshot={draft}
          {...actions}
        />
      );
    case 'journey':
      return <JourneyPanel key={shownKey} journey={journey} {...actions} />;
  }
}

/**
 * The side panel (contract 9.6): shows and edits whatever is selected, an element, a stage, a
 * lane, a cell or the journey, by building commands and handing them to `send`; or, while a
 * touchpoint is chosen in the grid, that touchpoint (VISUAL-CONTRACT 5.5). It fetches nothing;
 * everything arrives through its props.
 */
export function SidePanel({
  state,
  journeyId,
  selection,
  now,
  history,
  send,
  onRequestDelete,
  onSelect,
  editRequest,
  newId,
  actor,
  gaps,
  investigations,
  onSetInvestigationStatus,
  onSelectInvestigation,
  touchpointId = null,
}: SidePanelProps) {
  const shownId = panelJourneyId(selection, journeyId);
  const journey = shownId === null ? undefined : state.journeys[shownId];
  const resolved = journey === undefined ? null : resolve(journey.draft, selection);
  const touchpoint = journey === undefined ? null : touchpointId;
  const shownKey =
    resolved === null || shownId === null
      ? null
      : touchpoint === null
        ? resolvedKey(resolved, shownId)
        : `touchpoint-${touchpoint}`;

  // The panel scrolls by itself, so showing something else starts at its top rather than
  // wherever the last thing was scrolled to.
  const aside = useRef<HTMLElement>(null);
  useEffect(() => {
    if (aside.current !== null) {
      aside.current.scrollTop = 0;
    }
  }, [shownKey]);

  return (
    <aside ref={aside} className="jm-panel" aria-label="Details">
      {journey === undefined || resolved === null || shownKey === null ? (
        <>
          <PanelTitle>Details</PanelTitle>
          <p className="jm-panel__note">Choose a journey to see its details.</p>
        </>
      ) : touchpoint !== null ? (
        <TouchpointPanel
          key={shownKey}
          touchpointId={touchpoint}
          snapshot={journey.draft}
          onSelect={onSelect}
        />
      ) : (
        <Shown
          state={state}
          journey={journey}
          resolved={resolved}
          shownKey={shownKey}
          history={history}
          editRequest={editRequest}
          gaps={gaps}
          investigations={investigations}
          onSetInvestigationStatus={onSetInvestigationStatus}
          onSelectInvestigation={onSelectInvestigation}
          send={send}
          newId={newId}
          now={now}
          actor={actor}
          onSelect={onSelect}
          onRequestDelete={onRequestDelete}
        />
      )}
    </aside>
  );
}

import { render } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { applyAll, applyToWorkspace, encodeUlid, LOCAL_USER } from '@journeymapper/model';
import type {
  Command,
  Element as BlueprintElement,
  Id,
  JourneySnapshot,
  JourneyState,
  Lane,
  LayoutEntity,
  Stage,
  WorkspaceState,
} from '@journeymapper/model';

import type { ExpandedCardHistory } from '../details';
import { SidePanel } from './SidePanel';
import type { PanelSendResult, SidePanelProps } from './SidePanel';

// Helpers for the panel's tests. They hold no test framework code and no seed import, so the
// app's own type-check (which leaves out *.test files) can compile this file.

/** The time the tests run at; the same as the seed's own "now". */
export const NOW = '2026-10-17T12:00:00.000Z';

export const NO_HISTORY: ExpandedCardHistory = { entries: [], loading: false, error: null };

/** Ids that are valid ULIDs and differ from one call to the next. */
export function idFactory(): () => Id {
  let counter = 0;
  return () => {
    counter += 1;
    const random = new Uint8Array(10);
    random[9] = counter;
    return encodeUlid(1_000, random);
  };
}

export interface RecordingSend {
  send: (commands: Command[]) => Promise<PanelSendResult>;
  /** The commands of each call, in order. */
  calls: Command[][];
}

/** A `send` that records what it is given and answers with `result`. */
export function recordingSend(result: PanelSendResult = { ok: true }): RecordingSend {
  const calls: Command[][] = [];
  return {
    calls,
    send: (commands) => {
      calls.push(commands);
      return Promise.resolve(result);
    },
  };
}

export interface PendingSend extends RecordingSend {
  /** Answers the call that is waiting. */
  release: (result?: PanelSendResult) => void;
}

/** A `send` that waits until the test releases it, to look at the form while it is in flight. */
export function pendingSend(): PendingSend {
  const calls: Command[][] = [];
  let answer: (result: PanelSendResult) => void = () => undefined;
  return {
    calls,
    send: (commands) => {
      calls.push(commands);
      return new Promise((resolve) => {
        answer = resolve;
      });
    },
    release: (result = { ok: true }) => {
      answer(result);
    },
  };
}

/** A `send` that applies the commands to the draft, so the model's own errors come back. */
export function modelSend(draft: JourneySnapshot): RecordingSend {
  const calls: Command[][] = [];
  return {
    calls,
    send: (commands) => {
      calls.push(commands);
      const result = applyAll(draft, commands, LOCAL_USER);
      return Promise.resolve(
        result.ok ? { ok: true } : { ok: false, message: result.error.message },
      );
    },
  };
}

/** The model's verdict on commands sent to a draft: `null` when it accepts them all. */
export function rejection(draft: JourneySnapshot, commands: Command[]): string | null {
  const result = applyAll(draft, commands, LOCAL_USER);
  return result.ok ? null : result.error.message;
}

export function journeyOf(state: WorkspaceState, journeyId: Id): JourneyState {
  const journey = state.journeys[journeyId];
  if (journey === undefined) {
    throw new Error(`Expected the workspace to hold the journey ${journeyId}.`);
  }
  return journey;
}

/** The workspace after applying commands to one journey; throws if the model refuses. */
export function withCommands(
  state: WorkspaceState,
  journeyId: Id,
  commands: Command[],
): WorkspaceState {
  const result = applyToWorkspace(state, journeyId, commands, LOCAL_USER);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.state;
}

/**
 * The commands that remove every source an element has. The seed gives some steps their own
 * (seed/src/frailty.ts), so a test of the source editor that starts from a step with none or with
 * exactly the sources it adds takes the seed's off first.
 */
export function removeSourcesCommands(draft: JourneySnapshot, elementId: Id): Command[] {
  return (draft.elements[elementId]?.sources ?? []).map((source): Command => ({
    type: 'removeSource',
    sourceId: source.id,
  }));
}

function found<T>(item: T | undefined, what: string): T {
  if (item === undefined) {
    throw new Error(`Expected the journey to hold ${what}.`);
  }
  return item;
}

export function elementTitled(draft: JourneySnapshot, title: string): BlueprintElement {
  return found(
    Object.values(draft.elements).find((element) => element.title === title),
    `the element "${title}"`,
  );
}

export function stageNamed(draft: JourneySnapshot, name: string): Stage {
  return found(
    Object.values(draft.stages).find((stage) => stage.name === name),
    `the stage "${name}"`,
  );
}

export function laneNamed(draft: JourneySnapshot, name: string): Lane {
  return found(
    Object.values(draft.lanes).find((lane) => lane.name === name),
    `the lane "${name}"`,
  );
}

/** The panel's props with quiet defaults. */
export function panelProps(
  state: WorkspaceState,
  journeyId: Id | null,
  overrides: Partial<SidePanelProps> = {},
): SidePanelProps {
  return {
    state,
    journeyId,
    selection: null,
    now: NOW,
    history: NO_HISTORY,
    send: recordingSend().send,
    onRequestDelete: () => undefined,
    onSelect: () => undefined,
    editRequest: 0,
    newId: idFactory(),
    actor: LOCAL_USER,
    ...overrides,
  };
}

/** The rendered panel, with `update` to render it again with different props. */
export type PanelView = RenderResult & { update: (next: Partial<SidePanelProps>) => void };

export function renderPanel(
  state: WorkspaceState,
  journeyId: Id | null,
  overrides: Partial<SidePanelProps> = {},
): PanelView {
  let props = panelProps(state, journeyId, overrides);
  const view = render(<SidePanel {...props} />);
  return {
    ...view,
    update: (next: Partial<SidePanelProps>) => {
      props = { ...props, ...next };
      view.rerender(<SidePanel {...props} />);
    },
  };
}

export const elementEntity = (element: BlueprintElement): LayoutEntity => ({
  kind: 'element',
  elementId: element.id,
});
export const stageEntity = (stage: Stage): LayoutEntity => ({ kind: 'stage', stageId: stage.id });
export const laneEntity = (lane: Lane): LayoutEntity => ({ kind: 'lane', laneId: lane.id });

import type { Id, Investigation, WorkspaceState } from '@journeymapper/model';

import { InvestigationsList } from '../decisions/InvestigationsList';
import { STATUS_FAILED_TEXT } from '../decisions/panel-words';
import type { ActionResult } from '../decisions/types';
import { INVESTIGATIONS_HEADING } from './words';
import './ElementInvestigations.css';

/** Moves an investigation to a new status: done, or the server's message. */
export type SetInvestigationStatus = (
  id: Id,
  status: Investigation['status'],
) => Promise<ActionResult>;

/** Selects an investigation. */
export type SelectInvestigation = (investigation: Investigation) => void;

export interface ElementInvestigationsProps {
  /** Every investigation; the section keeps the ones on its element. */
  investigations: readonly Investigation[];
  elementId: Id;
  /** Names the steps the investigations are on. */
  state: WorkspaceState;
  /** The time now, for what is overdue. */
  now: string;
  onSetStatus?: SetInvestigationStatus;
  onSelect?: SelectInvestigation;
}

/** A change with nowhere to go says so in the list's own words, rather than doing nothing. */
const NO_STATUS_CHANGE = (): Promise<ActionResult> =>
  Promise.resolve({ ok: false, message: STATUS_FAILED_TEXT });

/**
 * Level 3's `Investigations`: the investigations on this element, open and reporting first, each
 * with the Decisions panel's words and its status buttons. Nothing at all when the element has
 * none, as for the panel's other sections.
 */
export function ElementInvestigations({
  investigations,
  elementId,
  state,
  now,
  onSetStatus = NO_STATUS_CHANGE,
  onSelect = () => undefined,
}: ElementInvestigationsProps) {
  const here = investigations.filter((investigation) => investigation.elementId === elementId);
  if (here.length === 0) {
    return null;
  }
  return (
    <section
      className="jm-panel__section jm-panel-investigations"
      aria-label={INVESTIGATIONS_HEADING}
    >
      <InvestigationsList
        heading={INVESTIGATIONS_HEADING}
        investigations={here}
        state={state}
        now={now}
        onSetStatus={onSetStatus}
        onSelect={onSelect}
      />
    </section>
  );
}

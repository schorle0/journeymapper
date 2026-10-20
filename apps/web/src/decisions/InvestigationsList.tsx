import { officialVersion } from '@journeymapper/model';
import type { GapView, Id, Investigation, WorkspaceState } from '@journeymapper/model';
import { useId, useRef, useState } from 'react';

import { Button, FormError } from '../panel/controls.js';
import {
  CLOSE_INVESTIGATION_LABEL,
  dueText,
  gapInText,
  INVESTIGATION_STATUS_TEXT,
  INVESTIGATIONS_EMPTY_TEXT,
  isOverdue,
  MARK_REPORTING_LABEL,
  NO_DUE_DATE_TEXT,
  NO_STEP_TEXT,
  ownerText,
  SAVING_LABEL,
  STATUS_FAILED_TEXT,
} from './panel-words.js';
import type { ActionResult } from './types.js';
import './DecisionsPanel.css';

export interface InvestigationsListProps {
  /** The investigations to show, already filtered by the parent, in any order. */
  investigations: readonly Investigation[];
  /** Names the steps the investigations are on. */
  state: WorkspaceState;
  /** The time now, for what is overdue. */
  now: string;
  /** Moves an investigation to a new status. */
  onSetStatus: (id: Id, status: Investigation['status']) => Promise<ActionResult>;
  /** Selects an investigation: the shell goes to its element. */
  onSelect: (investigation: Investigation) => void;
  /** A heading above the list, for where the tab's own name isn't there to say what it is. */
  heading?: string;
  /**
   * The gaps on the official versions, to name the stage of an investigation that is on a gap
   * with no step of its own. Without them such an investigation reads "No step".
   */
  gaps?: readonly GapView[];
}

/** Time of an ISO datetime, in milliseconds. */
function time(iso: string): number {
  return Date.parse(iso);
}

/**
 * Open and reporting investigations first, then closed ones; within each, by due date (none
 * last), then when they were opened, then by id.
 */
function sortInvestigations(investigations: readonly Investigation[]): Investigation[] {
  const byDue = (a: Investigation, b: Investigation): number => {
    if (a.dueAt === undefined || b.dueAt === undefined) {
      return Number(a.dueAt === undefined) - Number(b.dueAt === undefined);
    }
    return time(a.dueAt) - time(b.dueAt);
  };
  return [...investigations].sort(
    (a, b) =>
      Number(a.status === 'closed') - Number(b.status === 'closed') ||
      byDue(a, b) ||
      time(a.openedAt) - time(b.openedAt) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/**
 * The title of the step an investigation is on, from the official version or else the draft;
 * "A gap in <stage>" for one on a gap that has no step; else "No step".
 */
function stepText(
  investigation: Investigation,
  state: WorkspaceState,
  gaps: readonly GapView[],
): string {
  const { elementId, gapId, journeyId } = investigation;
  if (elementId !== undefined) {
    const title =
      officialVersion(state, journeyId)?.snapshot.elements[elementId]?.title ??
      state.journeys[journeyId]?.draft.elements[elementId]?.title;
    if (title !== undefined) {
      return title;
    }
  }
  if (gapId !== undefined) {
    const stageName = gaps.find((view) => view.gap.id === gapId)?.stageName;
    if (stageName !== undefined && stageName !== '') {
      return gapInText(stageName);
    }
  }
  return NO_STEP_TEXT;
}

/**
 * One investigation: its hypothesis as a button that selects it, its step, owner, due date and
 * status in words, and the buttons its status allows. A failed change shows the server's message
 * under it.
 */
function InvestigationItem({
  investigation,
  state,
  now,
  gaps,
  onSetStatus,
  onSelect,
}: {
  investigation: Investigation;
  state: WorkspaceState;
  now: string;
  gaps: readonly GapView[];
  onSetStatus: (id: Id, status: Investigation['status']) => Promise<ActionResult>;
  onSelect: (investigation: Investigation) => void;
}) {
  const titleId = useId();
  /** The status being moved to while a change is on its way. */
  const [pending, setPending] = useState<Investigation['status'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A second click can land before the disabled buttons have rendered.
  const inFlight = useRef(false);
  const { status, dueAt } = investigation;

  async function move(next: Investigation['status']): Promise<void> {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setPending(next);
    setError(null);
    let result: ActionResult;
    try {
      result = await onSetStatus(investigation.id, next);
    } catch (thrown) {
      result = {
        ok: false,
        message: thrown instanceof Error ? thrown.message : STATUS_FAILED_TEXT,
      };
    }
    inFlight.current = false;
    setPending(null);
    if (!result.ok) {
      setError(result.message);
    }
  }

  const busy = pending !== null;
  return (
    <li className="jm-investigation-item">
      <button
        type="button"
        id={titleId}
        className="jm-investigation-item__title"
        onClick={() => {
          onSelect(investigation);
        }}
      >
        {investigation.hypothesis}
      </button>
      <p className="jm-investigation-item__meta">
        <span>{stepText(investigation, state, gaps)}</span>{' '}
        <span>{ownerText(investigation.ownerRole)}</span>{' '}
        <span
          className={
            dueAt !== undefined && isOverdue(dueAt, status, now)
              ? 'jm-investigation-item__overdue'
              : undefined
          }
        >
          {dueAt === undefined ? NO_DUE_DATE_TEXT : dueText(dueAt, status, now)}
        </span>{' '}
        <span className="jm-investigation-item__status">{INVESTIGATION_STATUS_TEXT[status]}</span>
      </p>
      {status !== 'closed' && (
        <div className="jm-investigation-item__actions">
          {status === 'open' && (
            <Button
              aria-describedby={titleId}
              disabled={busy}
              onClick={() => {
                void move('reporting');
              }}
            >
              {pending === 'reporting' ? SAVING_LABEL : MARK_REPORTING_LABEL}
            </Button>
          )}
          <Button
            aria-describedby={titleId}
            disabled={busy}
            onClick={() => {
              void move('closed');
            }}
          >
            {pending === 'closed' ? SAVING_LABEL : CLOSE_INVESTIGATION_LABEL}
          </Button>
        </div>
      )}
      <FormError message={error} />
    </li>
  );
}

/**
 * Investigations (DECISION-CONTRACT 6.5), for the Decisions panel's Investigations tab and, with a
 * heading, for an element's side panel: the list it is given, open and reporting first, then
 * closed. Each shows its hypothesis, step, owner role, due date (Overdue once it has passed, until
 * the investigation is closed) and status in words, with Mark as reporting and Close as its
 * status allows. It fetches nothing; everything arrives through its props.
 */
export function InvestigationsList({
  investigations,
  state,
  now,
  onSetStatus,
  onSelect,
  heading,
  gaps = [],
}: InvestigationsListProps) {
  return (
    <div className="jm-investigations">
      {heading !== undefined && <h3 className="jm-decisions__heading">{heading}</h3>}
      {investigations.length === 0 ? (
        <p className="jm-decisions__note">{INVESTIGATIONS_EMPTY_TEXT}</p>
      ) : (
        <ul className="jm-decisions__list">
          {sortInvestigations(investigations).map((investigation) => (
            <InvestigationItem
              key={investigation.id}
              investigation={investigation}
              state={state}
              now={now}
              gaps={gaps}
              onSetStatus={onSetStatus}
              onSelect={onSelect}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

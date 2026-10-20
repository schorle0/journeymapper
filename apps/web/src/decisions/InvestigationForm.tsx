import type { Id } from '@journeymapper/model';
import { useId, useRef, useState } from 'react';
import type { KeyboardEvent, SubmitEvent } from 'react';

import { Button, FormError, TextField } from '../panel/controls.js';
import {
  CANCEL_LABEL,
  DUE_DATE_LABEL,
  dueDateToIso,
  HYPOTHESIS_BLANK_TEXT,
  HYPOTHESIS_LABEL,
  HYPOTHESIS_MAX_LENGTH,
  HYPOTHESIS_TOO_LONG_TEXT,
  INVESTIGATION_FORM_HEADING,
  OPEN_FAILED_TEXT,
  OPEN_INVESTIGATION_LABEL,
  OPENING_LABEL,
  OWNER_ROLE_BLANK_TEXT,
  OWNER_ROLE_LABEL,
  OWNER_ROLE_MAX_LENGTH,
  OWNER_ROLE_TOO_LONG_TEXT,
} from './panel-words.js';
import type { ActionResult, InvestigationInput } from './types.js';
import './DecisionsPanel.css';

export interface InvestigationFormProps {
  /** The journey the investigation is on. */
  journeyId: Id;
  /** The gap it comes from, when it comes from one. */
  gapId?: Id;
  /** The element it is about, when it is about one. */
  elementId?: Id;
  /** Opens the investigation. The caller closes the form once it is open. */
  onSubmit: (input: InvestigationInput) => Promise<ActionResult>;
  onCancel: () => void;
  /** A line saying what the investigation is about, such as the gap's title. */
  context?: string;
}

/** What is wrong with each field, until the person changes it. */
interface Problems {
  hypothesis?: string;
  ownerRole?: string;
}

/**
 * "Open an investigation" (DECISION-CONTRACT 6.5): the hypothesis to test, the role that owns it
 * and an optional due date, which is sent as that day at 00:00 UTC. A blank hypothesis or role,
 * and one that is too long, is said in words under its field and sends nothing. A failed send
 * shows the server's message and keeps what was typed; a successful one empties the form and
 * does nothing else, so the caller decides what comes next. Escape cancels, unless a send is on
 * its way.
 */
export function InvestigationForm({
  journeyId,
  gapId,
  elementId,
  onSubmit,
  onCancel,
  context,
}: InvestigationFormProps) {
  const headingId = useId();
  const hypothesisId = useId();
  const dueId = useId();
  const [hypothesis, setHypothesis] = useState('');
  const [ownerRole, setOwnerRole] = useState('');
  const [due, setDue] = useState('');
  const [problems, setProblems] = useState<Problems>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A second submit can land before the disabled button has rendered.
  const inFlight = useRef(false);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (inFlight.current) {
      return;
    }
    const trimmedHypothesis = hypothesis.trim();
    const trimmedRole = ownerRole.trim();
    const found: Problems = {};
    if (trimmedHypothesis === '') {
      found.hypothesis = HYPOTHESIS_BLANK_TEXT;
    } else if (trimmedHypothesis.length > HYPOTHESIS_MAX_LENGTH) {
      found.hypothesis = HYPOTHESIS_TOO_LONG_TEXT;
    }
    if (trimmedRole === '') {
      found.ownerRole = OWNER_ROLE_BLANK_TEXT;
    } else if (trimmedRole.length > OWNER_ROLE_MAX_LENGTH) {
      found.ownerRole = OWNER_ROLE_TOO_LONG_TEXT;
    }
    setProblems(found);
    setError(null);
    if (found.hypothesis !== undefined || found.ownerRole !== undefined) {
      return;
    }

    const dueAt = dueDateToIso(due);
    const input: InvestigationInput = {
      journeyId,
      ...(gapId === undefined ? {} : { gapId }),
      ...(elementId === undefined ? {} : { elementId }),
      hypothesis: trimmedHypothesis,
      ownerRole: trimmedRole,
      ...(dueAt === undefined ? {} : { dueAt }),
    };
    inFlight.current = true;
    setBusy(true);
    let result: ActionResult;
    try {
      result = await onSubmit(input);
    } catch (thrown) {
      result = { ok: false, message: thrown instanceof Error ? thrown.message : OPEN_FAILED_TEXT };
    }
    inFlight.current = false;
    setBusy(false);
    if (result.ok) {
      setHypothesis('');
      setOwnerRole('');
      setDue('');
    } else {
      setError(result.message);
    }
  }

  function cancelOnEscape(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      // The canvas treats Esc as "zoom out", and the panel closes on it; here it only closes this
      // form, and not while the investigation is on its way, as the Cancel button is disabled too.
      event.stopPropagation();
      if (!busy) {
        onCancel();
      }
    }
  }

  return (
    <form
      className="jm-investigation-form"
      aria-labelledby={headingId}
      // The form checks the fields itself and says what is wrong in words, under each one.
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      onKeyDown={cancelOnEscape}
    >
      <h3 id={headingId} className="jm-investigation-form__heading">
        {INVESTIGATION_FORM_HEADING}
      </h3>
      {context !== undefined && <p className="jm-investigation-form__context">{context}</p>}
      <div className="jm-panel-field jm-panel-field--required">
        <label className="jm-panel-field__label" htmlFor={hypothesisId}>
          {HYPOTHESIS_LABEL}
        </label>
        <textarea
          id={hypothesisId}
          className="jm-panel-field__control"
          rows={4}
          value={hypothesis}
          required
          autoFocus
          aria-invalid={problems.hypothesis === undefined ? undefined : true}
          onChange={(event) => {
            setHypothesis(event.target.value);
            setProblems((before) => ({ ...before, hypothesis: undefined }));
            setError(null);
          }}
        />
      </div>
      <FormError message={problems.hypothesis ?? null} />
      <TextField
        label={OWNER_ROLE_LABEL}
        value={ownerRole}
        onChange={(value) => {
          setOwnerRole(value);
          setProblems((before) => ({ ...before, ownerRole: undefined }));
          setError(null);
        }}
        required
        invalid={problems.ownerRole !== undefined}
      />
      <FormError message={problems.ownerRole ?? null} />
      <div className="jm-panel-field">
        <label className="jm-panel-field__label" htmlFor={dueId}>
          {DUE_DATE_LABEL}
        </label>
        <input
          id={dueId}
          className="jm-panel-field__control"
          type="date"
          value={due}
          onChange={(event) => {
            setDue(event.target.value);
            setError(null);
          }}
        />
      </div>
      <FormError message={error} />
      <div className="jm-investigation-form__actions">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? OPENING_LABEL : OPEN_INVESTIGATION_LABEL}
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          {CANCEL_LABEL}
        </Button>
      </div>
    </form>
  );
}

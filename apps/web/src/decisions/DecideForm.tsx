import { useEffect, useId, useRef, useState } from 'react';
import type { Decision, JourneySnapshot, Proposal, ProposalReview } from '@journeymapper/model';

import { ConfirmDialog } from '../panel';
import { Button, FormError } from '../panel/controls';
import { decideInputOf, decideProblems, stepOptions } from './proposal-model';
import type { DecideFields, DecideProblems } from './proposal-model';
import {
  DECIDE_HEADING,
  DUE_DATE_LABEL,
  HYPOTHESIS_LABEL,
  LOOP_LEGEND,
  LOOP_OPTION_TEXT,
  MERGE_CONFIRM_MESSAGE,
  mergeConfirmTitle,
  NO_STEP_OPTION,
  OUTCOME_LEGEND,
  outcomeOptionText,
  OWNER_ROLE_LABEL,
  RELEASE_NOTE_LABEL,
  REQUEST_FAILED_TEXT,
  SENDING_LABEL,
  STEP_LABEL,
  submitLabel,
  suggestedLoopText,
  WHY_DECIDED_LABEL,
} from './proposal-words';
import type { ActionResult, DecideInput } from './types';
import './DecideForm.css';

const OUTCOMES: readonly Decision['outcome'][] = ['merge', 'decline', 'investigate'];
const LOOPS: readonly Decision['loop'][] = ['single', 'double', 'triple'];

// --- A field with its problem -------------------------------------------------------------------

export interface FormFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** A text area rather than a one-line input. */
  multiline?: boolean;
  rows?: number;
  /** The input's type, for a one-line field. */
  type?: 'text' | 'date';
  required?: boolean;
  disabled?: boolean;
  /** What is wrong with the value: shown under the field, tied to it, and the field marked invalid. */
  problem?: string;
}

/**
 * A labelled field with its problem under it (APP-CONTRACT 6.2, 9.6): the problem is tied to the
 * control with `aria-describedby` and the control says `aria-invalid`, so a screen reader hears it
 * once the form moves the focus there. The edit form of the proposal view uses it too.
 */
export function FormField({
  label,
  value,
  onChange,
  multiline = false,
  rows = 4,
  type = 'text',
  required = false,
  disabled = false,
  problem,
}: FormFieldProps) {
  const id = useId();
  const problemId = useId();
  const shared = {
    id,
    className: 'jm-panel-field__control',
    value,
    required,
    disabled,
    'aria-invalid': problem === undefined ? undefined : true,
    'aria-describedby': problem === undefined ? undefined : problemId,
  } as const;
  return (
    <div className={required ? 'jm-panel-field jm-panel-field--required' : 'jm-panel-field'}>
      <label className="jm-panel-field__label" htmlFor={id}>
        {label}
      </label>
      {multiline ? (
        <textarea
          {...shared}
          rows={rows}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      ) : (
        <input
          {...shared}
          type={type}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
      )}
      {problem !== undefined && (
        <p id={problemId} className="jm-field-problem">
          {problem}
        </p>
      )}
    </div>
  );
}

// --- The form ----------------------------------------------------------------------------------

export interface DecideFormProps {
  /** The open proposal decided on; its title is the release note until the person changes it. */
  proposal: Proposal;
  /** Its review: the next version, the suggested loop, what blocks a merge, the steps it touches. */
  review: ProposalReview;
  /** The journey's draft, for the steps an investigation can be on; `null` when the journey is gone. */
  draft: JourneySnapshot | null;
  /** Sends the decision. The form has checked the fields, and asked first for a merge. */
  onDecide: (input: DecideInput) => Promise<ActionResult>;
  /** While something else is in flight: every control is disabled. */
  busy?: boolean;
}

/** The fields before the person touches them. `null` follows the review or the proposal. */
interface FormState {
  outcome: Decision['outcome'];
  rationale: string;
  loop: Decision['loop'] | null;
  note: string | null;
  hypothesis: string;
  ownerRole: string;
  dueDate: string;
  elementId: string;
}

const EMPTY: FormState = {
  outcome: 'merge',
  rationale: '',
  loop: null,
  note: null,
  hypothesis: '',
  ownerRole: '',
  dueDate: '',
  elementId: '',
};

/**
 * Deciding on an open proposal (DECISION-CONTRACT 6.3, the Decide bullet): merge, decline or
 * investigate first, with why and a loop level. The suggested loop is ticked, and the release note
 * is the proposal's title, until the person picks or writes their own. The button says what it
 * does; a merge is disabled with the review's `blocked` words beside it, and asks first. Problems
 * show under their fields and the focus goes to the first; the server's message shows in an
 * alert above the button.
 */
export function DecideForm({ proposal, review, draft, onDecide, busy = false }: DecideFormProps) {
  const [form, setForm] = useState<FormState>(EMPTY);
  const [problems, setProblems] = useState<DecideProblems>({});
  const [sending, setSending] = useState<Decision['outcome'] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const ids = useId();
  const headingId = `${ids}-heading`;
  const loopHintId = `${ids}-loop`;
  const blockedId = `${ids}-blocked`;
  const formRef = useRef<HTMLFormElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  // A second click can land before the disabled button has rendered.
  const inFlight = useRef(false);
  // Where the focus goes next, tried after each render until the target can take it: a button
  // that was disabled while its call was in flight takes it once the call ends.
  const focusNext = useRef<(() => HTMLElement | null) | null>(null);

  useEffect(() => {
    const find = focusNext.current;
    if (find === null) {
      return;
    }
    const target = find();
    if (target === null) {
      focusNext.current = null;
    } else if (!target.matches(':disabled')) {
      target.focus();
      focusNext.current = null;
    }
  });

  const options = stepOptions(review.impact, draft);
  const fields: DecideFields = {
    outcome: form.outcome,
    rationale: form.rationale,
    loop: form.loop ?? review.suggestedLoop,
    note: form.note ?? proposal.title,
    hypothesis: form.hypothesis,
    ownerRole: form.ownerRole,
    dueDate: form.dueDate,
    // A step the proposal no longer touches is no longer offered, so it isn't sent either.
    elementId: options.some((option) => option.id === form.elementId) ? form.elementId : '',
  };
  const disabled = busy || sending !== null;
  const mergeBlocked = fields.outcome === 'merge' && review.blocked !== null;

  function change(patch: Partial<FormState>): void {
    setForm((current) => ({ ...current, ...patch }));
  }

  /** Sends the decision with the form marked busy, and shows why it failed. */
  async function send(input: DecideInput): Promise<void> {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    setSending(input.outcome);
    setError(null);
    let result: ActionResult;
    try {
      result = await onDecide(input);
    } catch (thrown) {
      result = {
        ok: false,
        message:
          thrown instanceof Error && thrown.message !== '' ? thrown.message : REQUEST_FAILED_TEXT,
      };
    }
    inFlight.current = false;
    setSending(null);
    // Disabling the button took the focus away; it goes back once the button is enabled.
    focusNext.current = () => submitButton.current;
    if (result.ok) {
      // A merge or a decline closes the proposal; after an investigation it stays open, and the
      // form starts again for the decision that comes later.
      setForm(EMPTY);
      setProblems({});
    } else {
      setError(result.message);
    }
  }

  function submit(): void {
    if (disabled || mergeBlocked) {
      return;
    }
    const found = decideProblems(fields);
    setProblems(found);
    if (Object.keys(found).length > 0) {
      focusNext.current = () =>
        formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? null;
      return;
    }
    if (fields.outcome === 'merge') {
      setConfirming(true);
      return;
    }
    void send(decideInputOf(fields));
  }

  return (
    <section
      className="jm-decide"
      aria-labelledby={headingId}
      // The confirmation is drawn into the page's body; this lets its button take the accent.
      data-confirm={confirming ? 'merge' : undefined}
    >
      <h3 id={headingId} className="jm-decide__heading">
        {DECIDE_HEADING}
      </h3>
      <form
        ref={formRef}
        className="jm-decide__form"
        aria-labelledby={headingId}
        // The form checks the fields itself and says what is wrong in words, under each one.
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <fieldset className="jm-decide__group" disabled={disabled}>
          <legend className="jm-decide__legend">{OUTCOME_LEGEND}</legend>
          {OUTCOMES.map((outcome) => (
            <label key={outcome} className="jm-decide__option">
              <input
                type="radio"
                className="jm-decide__radio"
                name={`${ids}-outcome`}
                value={outcome}
                checked={fields.outcome === outcome}
                onChange={() => {
                  change({ outcome });
                }}
              />
              <span>{outcomeOptionText(outcome, review.nextVersion)}</span>
            </label>
          ))}
        </fieldset>

        <FormField
          label={WHY_DECIDED_LABEL}
          value={fields.rationale}
          onChange={(rationale) => {
            change({ rationale });
          }}
          multiline
          required
          disabled={disabled}
          problem={problems.rationale}
        />

        <fieldset className="jm-decide__group" disabled={disabled} aria-describedby={loopHintId}>
          <legend className="jm-decide__legend">{LOOP_LEGEND}</legend>
          <p id={loopHintId} className="jm-decide__hint">
            {suggestedLoopText(review.suggestedLoop)}
          </p>
          {LOOPS.map((loop) => (
            <label key={loop} className="jm-decide__option">
              <input
                type="radio"
                className="jm-decide__radio"
                name={`${ids}-loop`}
                value={loop}
                checked={fields.loop === loop}
                onChange={() => {
                  change({ loop });
                }}
              />
              <span>{LOOP_OPTION_TEXT[loop]}</span>
            </label>
          ))}
        </fieldset>

        {fields.outcome === 'merge' && (
          <FormField
            label={RELEASE_NOTE_LABEL}
            value={fields.note}
            onChange={(note) => {
              change({ note });
            }}
            disabled={disabled}
          />
        )}

        {fields.outcome === 'investigate' && (
          <>
            <FormField
              label={HYPOTHESIS_LABEL}
              value={fields.hypothesis}
              onChange={(hypothesis) => {
                change({ hypothesis });
              }}
              multiline
              rows={3}
              required
              disabled={disabled}
              problem={problems.hypothesis}
            />
            <FormField
              label={OWNER_ROLE_LABEL}
              value={fields.ownerRole}
              onChange={(ownerRole) => {
                change({ ownerRole });
              }}
              required
              disabled={disabled}
              problem={problems.ownerRole}
            />
            <FormField
              label={DUE_DATE_LABEL}
              type="date"
              value={fields.dueDate}
              onChange={(dueDate) => {
                change({ dueDate });
              }}
              disabled={disabled}
            />
            {options.length > 0 && (
              <div className="jm-panel-field">
                <label className="jm-panel-field__label" htmlFor={`${ids}-step`}>
                  {STEP_LABEL}
                </label>
                <select
                  id={`${ids}-step`}
                  className="jm-panel-field__control"
                  value={fields.elementId}
                  disabled={disabled}
                  onChange={(event) => {
                    change({ elementId: event.target.value });
                  }}
                >
                  <option value="">{NO_STEP_OPTION}</option>
                  {options.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.title}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </>
        )}

        <div className="jm-decide__footer">
          <FormError message={error} />
          <Button
            ref={submitButton}
            type="submit"
            variant="primary"
            className="jm-decide__submit"
            disabled={disabled || mergeBlocked}
            aria-describedby={mergeBlocked ? blockedId : undefined}
          >
            {sending === null
              ? submitLabel(fields.outcome, review.nextVersion)
              : SENDING_LABEL[sending]}
          </Button>
          {mergeBlocked && (
            <p id={blockedId} className="jm-decide__reason">
              {review.blocked}
            </p>
          )}
        </div>
      </form>

      <ConfirmDialog
        open={confirming}
        title={mergeConfirmTitle(review.nextVersion)}
        message={MERGE_CONFIRM_MESSAGE}
        confirmLabel={submitLabel('merge', review.nextVersion)}
        onConfirm={() => {
          // The dialog closes now: its busy words are about deleting, and the form itself shows
          // that the merge is in flight and what went wrong.
          setConfirming(false);
          void send(decideInputOf(fields));
        }}
        onCancel={() => {
          setConfirming(false);
        }}
      />
    </section>
  );
}

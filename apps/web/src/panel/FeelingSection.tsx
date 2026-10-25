import { useEffect, useId, useRef, useState } from 'react';
import type { SubmitEvent } from 'react';
import type { Element as BlueprintElement, EvidenceStrength } from '@journeymapper/model';

import {
  BASES,
  BASIS_LABELS,
  FEELING_NAMES,
  FEELING_SCORES,
  FeelingFace,
  FeelingSummary,
} from '../details';
import { Button, FormError, PanelSection, SelectField, TextAreaField, TextField } from './controls';
import type { PanelSend } from './types';
import { useEdits } from './use-edits';
import { pendingText, useSubmit } from './use-submit';
import {
  feelingCommand,
  feelingFields,
  feelingOf,
  feelingProblems,
  removeFeelingCommand,
} from './visual';
import type { FeelingFields, FeelingProblems } from './visual';
import { pick } from './words';
import './FeelingSection.css';

// The element panel's Feeling (VISUAL-CONTRACT 5.5), for steps in a person lane: how the person
// feels as one of five faces, a word for it, their own words and what it rests on. Save sends one
// `updateElement` with the whole feeling; Remove sends one that takes it off. Undo takes either
// back.

export const FEELING_HEADING = 'Feeling';
export const FACES_LEGEND = 'How does the person feel?';

export interface FeelingSectionProps {
  element: BlueprintElement;
  send: PanelSend;
  /** Shows the feeling with nothing to change. */
  readOnly?: boolean;
}

/**
 * The five faces as a radio group, Very bad to Very good, drawn as the mock-up draws them. They
 * are native radio buttons, so Tab reaches the group once and the arrows move the choice.
 */
export function FacePicker({
  value,
  onChange,
  problem,
  disabled = false,
}: {
  /** The chosen score as text, or '' when none is. */
  value: string;
  onChange: (score: string) => void;
  problem?: string;
  disabled?: boolean;
}) {
  const name = useId();
  const legendId = useId();
  const problemId = useId();
  return (
    <fieldset
      className="jm-faces"
      role="radiogroup"
      aria-labelledby={legendId}
      aria-required="true"
      aria-describedby={problem === undefined ? undefined : problemId}
      aria-invalid={problem === undefined ? undefined : true}
      disabled={disabled}
    >
      <legend id={legendId} className="jm-faces__legend">
        {FACES_LEGEND}
      </legend>
      <div className="jm-faces__options">
        {FEELING_SCORES.map((score) => {
          const checked = value === String(score);
          return (
            <label
              key={score}
              className="jm-faces__option"
              data-checked={checked}
              data-low={score <= -1}
            >
              <input
                className="jm-visually-hidden"
                type="radio"
                name={name}
                value={String(score)}
                checked={checked}
                onChange={() => {
                  onChange(String(score));
                }}
              />
              <FeelingFace score={score} filled={checked} size={36} />
              <span className="jm-faces__name">{FEELING_NAMES[score]}</span>
            </label>
          );
        })}
      </div>
      {problem !== undefined && (
        <p id={problemId} className="jm-panel-field__problem">
          {problem}
        </p>
      )}
    </fieldset>
  );
}

export function FeelingSection({ element, send, readOnly = false }: FeelingSectionProps) {
  if (readOnly) {
    return (
      <PanelSection title={FEELING_HEADING}>
        {element.feeling === undefined ? (
          <p className="jm-panel__note">No feeling recorded yet.</p>
        ) : (
          <FeelingSummary feeling={element.feeling} />
        )}
      </PanelSection>
    );
  }
  return (
    <PanelSection title={FEELING_HEADING}>
      <FeelingForm element={element} send={send} />
    </PanelSection>
  );
}

function FeelingForm({ element, send }: { element: BlueprintElement; send: PanelSend }) {
  const edits = useEdits<FeelingFields>(feelingFields(element.feeling));
  const { values } = edits;
  const [problems, setProblems] = useState<FeelingProblems>({});
  const save = useSubmit(send);
  const form = useRef<HTMLFormElement>(null);
  const focusProblem = useRef(false);
  const command = feelingCommand(element, values);
  const has = element.feeling !== undefined;

  // After a check that found problems, the first field with one takes the focus.
  useEffect(() => {
    if (focusProblem.current) {
      focusProblem.current = false;
      const invalid = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      // In the faces, the chosen one or else the first takes it, as Tab would give it.
      (invalid?.getAttribute('role') === 'radiogroup'
        ? (invalid.querySelector<HTMLElement>('input:checked') ??
          invalid.querySelector<HTMLElement>('input'))
        : invalid
      )?.focus();
    }
  });

  function change(field: keyof FeelingFields, value: string): void {
    edits.setField(field, value);
    setProblems((before) => ({ ...before, [field]: undefined }));
    save.setError(null);
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const found = feelingProblems(values);
    setProblems(found);
    if (Object.keys(found).length > 0) {
      focusProblem.current = true;
      return;
    }
    if (command === null) {
      return;
    }
    const stored = feelingOf(values);
    if ((await save.run([command], 'save')) && stored !== undefined) {
      edits.settle(values, feelingFields(stored));
    }
  }

  return (
    <form
      ref={form}
      className="jm-feeling-form"
      aria-label="Feeling"
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <FacePicker
        value={values.score}
        problem={problems.score}
        onChange={(score) => {
          change('score', score);
        }}
      />
      <TextField
        label="Word"
        value={values.word}
        required
        problem={problems.word}
        onChange={(value) => {
          change('word', value);
        }}
      />
      <TextAreaField
        label="Their words"
        value={values.quote}
        rows={2}
        face="prose"
        problem={problems.quote}
        hint="What the person said, in their own words."
        onChange={(value) => {
          change('quote', value);
        }}
      />
      <SelectField
        label="What it rests on"
        value={values.basis}
        onChange={(value) => {
          const basis = pick<EvidenceStrength>(BASES, value);
          if (basis !== undefined) change('basis', basis);
        }}
      >
        {BASES.map((basis) => (
          <option key={basis} value={basis}>
            {BASIS_LABELS[basis]}
          </option>
        ))}
      </SelectField>
      <FormError message={save.error} />
      <div className="jm-panel__actions">
        <Button type="submit" disabled={save.pending || (has && command === null)}>
          {pendingText(save, 'save', 'Save feeling')}
        </Button>
        {edits.hasEdits && (
          <Button
            disabled={save.pending}
            onClick={() => {
              edits.reset();
              setProblems({});
              save.setError(null);
            }}
          >
            Reset
          </Button>
        )}
        {has && (
          <Button
            variant="ghost"
            disabled={save.pending}
            aria-label="Remove the feeling"
            onClick={() => {
              void save.run([removeFeelingCommand(element.id)], 'remove');
            }}
          >
            {pendingText(save, 'remove', 'Remove')}
          </Button>
        )}
      </div>
    </form>
  );
}

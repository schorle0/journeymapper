import { useEffect, useRef, useState } from 'react';
import type { SubmitEvent, KeyboardEvent, ReactNode } from 'react';
import type { Command, LayoutEntity } from '@journeymapper/model';

import { Button, FormError, SelectField, TextField } from './controls';
import type { AddChoice, PanelSend } from './types';
import { pendingText, useSubmit } from './use-submit';
import './AddForm.css';

// The small "add something" forms of the stage, lane, cell and journey panels. A button opens
// the form in its place, and the form's own button carries the same words.

/**
 * A button that opens a form where the button was. When the form closes without selecting
 * something new, focus goes back to the button, so a keyboard user isn't left at the top of the
 * page.
 */
export function AddPrompt({
  label,
  open,
  onOpen,
  children,
}: {
  label: string;
  open: boolean;
  onOpen: () => void;
  /** The form, shown while `open`. */
  children: ReactNode;
}) {
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) {
      opener.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  if (open) {
    return children;
  }
  return (
    <Button ref={opener} onClick={onOpen}>
      {label}
    </Button>
  );
}

export interface AddFormProps {
  /** The submit button's words, the same as the button that opened the form. */
  label: string;
  nameLabel: string;
  /** What to say when the name is blank. */
  blankMessage: string;
  /** A select beside the name, such as a lane's kind or an element's type. */
  choice?: AddChoice;
  send: PanelSend;
  /** The commands for a trimmed name and the chosen option, and the entity they create. */
  build: (name: string, choice: string) => { commands: Command[]; created: LayoutEntity };
  onSelect: (entity: LayoutEntity) => void;
  /** Closes the form: after it has added something, or when the user cancels. */
  onDone: () => void;
}

/**
 * A name (and optionally a choice) to add something with. A blank name sends nothing, a failed
 * send shows the server's message and keeps what was typed, and a successful one selects what
 * was added.
 */
export function AddForm({
  label,
  nameLabel,
  blankMessage,
  choice,
  send,
  build,
  onSelect,
  onDone,
}: AddFormProps) {
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState(choice?.initial ?? '');
  const form = useSubmit(send);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed === '') {
      form.setError(blankMessage);
      return;
    }
    const { commands, created } = build(trimmed, chosen);
    if (await form.run(commands)) {
      onSelect(created);
      onDone();
    }
  }

  function cancelOnEscape(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      // The canvas treats Esc as "zoom out"; here it only closes this form, and not while the
      // add is on its way, as the Cancel button is disabled then too.
      event.stopPropagation();
      if (!form.pending) {
        onDone();
      }
    }
  }

  return (
    <form
      className="jm-add-form"
      aria-label={label}
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      onKeyDown={cancelOnEscape}
    >
      <TextField
        label={nameLabel}
        value={name}
        onChange={(value) => {
          setName(value);
          form.setError(null);
        }}
        required
        invalid={form.error === blankMessage}
        autoFocus
      />
      {choice !== undefined && (
        <SelectField label={choice.label} value={chosen} onChange={setChosen} hint={choice.hint}>
          {choice.options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </SelectField>
      )}
      <FormError message={form.error} />
      <div className="jm-add-form__actions">
        <Button type="submit" variant="primary" disabled={form.pending}>
          {pendingText(form, 'save', label)}
        </Button>
        <Button disabled={form.pending} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

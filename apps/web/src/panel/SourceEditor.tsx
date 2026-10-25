import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, SubmitEvent } from 'react';
import type { Actor, Element as BlueprintElement, Id, Source } from '@journeymapper/model';

import { SourceLine } from '../details';
import { AddPrompt } from './AddForm';
import { ConfirmDialog } from './ConfirmDialog';
import { Button, FormError, TextField } from './controls';
import { MoreMenu } from './MoreMenu';
import {
  addSourceCommand,
  checkSourceCommand,
  NO_SOURCE_FIELDS,
  removeSourceCommand,
  sourceFields,
  sourceProblems,
  sourceRemoval,
  updateSourceCommand,
} from './sources';
import type { SourceFields, SourceProblems } from './sources';
import type { PanelSend } from './types';
import { pendingText, useSubmit } from './use-submit';
import type { Submit } from './use-submit';
import {
  ADD_SOURCE,
  NO_SOURCES,
  SAVE_SOURCE,
  SOURCE_LABEL_FIELD,
  SOURCE_SYSTEM_FIELD,
  SOURCE_URL_FIELD,
  SOURCES_HEADING,
} from './words';
import './SourceEditor.css';

/**
 * What each source offers, as `data-source-action` names it: `Mark as checked` as a button, and
 * `Edit` and `Remove` in its `···` menu (`more`), as the round 4 mock-up has them.
 */
type SourceAction = 'check' | 'more';

/** Whether the focus has gone nowhere: to the page itself, or with something that was removed. */
function focusLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
}

// --- The form for a new source and for an edit -------------------------------------------------

interface SourceFormProps {
  /** The form's accessible name. */
  name: string;
  /** What the submit button says. */
  submitLabel: string;
  initial: SourceFields;
  /** The sending state of this form: its message, and whether its send is in flight. */
  submit: Submit;
  /** Another action of the section is in flight: the form can't be sent. */
  busy: boolean;
  /** Called with fields that pass the checks. */
  onSave: (fields: SourceFields) => void;
  onCancel: () => void;
}

/**
 * A source's label (required), link or location, and system. The fields are checked before
 * anything is sent: each problem shows under its field and the first one takes the focus. The
 * server's message shows in the form, which keeps what was typed. Esc and Cancel close it.
 */
function SourceForm({
  name,
  submitLabel,
  initial,
  submit,
  busy,
  onSave,
  onCancel,
}: SourceFormProps) {
  const [fields, setFields] = useState(initial);
  const [problems, setProblems] = useState<SourceProblems>({});
  const form = useRef<HTMLFormElement>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const focusProblem = useRef(false);
  const wasPending = useRef(false);

  // After a check that found problems, the first field with one takes the focus.
  useEffect(() => {
    if (focusProblem.current) {
      focusProblem.current = false;
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  });

  // A send the server refused leaves the form open: its button takes the focus back if the focus
  // went nowhere while it was disabled.
  useEffect(() => {
    if (wasPending.current && !submit.pending && focusLost()) {
      submitButton.current?.focus();
    }
    wasPending.current = submit.pending;
  }, [submit.pending]);

  function change(field: keyof SourceFields, value: string): void {
    setFields((before) => ({ ...before, [field]: value }));
    // Typing in a field clears its own problem, and only its own.
    setProblems((before) => ({ ...before, [field]: undefined }));
    submit.setError(null);
  }

  function save(event: SubmitEvent): void {
    event.preventDefault();
    if (busy || submit.pending) {
      return;
    }
    const found = sourceProblems(fields);
    setProblems(found);
    submit.setError(null);
    if (Object.keys(found).length > 0) {
      focusProblem.current = true;
      return;
    }
    onSave(fields);
  }

  function cancelOnEscape(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      // Esc only closes this form, and not while its send is on its way, as Cancel is disabled
      // then too.
      event.stopPropagation();
      if (!submit.pending) {
        onCancel();
      }
    }
  }

  return (
    <form
      ref={form}
      className="jm-source-form"
      aria-label={name}
      // The form checks the fields itself and says what is wrong in words, under each one.
      noValidate
      onSubmit={save}
      onKeyDown={cancelOnEscape}
    >
      <TextField
        label={SOURCE_LABEL_FIELD}
        value={fields.label}
        onChange={(value) => {
          change('label', value);
        }}
        required
        problem={problems.label}
        autoFocus
      />
      <TextField
        label={SOURCE_URL_FIELD}
        value={fields.url}
        onChange={(value) => {
          change('url', value);
        }}
        problem={problems.url}
      />
      <TextField
        label={SOURCE_SYSTEM_FIELD}
        value={fields.system}
        onChange={(value) => {
          change('system', value);
        }}
        problem={problems.system}
      />
      <FormError message={submit.error} />
      <div className="jm-source-form__actions">
        <Button ref={submitButton} type="submit" variant="primary" disabled={busy}>
          {pendingText(submit, 'save', submitLabel)}
        </Button>
        <Button disabled={submit.pending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

// --- The section -------------------------------------------------------------------------------

export interface SourceEditorProps {
  element: BlueprintElement;
  send: PanelSend;
  /** A fresh id for a new source. */
  newId: () => Id;
  /** The current time, as an ISO date and time: when a new or checked source was checked. */
  now: string;
  /** Who checks a new or checked source: the local user. */
  actor: Actor;
}

/**
 * The element panel's Sources (CONTEXT-CONTRACT 2.7): each source as `SourceLine` shows it, with
 * `Mark as checked`, and `Edit` and `Remove` (which asks first) in its `···` menu (VISUAL-CONTRACT
 * 5.5), then `Add source`. Each action sends one command through the panel's `send`, so undo and
 * redo work as for any other edit. While one is in flight every button that sends is disabled, and
 * the one pressed says "Saving…".
 *
 * Focus stays where it makes sense: on the button pressed once its send is done, back on the
 * source's `···` when an edit closes, on the next source's `···` (or `Add source`) after a
 * removal, and on `Add source` when the new source's form closes.
 */
export function SourceEditor({ element, send, newId, now, actor }: SourceEditorProps) {
  const sources = element.sources ?? [];
  const listed = useSubmit(send); // Mark as checked and Remove
  const editing = useSubmit(send);
  const adding = useSubmit(send);
  const [editingId, setEditingId] = useState<Id | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [confirming, setConfirming] = useState<Source | null>(null);
  const busy = listed.pending || editing.pending || adding.pending;
  const root = useRef<HTMLDivElement>(null);
  // Where the focus goes once the section has drawn what an action did; tried after each render
  // until the target can take it, as a button disabled while a send is in flight takes it once
  // the send is done. It is only moved when the focus went nowhere in the meantime.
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
      focusNext.current = null;
      if (focusLost() || target === document.activeElement) {
        target.focus();
      }
    }
  });

  function button(sourceId: Id, action: SourceAction): HTMLElement | null {
    return (
      root.current?.querySelector<HTMLElement>(
        action === 'more'
          ? `[data-source-id="${sourceId}"] .jm-more__button`
          : `[data-source-id="${sourceId}"] [data-source-action="${action}"]`,
      ) ?? null
    );
  }

  function addButton(): HTMLElement | null {
    return root.current?.querySelector<HTMLElement>('.jm-sources__add > button') ?? null;
  }

  function check(source: Source): void {
    focusNext.current = () => button(source.id, 'check');
    void listed.run([checkSourceCommand(source.id, now, actor)], `check-${source.id}`);
  }

  function startEdit(source: Source): void {
    editing.setError(null);
    setEditingId(source.id);
  }

  function stopEdit(sourceId: Id): void {
    editing.setError(null);
    setEditingId(null);
    focusNext.current = () => button(sourceId, 'more');
  }

  async function saveEdit(source: Source, fields: SourceFields): Promise<void> {
    const command = updateSourceCommand(source, fields);
    if (command === null) {
      // Nothing changed, so there is nothing to send.
      stopEdit(source.id);
      return;
    }
    if (await editing.run([command])) {
      stopEdit(source.id);
    }
  }

  async function add(fields: SourceFields): Promise<void> {
    const command = addSourceCommand({ elementId: element.id, id: newId(), fields, now, actor });
    if (await adding.run([command])) {
      // The form closes, and `AddPrompt` gives the focus back to Add source.
      setAddOpen(false);
    }
  }

  function remove(source: Source): void {
    const index = sources.findIndex((candidate) => candidate.id === source.id);
    // While the source is there its own `···` waits (disabled while the send is in flight, and
    // back if the send was refused); once it has gone, the `···` of the source that took its
    // place, or of the last one, or Add source when none is left.
    focusNext.current = () => {
      const own = button(source.id, 'more');
      if (own !== null) {
        return own;
      }
      const menus = Array.from(
        root.current?.querySelectorAll<HTMLElement>('[data-source-id] .jm-more__button') ?? [],
      );
      return menus[Math.min(index, menus.length - 1)] ?? addButton();
    };
    void listed.run([removeSourceCommand(source.id)], `remove-${source.id}`);
  }

  const removal = confirming === null ? null : sourceRemoval(confirming, element);

  return (
    <div ref={root} className="jm-sources">
      {sources.length === 0 ? (
        <p className="jm-sources__empty">{NO_SOURCES}</p>
      ) : (
        <ul className="jm-sources__list" aria-label={SOURCES_HEADING}>
          {sources.map((source) => (
            <li key={source.id} className="jm-sources__item" data-source-id={source.id}>
              {editingId === source.id ? (
                <SourceForm
                  name="Edit source"
                  submitLabel={SAVE_SOURCE}
                  initial={sourceFields(source)}
                  submit={editing}
                  busy={busy}
                  onSave={(fields) => {
                    void saveEdit(source, fields);
                  }}
                  onCancel={() => {
                    stopEdit(source.id);
                  }}
                />
              ) : (
                <>
                  <SourceLine source={source} now={now} />
                  <div className="jm-sources__actions">
                    <SourceButton
                      action="check"
                      text="Mark as checked"
                      source={source}
                      submit={listed}
                      busy={busy}
                      onClick={() => {
                        check(source);
                      }}
                    />
                    <MoreMenu
                      label={`More for ${source.label}`}
                      action="more"
                      disabled={busy}
                      items={[
                        {
                          text: 'Edit',
                          label: `Edit: ${source.label}`,
                          action: 'edit',
                          onSelect: () => {
                            startEdit(source);
                          },
                        },
                        {
                          text: 'Remove',
                          label: `Remove: ${source.label}`,
                          action: 'remove',
                          onSelect: () => {
                            setConfirming(source);
                          },
                        },
                      ]}
                    />
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <FormError message={listed.error} />
      <div className="jm-sources__add">
        <AddPrompt
          label={ADD_SOURCE}
          open={addOpen}
          onOpen={() => {
            adding.setError(null);
            setAddOpen(true);
          }}
        >
          <SourceForm
            name={ADD_SOURCE}
            submitLabel={ADD_SOURCE}
            initial={NO_SOURCE_FIELDS}
            submit={adding}
            busy={busy}
            onSave={(fields) => {
              void add(fields);
            }}
            onCancel={() => {
              adding.setError(null);
              setAddOpen(false);
            }}
          />
        </AddPrompt>
      </div>
      <ConfirmDialog
        open={removal !== null}
        title={removal?.title ?? ''}
        message={removal?.message ?? ''}
        confirmLabel={removal?.confirmLabel ?? ''}
        onConfirm={() => {
          // The dialog closes now: the section shows that the removal is in flight, and its
          // message if it fails, under the list.
          setConfirming(null);
          if (confirming !== null) {
            remove(confirming);
          }
        }}
        onCancel={() => {
          // The dialog gives the focus back to Remove.
          setConfirming(null);
        }}
      />
    </div>
  );
}

/**
 * One of a source's buttons, named with the source's label after its own words, as in "Mark as
 * checked: Discharge policy", and saying "Saving…" while its own send is in flight.
 */
function SourceButton({
  action,
  text,
  source,
  submit,
  busy,
  onClick,
}: {
  action: SourceAction;
  text: string;
  source: Source;
  submit: Submit;
  busy: boolean;
  onClick: () => void;
}) {
  const saving = submit.pendingKey === `${action}-${source.id}`;
  return (
    <Button
      data-source-action={action}
      disabled={busy}
      aria-label={saving ? undefined : `${text}: ${source.label}`}
      onClick={onClick}
    >
      {saving ? 'Saving…' : text}
    </Button>
  );
}

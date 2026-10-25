import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, SubmitEvent } from 'react';
import type {
  Element as BlueprintElement,
  Id,
  JourneySnapshot,
  TouchpointKind,
} from '@journeymapper/model';

import {
  placedTouchpoints,
  TOUCHPOINT_KIND_LABELS,
  TOUCHPOINT_KINDS,
  TouchpointChip,
  TouchpointList,
} from '../details';
import { AddPrompt } from './AddForm';
import { Button, FormError, PanelSection, SelectField, TextField } from './controls';
import type { PanelSend } from './types';
import { pendingText, useSubmit } from './use-submit';
import {
  newTouchpointCommands,
  placeTouchpointCommand,
  registryOrder,
  touchpointNameProblem,
  unplaceTouchpointCommand,
} from './visual';
import { pick } from './words';
import './TouchpointsSection.css';

// The element panel's Touchpoints (VISUAL-CONTRACT 5.5): the touchpoints the step uses, as chips,
// each with a button that takes it off the step, and `Add a touchpoint`, which places one from
// the journey's registry or adds a new one (its name and kind) and places it. Each is one send:
// a new touchpoint goes with its placing, so one undo takes back both.

export const TOUCHPOINTS_HEADING = 'Touchpoints';
export const ADD_TOUCHPOINT = 'Add a touchpoint';

/** The choice in the add form that makes a new touchpoint. */
const NEW = 'new';

function focusLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
}

export interface TouchpointsSectionProps {
  element: BlueprintElement;
  snapshot: JourneySnapshot;
  send: PanelSend;
  newId: () => Id;
  /** Shows the chips with nothing to change. */
  readOnly?: boolean;
}

export function TouchpointsSection({
  element,
  snapshot,
  send,
  newId,
  readOnly = false,
}: TouchpointsSectionProps) {
  const placed = placedTouchpoints(snapshot, element);
  const removal = useSubmit(send);
  const [adding, setAdding] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // After a chip goes, the focus moves to the next chip's button, or to Add a touchpoint.
  const focusIndex = useRef<number | null>(null);

  useEffect(() => {
    const index = focusIndex.current;
    if (index === null || removal.pending) {
      return;
    }
    focusIndex.current = null;
    if (!focusLost()) {
      return;
    }
    const buttons = Array.from(
      root.current?.querySelectorAll<HTMLElement>('.jm-touchpoints__remove') ?? [],
    );
    (
      buttons[Math.min(index, buttons.length - 1)] ??
      root.current?.querySelector<HTMLElement>('.jm-touchpoints__add > button')
    )?.focus();
  });

  if (readOnly) {
    return (
      <PanelSection title={TOUCHPOINTS_HEADING}>
        {placed.length === 0 ? (
          <p className="jm-panel__note">No touchpoints yet.</p>
        ) : (
          <TouchpointList touchpoints={placed} label="Touchpoints this step uses" />
        )}
      </PanelSection>
    );
  }

  return (
    <PanelSection title={TOUCHPOINTS_HEADING}>
      <div ref={root} className="jm-touchpoints">
        {placed.length === 0 ? (
          <p className="jm-panel__note">No touchpoints yet.</p>
        ) : (
          <ul className="jm-touchpoint-list" aria-label="Touchpoints this step uses">
            {placed.map((touchpoint, index) => (
              <li key={touchpoint.id} className="jm-touchpoint-list__item">
                <TouchpointChip touchpoint={touchpoint}>
                  <button
                    type="button"
                    className="jm-touchpoints__remove"
                    aria-label={`Take ${touchpoint.name} off this step`}
                    disabled={removal.pending}
                    onClick={() => {
                      focusIndex.current = index;
                      void removal.run([unplaceTouchpointCommand(element, touchpoint.id)]);
                    }}
                  >
                    <svg
                      width="10"
                      height="10"
                      viewBox="0 0 14 14"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      aria-hidden="true"
                      focusable="false"
                    >
                      <path d="M3 3l8 8M11 3l-8 8" />
                    </svg>
                  </button>
                </TouchpointChip>
              </li>
            ))}
          </ul>
        )}
        <FormError message={removal.error} />
        <div className="jm-touchpoints__add">
          <AddPrompt
            label={ADD_TOUCHPOINT}
            open={adding}
            onOpen={() => {
              setAdding(true);
            }}
          >
            <AddTouchpointForm
              element={element}
              snapshot={snapshot}
              send={send}
              newId={newId}
              onDone={() => {
                setAdding(false);
              }}
            />
          </AddPrompt>
        </div>
      </div>
    </PanelSection>
  );
}

/**
 * Places a touchpoint from the registry, or a new one with its name and kind. The registry's
 * touchpoints the step doesn't use yet come first, by name; `A new touchpoint` is last, and the
 * only choice when every one is placed. A name the journey already has, ignoring case, is refused
 * before anything is sent, with the advice to choose that one from the list.
 */
function AddTouchpointForm({
  element,
  snapshot,
  send,
  newId,
  onDone,
}: {
  element: BlueprintElement;
  snapshot: JourneySnapshot;
  send: PanelSend;
  newId: () => Id;
  onDone: () => void;
}) {
  const placedIds = new Set(element.touchpointIds ?? []);
  const unplaced = registryOrder(snapshot).filter((touchpoint) => !placedIds.has(touchpoint.id));
  const [choice, setChoice] = useState<string>(unplaced[0]?.id ?? NEW);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<TouchpointKind>('channel');
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const form = useSubmit(send);
  const isNew = choice === NEW || !unplaced.some((touchpoint) => touchpoint.id === choice);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (!isNew) {
      if (await form.run([placeTouchpointCommand(element, choice)])) onDone();
      return;
    }
    const found = touchpointNameProblem(snapshot, name);
    setProblem(found);
    if (found !== undefined) {
      return;
    }
    const commands = newTouchpointCommands(element, { id: newId(), name, kind });
    if (await form.run(commands)) onDone();
  }

  function cancelOnEscape(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (!form.pending) onDone();
    }
  }

  return (
    <form
      className="jm-add-form"
      aria-label={ADD_TOUCHPOINT}
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      onKeyDown={cancelOnEscape}
    >
      <SelectField
        label="Touchpoint"
        value={isNew ? NEW : choice}
        autoFocus={unplaced.length > 0}
        onChange={(value) => {
          setChoice(value);
          setProblem(undefined);
          form.setError(null);
        }}
      >
        {unplaced.map((touchpoint) => (
          <option key={touchpoint.id} value={touchpoint.id}>
            {`${touchpoint.name} (${TOUCHPOINT_KIND_LABELS[touchpoint.kind].toLowerCase()})`}
          </option>
        ))}
        <option value={NEW}>A new touchpoint</option>
      </SelectField>
      {isNew && (
        <>
          <TextField
            label="Name"
            value={name}
            required
            problem={problem}
            autoFocus={unplaced.length === 0}
            onChange={(value) => {
              setName(value);
              setProblem(undefined);
              form.setError(null);
            }}
          />
          <SelectField
            label="Kind"
            value={kind}
            onChange={(value) => {
              const next = pick(TOUCHPOINT_KINDS, value);
              if (next !== undefined) setKind(next);
            }}
          >
            {TOUCHPOINT_KINDS.map((option) => (
              <option key={option} value={option}>
                {TOUCHPOINT_KIND_LABELS[option]}
              </option>
            ))}
          </SelectField>
        </>
      )}
      <FormError message={form.error} />
      <div className="jm-add-form__actions">
        <Button type="submit" variant="primary" disabled={form.pending}>
          {pendingText(form, 'save', ADD_TOUCHPOINT)}
        </Button>
        <Button disabled={form.pending} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

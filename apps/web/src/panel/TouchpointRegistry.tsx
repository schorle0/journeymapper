import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, SubmitEvent } from 'react';
import type { JourneySnapshot, Touchpoint } from '@journeymapper/model';

import { TOUCHPOINT_KIND_LABELS, TOUCHPOINT_KINDS, TouchpointIcon } from '../details';
import { ConfirmDialog } from './ConfirmDialog';
import { Button, FormError, PanelSection, SelectField, TextAreaField, TextField } from './controls';
import type { PanelSend } from './types';
import { pendingText, useSubmit } from './use-submit';
import {
  registryOrder,
  removeTouchpointCommand,
  stepList,
  stepsPlacing,
  touchpointFields,
  touchpointProblems,
  updateTouchpointCommand,
} from './visual';
import type { TouchpointFields, TouchpointProblems } from './visual';
import { pick, plural } from './words';
import './TouchpointRegistry.css';

// The journey panel's Touchpoints (VISUAL-CONTRACT 5.5, B92): the journey's registry, each with
// its kind, how many steps place it, and Edit and Remove. Remove can't be pressed while a step
// places the touchpoint, and says which. Each change is one command through `send`.

export const REGISTRY_HEADING = 'Touchpoints';

function focusLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || !active.isConnected;
}

export interface TouchpointRegistryProps {
  snapshot: JourneySnapshot;
  send: PanelSend;
  readOnly?: boolean;
}

export function TouchpointRegistry({ snapshot, send, readOnly = false }: TouchpointRegistryProps) {
  const touchpoints = registryOrder(snapshot);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Touchpoint | null>(null);
  const removal = useSubmit(send);
  const root = useRef<HTMLDivElement>(null);
  const focusNext = useRef<string | null>(null);

  // Back to Edit when its form closes; to the first Edit (or nowhere) after a removal.
  useEffect(() => {
    const target = focusNext.current;
    if (target === null || removal.pending) {
      return;
    }
    focusNext.current = null;
    if (!focusLost()) {
      return;
    }
    (
      root.current?.querySelector<HTMLElement>(`[data-touchpoint-edit="${target}"]`) ??
      root.current?.querySelector<HTMLElement>('[data-touchpoint-edit]')
    )?.focus();
  });

  return (
    <PanelSection title={REGISTRY_HEADING}>
      <div ref={root} className="jm-registry">
        {touchpoints.length === 0 ? (
          <p className="jm-panel__note">
            No touchpoints yet. Add one to a step from the step&apos;s panel.
          </p>
        ) : (
          <ul className="jm-registry__list" aria-label="The journey's touchpoints">
            {touchpoints.map((touchpoint) =>
              editingId === touchpoint.id ? (
                <li key={touchpoint.id} className="jm-registry__item">
                  <TouchpointForm
                    touchpoint={touchpoint}
                    snapshot={snapshot}
                    send={send}
                    onDone={() => {
                      focusNext.current = touchpoint.id;
                      setEditingId(null);
                    }}
                  />
                </li>
              ) : (
                <RegistryItem
                  key={touchpoint.id}
                  touchpoint={touchpoint}
                  snapshot={snapshot}
                  readOnly={readOnly}
                  busy={removal.pending}
                  onEdit={() => {
                    setEditingId(touchpoint.id);
                  }}
                  onRemove={() => {
                    setConfirming(touchpoint);
                  }}
                />
              ),
            )}
          </ul>
        )}
        <FormError message={removal.error} />
      </div>
      <ConfirmDialog
        open={confirming !== null}
        title={`Remove "${confirming?.name ?? ''}"?`}
        message={`This removes the touchpoint "${confirming?.name ?? ''}" from the journey. You can undo this.`}
        confirmLabel="Remove touchpoint"
        onConfirm={() => {
          const touchpoint = confirming;
          setConfirming(null);
          if (touchpoint !== null) {
            focusNext.current = '';
            void removal.run([removeTouchpointCommand(touchpoint.id)]);
          }
        }}
        onCancel={() => {
          setConfirming(null);
        }}
      />
    </PanelSection>
  );
}

function RegistryItem({
  touchpoint,
  snapshot,
  readOnly,
  busy,
  onEdit,
  onRemove,
}: {
  touchpoint: Touchpoint;
  snapshot: JourneySnapshot;
  readOnly: boolean;
  busy: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const users = stepsPlacing(snapshot, touchpoint.id);
  const inUse = users.length > 0;
  const whereId = useId();
  return (
    <li className="jm-registry__item" data-touchpoint-id={touchpoint.id}>
      <div className="jm-registry__line">
        <TouchpointIcon kind={touchpoint.kind} />
        <div className="jm-registry__text">
          <span className="jm-registry__name">{touchpoint.name}</span>
          <span className="jm-registry__meta">
            {`${TOUCHPOINT_KIND_LABELS[touchpoint.kind]} · ${
              inUse ? `Used on ${plural(users.length, 'step')}` : 'Not used on any step'
            }`}
          </span>
        </div>
      </div>
      {!readOnly && (
        <>
          <div className="jm-panel__actions">
            <Button
              data-touchpoint-edit={touchpoint.id}
              disabled={busy}
              aria-label={`Edit: ${touchpoint.name}`}
              onClick={onEdit}
            >
              Edit
            </Button>
            {/* While in use it can still take the focus, so a screen reader hears why not. */}
            <Button
              variant="ghost"
              aria-label={`Remove: ${touchpoint.name}`}
              aria-disabled={inUse || busy ? true : undefined}
              aria-describedby={inUse ? whereId : undefined}
              onClick={() => {
                if (!inUse && !busy) onRemove();
              }}
            >
              Remove
            </Button>
          </div>
          {inUse && (
            <p id={whereId} className="jm-registry__where">
              {`Used on ${stepList(users)}. Take it off ${users.length === 1 ? 'that step' : 'those steps'} first.`}
            </p>
          )}
        </>
      )}
    </li>
  );
}

/** A touchpoint's name, kind, description and owner, checked before anything is sent. */
function TouchpointForm({
  touchpoint,
  snapshot,
  send,
  onDone,
}: {
  touchpoint: Touchpoint;
  snapshot: JourneySnapshot;
  send: PanelSend;
  onDone: () => void;
}) {
  const [fields, setFields] = useState<TouchpointFields>(() => touchpointFields(touchpoint));
  const [problems, setProblems] = useState<TouchpointProblems>({});
  const save = useSubmit(send);
  const form = useRef<HTMLFormElement>(null);
  const focusProblem = useRef(false);

  useEffect(() => {
    if (focusProblem.current) {
      focusProblem.current = false;
      form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  });

  function change(field: keyof TouchpointFields, value: string): void {
    setFields((before) => ({ ...before, [field]: value }));
    setProblems((before) => ({ ...before, [field]: undefined }));
    save.setError(null);
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const found = touchpointProblems(snapshot, touchpoint.id, fields);
    setProblems(found);
    if (Object.keys(found).length > 0) {
      focusProblem.current = true;
      return;
    }
    const command = updateTouchpointCommand(touchpoint, fields);
    if (command === null || (await save.run([command]))) {
      onDone();
    }
  }

  function cancelOnEscape(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.stopPropagation();
      if (!save.pending) onDone();
    }
  }

  return (
    <form
      ref={form}
      className="jm-registry__form"
      aria-label={`Edit the touchpoint ${touchpoint.name}`}
      noValidate
      onSubmit={(event) => {
        void submit(event);
      }}
      onKeyDown={cancelOnEscape}
    >
      <TextField
        label="Name"
        value={fields.name}
        required
        autoFocus
        problem={problems.name}
        onChange={(value) => {
          change('name', value);
        }}
      />
      <SelectField
        label="Kind"
        value={fields.kind}
        onChange={(value) => {
          const kind = pick(TOUCHPOINT_KINDS, value);
          if (kind !== undefined) change('kind', kind);
        }}
      >
        {TOUCHPOINT_KINDS.map((kind) => (
          <option key={kind} value={kind}>
            {TOUCHPOINT_KIND_LABELS[kind]}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        label="Touchpoint description"
        value={fields.description}
        rows={3}
        face="prose"
        problem={problems.description}
        onChange={(value) => {
          change('description', value);
        }}
      />
      <TextField
        label="Owner"
        value={fields.ownerRole}
        problem={problems.ownerRole}
        hint="The role that looks after it, such as “Digital lead”."
        onChange={(value) => {
          change('ownerRole', value);
        }}
      />
      <FormError message={save.error} />
      <div className="jm-panel__actions">
        <Button type="submit" variant="primary" disabled={save.pending}>
          {pendingText(save, 'save', 'Save touchpoint')}
        </Button>
        <Button disabled={save.pending} onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

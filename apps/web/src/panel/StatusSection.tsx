import { useState } from 'react';
import type { SubmitEvent } from 'react';
import type { Element as BlueprintElement, StepStatus } from '@journeymapper/model';

import { STATUS_HINTS, STATUS_LABELS, STATUSES, statusOf, statusText } from '../details';
import { Button, FormError, PanelSection, SelectField, TextField } from './controls';
import type { PanelSend } from './types';
import { useEdits } from './use-edits';
import { pendingText, useSubmit } from './use-submit';
import { plannedForProblem, statusCommand } from './visual';
import { pick } from './words';
import './StatusSection.css';

// The element panel's Status (VISUAL-CONTRACT 5.5): where the step stands, from the six statuses
// with Live first, and when it is planned for once it is planned. Save sends one `updateElement`
// with what changed. A select that sent on every change would send one command for each arrow
// press in some browsers, so the choice waits for Save.

export const STATUS_HEADING = 'Status';

type StatusFields = { status: StepStatus; plannedFor: string };

export interface StatusSectionProps {
  element: BlueprintElement;
  send: PanelSend;
  /** Shows the status with nothing to change. */
  readOnly?: boolean;
}

export function StatusSection({ element, send, readOnly = false }: StatusSectionProps) {
  const edits = useEdits<StatusFields>({
    status: statusOf(element),
    plannedFor: element.plannedFor ?? '',
  });
  const { values } = edits;
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const save = useSubmit(send);
  const command = statusCommand(element, values.status, values.plannedFor);

  if (readOnly) {
    return (
      <PanelSection title={STATUS_HEADING}>
        <p className="jm-status-text" data-status={statusOf(element)}>
          {statusText(element)}
        </p>
      </PanelSection>
    );
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const found = values.status === 'planned' ? plannedForProblem(values.plannedFor) : undefined;
    setProblem(found);
    if (found !== undefined || command === null) {
      return;
    }
    if (await save.run([command])) {
      edits.settle(values, { status: values.status, plannedFor: values.plannedFor.trim() });
    }
  }

  return (
    <PanelSection title={STATUS_HEADING}>
      <form
        className="jm-status-form"
        aria-label="Status"
        noValidate
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <SelectField
          label="Status"
          hideLabel
          value={values.status}
          hint={STATUS_HINTS[values.status]}
          onChange={(value) => {
            const status = pick(STATUSES, value);
            if (status !== undefined) {
              edits.setField('status', status);
              setProblem(undefined);
              save.setError(null);
            }
          }}
        >
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </SelectField>
        {values.status === 'planned' && (
          <TextField
            label="Planned for"
            value={values.plannedFor}
            problem={problem}
            hint='When it should be in use, such as "Q1 2027".'
            onChange={(value) => {
              edits.setField('plannedFor', value);
              setProblem(undefined);
              save.setError(null);
            }}
          />
        )}
        <FormError message={save.error} />
        <div className="jm-panel__actions">
          <Button type="submit" disabled={save.pending || command === null}>
            {pendingText(save, 'save', 'Save status')}
          </Button>
        </div>
      </form>
    </PanelSection>
  );
}

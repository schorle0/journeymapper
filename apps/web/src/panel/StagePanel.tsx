import { useState } from 'react';
import type { SubmitEvent } from 'react';
import type { Command, JourneyRecords, JourneySnapshot, Stage } from '@journeymapper/model';

import { OutcomeList, stageOutcomes } from '../details';
import {
  addStageCommand,
  moveStageCommand,
  renameStageCommand,
  setIntendedOutcomeCommand,
} from '../editing/commands';
import { orderedStages } from '../editing/navigation';
import { AddForm, AddPrompt } from './AddForm';
import { Button, FormError, PanelSection, PanelTitle, TextAreaField, TextField } from './controls';
import type { PanelActions } from './types';
import { useEdits } from './use-edits';
import { pendingText, useSubmit } from './use-submit';
import { BLANK_STAGE_NAME } from './words';

export interface StagePanelProps extends PanelActions {
  stage: Stage;
  snapshot: JourneySnapshot;
  records: JourneyRecords;
}

type StageFields = { name: string; intendedOutcome: string };

/**
 * Edits a stage and arranges the stages around it (contract 9.6): its name and intended
 * outcome, its outcomes, moving it, adding a stage before or after it, and deleting it. Mounted
 * with a `key` of the stage's id.
 */
export function StagePanel({
  stage,
  snapshot,
  records,
  send,
  newId,
  onSelect,
  onRequestDelete,
}: StagePanelProps) {
  const edits = useEdits<StageFields>({
    name: stage.name,
    intendedOutcome: stage.intendedOutcome,
  });
  const { values } = edits;
  const save = useSubmit(send);
  const move = useSubmit(send);
  const [adding, setAdding] = useState<'before' | 'after' | null>(null);

  const stages = orderedStages(snapshot);
  const index = stages.findIndex((candidate) => candidate.id === stage.id);
  const outcomes = stageOutcomes(snapshot, stage.id);

  // The names and the outcome go as typed with the ends trimmed, and only what changed is sent.
  const name = values.name.trim();
  const intendedOutcome = values.intendedOutcome.trim();
  const commands: Command[] = [];
  if (name !== stage.name) {
    commands.push(renameStageCommand(stage.id, name));
  }
  if (intendedOutcome !== stage.intendedOutcome) {
    commands.push(setIntendedOutcomeCommand(stage.id, intendedOutcome));
  }

  function change(field: keyof StageFields, value: string): void {
    edits.setField(field, value);
    save.setError(null);
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (name === '') {
      save.setError(BLANK_STAGE_NAME);
      return;
    }
    if (commands.length === 0) {
      return;
    }
    if (await save.run(commands)) {
      edits.settle(values, { name, intendedOutcome });
    }
  }

  function moveTo(toIndex: number, key: string): void {
    void move.run([moveStageCommand(stage.id, toIndex)], key);
  }

  function addPrompt(position: 'before' | 'after') {
    const label = position === 'before' ? 'Add stage before' : 'Add stage after';
    const at = position === 'before' ? index : index + 1;
    return (
      <AddPrompt
        label={label}
        open={adding === position}
        onOpen={() => {
          setAdding(position);
        }}
      >
        <AddForm
          label={label}
          nameLabel="Stage name"
          blankMessage={BLANK_STAGE_NAME}
          send={send}
          build={(newName) => {
            const id = newId();
            return {
              commands: [addStageCommand({ name: newName, index: at, id })],
              created: { kind: 'stage', stageId: id },
            };
          }}
          onSelect={onSelect}
          onDone={() => {
            setAdding(null);
          }}
        />
      </AddPrompt>
    );
  }

  return (
    <>
      <PanelTitle>{`Stage: ${stage.name}`}</PanelTitle>
      <form
        className="jm-panel__form"
        aria-label="Edit stage"
        noValidate
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <TextField
          label="Name"
          value={values.name}
          onChange={(value) => {
            change('name', value);
          }}
          required
          invalid={save.error === BLANK_STAGE_NAME}
        />
        <TextAreaField
          label="Intended outcome"
          value={values.intendedOutcome}
          onChange={(value) => {
            change('intendedOutcome', value);
          }}
        />
        <FormError message={save.error} />
        <div className="jm-panel__actions">
          <Button
            type="submit"
            variant="primary"
            disabled={save.pending || (name !== '' && commands.length === 0)}
          >
            {pendingText(save, 'save', 'Save changes')}
          </Button>
          <Button
            disabled={save.pending || !edits.hasEdits}
            onClick={() => {
              edits.reset();
              save.setError(null);
            }}
          >
            Reset
          </Button>
        </div>
      </form>

      {outcomes.length > 0 && (
        <PanelSection title="Outcomes">
          <OutcomeList outcomes={outcomes} metrics={records.metrics} />
        </PanelSection>
      )}

      <PanelSection title="Position">
        <div className="jm-panel__actions">
          <Button
            disabled={move.pending || index <= 0}
            onClick={() => {
              moveTo(index - 1, 'left');
            }}
          >
            {pendingText(move, 'left', 'Move left')}
          </Button>
          <Button
            disabled={move.pending || index < 0 || index >= stages.length - 1}
            onClick={() => {
              moveTo(index + 1, 'right');
            }}
          >
            {pendingText(move, 'right', 'Move right')}
          </Button>
        </div>
        <FormError message={move.error} />
      </PanelSection>

      <PanelSection title="Add a stage">
        <div className="jm-panel__actions">
          {adding !== 'after' && addPrompt('before')}
          {adding !== 'before' && addPrompt('after')}
        </div>
      </PanelSection>

      <div className="jm-panel__actions">
        <Button
          variant="danger-outline"
          onClick={() => {
            onRequestDelete({ kind: 'stage', stageId: stage.id });
          }}
        >
          Delete stage
        </Button>
      </div>
    </>
  );
}

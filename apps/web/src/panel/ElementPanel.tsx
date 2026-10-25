import { useEffect, useRef } from 'react';
import type { SubmitEvent } from 'react';
import type {
  Element as BlueprintElement,
  Investigation,
  JourneyRecords,
  JourneySnapshot,
  WorkspaceState,
} from '@journeymapper/model';

import {
  elementEvidence,
  EvidenceList,
  FreshnessBadge,
  HistoryList,
  isPersonStep,
  OutcomeList,
  stageOutcomes,
} from '../details';
import type { ExpandedCardHistory } from '../details';
import { updateElementCommand, verifyCommand } from '../editing/commands';
import { ELEMENT_TYPE_LABELS } from '../labels';
import {
  Button,
  FormError,
  PanelSection,
  PanelTitle,
  SelectField,
  TextAreaField,
  TextField,
} from './controls';
import { BranchesAndGaps } from './BranchesAndGaps';
import type { PanelGaps } from './BranchesAndGaps';
import { ElementInvestigations } from './ElementInvestigations';
import type { SelectInvestigation, SetInvestigationStatus } from './ElementInvestigations';
import { FeelingSection } from './FeelingSection';
import { LinkEditor } from './LinkEditor';
import { PictureSection } from './PictureSection';
import { SourceEditor } from './SourceEditor';
import { StatusSection } from './StatusSection';
import { TouchpointsSection } from './TouchpointsSection';
import type { PanelActions } from './types';
import { useEdits } from './use-edits';
import { pendingText, useSubmit } from './use-submit';
import {
  AGENT_TASK_HINT,
  BLANK_ELEMENT_TITLE,
  ELEMENT_TYPES,
  pick,
  SOURCES_HEADING,
} from './words';

export interface ElementPanelProps extends PanelActions {
  element: BlueprintElement;
  /** The workspace, which names the steps the element's investigations are on. */
  state: WorkspaceState;
  snapshot: JourneySnapshot;
  records: JourneyRecords;
  /** The element's history, loaded by the shell. */
  history: ExpandedCardHistory;
  /** Increases when the canvas asks to edit; the title field takes focus. */
  editRequest: number;
  /** At level 3, the gaps on the journey's official version (BRANCH-CONTRACT 6.3). */
  gaps?: PanelGaps;
  /**
   * At level 3, every investigation, and what to do with one (DECISION-CONTRACT 6.5): the panel
   * lists those on its element under `Investigations`.
   */
  investigations?: readonly Investigation[];
  onSetInvestigationStatus?: SetInvestigationStatus;
  onSelectInvestigation?: SelectInvestigation;
}

/** The text fields of the element form. A type alias, so it counts as a record of strings. */
type ElementFields = {
  title: string;
  type: BlueprintElement['type'];
  description: string;
  ownerRole: string;
};

function savedFields(element: BlueprintElement): ElementFields {
  return {
    title: element.title,
    type: element.type,
    description: element.description ?? '',
    ownerRole: element.ownerRole ?? '',
  };
}

/** What the server will store for the text a person typed: a title trimmed, blank text removed. */
function storedFields(values: ElementFields): ElementFields {
  return {
    title: values.title.trim(),
    type: values.type,
    description: values.description.trim() === '' ? '' : values.description,
    ownerRole: values.ownerRole.trim() === '' ? '' : values.ownerRole,
  };
}

/**
 * Edits an element and shows everything about it (contract 9.6), in the round 4 style
 * (VISUAL-CONTRACT 5.5): a header with its lane and stage, its title, and its type and owner; its
 * picture; its fields; how the person feels (person lanes only), its status and its touchpoints;
 * its sources (CONTEXT-CONTRACT 2.7), freshness, links, evidence, its stage's outcomes, its
 * branches and gaps, its investigations and its history. Mounted with a `key` of the element's
 * id, so choosing another element starts a new draft.
 */
export function ElementPanel({
  element,
  state,
  snapshot,
  records,
  history,
  editRequest,
  gaps,
  investigations,
  onSetInvestigationStatus,
  onSelectInvestigation,
  send,
  newId,
  now,
  actor,
  onRequestDelete,
}: ElementPanelProps) {
  const edits = useEdits<ElementFields>(savedFields(element));
  const { values } = edits;
  const save = useSubmit(send);
  const verification = useSubmit(send);
  const titleField = useRef<HTMLInputElement>(null);

  // Starts at the value the panel mounted with, so a panel that opens already past request 0
  // doesn't grab focus.
  const handledRequest = useRef(editRequest);
  useEffect(() => {
    if (editRequest > handledRequest.current) {
      titleField.current?.focus();
      titleField.current?.select();
    }
    handledRequest.current = editRequest;
  }, [editRequest]);

  // Nothing to send when no field differs, which also disables Save.
  const command = updateElementCommand(element, values);
  const canBindAgent = element.agent !== undefined;
  const evidence = elementEvidence(records, element.id);
  const outcomes = stageOutcomes(snapshot, element.stageId);

  function change(field: keyof ElementFields, value: string): void {
    edits.setField(field, value);
    save.setError(null);
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (values.title.trim() === '') {
      save.setError(BLANK_ELEMENT_TITLE);
      titleField.current?.focus();
      return;
    }
    if (command === null) {
      return;
    }
    if (await save.run([command])) {
      edits.settle(values, storedFields(values));
    }
  }

  const lane = snapshot.lanes[element.laneId];
  const stage = snapshot.stages[element.stageId];
  const kicker = [lane?.name, stage?.name].filter((part) => part !== undefined).join(' · ');
  const meta = [ELEMENT_TYPE_LABELS[element.type], element.ownerRole]
    .filter((part) => part !== undefined && part.trim() !== '')
    .join(' · ');

  return (
    <>
      <PanelTitle kicker={kicker === '' ? undefined : kicker} meta={meta} hiddenPrefix="Element: ">
        {element.title}
      </PanelTitle>

      <PictureSection element={element} snapshot={snapshot} send={send} />

      <form
        className="jm-panel__form"
        aria-label="Edit element"
        noValidate
        onSubmit={(event) => {
          void submit(event);
        }}
      >
        <TextField
          label="Title"
          value={values.title}
          onChange={(value) => {
            change('title', value);
          }}
          required
          invalid={save.error === BLANK_ELEMENT_TITLE}
          inputRef={titleField}
        />
        <SelectField
          label="Type"
          value={values.type}
          onChange={(value) => {
            const type = pick(ELEMENT_TYPES, value);
            if (type !== undefined) {
              change('type', type);
            }
          }}
          hint={canBindAgent ? undefined : AGENT_TASK_HINT}
        >
          {ELEMENT_TYPES.map((type) => (
            <option key={type} value={type} disabled={type === 'agentTask' && !canBindAgent}>
              {ELEMENT_TYPE_LABELS[type]}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          label="Description"
          value={values.description}
          onChange={(value) => {
            change('description', value);
          }}
        />
        <TextField
          label="Owner role"
          value={values.ownerRole}
          onChange={(value) => {
            change('ownerRole', value);
          }}
        />
        <FormError message={save.error} />
        <div className="jm-panel__actions">
          <Button type="submit" variant="primary" disabled={save.pending || command === null}>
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

      {isPersonStep(snapshot, element) && <FeelingSection element={element} send={send} />}

      <StatusSection element={element} send={send} />

      <TouchpointsSection element={element} snapshot={snapshot} send={send} newId={newId} />

      <PanelSection title={SOURCES_HEADING}>
        <SourceEditor element={element} send={send} newId={newId} now={now} actor={actor} />
      </PanelSection>

      <PanelSection title="Freshness">
        <FreshnessBadge freshness={element.freshness} now={now} />
        <div className="jm-panel__actions">
          <Button
            disabled={verification.pending}
            onClick={() => {
              void verification.run([verifyCommand(element.id, now, actor)]);
            }}
          >
            {pendingText(verification, 'save', 'Mark as verified')}
          </Button>
        </div>
        <FormError message={verification.error} />
      </PanelSection>

      <PanelSection title="Links">
        <LinkEditor element={element} snapshot={snapshot} send={send} newId={newId} />
      </PanelSection>

      {evidence.length > 0 && (
        <PanelSection title="Evidence">
          <EvidenceList evidence={evidence} />
        </PanelSection>
      )}

      {outcomes.length > 0 && (
        <PanelSection title="Outcomes">
          <OutcomeList outcomes={outcomes} metrics={records.metrics} />
        </PanelSection>
      )}

      {gaps !== undefined && <BranchesAndGaps elementId={element.id} {...gaps} />}

      {investigations !== undefined && (
        <ElementInvestigations
          elementId={element.id}
          investigations={investigations}
          state={state}
          now={now}
          onSetStatus={onSetInvestigationStatus}
          onSelect={onSelectInvestigation}
        />
      )}

      <PanelSection title="History">
        <HistoryList
          entries={history.entries ?? []}
          loading={history.loading}
          error={history.error}
        />
      </PanelSection>

      <div className="jm-panel__actions">
        <Button
          variant="danger-outline"
          onClick={() => {
            onRequestDelete({ kind: 'element', elementId: element.id });
          }}
        >
          Delete element
        </Button>
      </div>
    </>
  );
}

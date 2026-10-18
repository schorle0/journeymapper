import { useState } from 'react';
import { lint } from '@journeymapper/model';
import type { JourneyState } from '@journeymapper/model';

import { addLaneCommand, addStageCommand } from '../editing/commands';
import { AddForm, AddPrompt } from './AddForm';
import { PanelSection, PanelTitle } from './controls';
import type { PanelActions } from './types';
import {
  BLANK_LANE_NAME,
  BLANK_STAGE_NAME,
  LANE_KIND_CHOICE,
  LANE_KINDS,
  pick,
  plural,
} from './words';

export interface JourneyPanelProps extends PanelActions {
  journey: JourneyState;
}

/**
 * Shows a journey (contract 9.6): its counts, its purpose when it has one, the checks the model
 * finds, and buttons to add a stage or a lane at the end, so an empty journey can be started
 * here. Shown when nothing else is selected.
 */
export function JourneyPanel({ journey, send, newId, now, onSelect }: JourneyPanelProps) {
  const { draft, records } = journey;
  const [adding, setAdding] = useState<'stage' | 'lane' | null>(null);
  const stageCount = draft.journey.stageIds.length;
  const laneCount = draft.journey.laneIds.length;
  const issues = lint(draft, { evidence: records.evidence, now });
  const purpose = draft.purpose;
  const purposeFields =
    purpose === undefined
      ? []
      : [
          { term: 'Identity', text: purpose.identity },
          { term: 'Intent', text: purpose.intent },
          { term: 'Operations', text: purpose.operations },
        ].filter((field) => field.text.trim() !== '');

  return (
    <>
      <PanelTitle>{`Journey: ${draft.journey.name}`}</PanelTitle>
      <p className="jm-panel__note">
        {[
          plural(stageCount, 'stage'),
          plural(laneCount, 'lane'),
          plural(Object.keys(draft.elements).length, 'element'),
        ].join(' · ')}
      </p>

      {purpose !== undefined && (purposeFields.length > 0 || purpose.hardLimits.length > 0) && (
        <PanelSection title="Purpose">
          {purposeFields.length > 0 && (
            <dl className="jm-panel__facts">
              {purposeFields.map((field) => (
                <div key={field.term} className="jm-panel__fact">
                  <dt>{field.term}</dt>
                  <dd>{field.text}</dd>
                </div>
              ))}
            </dl>
          )}
          {purpose.hardLimits.length > 0 && (
            <>
              <p className="jm-panel__subheading">Hard limits</p>
              <ul className="jm-panel__list">
                {purpose.hardLimits.map((limit) => (
                  <li key={limit.id}>{limit.text}</li>
                ))}
              </ul>
            </>
          )}
        </PanelSection>
      )}

      <PanelSection title="Checks">
        {issues.length === 0 ? (
          <p className="jm-panel__note">No warnings.</p>
        ) : (
          <ul className="jm-panel__list">
            {issues.map((issue) => (
              <li key={`${issue.rule}-${issue.targetId}`}>{issue.message}</li>
            ))}
          </ul>
        )}
      </PanelSection>

      <PanelSection title="Add to the journey">
        <div className="jm-panel__actions">
          {adding !== 'lane' && (
            <AddPrompt
              label="Add stage"
              open={adding === 'stage'}
              onOpen={() => {
                setAdding('stage');
              }}
            >
              <AddForm
                label="Add stage"
                nameLabel="Stage name"
                blankMessage={BLANK_STAGE_NAME}
                send={send}
                build={(name) => {
                  const id = newId();
                  return {
                    commands: [addStageCommand({ name, index: stageCount, id })],
                    created: { kind: 'stage', stageId: id },
                  };
                }}
                onSelect={onSelect}
                onDone={() => {
                  setAdding(null);
                }}
              />
            </AddPrompt>
          )}
          {adding !== 'stage' && (
            <AddPrompt
              label="Add lane"
              open={adding === 'lane'}
              onOpen={() => {
                setAdding('lane');
              }}
            >
              <AddForm
                label="Add lane"
                nameLabel="Lane name"
                blankMessage={BLANK_LANE_NAME}
                choice={LANE_KIND_CHOICE}
                send={send}
                build={(name, kindText) => {
                  const id = newId();
                  return {
                    commands: [
                      addLaneCommand({
                        kind: pick(LANE_KINDS, kindText) ?? 'person',
                        name,
                        index: laneCount,
                        id,
                      }),
                    ],
                    created: { kind: 'lane', laneId: id },
                  };
                }}
                onSelect={onSelect}
                onDone={() => {
                  setAdding(null);
                }}
              />
            </AddPrompt>
          )}
        </div>
      </PanelSection>
    </>
  );
}

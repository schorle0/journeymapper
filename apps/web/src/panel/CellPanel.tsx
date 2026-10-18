import { useState } from 'react';
import type { JourneySnapshot, Lane, Stage } from '@journeymapper/model';

import { addElementCommand } from '../editing/commands';
import { cellElements } from '../editing/navigation';
import { AddForm, AddPrompt } from './AddForm';
import { PanelSection, PanelTitle } from './controls';
import type { PanelActions } from './types';
import { BLANK_ELEMENT_TITLE, ELEMENT_TYPE_CHOICE, ELEMENT_TYPES, pick, plural } from './words';

export interface CellPanelProps extends PanelActions {
  stage: Stage;
  lane: Lane;
  snapshot: JourneySnapshot;
}

/**
 * Shows a cell, one stage in one lane, and adds an element to the end of it (contract 9.6).
 * Mounted with a `key` of the cell's two ids.
 */
export function CellPanel({
  stage,
  lane,
  snapshot,
  send,
  newId,
  now,
  actor,
  onSelect,
}: CellPanelProps) {
  const [adding, setAdding] = useState(false);
  const count = cellElements(snapshot, stage.id, lane.id).length;

  return (
    <>
      <PanelTitle>Cell</PanelTitle>
      <p className="jm-panel__where">{`${lane.name}, ${stage.name}`}</p>
      <p className="jm-panel__note">{count === 0 ? 'No elements' : plural(count, 'element')}</p>

      <PanelSection title="Add an element">
        <div className="jm-panel__actions">
          <AddPrompt
            label="Add element here"
            open={adding}
            onOpen={() => {
              setAdding(true);
            }}
          >
            <AddForm
              label="Add element here"
              nameLabel="Title"
              blankMessage={BLANK_ELEMENT_TITLE}
              choice={ELEMENT_TYPE_CHOICE}
              send={send}
              build={(title, typeText) => {
                const id = newId();
                return {
                  commands: [
                    addElementCommand({
                      stageId: stage.id,
                      laneId: lane.id,
                      // The end of the cell as it is now, so the new element lands last.
                      slot: count,
                      title,
                      type: pick(ELEMENT_TYPES, typeText),
                      id,
                      now,
                      actor,
                    }),
                  ],
                  created: { kind: 'element', elementId: id },
                };
              }}
              onSelect={onSelect}
              onDone={() => {
                setAdding(false);
              }}
            />
          </AddPrompt>
        </div>
      </PanelSection>
    </>
  );
}

import { useState } from 'react';
import type { Lane, JourneySnapshot } from '@journeymapper/model';

import { addLaneCommand, moveLaneCommand } from '../editing/commands';
import { orderedLanes } from '../editing/navigation';
import { LANE_KIND_LABELS } from '../labels';
import { AddForm, AddPrompt } from './AddForm';
import { Button, FormError, PanelSection, PanelTitle } from './controls';
import type { PanelActions } from './types';
import { pendingText, useSubmit } from './use-submit';
import { BLANK_LANE_NAME, LANE_KIND_CHOICE, LANE_KINDS, pick } from './words';

export interface LanePanelProps extends PanelActions {
  lane: Lane;
  snapshot: JourneySnapshot;
}

/**
 * Shows a lane and arranges the lanes around it (contract 9.6). Lanes have no rename command,
 * so the name and kind are read-only. Mounted with a `key` of the lane's id.
 */
export function LanePanel({
  lane,
  snapshot,
  send,
  newId,
  onSelect,
  onRequestDelete,
}: LanePanelProps) {
  const move = useSubmit(send);
  const [adding, setAdding] = useState(false);
  const lanes = orderedLanes(snapshot);
  const index = lanes.findIndex((candidate) => candidate.id === lane.id);

  return (
    <>
      <PanelTitle>{`Lane: ${lane.name}`}</PanelTitle>
      <dl className="jm-panel__facts">
        <div className="jm-panel__fact">
          <dt>Name</dt>
          <dd>{lane.name}</dd>
        </div>
        <div className="jm-panel__fact">
          <dt>Kind</dt>
          <dd>{LANE_KIND_LABELS[lane.kind]}</dd>
        </div>
      </dl>

      <PanelSection title="Position">
        <div className="jm-panel__actions">
          <Button
            disabled={move.pending || index <= 0}
            onClick={() => {
              void move.run([moveLaneCommand(lane.id, index - 1)], 'up');
            }}
          >
            {pendingText(move, 'up', 'Move up')}
          </Button>
          <Button
            disabled={move.pending || index < 0 || index >= lanes.length - 1}
            onClick={() => {
              void move.run([moveLaneCommand(lane.id, index + 1)], 'down');
            }}
          >
            {pendingText(move, 'down', 'Move down')}
          </Button>
        </div>
        <FormError message={move.error} />
      </PanelSection>

      <PanelSection title="Add a lane">
        <div className="jm-panel__actions">
          <AddPrompt
            label="Add lane below"
            open={adding}
            onOpen={() => {
              setAdding(true);
            }}
          >
            <AddForm
              label="Add lane below"
              nameLabel="Lane name"
              blankMessage={BLANK_LANE_NAME}
              choice={LANE_KIND_CHOICE}
              send={send}
              build={(name, kindText) => {
                const id = newId();
                return {
                  commands: [
                    addLaneCommand({
                      kind: pick(LANE_KINDS, kindText) ?? lane.kind,
                      name,
                      index: index + 1,
                      id,
                    }),
                  ],
                  created: { kind: 'lane', laneId: id },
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

      <div className="jm-panel__actions">
        <Button
          variant="danger-outline"
          onClick={() => {
            onRequestDelete({ kind: 'lane', laneId: lane.id });
          }}
        >
          Delete lane
        </Button>
      </div>
    </>
  );
}

import type { Id, JourneySnapshot, LayoutEntity } from '@journeymapper/model';

import { TOUCHPOINT_KIND_LABELS } from '../details';
import { PanelSection, PanelTitle } from './controls';
import { stepsPlacing } from './visual';
import './TouchpointPanel.css';

// The touchpoint panel (VISUAL-CONTRACT 5.5), shown when a touchpoint chip is chosen: its name,
// kind, description and owner, and every step that places it, each a button that selects the
// step. The canvas wires choosing a chip to it; it reads and changes nothing itself.

export interface TouchpointPanelProps {
  touchpointId: Id;
  /** The journey's snapshot, which holds the registry and the steps. */
  snapshot: JourneySnapshot;
  /** Selects a step that places the touchpoint. */
  onSelect: (entity: LayoutEntity) => void;
}

export function TouchpointPanel({ touchpointId, snapshot, onSelect }: TouchpointPanelProps) {
  const touchpoint = snapshot.touchpoints?.[touchpointId];
  if (touchpoint === undefined) {
    return (
      <>
        <PanelTitle>Touchpoint</PanelTitle>
        <p className="jm-panel__note">This touchpoint is no longer in the journey.</p>
      </>
    );
  }
  const kind = TOUCHPOINT_KIND_LABELS[touchpoint.kind];
  const steps = stepsPlacing(snapshot, touchpoint.id);
  return (
    <>
      <PanelTitle kicker={`Touchpoint · ${kind}`} hiddenPrefix="Touchpoint: ">
        {touchpoint.name}
      </PanelTitle>
      {touchpoint.description !== undefined && (
        <p className="jm-touchpoint-panel__description">{touchpoint.description}</p>
      )}
      <dl className="jm-touchpoint-panel__facts">
        <div className="jm-touchpoint-panel__fact">
          <dt>Kind</dt>
          <dd>{kind}</dd>
        </div>
        <div className="jm-touchpoint-panel__fact">
          <dt>Owner</dt>
          <dd>{touchpoint.ownerRole ?? 'Not yet owned'}</dd>
        </div>
      </dl>
      <PanelSection title="Steps that use it">
        <p className="jm-touchpoint-panel__count">
          <span className="jm-touchpoint-panel__number">{steps.length}</span>{' '}
          {`${steps.length === 1 ? 'step' : 'steps'} in the blueprint`}
        </p>
        {steps.length === 0 ? (
          <p className="jm-panel__note">No step uses it yet.</p>
        ) : (
          <ul className="jm-touchpoint-panel__steps">
            {steps.map((step) => (
              <li key={step.id}>
                <button
                  type="button"
                  className="jm-button jm-button--ghost jm-touchpoint-panel__step"
                  onClick={() => {
                    onSelect({ kind: 'element', elementId: step.id });
                  }}
                >
                  <span className="jm-touchpoint-panel__step-title">{step.title}</span>
                  <span className="jm-touchpoint-panel__step-where">
                    {`${snapshot.stages[step.stageId]?.name ?? ''} · ${snapshot.lanes[step.laneId]?.name ?? ''}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PanelSection>
    </>
  );
}

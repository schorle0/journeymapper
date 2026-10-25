import { stageHealth } from '@journeymapper/model';
import type { Id, JourneyRecords, JourneySnapshot, Stage } from '@journeymapper/model';

import { HEALTH_WORDS, TouchpointList } from '../details';
import { laneLabel, stageRows } from './model';
import type { PhoneRow } from './model';
import { StepCard } from './StepCard';
import { NO_INTENDED_TEXT, NO_STEPS_TEXT, stageTouchpointsLabel, TOUCHPOINTS_LABEL } from './words';

export interface StageViewProps {
  stage: Stage;
  snapshot: JourneySnapshot;
  records: JourneyRecords;
  /** How many findings are about each step. */
  findings: ReadonlyMap<Id, number>;
  /** The DOM id of a step's card button. */
  cardId: (elementId: Id) => string;
  /** Opens a step's sheet. */
  onOpenStep: (elementId: Id) => void;
}

/** One of the four lines: a labelled hairline, drawn as the grid draws it. */
function Line({ row }: { row: Extract<PhoneRow, { kind: 'line' }> }) {
  return (
    <div className={`jm-phone-line jm-phone-line--${row.line.kind}`}>
      <span className="jm-phone-line__label">{row.line.label}</span>
    </div>
  );
}

/**
 * A stage on a phone (VISUAL-CONTRACT 7): its name, its health as a dot and a word (the dot red
 * only when off target) and its intended outcome in Lora; then its lanes stacked in journey order,
 * each named, with its steps as full-width cards, the four lines between them as labelled
 * hairlines, and the stage's touchpoints as chips where the grid's touchpoint row goes.
 */
export function StageView({
  stage,
  snapshot,
  records,
  findings,
  cardId,
  onOpenStep,
}: StageViewProps) {
  const health = stageHealth(snapshot, records, stage.id).status;
  const intended = stage.intendedOutcome.trim();
  const rows = stageRows(snapshot, stage.id);
  return (
    <>
      <div className="jm-phone-stage">
        <div className="jm-phone-stage__top">
          <h2 className="jm-phone-stage__name">{stage.name}</h2>
          <span className={`jm-phone-stage__health jm-phone-stage__health--${health}`}>
            <span className="jm-phone-stage__dot" aria-hidden="true" />
            {HEALTH_WORDS[health]}
          </span>
        </div>
        <p
          className={
            intended === ''
              ? 'jm-phone-stage__intended jm-phone-stage__intended--empty'
              : 'jm-phone-stage__intended'
          }
        >
          {intended === '' ? NO_INTENDED_TEXT : intended}
        </p>
      </div>
      <div className="jm-phone-rows">
        {rows.map((row) => {
          switch (row.kind) {
            case 'line':
              return <Line key={`line-${row.line.kind}`} row={row} />;
            case 'touchpoints':
              return (
                <div key="touchpoints" className="jm-phone-lane jm-phone-lane--touchpoints">
                  <h3 className="jm-phone-lane__name">{TOUCHPOINTS_LABEL}</h3>
                  <TouchpointList
                    touchpoints={row.touchpoints}
                    label={stageTouchpointsLabel(stage.name)}
                  />
                </div>
              );
            case 'lane':
              return (
                <div key={row.lane.id} className={`jm-phone-lane jm-phone-lane--${row.lane.kind}`}>
                  <h3 className="jm-phone-lane__name">{laneLabel(row)}</h3>
                  {row.steps.length === 0 ? (
                    <p className="jm-phone-lane__empty">{NO_STEPS_TEXT}</p>
                  ) : (
                    <ul className="jm-phone-lane__steps">
                      {row.steps.map((element) => (
                        <StepCard
                          key={element.id}
                          element={element}
                          snapshot={snapshot}
                          findings={findings.get(element.id) ?? 0}
                          buttonId={cardId(element.id)}
                          onOpen={() => {
                            onOpenStep(element.id);
                          }}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              );
          }
        })}
      </div>
    </>
  );
}

import type { Outcome, Stage } from '@journeymapper/model';
import type { CSSProperties } from 'react';

import { OUTCOME_LEVEL_LABELS } from '../../labels';
import { classNames } from './roving';
import type { ItemMarks } from './roving';
import './StageHeader.css';

/** The most outcomes a header lists; the rest are counted in "+N more". */
const MAX_OUTCOMES_SHOWN = 2;

export interface StageHeaderProps {
  /** Level 1 shows the name alone; levels 2 and 3 add the outcomes. */
  level: 1 | 2 | 3;
  stage: Stage;
  /** The stage's outcomes, in id order. */
  outcomes: Outcome[];
  /** Where the header sits in the CSS grid, counting from 1. */
  gridRow: number;
  gridColumn: number;
  marks: ItemMarks;
}

/**
 * The header over a stage's column. Level 1 shows the name (up to two lines). Levels 2 and 3 add
 * the intended outcome (up to three lines) and the first two outcomes with their level, and say
 * "+N more" for the rest. The header keeps its size and clips what does not fit.
 */
export function StageHeader({
  level,
  stage,
  outcomes,
  gridRow,
  gridColumn,
  marks,
}: StageHeaderProps) {
  const style: CSSProperties = { gridRow, gridColumn };
  const intended = stage.intendedOutcome.trim();
  const shown = outcomes.slice(0, MAX_OUTCOMES_SHOWN);
  const hidden = outcomes.length - shown.length;
  return (
    <div
      {...marks.attributes}
      className={classNames(
        'jm-stage-header',
        `jm-stage-header--level-${level}`,
        marks.selected && 'jm-selected',
      )}
      style={style}
      role="columnheader"
      aria-label={stage.name}
    >
      <span className="jm-stage-header__name jm-clamp-2">{stage.name}</span>
      {level !== 1 && (
        <>
          {intended === '' ? (
            <span className="jm-stage-header__empty">No intended outcome yet</span>
          ) : (
            <span className="jm-stage-header__intended">
              <span className="jm-stage-header__label">Intended outcome</span>
              <span className="jm-clamp-3">{intended}</span>
            </span>
          )}
          {outcomes.length > 0 && (
            <ul className="jm-stage-header__outcomes">
              {shown.map((outcome) => (
                <li key={outcome.id} className="jm-clamp-2">
                  <span className="jm-stage-header__level">
                    {OUTCOME_LEVEL_LABELS[outcome.level]}
                  </span>{' '}
                  {outcome.statement}
                </li>
              ))}
              {hidden > 0 && <li className="jm-stage-header__more">{`+${hidden} more`}</li>}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

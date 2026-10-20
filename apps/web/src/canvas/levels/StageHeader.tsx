import type { Outcome, Stage } from '@journeymapper/model';
import type { CSSProperties } from 'react';

import { OUTCOME_LEVEL_LABELS } from '../../labels';
import { NO_REVIEW_MARK, reviewMarkAttributes } from '../marks';
import type { MarksContext, ReviewMark } from '../marks';
import { ReviewTag } from './ReviewTag';
import { classNames } from './roving';
import type { ItemMarks } from './roving';
import { reviewNameText } from './words';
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
  /**
   * How a suggestion's preview or a branch's overlay marks the stage (MCP contract 8.4,
   * BRANCH-CONTRACT 6.4); unmarked by default.
   */
  review?: ReviewMark;
  /** Whose marks they are, for the words they add to the name; a suggestion's by default. */
  marksContext?: MarksContext;
}

/**
 * The header over a stage's column. Level 1 shows the name (up to two lines). Levels 2 and 3 add
 * the intended outcome (up to three lines) and the first two outcomes with their level, and say
 * "+N more" for the rest. The header keeps its size and clips what does not fit.
 *
 * While a suggestion is previewed, its marks show as for a card: a 2px accent edge and a "New" tag,
 * or a dot and a "Changed" tag, a thicker ring on the hovered line, and the words at the end of
 * the name ("Access care, suggested"). A branch's overlay adds "Removed" (faded, the name struck
 * through, "Access care, removed") and "Moved" ("Access care, moved").
 */
export function StageHeader({
  level,
  stage,
  outcomes,
  gridRow,
  gridColumn,
  marks,
  review = NO_REVIEW_MARK,
  marksContext = 'suggestion',
}: StageHeaderProps) {
  const style: CSSProperties = { gridRow, gridColumn };
  const intended = stage.intendedOutcome.trim();
  const shown = outcomes.slice(0, MAX_OUTCOMES_SHOWN);
  const hidden = outcomes.length - shown.length;
  return (
    <div
      {...marks.attributes}
      {...reviewMarkAttributes(review)}
      className={classNames(
        'jm-stage-header',
        `jm-stage-header--level-${level}`,
        marks.selected && 'jm-selected',
      )}
      style={style}
      role="columnheader"
      aria-label={stage.name + reviewNameText(review.mark, marksContext)}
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
      <ReviewTag mark={review.mark} />
    </div>
  );
}

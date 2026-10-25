import type { HealthStatus, Outcome, Stage } from '@journeymapper/model';
import type { CSSProperties } from 'react';

import { HEALTH_WORDS } from '../../details';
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
  /** The stage's health, from its outcomes' metrics; unknown (no data) by default. */
  health?: HealthStatus;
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
  /**
   * The DOM id of a part of the header that describes it (`health`, `intended`), with the canvas's
   * prefix and the layer's suffix; the header's own id and the part by default.
   */
  partId?: (part: 'health' | 'intended') => string;
}

/**
 * The header over a stage's column, as the round 4 mock-up draws it (VISUAL-CONTRACT 5.2): the
 * name in semibold, the health as a 6 px dot and its word (the dot red only when off target, so
 * the word carries the meaning), and the intended outcome in Lora, grey, on one line. Levels 2
 * and 3 add the first two outcomes with their level, and say "+N more" for the rest. The header
 * sits on the canvas with no box of its own, keeps its size and clips what does not fit.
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
  health = 'unknown',
  gridRow,
  gridColumn,
  marks,
  review = NO_REVIEW_MARK,
  marksContext = 'suggestion',
  partId = (part) => `${marks.attributes.id}-${part}`,
}: StageHeaderProps) {
  const style: CSSProperties = { gridRow, gridColumn };
  const intended = stage.intendedOutcome.trim();
  const shown = outcomes.slice(0, MAX_OUTCOMES_SHOWN);
  const hidden = outcomes.length - shown.length;
  // The health and the intended outcome describe the header, which its name alone would leave out.
  const healthId = partId('health');
  const intendedId = partId('intended');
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
      aria-describedby={`${healthId} ${intendedId}`}
    >
      <span className="jm-stage-header__top">
        <span className="jm-stage-header__name jm-clamp-1">{stage.name}</span>
        <span
          id={healthId}
          className={`jm-stage-header__health jm-stage-header__health--${health}`}
        >
          <span className="jm-stage-header__dot" aria-hidden="true" />
          {HEALTH_WORDS[health]}
        </span>
      </span>
      {intended === '' ? (
        <span id={intendedId} className="jm-stage-header__intended jm-stage-header__empty">
          No intended outcome yet
        </span>
      ) : (
        <span id={intendedId} className="jm-stage-header__intended" title={intended}>
          {intended}
        </span>
      )}
      {level !== 1 && (
        <>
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

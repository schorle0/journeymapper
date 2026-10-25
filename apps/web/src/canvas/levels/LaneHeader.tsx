import type { Lane } from '@journeymapper/model';
import type { CSSProperties } from 'react';

import { NO_REVIEW_MARK, reviewMarkAttributes } from '../marks';
import type { MarksContext, ReviewMark } from '../marks';
import { ReviewTag } from './ReviewTag';
import { classNames } from './roving';
import type { ItemMarks } from './roving';
import { laneKindText } from './visual';
import { reviewNameText } from './words';
import './LaneHeader.css';

export interface LaneHeaderProps {
  lane: Lane;
  /** Where the header sits in the CSS grid, counting from 1. */
  gridRow: number;
  gridColumn: number;
  marks: ItemMarks;
  /**
   * How a suggestion's preview or a branch's overlay marks the lane (MCP contract 8.4,
   * BRANCH-CONTRACT 6.4); unmarked by default.
   */
  review?: ReviewMark;
  /** Whose marks they are, for the words they add to the name; a suggestion's by default. */
  marksContext?: MarksContext;
}

/**
 * The header at the left of a lane's row: its name and, smaller and muted, its kind, unless the
 * name is the kind's own word (`laneKindText`), which would say it twice. While a
 * suggestion is previewed, or a branch's overlay is shown, its marks show as for a stage header,
 * with the tag in the bottom right corner, where the short kind leaves room.
 */
export function LaneHeader({
  lane,
  gridRow,
  gridColumn,
  marks,
  review = NO_REVIEW_MARK,
  marksContext = 'suggestion',
}: LaneHeaderProps) {
  const style: CSSProperties = { gridRow, gridColumn };
  const kind = laneKindText(lane);
  return (
    <div
      {...marks.attributes}
      {...reviewMarkAttributes(review)}
      className={classNames('jm-lane-header', marks.selected && 'jm-selected')}
      style={style}
      role="rowheader"
      aria-label={lane.name + reviewNameText(review.mark, marksContext)}
    >
      <span className="jm-lane-header__name jm-clamp-2">{lane.name}</span>
      {kind !== null && <span className="jm-lane-header__kind jm-clamp-1">{kind}</span>}
      <ReviewTag mark={review.mark} />
    </div>
  );
}

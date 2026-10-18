import type { Lane } from '@journeymapper/model';
import type { CSSProperties } from 'react';

import { LANE_KIND_LABELS } from '../../labels';
import { classNames } from './roving';
import type { ItemMarks } from './roving';
import './LaneHeader.css';

export interface LaneHeaderProps {
  lane: Lane;
  /** Where the header sits in the CSS grid, counting from 1. */
  gridRow: number;
  gridColumn: number;
  marks: ItemMarks;
}

/** The header at the left of a lane's row: its name and, smaller and muted, its kind. */
export function LaneHeader({ lane, gridRow, gridColumn, marks }: LaneHeaderProps) {
  const style: CSSProperties = { gridRow, gridColumn };
  return (
    <div
      {...marks.attributes}
      className={classNames('jm-lane-header', marks.selected && 'jm-selected')}
      style={style}
      role="rowheader"
      aria-label={lane.name}
    >
      <span className="jm-lane-header__name jm-clamp-2">{lane.name}</span>
      <span className="jm-lane-header__kind jm-clamp-1">{LANE_KIND_LABELS[lane.kind]}</span>
    </div>
  );
}

import type { GridLayout } from '@journeymapper/model';

import { gridDividers, LINE_STYLES, lineMarks } from './visual';
import './GridLines.css';

export interface GridLinesProps {
  layout: GridLayout;
}

/** The dash pattern of each style, in a 1 px line. */
const DASHES = { solid: undefined, dashed: '4 4', dotted: '1 3' } as const;

/**
 * The lines between kinds of lane (VISUAL-CONTRACT 5.2), each a hairline across the grid with a
 * small uppercase label at the left: the line of visibility solid near-black, the lines of
 * interaction and automation dashed grey, the line of internal interaction dotted grey. Lines in
 * one gutter sit 3 px apart, their labels side by side. Every other boundary between rows, and the
 * one under the stage headers, has a quiet divider, so the lanes read apart without a box or a
 * tint. Decoration: the lanes' headers name their kinds, so it is hidden from assistive technology
 * and takes no pointer events.
 */
export function GridLines({ layout }: GridLinesProps) {
  const { bounds } = layout;
  const marks = lineMarks(layout);
  const dividers = gridDividers(layout);
  // One label row per gutter, in the lines' order.
  const gutters = [...new Set(marks.map((mark) => mark.gutterY))];
  return (
    <div className="jm-grid-lines" aria-hidden="true">
      <svg
        className="jm-grid-lines__rules"
        width={bounds.width}
        height={bounds.height}
        viewBox={`0 0 ${bounds.width} ${bounds.height}`}
        focusable="false"
      >
        {dividers.map((y) => (
          <line
            key={`divider-${y}`}
            className="jm-grid-divider"
            x1={0}
            x2={bounds.width}
            y1={y}
            y2={y}
          />
        ))}
        {marks.map((mark) => {
          const { style, strong } = LINE_STYLES[mark.kind];
          return (
            <line
              key={mark.kind}
              className={`jm-grid-line jm-grid-line--${mark.kind}${strong ? ' jm-grid-line--strong' : ''}`}
              data-kind={mark.kind}
              data-style={style}
              x1={0}
              x2={bounds.width}
              y1={mark.y}
              y2={mark.y}
              strokeDasharray={DASHES[style]}
            />
          );
        })}
      </svg>
      {gutters.map((y) => (
        <div key={y} className="jm-grid-lines__labels" style={{ top: y }}>
          {marks
            .filter((mark) => mark.gutterY === y)
            .map((mark) => (
              <span
                key={mark.kind}
                className={`jm-grid-lines__label${LINE_STYLES[mark.kind].strong ? ' jm-grid-lines__label--strong' : ''}`}
                data-kind={mark.kind}
              >
                {mark.label}
              </span>
            ))}
        </div>
      ))}
    </div>
  );
}

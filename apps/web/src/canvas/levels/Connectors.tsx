import type { Connector, Point, Rect } from '@journeymapper/model';

import { arrowheadDomId } from '../dom-ids';
import { NO_MARKS, reviewMarkAttributes, reviewMarkOf } from '../marks';
import type { CanvasMarks } from '../marks';
import './Connectors.css';

export interface ConnectorsProps {
  connectors: Connector[];
  /** The level's bounds: the layer covers all of it. */
  bounds: Rect;
  /** Added to the arrowhead's id, so the two layers of a cross-fade never share one. */
  idSuffix: string;
  /** Put before the arrowhead's id, so two canvases side by side never share one. */
  idPrefix?: string;
  /**
   * A suggestion's preview or a branch's overlay marks, looked up by link id (MCP contract 8.4,
   * BRANCH-CONTRACT 6.4); none by default.
   */
  marks?: CanvasMarks;
}

/** The path data through a connector's points: "M 10 20 L 30 20 L 30 50". */
function pathData(points: readonly Point[]): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
}

/** The arrowhead marker, in the connectors' grey or, for marked lines, the accent. */
function Arrowhead({ id, accent }: { id: string; accent: boolean }) {
  return (
    <marker
      id={id}
      className={accent ? 'jm-connector-arrow jm-connector-arrow--accent' : 'jm-connector-arrow'}
      viewBox="0 0 10 10"
      refX="10"
      refY="5"
      markerWidth="6"
      markerHeight="6"
      markerUnits="userSpaceOnUse"
      orient="auto"
    >
      <path d="M 0 0 L 10 5 L 0 10 Z" />
    </marker>
  );
}

/**
 * The connectors of a level: one path for each, in the order given, over the whole level, in grey
 * at 1.25 px with small arrowheads; escalations are dashed (VISUAL-CONTRACT 5.2). The layer is
 * decoration (the links and their kinds are in the side panel), so it is hidden from assistive
 * technology and takes no pointer events.
 *
 * While a suggestion is previewed, the line of a link it adds is drawn in the accent, and the line
 * of a link on the hovered line is thicker, with an accent arrowhead for both. The suggestion's
 * lines in the panel say the same in words. A branch's overlay draws the links it adds in the
 * accent too, and the links it removes dashed and faded (BRANCH-CONTRACT 6.4), with the grey
 * arrowhead.
 */
export function Connectors({
  connectors,
  bounds,
  idSuffix,
  idPrefix = '',
  marks = NO_MARKS,
}: ConnectorsProps) {
  const arrowId = arrowheadDomId(false, idPrefix, idSuffix);
  const accentArrowId = arrowheadDomId(true, idPrefix, idSuffix);
  const drawn = connectors.map((connector) => {
    const review = reviewMarkOf(marks, connector.linkId);
    return { connector, review, accent: review.mark === 'added' || review.hovered };
  });
  const anyAccent = drawn.some((line) => line.accent);
  return (
    <svg
      className="jm-connectors"
      aria-hidden="true"
      focusable="false"
      width={bounds.width}
      height={bounds.height}
      viewBox={`0 0 ${bounds.width} ${bounds.height}`}
    >
      <defs>
        <Arrowhead id={arrowId} accent={false} />
        {/* Only when a line needs it, so an unmarked level keeps its single marker. */}
        {anyAccent && <Arrowhead id={accentArrowId} accent />}
      </defs>
      {drawn.map(({ connector, review, accent }) => (
        <path
          key={connector.linkId}
          {...reviewMarkAttributes(review)}
          className={`jm-connector jm-connector--${connector.kind}`}
          d={pathData(connector.points)}
          markerEnd={`url(#${accent ? accentArrowId : arrowId})`}
        />
      ))}
    </svg>
  );
}

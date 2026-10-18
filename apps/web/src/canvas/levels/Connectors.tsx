import type { Connector, Point, Rect } from '@journeymapper/model';

import './Connectors.css';

export interface ConnectorsProps {
  connectors: Connector[];
  /** The level's bounds: the layer covers all of it. */
  bounds: Rect;
  /** Added to the arrowhead's id, so the two layers of a cross-fade never share one. */
  idSuffix: string;
}

/** The path data through a connector's points: "M 10 20 L 30 20 L 30 50". */
function pathData(points: readonly Point[]): string {
  return points.map((point, index) => `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`).join(' ');
}

/**
 * The connectors of a level: one path for each, in the order given, over the whole level. Flow is
 * solid, handoff dashed and escalation dotted, so the kind never rests on colour. The layer is
 * decoration (the links are in the side panel), so it is hidden from assistive technology and
 * takes no pointer events.
 */
export function Connectors({ connectors, bounds, idSuffix }: ConnectorsProps) {
  const arrowId = `jm-connector-arrow${idSuffix}`;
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
        <marker
          id={arrowId}
          className="jm-connector-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="8"
          markerHeight="8"
          markerUnits="userSpaceOnUse"
          orient="auto"
        >
          <path d="M 0 1 L 9 5 L 0 9 Z" />
        </marker>
      </defs>
      {connectors.map((connector) => (
        <path
          key={connector.linkId}
          className={`jm-connector jm-connector--${connector.kind}`}
          d={pathData(connector.points)}
          markerEnd={`url(#${arrowId})`}
        />
      ))}
    </svg>
  );
}

import { stageHealth } from '@journeymapper/model';
import type {
  CardBox,
  CellBox,
  Connector,
  GridLayout,
  Id,
  JourneyRecords,
  JourneySnapshot,
  LayoutEntity,
} from '@journeymapper/model';
import { useMemo } from 'react';
import type { CSSProperties, ReactNode } from 'react';

import { stageOutcomes } from '../../details';
import { NO_DETAIL } from '../detail';
import { prefixedDomId } from '../dom-ids';
import { NO_INVESTIGATIONS } from '../flow';
import { hasMarks, isGhost, NO_MARKS, reviewMarkOf } from '../marks';
import type { CanvasMarks, MarksContext } from '../marks';
import { Card } from './Card';
import { Connectors } from './Connectors';
import { FeelingRow } from './FeelingRow';
import { GridLines } from './GridLines';
import { LaneHeader } from './LaneHeader';
import { classNames, focusableMarks, gridTabStop, staticMarks } from './roving';
import type { ItemMarks } from './roving';
import { StageHeader } from './StageHeader';
import { TouchpointRow } from './TouchpointRow';
import { findingsByElement, gridBands } from './visual';
import './Level.css';
import './GridLevel.css';

export interface GridLevelProps {
  level: 1 | 2 | 3;
  layout: GridLayout;
  snapshot: JourneySnapshot;
  /**
   * The journey's records: the stage headers' health and the cards' findings come from them, with
   * `now` (VISUAL-CONTRACT 5.2).
   */
  records: JourneyRecords;
  connectors: Connector[];
  selection: LayoutEntity | null;
  now: string;
  /** Level 3: rendered inside the expanded card's body. */
  expandedBody?: ReactNode;
  /** Where a dragged card would land: a 2px line at (x, y - 1), `width` wide. */
  dropIndicator?: { x: number; y: number; width: number } | null;
  draggingElementId?: Id | null;
  /** Appended to every DOM id, for the fading layer of a cross-fade. */
  idSuffix?: string;
  /** Put before every DOM id, so two canvases side by side never share one; none by default. */
  idPrefix?: string;
  /**
   * A suggestion's preview or a branch's overlay marks (MCP contract 8.4, BRANCH-CONTRACT 6.4),
   * looked up by each card's element, each header's stage or lane, and each connector's link; none
   * by default.
   */
  marks?: CanvasMarks;
  /** Whose marks they are, for the words they add to names; a suggestion's by default. */
  marksContext?: MarksContext;
  /**
   * The elements with an open or reporting investigation (DECISION-CONTRACT 6.6); none by default.
   * Their cards carry the "Investigating" marker, but only while `marks` marks nothing (see
   * `hasMarks`): not in a preview, an overlay or a compare.
   */
  investigations?: ReadonlySet<Id>;
  /**
   * The elements with detail pages or a child journey (DEPTH-CONTRACT 6.3); none by default. Their
   * cards carry the "Detail" marker, marks or not.
   */
  details?: ReadonlySet<Id>;
  /** Nothing in the grid can be changed: the grid says so with `aria-readonly`. */
  readOnly?: boolean;
  /**
   * Whether its items take focus. True by default. False for the child journey drawn at level 4
   * (DEPTH-CONTRACT 6.2), which is there to be seen: no item is in the tab order or takes focus at
   * all, and none is selected, whatever `selection` says.
   */
  focusable?: boolean;
  /**
   * The chosen touchpoint (VISUAL-CONTRACT 5.2): its chips show pressed and every card whose step
   * places it is outlined. None by default.
   */
  touchpointId?: Id | null;
  /** Chooses a touchpoint from its chip, or lets it go with `null`; without it chips are static. */
  onChooseTouchpoint?: (touchpointId: Id | null) => void;
  /** Selects a step from its face in the feeling row; without it faces are static. */
  onSelectStep?: (elementId: Id) => void;
}

/** A key for a cell; the separator can't appear in an id. */
function cellKey(stageId: Id, laneId: Id): string {
  return `${stageId}\u0000${laneId}`;
}

/** The cards of each cell, keyed by `cellKey`, in the layout's slot order. */
function cardsByCell(cards: readonly CardBox[]): Map<string, CardBox[]> {
  const byCell = new Map<string, CardBox[]>();
  for (const card of cards) {
    const key = cellKey(card.stageId, card.laneId);
    const inCell = byCell.get(key);
    if (inCell === undefined) {
      byCell.set(key, [card]);
    } else {
      inCell.push(card);
    }
  }
  return byCell;
}

/** The layout's cells, keyed by `cellKey`. */
function cellsByKey(cells: readonly CellBox[]): Map<string, CellBox> {
  return new Map(cells.map((cell) => [cellKey(cell.stageId, cell.laneId), cell]));
}

/** For each element, how many links join it to an element in another stage, in or out. */
function linksToOtherStages(snapshot: JourneySnapshot): Map<Id, number> {
  const counts = new Map<Id, number>();
  for (const link of Object.values(snapshot.links)) {
    const from = snapshot.elements[link.from];
    const to = snapshot.elements[link.to];
    if (from === undefined || to === undefined || from.stageId === to.stageId) {
      continue;
    }
    counts.set(from.id, (counts.get(from.id) ?? 0) + 1);
    counts.set(to.id, (counts.get(to.id) ?? 0) + 1);
  }
  return counts;
}

/**
 * The grid of zoom levels 1 to 3, drawn in world pixels (contract 4.3, 9.3 to 9.5). The cells are
 * a CSS grid whose tracks come from the layout (B23): a lane header column and a column per
 * visible stage, a stage header row and a row per lane, with the gutter as the gap and as the
 * space after the last column and row. That puts every header and cell exactly where the layout
 * does, and each card sits in its cell at the layout's own box. The connectors lie over it.
 *
 * It is an ARIA grid with a roving tabindex: one item is in the tab order, the selection. A cell
 * has no accessible name of its own: a focused cell is announced through the row header (its
 * lane) and the column header (its stage), and a cell with nothing in it says "Empty". Naming it
 * from its lane, stage and count would leave out the titles of the cards it holds, which WCAG 2.5.3
 * (Label in Name) asks a name to contain. The component only draws; the canvas handles every
 * event.
 *
 * While a suggestion is previewed, `marks` marks what it adds and changes, and what its hovered
 * line touches, without moving any box. A branch's overlay also marks what it removes and moves,
 * and its ghosts (BRANCH-CONTRACT 6.4). A ghost is never the grid's tab stop, even when it is
 * selected: the tab stop goes where it would with nothing selected, so the ghost is out of the
 * tab order while a pointer can still select it.
 *
 * `investigations` and `details` say on each card's name that its step is under investigation or
 * has detail (DECISION-CONTRACT 6.6, DEPTH-CONTRACT 6.3); the expanded card carries their markers,
 * and the collapsed card carries one marker only, its findings (VISUAL-CONTRACT 5.2). The
 * investigation belongs to the plain grid: with marks of any kind the cards carry those instead.
 *
 * Since M8 (VISUAL-CONTRACT 5.2) the grid is drawn as the round 4 mock-up: no boxes or tints on
 * cells, lanes or headers; the four lines between kinds of lane, and a divider at every other
 * boundary; the feeling row under the person lanes and the touchpoint row under the frontstage,
 * each a band of its own outside the ARIA grid, whose faces and chips are toolbars with one tab
 * stop each, after the grid's. While a touchpoint is chosen, every card whose step places it is
 * outlined.
 */
export function GridLevel({
  level,
  layout,
  snapshot,
  records,
  connectors,
  selection,
  now,
  expandedBody,
  dropIndicator = null,
  draggingElementId = null,
  idSuffix = '',
  idPrefix = '',
  marks: preview = NO_MARKS,
  marksContext = 'suggestion',
  investigations = NO_INVESTIGATIONS,
  details = NO_DETAIL,
  readOnly = false,
  focusable = true,
  touchpointId = null,
  onChooseTouchpoint,
  onSelectStep,
}: GridLevelProps) {
  const { metrics, bounds } = layout;
  const findings = useMemo(
    () => findingsByElement(snapshot, records, now),
    [snapshot, records, now],
  );
  const chosen = touchpointId === null ? undefined : snapshot.touchpoints?.[touchpointId];
  const showInvestigations = !hasMarks(preview);
  const ghostSelected = selection?.kind === 'element' && isGhost(preview, selection.elementId);
  const tabStop = gridTabStop(layout, ghostSelected ? null : selection);
  /** An item's id, kind and place in the tab order, or only its id and kind when nothing focuses. */
  const marksOf = (entity: LayoutEntity): ItemMarks =>
    focusable
      ? focusableMarks(entity, tabStop, selection, idSuffix, idPrefix)
      : staticMarks(entity, idSuffix, idPrefix);
  const cardsInCell = cardsByCell(layout.cards);
  const cells = cellsByKey(layout.cells);
  const otherStageLinks = level === 1 ? new Map<Id, number>() : linksToOtherStages(snapshot);

  // The first track is the lane header column (or the stage header row); an empty journey has no
  // stages or lanes to repeat, and `repeat(0, …)` is not valid CSS.
  const columns = [`${metrics.laneHeaderWidth}px`];
  if (layout.stages.length > 0) {
    columns.push(`repeat(${layout.stages.length}, ${metrics.columnWidth}px)`);
  }
  // A track for each band, top to bottom: the lanes' rows, and the feeling and touchpoint rows,
  // which hold nothing of the grid's own but keep its rows where the layout puts them.
  const bands = gridBands(layout);
  const rows = [`${metrics.stageHeaderHeight}px`, ...bands.map((band) => `${band.height}px`)];
  const laneTrack = new Map(
    bands.flatMap((band, index) =>
      band.laneId === undefined ? [] : [[band.laneId, index + 2] as const],
    ),
  );
  const gridStyle: CSSProperties = {
    width: bounds.width,
    height: bounds.height,
    gridTemplateColumns: columns.join(' '),
    gridTemplateRows: rows.join(' '),
    columnGap: metrics.gutter,
    rowGap: metrics.gutter,
    paddingRight: metrics.gutter,
    paddingBottom: metrics.gutter,
  };

  return (
    <div
      className={`jm-level jm-level--${level}`}
      data-level={level}
      style={{ width: bounds.width, height: bounds.height }}
    >
      <div
        className="jm-grid"
        role="grid"
        aria-label={`${snapshot.journey.name} blueprint`}
        aria-readonly={readOnly ? 'true' : undefined}
        style={gridStyle}
      >
        <div className="jm-grid__row" role="row">
          <div
            className="jm-grid__corner"
            role="columnheader"
            aria-label="Lanes"
            style={{ gridRow: 1, gridColumn: 1 }}
          />
          {layout.stages.map((column) => {
            const stage = snapshot.stages[column.stageId];
            if (stage === undefined) {
              return null;
            }
            return (
              <StageHeader
                key={stage.id}
                level={level}
                stage={stage}
                outcomes={stageOutcomes(snapshot, stage.id)}
                health={stageHealth(snapshot, records, stage.id).status}
                partId={(part) =>
                  `${prefixedDomId(idPrefix, `jm-stage-${stage.id}-${part}`)}${idSuffix}`
                }
                gridRow={1}
                gridColumn={column.index + 2}
                marks={marksOf({ kind: 'stage', stageId: stage.id })}
                review={reviewMarkOf(preview, stage.id)}
                marksContext={marksContext}
              />
            );
          })}
        </div>

        {layout.lanes.map((laneRow) => {
          const lane = snapshot.lanes[laneRow.laneId];
          if (lane === undefined) {
            return null;
          }
          const gridRow = laneTrack.get(lane.id) ?? laneRow.index + 2;
          return (
            <div key={lane.id} className="jm-grid__row" role="row">
              <LaneHeader
                lane={lane}
                gridRow={gridRow}
                gridColumn={1}
                marks={marksOf({ kind: 'lane', laneId: lane.id })}
                review={reviewMarkOf(preview, lane.id)}
                marksContext={marksContext}
              />
              {layout.stages.map((column) => {
                const stage = snapshot.stages[column.stageId];
                const cell = cells.get(cellKey(column.stageId, lane.id));
                if (stage === undefined || cell === undefined) {
                  return null;
                }
                const boxes = cardsInCell.get(cellKey(stage.id, lane.id)) ?? [];
                const marks = marksOf({ kind: 'cell', stageId: stage.id, laneId: lane.id });
                return (
                  <div
                    key={stage.id}
                    {...marks.attributes}
                    className={classNames('jm-cell', marks.selected && 'jm-selected')}
                    role="gridcell"
                    style={{ gridRow, gridColumn: column.index + 2 }}
                  >
                    {boxes.length === 0 && <span className="jm-visually-hidden">Empty</span>}
                    {boxes.map((box) => {
                      const element = snapshot.elements[box.elementId];
                      if (element === undefined) {
                        return null;
                      }
                      return (
                        <Card
                          key={element.id}
                          level={level}
                          element={element}
                          snapshot={snapshot}
                          box={box}
                          cellOrigin={cell.rect}
                          now={now}
                          otherStageLinks={otherStageLinks.get(element.id) ?? 0}
                          marks={marksOf({ kind: 'element', elementId: element.id })}
                          dimmed={level === 3 && !box.expanded}
                          dragging={draggingElementId === element.id}
                          expandedBody={box.expanded ? expandedBody : undefined}
                          review={reviewMarkOf(preview, element.id)}
                          marksContext={marksContext}
                          investigating={showInvestigations && investigations.has(element.id)}
                          hasDetail={details.has(element.id)}
                          findings={findings.get(element.id) ?? 0}
                          touchpoint={
                            chosen !== undefined &&
                            element.touchpointIds?.includes(chosen.id) === true
                              ? chosen.name
                              : null
                          }
                        />
                      );
                    })}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      <GridLines layout={layout} />

      <FeelingRow
        layout={layout}
        snapshot={snapshot}
        onSelectStep={focusable ? onSelectStep : undefined}
        idPrefix={idPrefix}
      />
      <TouchpointRow
        layout={layout}
        snapshot={snapshot}
        chosen={touchpointId}
        onChoose={focusable ? onChooseTouchpoint : undefined}
      />

      <Connectors
        connectors={connectors}
        bounds={bounds}
        idSuffix={idSuffix}
        idPrefix={idPrefix}
        marks={preview}
      />

      {dropIndicator !== null && (
        <div
          className="jm-drop-indicator"
          aria-hidden="true"
          style={{ left: dropIndicator.x, top: dropIndicator.y - 1, width: dropIndicator.width }}
        />
      )}
    </div>
  );
}

import { journeyHealth, stageHealth } from '@journeymapper/model';
import type {
  Id,
  JourneyState,
  LayoutEntity,
  Rect,
  ServiceLayout,
  ServiceRow,
  WorkspaceState,
} from '@journeymapper/model';
import type { CSSProperties } from 'react';

import { HealthBadge } from '../../details';
import { entityDomId, sameEntity } from '../dom-ids';
import { NO_COUNTS } from '../flow';
import type { JourneyCounts } from '../flow';
import { NO_MARKS, reviewMarkAttributes, reviewMarkOf } from '../marks';
import type { CanvasMarks, MarksContext, ReviewMark } from '../marks';
import { ReviewName, ReviewTag } from './ReviewTag';
import { classNames, focusableMarks, serviceTabStop } from './roving';
import { countText, gapsText, waitingText } from './words';
import './Level.css';
import './ServiceLevel.css';

export interface ServiceLevelProps {
  layout: ServiceLayout;
  state: WorkspaceState;
  serviceId: Id;
  selection: LayoutEntity | null;
  /** Appended to every DOM id, for the fading layer of a cross-fade. */
  idSuffix?: string;
  /** Put before every DOM id, so two canvases side by side never share one; none by default. */
  idPrefix?: string;
  /**
   * A suggestion's preview or a branch's overlay marks, looked up by each row's journey (MCP
   * contract 8.4, BRANCH-CONTRACT 6.4).
   */
  marks?: CanvasMarks;
  /** Whose marks they are, for the words they add to names; a suggestion's by default. */
  marksContext?: MarksContext;
  /**
   * Each journey's gaps and waiting proposals, by journey id, for its summary (DECISION-CONTRACT
   * 6.6). A journey missing from the map, or no map, has none.
   */
  counts?: ReadonlyMap<Id, JourneyCounts>;
}

/** The inline box for `rect`, measured from the corner of `parent` (the root when it is left out). */
function placed(rect: Rect, parent?: Rect): CSSProperties {
  return {
    left: rect.x - (parent?.x ?? 0),
    top: rect.y - (parent?.y ?? 0),
    width: rect.width,
    height: rect.height,
  };
}

/**
 * The journey this one is a step of: the first journey in the service, in its order, that has an
 * element whose `childJourneyId` is this journey. Returns its name, or `null` for a top level
 * journey.
 */
function parentJourneyName(
  state: WorkspaceState,
  journeyIds: readonly Id[],
  journeyId: Id,
): string | null {
  for (const otherId of journeyIds) {
    const other = state.journeys[otherId];
    if (
      otherId !== journeyId &&
      other !== undefined &&
      Object.values(other.draft.elements).some((element) => element.childJourneyId === journeyId)
    ) {
      return other.draft.journey.name;
    }
  }
  return null;
}

interface JourneyRowProps {
  row: ServiceRow;
  journey: JourneyState;
  parentName: string | null;
  tabStop: LayoutEntity | null;
  selection: LayoutEntity | null;
  idSuffix: string;
  idPrefix: string;
  review: ReviewMark;
  marksContext: MarksContext;
  /** The journey's gaps and waiting proposals; `undefined` when the canvas has none for it. */
  counts: JourneyCounts | undefined;
}

/**
 * One journey: a list item at the row's box, holding the name block, a strip with a segment per
 * stage, and the summary. Only the name block takes focus. It is a button named by its content,
 * the journey's name, its counts and the note about the journey it is a step of, so the name
 * holds all the text it shows (WCAG 2.5.3, Label in Name). The strip and the summary are plain
 * content beside it. When the journey is selected, the ring goes around the whole row.
 *
 * While a suggestion is previewed, the row carries its marks, as a card does: a 2px accent edge
 * and a "New" tag for a new journey, a dot and a "Changed" tag for a changed one, a thicker ring
 * on the hovered line, and the words at the end of the button's name. A branch's overlay marks
 * rows the same way, with its own words, and adds "Removed" (the row faded, its name struck
 * through) and "Moved" (BRANCH-CONTRACT 6.4).
 *
 * The summary says how many gaps and waiting proposals the journey has ("Gaps: 3", "Decisions
 * waiting: none"), by the canvas's `counts`; a journey with none of them says "none" for both
 * (DECISION-CONTRACT 6.6).
 */
function JourneyRow({
  row,
  journey,
  parentName,
  tabStop,
  selection,
  idSuffix,
  idPrefix,
  review,
  marksContext,
  counts,
}: JourneyRowProps) {
  const { draft, records } = journey;
  const health = journeyHealth(draft, records);
  const stageCount = draft.journey.stageIds.length;
  const elementCount = Object.keys(draft.elements).length;
  const stages = countText(stageCount, 'stage');
  const elements = countText(elementCount, 'element');
  const marks = focusableMarks(
    { kind: 'journey', journeyId: row.journeyId },
    tabStop,
    selection,
    idSuffix,
    idPrefix,
  );
  return (
    <div
      {...reviewMarkAttributes(review)}
      className={classNames('jm-service-row', marks.selected && 'jm-selected')}
      style={placed(row.row)}
      role="listitem"
    >
      <div
        {...marks.attributes}
        className="jm-service-name"
        style={placed(row.name, row.row)}
        role="button"
      >
        <span
          className={classNames(
            'jm-service-name__title',
            parentName === null ? 'jm-clamp-2' : 'jm-clamp-1',
          )}
        >
          {draft.journey.name}
        </span>
        <span className="jm-service-name__counts jm-clamp-1">{`${stages} · ${elements}`}</span>
        {parentName !== null && (
          <span className="jm-service-name__note jm-clamp-1">
            {`Blueprints one step of ${parentName}`}
          </span>
        )}
        <ReviewName mark={review.mark} context={marksContext} />
        <ReviewTag mark={review.mark} />
      </div>
      <div className="jm-service-strip" style={placed(row.strip, row.row)}>
        {row.segments.map((segment) => {
          const entity: LayoutEntity = {
            kind: 'segment',
            journeyId: row.journeyId,
            stageId: segment.stageId,
          };
          const stage = draft.stages[segment.stageId];
          return (
            <div
              key={segment.stageId}
              id={entityDomId(entity, idPrefix) + idSuffix}
              data-entity="segment"
              className={classNames(
                'jm-service-segment',
                sameEntity(entity, selection) && 'jm-selected',
              )}
              style={placed(segment.rect, row.strip)}
            >
              <span className="jm-service-segment__name jm-clamp-2">{stage?.name ?? ''}</span>
              <HealthBadge status={stageHealth(draft, records, segment.stageId).status} />
            </div>
          );
        })}
      </div>
      <div className="jm-service-summary" style={placed(row.summary, row.row)}>
        <HealthBadge status={health.status} />
        <span className="jm-service-summary__line">{gapsText(counts?.gaps ?? 0)}</span>
        <span className="jm-service-summary__line">{waitingText(counts?.waiting ?? 0)}</span>
      </div>
    </div>
  );
}

/**
 * Zoom level 0: one row for each journey of the service, drawn in world pixels at the layout's
 * boxes (contract 4.4, 9.2). A row is a list item. Its name block is the button that takes focus
 * and names the journey and its counts; the stage segments in its strip carry ids for the canvas
 * to find but take no focus of their own. The component only draws; the canvas handles every
 * event.
 */
export function ServiceLevel({
  layout,
  state,
  serviceId,
  selection,
  idSuffix = '',
  idPrefix = '',
  marks = NO_MARKS,
  marksContext = 'suggestion',
  counts = NO_COUNTS,
}: ServiceLevelProps) {
  const service = state.services[serviceId];
  const journeyIds = service?.journeyIds ?? [];
  const tabStop = serviceTabStop(layout, selection);
  return (
    <div
      className="jm-level jm-level--0"
      data-level={0}
      style={{ width: layout.bounds.width, height: layout.bounds.height }}
    >
      <div
        className="jm-service-list"
        role="list"
        aria-label={service === undefined ? 'Journeys' : `Journeys in ${service.name}`}
      >
        {layout.rows.map((row) => {
          const journey = state.journeys[row.journeyId];
          if (journey === undefined) {
            return null;
          }
          return (
            <JourneyRow
              key={row.journeyId}
              row={row}
              journey={journey}
              parentName={parentJourneyName(state, journeyIds, row.journeyId)}
              tabStop={tabStop}
              selection={selection}
              idSuffix={idSuffix}
              idPrefix={idPrefix}
              review={reviewMarkOf(marks, row.journeyId)}
              marksContext={marksContext}
              counts={counts.get(row.journeyId)}
            />
          );
        })}
      </div>
    </div>
  );
}

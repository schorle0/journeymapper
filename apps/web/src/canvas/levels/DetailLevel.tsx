import { routeConnectors } from '@journeymapper/model';
import type {
  DetailLayout,
  DetailPage,
  Id,
  JourneySnapshot,
  JourneyState,
  LayoutEntity,
  Rect,
} from '@journeymapper/model';
import { useMemo } from 'react';
import type { CSSProperties } from 'react';

import { FreshnessBadge, Markdown } from '../../details';
import { ELEMENT_TYPE_LABELS } from '../../labels';
import { NO_DETAIL } from '../detail';
import { childGridPrefix, detailDomId } from '../dom-ids';
import { NO_INVESTIGATIONS } from '../flow';
import { GridLevel } from './GridLevel';
import { focusableMarks } from './roving';
import {
  audienceText,
  childJourneyHeading,
  DETAIL_KIND_WORDS,
  detailLineText,
  OPEN_JOURNEY_LABEL,
  pageTextLabel,
  REFERENCES_LABEL,
} from './words';
import './Level.css';
import './DetailLevel.css';

export interface DetailLevelProps {
  layout: DetailLayout;
  /** The draft of the journey the step is in. */
  snapshot: JourneySnapshot;
  /** The child journey, when the layout draws it: its draft and records. */
  child?: JourneyState;
  selection: LayoutEntity | null;
  now: string;
  /** Appended to every DOM id, for the fading layer of a cross-fade. */
  idSuffix?: string;
  /** Put before every DOM id, so two canvases side by side never share one; none by default. */
  idPrefix?: string;
  /** Goes to the child journey's level 1: the Open this journey button. */
  onOpenJourney: (journeyId: Id) => void;
  /** The child journey's elements under investigation, for its cards' markers; none by default. */
  investigations?: ReadonlySet<Id>;
  /** The child journey's elements with detail of their own, for its cards' markers; none by default. */
  childDetails?: ReadonlySet<Id>;
}

/**
 * The attribute on each part of the detail that can hold focus: `header`, `child`, or the page's
 * id. The canvas reads it to bring that part on screen when Tab moves focus into it.
 */
export const DETAIL_BOX_ATTRIBUTE = 'data-detail-box';

/** The inline box for a rect of the layout: the part is placed in the level, as cards are. */
function placed(rect: Rect): CSSProperties {
  return { left: rect.x, top: rect.y, width: rect.width, height: rect.height };
}

/** Where a reference is: its system and its address, as far as it has them. */
function referenceWhere(ref: DetailPage['refs'][number]): string {
  return [ref.system, ref.url]
    .map((part) => part?.trim() ?? '')
    .filter((part) => part !== '')
    .join(', ');
}

interface PageBoxProps {
  page: DetailPage;
  rect: Rect;
  now: string;
  /** The page's DOM ids, with the canvas's prefix and the layer's suffix. */
  idOf: (name: string) => string;
}

/**
 * One detail page in its fixed box (B72): its title, the kind word and who it is for, its
 * freshness as cards show it, then a scrolling region with its references and its body. The box
 * never grows: a long page scrolls inside it.
 */
function PageBox({ page, rect, now, idOf }: PageBoxProps) {
  const titleId = idOf(`page-title-${page.id}`);
  const refsId = idOf(`refs-${page.id}`);
  return (
    <article
      id={idOf(`page-${page.id}`)}
      className="jm-detail-page"
      aria-labelledby={titleId}
      data-detail-box={page.id}
      style={placed(rect)}
    >
      <h3 id={titleId} className="jm-detail-page__title jm-clamp-2">
        {page.title}
      </h3>
      {/* The dot is decoration; the plain space after it keeps the two parts apart when read. */}
      <p className="jm-detail-page__meta jm-clamp-2">
        <span>{DETAIL_KIND_WORDS[page.kind]}</span>
        <span aria-hidden="true"> · </span> <span>{audienceText(page.audienceRoles)}</span>
      </p>
      <FreshnessBadge freshness={page.freshness} now={now} />
      <div
        className="jm-detail-page__body"
        role="region"
        aria-label={pageTextLabel(page.title)}
        // A keyboard user can only scroll a region that takes focus.
        tabIndex={0}
      >
        {page.refs.length > 0 && (
          <div className="jm-detail-page__refs">
            <p id={refsId} className="jm-detail-page__refs-label">
              {REFERENCES_LABEL}
            </p>
            <ul className="jm-detail-page__refs-list" aria-labelledby={refsId}>
              {page.refs.map((ref, index) => {
                const where = referenceWhere(ref);
                return (
                  // References have no id of their own, and a page's list only changes whole.
                  <li key={index}>
                    <span className="jm-detail-page__ref-label">{ref.label}</span>
                    {where !== '' && (
                      <>
                        <span aria-hidden="true"> · </span>{' '}
                        <span className="jm-detail-page__ref-where">{where}</span>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {page.body.trim() === '' ? (
          <p className="jm-detail-page__empty">No text yet.</p>
        ) : (
          // The page's title is an h3, so its own headings start at h4.
          <Markdown text={page.body} headingLevel={4} />
        )}
      </div>
    </article>
  );
}

/**
 * Zoom level 4: a step's detail, drawn read-only at the boxes `layoutDetail` gives
 * (DEPTH-CONTRACT 2.2 and 6.2, B72). From the top: a header with the step's title and where it is,
 * each detail page in its fixed box, then the child journey that blueprints the step, under a
 * heading with the way to open it, drawn as its grid at level 1 metrics.
 *
 * The header stands for the step, which is all level 4 can select: it carries the element's DOM id
 * and is the level's one tab stop, named as its card is ("System: Open the shared care record").
 * The whole frame is the step's, so no ring marks the selection here; focus shows the usual ring.
 * Each page's text is a region that takes focus, so a keyboard can scroll it.
 *
 * The child journey's grid is there to be seen: it is read-only, none of its items takes focus or
 * can be selected, and its ids carry a prefix of their own, so none repeats an id on the page and
 * looking the selection up never finds one of its cards. Its cards carry their own investigation
 * and detail markers. The component only draws; the canvas handles every event but the button's.
 */
export function DetailLevel({
  layout,
  snapshot,
  child,
  selection,
  now,
  idSuffix = '',
  idPrefix = '',
  onOpenJourney,
  investigations = NO_INVESTIGATIONS,
  childDetails = NO_DETAIL,
}: DetailLevelProps) {
  const { bounds, header, pages } = layout;
  const childBox = layout.child;
  const childDraft = child !== undefined && childBox !== undefined ? child.draft : undefined;
  const childLinks = childDraft?.links;
  const childGrid = childBox?.grid;
  const connectors = useMemo(
    () =>
      childGrid === undefined || childLinks === undefined
        ? []
        : routeConnectors(childGrid, Object.values(childLinks)),
    [childGrid, childLinks],
  );

  const element = snapshot.elements[layout.elementId];
  if (element === undefined) {
    return null;
  }
  const idOf = (name: string): string => detailDomId(name, idPrefix) + idSuffix;
  const entity: LayoutEntity = { kind: 'element', elementId: element.id };
  // The header is always the level's tab stop, selected or not.
  const marks = focusableMarks(entity, entity, selection, idSuffix, idPrefix);
  const stageName = snapshot.stages[element.stageId]?.name ?? '';

  return (
    <div
      className="jm-level jm-level--4"
      data-level={4}
      style={{ width: bounds.width, height: bounds.height }}
    >
      <div
        {...marks.attributes}
        className="jm-detail-header"
        role="group"
        aria-label={`${ELEMENT_TYPE_LABELS[element.type]}: ${element.title}`}
        data-detail-box="header"
        style={placed(header)}
      >
        <h2 className="jm-detail-header__title jm-clamp-2">{element.title}</h2>
        <p className="jm-detail-header__line jm-clamp-1">
          {detailLineText(element.title, stageName)}
        </p>
      </div>

      {pages.map(({ pageId, rect }) => {
        const page = snapshot.detailPages[pageId];
        return page === undefined ? null : (
          <PageBox key={pageId} page={page} rect={rect} now={now} idOf={idOf} />
        );
      })}

      {childBox !== undefined && child !== undefined && childDraft !== undefined && (
        <>
          <div className="jm-detail-child" data-detail-box="child" style={placed(childBox.heading)}>
            <h3 className="jm-detail-child__heading jm-clamp-2">
              {childJourneyHeading(childDraft.journey.name)}
            </h3>
            <button
              type="button"
              className="jm-detail-child__open"
              onClick={() => {
                onOpenJourney(childBox.journeyId);
              }}
            >
              {OPEN_JOURNEY_LABEL}
            </button>
          </div>
          <div
            className="jm-detail-child__grid"
            style={{ left: childBox.origin.x, top: childBox.origin.y }}
          >
            <GridLevel
              level={1}
              layout={childBox.grid}
              snapshot={childDraft}
              records={child.records}
              connectors={connectors}
              selection={null}
              now={now}
              idSuffix={idSuffix}
              idPrefix={childGridPrefix(idPrefix)}
              investigations={investigations}
              details={childDetails}
              readOnly
              focusable={false}
            />
          </div>
        </>
      )}
    </div>
  );
}

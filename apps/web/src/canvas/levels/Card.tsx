import type { CardBox, Element, JourneySnapshot, Point } from '@journeymapper/model';
import type { CSSProperties, ReactNode } from 'react';

import { FreshnessBadge } from '../../details';
import { freshnessText } from '../../format';
import { AUTHORITY_LABELS, ELEMENT_TYPE_LABELS } from '../../labels';
import { PictureFrame } from '../../pictures';
import { NO_REVIEW_MARK, reviewMarkAttributes } from '../marks';
import type { MarksContext, ReviewMark } from '../marks';
import { DetailName, DetailTag } from './DetailTag';
import { InvestigationName, InvestigationTag } from './InvestigationTag';
import { ReviewName, ReviewTag } from './ReviewTag';
import { classNames } from './roving';
import type { ItemMarks } from './roving';
import { TypeIcon } from './TypeIcon';
import { findingsText, isDashedStatus, statusWord } from './visual';
import {
  DETAIL_NAME_TEXT,
  INVESTIGATION_NAME_TEXT,
  otherStageLinksText,
  reviewNameText,
  touchpointNameText,
} from './words';
import './Card.css';

export interface CardProps {
  /** Level 1 draws the compact card; levels 2 and 3 draw the full one. */
  level: 1 | 2 | 3;
  element: Element;
  /** The journey's snapshot, for a scene's cast and the feeling that sets its look. */
  snapshot: JourneySnapshot;
  box: CardBox;
  /** The top left corner of the card's cell: the card is placed relative to it. */
  cellOrigin: Point;
  now: string;
  /** How many links join this element to elements in other stages (levels 2 and 3 say so). */
  otherStageLinks: number;
  marks: ItemMarks;
  /** Level 3 dims the cards that are not expanded. */
  dimmed: boolean;
  dragging: boolean;
  /** Level 3: shown inside the expanded card's body. */
  expandedBody?: ReactNode;
  /**
   * How a suggestion's preview or a branch's overlay marks the element (MCP contract 8.4,
   * BRANCH-CONTRACT 6.4); unmarked by default.
   */
  review?: ReviewMark;
  /** Whose marks they are, for the words they add to the name; a suggestion's by default. */
  marksContext?: MarksContext;
  /**
   * The element has an open or reporting investigation (DECISION-CONTRACT 6.6): its name ends with
   * ", under investigation", and the expanded card carries the "Investigating" marker. The grid
   * sets it only on a plain canvas, never beside a review mark; false by default.
   */
  investigating?: boolean;
  /**
   * The element has detail pages or a child journey (DEPTH-CONTRACT 6.3): its name ends with ", has
   * detail", after every other word, and the expanded card carries the "Detail" marker. A ghost
   * never does. False by default.
   */
  hasDetail?: boolean;
  /** How many audit findings are about the step: the one marker on the card. None by default. */
  findings?: number;
  /**
   * The name of the chosen touchpoint when the step places it (VISUAL-CONTRACT 5.2): the card is
   * outlined and its name says so. `null` by default.
   */
  touchpoint?: string | null;
}

/** Read by a screen reader, not shown: a word in a card's name. */
function Hidden({ children }: { children: string }) {
  return <span className="jm-visually-hidden">{children}</span>;
}

/**
 * A comma between two parts of a card's name, read and not shown. The space after it is a text
 * node of its own: a name trims the space at the end of an element's text, and a flex container
 * draws no space between its items, so the space separates the words for a reader alone.
 */
function Comma() {
  return (
    <>
      <Hidden>,</Hidden>{' '}
    </>
  );
}

/** The owner role, trimmed; empty when there is none. */
function ownerOf(element: Element): string {
  return element.ownerRole?.trim() ?? '';
}

/**
 * The foot of a card: the owner at the left, then the status word and the findings marker at the
 * right. Each part is preceded, for a screen reader, by a comma, so the card's name reads as a
 * list: "Action: Visit the same day, Rapid response nurse, At risk, 2 findings".
 */
function Foot({
  element,
  findings,
  showNoOwner,
}: {
  element: Element;
  findings: number;
  showNoOwner: boolean;
}) {
  const owner = ownerOf(element);
  const word = statusWord(element);
  return (
    <span className="jm-card__foot">
      {owner === '' ? (
        showNoOwner && (
          <>
            <Comma />
            <span className="jm-card__owner jm-card__muted">No owner</span>
          </>
        )
      ) : (
        <>
          <Comma />
          <span className="jm-card__owner">{owner}</span>
        </>
      )}
      {word !== null && (
        <>
          <Comma />
          <span className={word.fix ? 'jm-card__status jm-card__status--fix' : 'jm-card__status'}>
            {word.text}
          </span>
        </>
      )}
      {findings > 0 && (
        <>
          <Comma />
          <span className="jm-card__findings">
            <span className="jm-card__findings-dot" aria-hidden="true" />
            {/* The count shows; the words are read. */}
            <span aria-hidden="true">{findings}</span>
            <Hidden>{findingsText(findings)}</Hidden>
          </span>
        </>
      )}
    </span>
  );
}

/**
 * One element's card, placed inside its cell at the box the layout gives it, with exactly that
 * width and height (B23), as the round 4 mock-up draws it (VISUAL-CONTRACT 5.2): white, with a
 * hairline border and 2 px corners; the type's icon in grey and the title; the owner in grey; and
 * one marker, the audit's findings as a red dot with the count. Levels 2 and 3 add the agent, when
 * last verified and the links to other stages. A step with a picture shows it: a frame across the
 * top of a card in a person lane, a square thumbnail at the left elsewhere, each where the layout
 * puts it and hidden from assistive technology, since the card reads its step. At level 3 the
 * expanded card swaps all that for a header and a scrolling body, which shows the picture itself.
 *
 * A step's status shows as the mock-up's round 7 draws it: nothing when live; a dashed grey
 * outline and the word when proposed or planned (`Planned · Q1 2027`); the word when built; the
 * word in red when at risk; and faded, its title struck through, when retired. The text stays at
 * 4.5:1 or better: the surface and the picture fade, not the words (B97).
 *
 * While a suggestion is previewed, or a branch's overlay or a compare is shown, the card's review
 * marks show as before (MCP contract 8.4, BRANCH-CONTRACT 6.4): they are the point of those modes.
 * Detail and investigation markers stay off the collapsed card (only one marker there); the
 * expanded card carries them, and the name says them at every level. While a touchpoint is chosen,
 * a card whose step places it is outlined, and its name ends with ", uses <touchpoint>".
 *
 * Every card is named by its content, which starts with the type: "Decision: Decide how urgent it
 * is, Duty nurse, 1 finding". The expanded card is a group instead, since its body is a focusable
 * region and a button must not hold one; a group takes its name from its label.
 */
export function Card({
  level,
  element,
  snapshot,
  box,
  cellOrigin,
  now,
  otherStageLinks,
  marks,
  dimmed,
  dragging,
  expandedBody,
  review = NO_REVIEW_MARK,
  marksContext = 'suggestion',
  investigating = false,
  hasDetail = false,
  findings = 0,
  touchpoint = null,
}: CardProps) {
  // A ghost stands for a place, not an element: it shows the title alone, with no type, owner,
  // picture, status or marker of its own.
  const ghost = review.mark === 'ghost';
  const detail = !ghost && hasDetail;
  const status = ghost ? 'live' : (element.status ?? 'live');
  const typeLabel = ELEMENT_TYPE_LABELS[element.type];
  const style: CSSProperties = {
    left: box.rect.x - cellOrigin.x,
    top: box.rect.y - cellOrigin.y,
    width: box.rect.width,
    height: box.rect.height,
  };
  const className = classNames(
    'jm-card',
    `jm-card--level-${level}`,
    !ghost && `jm-card--${element.type}`,
    status !== 'live' && `jm-card--status-${status}`,
    isDashedStatus(status) && 'jm-card--dashed',
    investigating && 'jm-card--investigating',
    detail && 'jm-card--has-detail',
    box.expanded && 'jm-card--expanded',
    dimmed && 'jm-card--dimmed',
    dragging && 'jm-card--dragging',
    !ghost && touchpoint !== null && 'jm-card--uses-touchpoint',
    marks.selected && 'jm-selected',
  );
  const attributes = { ...marks.attributes, ...reviewMarkAttributes(review) };
  const usesText = ghost || touchpoint === null ? '' : touchpointNameText(touchpoint);

  if (box.expanded) {
    const name = ghost
      ? element.title + reviewNameText('ghost')
      : `${typeLabel}: ${element.title}` +
        reviewNameText(review.mark, marksContext) +
        (investigating ? INVESTIGATION_NAME_TEXT : '') +
        usesText +
        (detail ? DETAIL_NAME_TEXT : '');
    return (
      <div {...attributes} className={className} style={style} role="group" aria-label={name}>
        <div className="jm-card__header">
          <span className="jm-card__head">
            {!ghost && <TypeIcon type={element.type} />}
            <span className="jm-card__title jm-clamp-2">{element.title}</span>
          </span>
          {!ghost && (
            <>
              <span className="jm-card__meta jm-clamp-1">
                <span>{typeLabel}</span>
                <span aria-hidden="true"> · </span>{' '}
                {ownerOf(element) === '' ? (
                  <span className="jm-card__muted">No owner</span>
                ) : (
                  <span>{ownerOf(element)}</span>
                )}
              </span>
              <FreshnessBadge freshness={element.freshness} now={now} />
            </>
          )}
          {detail && <DetailTag />}
        </div>
        <div
          className="jm-card__body"
          role="region"
          aria-label={`Details of ${element.title}`}
          // A keyboard user can only scroll a region that takes focus. A ghost's body is out of
          // the tab order, like the ghost itself (BRANCH-CONTRACT 6.4).
          tabIndex={ghost ? -1 : 0}
        >
          {expandedBody}
        </div>
        <ReviewTag mark={review.mark} />
        {investigating && <InvestigationTag />}
      </div>
    );
  }

  const picture = ghost ? undefined : box.picture;
  const frame = picture?.kind === 'frame' ? picture : undefined;
  const thumb = picture?.kind === 'thumb' ? picture : undefined;
  // The text starts after the thumbnail, the same distance from it as the thumbnail from the edge.
  const textStyle: CSSProperties | undefined =
    thumb === undefined
      ? undefined
      : { paddingLeft: 2 * (thumb.rect.x - box.rect.x) + thumb.rect.width - 1 };
  const agent = element.agent;

  return (
    <div {...attributes} className={className} style={style} role="button">
      {frame !== undefined && (
        <div className="jm-card__frame" style={{ height: frame.rect.height }}>
          <PictureFrame element={element} snapshot={snapshot} framing="frame" decorative />
        </div>
      )}
      {thumb !== undefined && (
        <div
          className="jm-card__thumb"
          style={{
            left: thumb.rect.x - box.rect.x - 1,
            top: thumb.rect.y - box.rect.y - 1,
            width: thumb.rect.width,
            height: thumb.rect.height,
          }}
        >
          <PictureFrame element={element} snapshot={snapshot} framing="thumb" decorative />
        </div>
      )}
      <span className="jm-card__content" style={textStyle}>
        <span className="jm-card__head">
          {!ghost && <TypeIcon type={element.type} />}
          <span className={classNames('jm-card__title', level === 1 ? 'jm-clamp-1' : 'jm-clamp-2')}>
            {!ghost && (
              <>
                <Hidden>{`${typeLabel}:`}</Hidden>{' '}
              </>
            )}
            {element.title}
          </span>
        </span>
        {!ghost && level !== 1 && (
          <>
            {agent !== undefined && (
              <>
                <Comma />
                <span className="jm-card__line jm-clamp-1">
                  {`Agent: ${agent.agentName} · ${AUTHORITY_LABELS[agent.authority]}`}
                </span>
              </>
            )}
            <Comma />
            <span className="jm-card__line jm-card__muted jm-clamp-1">
              {freshnessText(element.freshness, now)}
            </span>
            {otherStageLinks > 0 && (
              <>
                <Comma />
                <span className="jm-card__line jm-card__muted jm-clamp-1">
                  {otherStageLinksText(otherStageLinks)}
                </span>
              </>
            )}
          </>
        )}
        {!ghost && <Foot element={element} findings={findings} showNoOwner={level !== 1} />}
      </span>
      <ReviewName mark={review.mark} context={marksContext} />
      {investigating && <InvestigationName />}
      {usesText !== '' && <Hidden>{usesText}</Hidden>}
      {detail && <DetailName />}
      <ReviewTag mark={review.mark} />
    </div>
  );
}

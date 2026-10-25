import type { CardBox, Element, JourneySnapshot, Point } from '@journeymapper/model';
import type { CSSProperties, ReactNode } from 'react';

import { FreshnessBadge } from '../../details';
import { freshnessText } from '../../format';
import { AUTHORITY_LABELS, ELEMENT_TYPE_LABELS } from '../../labels';
import { PictureFrame } from '../../pictures';
import { NO_REVIEW_MARK, reviewMarkAttributes } from '../marks';
import type { MarksContext, ReviewMark } from '../marks';
import { DetailTag } from './DetailTag';
import { InvestigationTag } from './InvestigationTag';
import { ReviewTag } from './ReviewTag';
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

/**
 * What stands between two parts a card shows: a space. A flex container draws none, so nothing
 * moves, but a reader of the card's text finds the words apart: axe's check that a label holds
 * the words its control shows (WCAG 2.5.3, Label in Name) joins text nodes as they are, and would
 * otherwise read "Take the first callCare navigator".
 */
const SPACE = ' ';

/**
 * What stands between two parts of a card's foot: the space, after an empty box out of the flow,
 * read by nobody. Until M8-20b each box held a comma of the card's name, which is now its
 * `aria-label`. The box stays because the foot's layout grew up around it: `Card.css` draws the
 * findings with no margin when they follow the status directly, which with this between them
 * they never do, so a card with no owner keeps its status where it has always been drawn.
 */
function FootGap() {
  return (
    <>
      <span className="jm-visually-hidden" />
      {SPACE}
    </>
  );
}

/** The owner role, trimmed; empty when there is none. */
function ownerOf(element: Element): string {
  return element.ownerRole?.trim() ?? '';
}

/** What a card without an owner says at levels 2 and 3. */
const NO_OWNER_TEXT = 'No owner';

/** What a collapsed card's name is made from: what it shows, and what its marks add. */
export interface CollapsedCardNameInput {
  level: 1 | 2 | 3;
  element: Element;
  now: string;
  otherStageLinks: number;
  review: ReviewMark;
  marksContext: MarksContext;
  investigating: boolean;
  hasDetail: boolean;
  findings: number;
  touchpoint: string | null;
}

/**
 * A collapsed card's accessible name, which its `aria-label` carries: the parts it shows, in their
 * order and joined by ", ", then the words its marks add. "Decision: Decide how urgent it is, Duty
 * nurse, 1 finding". Levels 2 and 3 add the agent, when the step was last checked and its links to
 * other stages after the title, and "No owner" when it has none; at level 1 a card without an owner
 * says nothing about one. A ghost stands for a place: its title, then ", moved from here".
 *
 * It is built from the words rather than read from the content: a browser joins a card's flex
 * items with spaces of its own, and Chromium named it "Decide how urgent it is , Duty nurse".
 */
export function collapsedCardName({
  level,
  element,
  now,
  otherStageLinks,
  review,
  marksContext,
  investigating,
  hasDetail,
  findings,
  touchpoint,
}: CollapsedCardNameInput): string {
  const ghost = review.mark === 'ghost';
  const marksText =
    reviewNameText(review.mark, marksContext) +
    (investigating ? INVESTIGATION_NAME_TEXT : '') +
    (ghost || touchpoint === null ? '' : touchpointNameText(touchpoint)) +
    (!ghost && hasDetail ? DETAIL_NAME_TEXT : '');
  if (ghost) {
    return element.title + marksText;
  }
  const parts = [`${ELEMENT_TYPE_LABELS[element.type]}: ${element.title}`];
  if (level !== 1) {
    const { agent } = element;
    if (agent !== undefined) {
      parts.push(`Agent: ${agent.agentName} · ${AUTHORITY_LABELS[agent.authority]}`);
    }
    parts.push(freshnessText(element.freshness, now));
    if (otherStageLinks > 0) {
      parts.push(otherStageLinksText(otherStageLinks));
    }
  }
  const owner = ownerOf(element);
  if (owner !== '') {
    parts.push(owner);
  } else if (level !== 1) {
    parts.push(NO_OWNER_TEXT);
  }
  const word = statusWord(element);
  if (word !== null) {
    parts.push(word.text);
  }
  if (findings > 0) {
    parts.push(findingsText(findings));
  }
  return parts.join(', ') + marksText;
}

/**
 * The foot of a card: the owner at the left, then the status word and the findings marker at the
 * right. The card's name says them in words (`collapsedCardName`): "Action: Visit the same day,
 * Rapid response nurse, At risk, 2 findings".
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
            <FootGap />
            <span className="jm-card__owner jm-card__muted">{NO_OWNER_TEXT}</span>
          </>
        )
      ) : (
        <>
          <FootGap />
          <span className="jm-card__owner">{owner}</span>
        </>
      )}
      {word !== null && (
        <>
          <FootGap />
          <span className={word.fix ? 'jm-card__status jm-card__status--fix' : 'jm-card__status'}>
            {word.text}
          </span>
        </>
      )}
      {findings > 0 && (
        <>
          <FootGap />
          <span className="jm-card__findings">
            <span className="jm-card__findings-dot" />
            <span>{findings}</span>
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
 * Every card's name starts with the type: "Decision: Decide how urgent it is, Duty nurse, 1
 * finding". A collapsed card is a button named by its label (`collapsedCardName`), which holds the
 * words it shows, so its content, which would only repeat them, is hidden from assistive
 * technology. The expanded card is a group instead, since its body is a focusable region and a
 * button must not hold one; a group takes its name from its label too.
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

  if (box.expanded) {
    const name = ghost
      ? element.title + reviewNameText('ghost')
      : `${typeLabel}: ${element.title}` +
        reviewNameText(review.mark, marksContext) +
        (investigating ? INVESTIGATION_NAME_TEXT : '') +
        (touchpoint === null ? '' : touchpointNameText(touchpoint)) +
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
  const name = collapsedCardName({
    level,
    element,
    now,
    otherStageLinks,
    review,
    marksContext,
    investigating,
    hasDetail,
    findings,
    touchpoint,
  });

  return (
    <div {...attributes} className={className} style={style} role="button" aria-label={name}>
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
      <span className="jm-card__content" style={textStyle} aria-hidden="true">
        <span className="jm-card__head">
          {!ghost && <TypeIcon type={element.type} />}
          <span className={classNames('jm-card__title', level === 1 ? 'jm-clamp-1' : 'jm-clamp-2')}>
            {element.title}
          </span>
        </span>
        {!ghost && level !== 1 && (
          <>
            {agent !== undefined && (
              <>
                {SPACE}
                <span className="jm-card__line jm-clamp-1">
                  {`Agent: ${agent.agentName} · ${AUTHORITY_LABELS[agent.authority]}`}
                </span>
              </>
            )}
            {SPACE}
            <span className="jm-card__line jm-card__muted jm-clamp-1">
              {freshnessText(element.freshness, now)}
            </span>
            {otherStageLinks > 0 && (
              <>
                {SPACE}
                <span className="jm-card__line jm-card__muted jm-clamp-1">
                  {otherStageLinksText(otherStageLinks)}
                </span>
              </>
            )}
          </>
        )}
        {!ghost && <Foot element={element} findings={findings} showNoOwner={level !== 1} />}
      </span>
      <ReviewTag mark={review.mark} />
    </div>
  );
}

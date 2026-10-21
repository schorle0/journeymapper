import { DEFAULT_NOT_VERIFIED_DAYS, isStale } from '@journeymapper/model';
import type { CardBox, Element, Point } from '@journeymapper/model';
import type { CSSProperties, ReactNode } from 'react';

import { FreshnessBadge } from '../../details';
import { AUTHORITY_LABELS, ELEMENT_TYPE_LABELS } from '../../labels';
import { NO_REVIEW_MARK, reviewMarkAttributes } from '../marks';
import type { MarksContext, ReviewMark } from '../marks';
import { DetailName, DetailTag } from './DetailTag';
import { InvestigationName, InvestigationTag } from './InvestigationTag';
import { ReviewName, ReviewTag } from './ReviewTag';
import { classNames } from './roving';
import type { ItemMarks } from './roving';
import {
  DETAIL_NAME_TEXT,
  INVESTIGATION_NAME_TEXT,
  otherStageLinksText,
  reviewNameText,
} from './words';
import './Card.css';

export interface CardProps {
  /** Level 1 draws the compact card; levels 2 and 3 draw the full one. */
  level: 1 | 2 | 3;
  element: Element;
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
   * The element has an open or reporting investigation (DECISION-CONTRACT 6.6): the card carries
   * the "Investigating" marker (the ring alone at level 1) and its name ends with ", under
   * investigation". The grid sets it only on a plain canvas, never beside a review mark; false by
   * default.
   */
  investigating?: boolean;
  /**
   * The element has detail pages or a child journey (DEPTH-CONTRACT 6.3): the card carries the
   * "Detail" marker (the icon alone at level 1) and its name ends with ", has detail", after every
   * other word. A ghost never does. False by default.
   */
  hasDetail?: boolean;
}

/** "Care navigator", or "No owner" in muted text when the element has none. */
function OwnerRole({ element }: { element: Element }) {
  const owner = element.ownerRole?.trim() ?? '';
  return owner === '' ? <span className="jm-card__muted">No owner</span> : <span>{owner}</span>;
}

/**
 * The type label and the owner role on one line: "Touchpoint · Care navigator". The dot is
 * decoration, so a screen reader skips it; the plain space after it is what keeps the two words
 * of the card's name apart ("Touchpoint Care navigator"). It collapses into the dot's own spaces
 * on screen.
 */
function TypeAndOwner({ element }: { element: Element }) {
  return (
    <span className="jm-card__meta jm-clamp-1">
      <span>{ELEMENT_TYPE_LABELS[element.type]}</span>
      <span aria-hidden="true"> · </span> <OwnerRole element={element} />
    </span>
  );
}

/**
 * One element's card, placed inside its cell at the box the layout gives it, with exactly that
 * width and height (B23). Level 1 shows the title with a bar for the type, a diamond for a
 * decision and a dot when the element is stale. Levels 2 and 3 show the type, owner, agent,
 * freshness and the links to other stages. At level 3 the expanded card swaps those for a header
 * and a scrolling body.
 *
 * While a suggestion is previewed, a card it adds gets a 2px accent edge and a "New" tag, a card
 * it changes an accent dot and a "Changed" tag, and a card on the hovered line a thicker ring; the
 * name ends with ", suggested" or ", changed by the suggestion". A branch's overlay marks the same
 * way, with ", added in this branch" and ", changed in this branch", and adds three marks of its
 * own (BRANCH-CONTRACT 6.4): a card it removes is faded, its title struck through, with a
 * "Removed" tag and ", removed"; a moved card has a "Moved" tag and ", moved"; and the ghost where
 * a moved card was is faded inside a dashed edge, with a "Was here" tag. A ghost shows its title
 * alone, is named "<title>, moved from here", and is never in the tab order (the grid sees to
 * that), nor is its body when it is expanded. A card whose element is under investigation
 * (DECISION-CONTRACT 6.6) carries a small "Investigating" marker in the same corner (the ring
 * alone on the compact card, which has no room for the word), and its name adds ", under
 * investigation" after any other words. A card whose element has detail (DEPTH-CONTRACT 6.3)
 * carries a "Detail" marker in a place of its own (the icon alone on the compact card), and its
 * name ends with ", has detail", last of all. The box never changes.
 *
 * The compact card is a button named by its type and title, so the type never rests on colour.
 * The full card is a button named by its content, in the order it reads: the title, the type and
 * owner, the agent, the freshness and the links note. A name set with `aria-label` has to contain
 * all the text the button shows (WCAG 2.5.3, Label in Name), and the text already says the type
 * and the warning in words. The expanded card is a group instead: its body is a focusable region,
 * and a button must not hold one. A group takes its name from its label, not its content.
 */
export function Card({
  level,
  element,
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
}: CardProps) {
  // A ghost stands for a place, not an element: it shows the title alone, with no type, owner,
  // freshness or links of its own.
  const ghost = review.mark === 'ghost';
  const stale = !ghost && isStale(element.freshness, now);
  const detail = !ghost && hasDetail;
  const name = ghost
    ? element.title + reviewNameText('ghost')
    : `${ELEMENT_TYPE_LABELS[element.type]}: ${element.title}` +
      (stale ? `, not verified for ${DEFAULT_NOT_VERIFIED_DAYS} days` : '') +
      reviewNameText(review.mark, marksContext) +
      (investigating ? INVESTIGATION_NAME_TEXT : '') +
      (detail ? DETAIL_NAME_TEXT : '');
  const style: CSSProperties = {
    left: box.rect.x - cellOrigin.x,
    top: box.rect.y - cellOrigin.y,
    width: box.rect.width,
    height: box.rect.height,
  };
  const className = classNames(
    'jm-card',
    `jm-card--level-${level}`,
    element.type === 'decision' && !ghost && 'jm-card--decision',
    stale && 'jm-card--stale',
    investigating && 'jm-card--investigating',
    detail && 'jm-card--has-detail',
    box.expanded && 'jm-card--expanded',
    dimmed && 'jm-card--dimmed',
    dragging && 'jm-card--dragging',
    marks.selected && 'jm-selected',
  );
  const attributes = { ...marks.attributes, ...reviewMarkAttributes(review) };

  if (box.expanded) {
    return (
      <div {...attributes} className={className} style={style} role="group" aria-label={name}>
        <div className="jm-card__header">
          <span className="jm-card__title jm-clamp-2">{element.title}</span>
          {!ghost && (
            <>
              <TypeAndOwner element={element} />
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

  if (level === 1) {
    return (
      <div {...attributes} className={className} style={style} role="button" aria-label={name}>
        <span className="jm-card__title jm-clamp-2">{element.title}</span>
        {/* Decoration: the accessible name already says it is a decision, and that it is stale.
            The diamond is the decision's mark beside the accent bar, so colour isn't the only
            sign of it (contract 6.2). */}
        {element.type === 'decision' && !ghost && (
          <span className="jm-card__decision-mark" aria-hidden="true" />
        )}
        {stale && <span className="jm-card__stale-dot" aria-hidden="true" />}
        <ReviewTag mark={review.mark} />
        {investigating && <InvestigationTag ringOnly />}
        {detail && <DetailTag iconOnly />}
      </div>
    );
  }

  return (
    <div {...attributes} className={className} style={style} role="button">
      <span className="jm-card__title jm-clamp-2">{element.title}</span>
      {!ghost && (
        <>
          <TypeAndOwner element={element} />
          {element.agent !== undefined && (
            <span className="jm-card__agent jm-clamp-1">
              {`Agent: ${element.agent.agentName} · ${AUTHORITY_LABELS[element.agent.authority]}`}
            </span>
          )}
          <FreshnessBadge freshness={element.freshness} now={now} />
          {otherStageLinks > 0 && (
            <span className="jm-card__links jm-clamp-1">
              {otherStageLinksText(otherStageLinks)}
            </span>
          )}
        </>
      )}
      <ReviewName mark={review.mark} context={marksContext} />
      {investigating && <InvestigationName />}
      {detail && <DetailName />}
      <ReviewTag mark={review.mark} />
      {investigating && <InvestigationTag />}
      {detail && <DetailTag />}
    </div>
  );
}

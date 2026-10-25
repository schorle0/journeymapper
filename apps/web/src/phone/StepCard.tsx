import type { Element, JourneySnapshot } from '@journeymapper/model';

import { findingsText, isDashedStatus, statusWord } from '../canvas/levels/visual';
import { FeelingFace, isPersonStep } from '../details';
import { ELEMENT_TYPE_LABELS } from '../labels';
import { PictureFrame } from '../pictures';
import { ASSUMED_TEXT, NO_OWNER_TEXT } from './words';

export interface StepCardProps {
  element: Element;
  snapshot: JourneySnapshot;
  /** How many of the audit's findings are about the step. */
  findings: number;
  /** The DOM id of the card's button, so focus can come back to it when its sheet closes. */
  buttonId: string;
  /** Opens the step's sheet. */
  onOpen: () => void;
}

/**
 * What a card says after its title and owner, in words: how the person feels (in a person lane,
 * with "assumed" when it rests on an assumption), the status when it isn't live, and the findings.
 * "At risk, 1 finding". Empty when there is nothing to say.
 */
export function cardMarksText(
  element: Element,
  snapshot: JourneySnapshot,
  findings: number,
): string {
  const feeling = isPersonStep(snapshot, element) ? element.feeling : undefined;
  const parts = [
    feeling === undefined
      ? null
      : feeling.word + (feeling.basis === 'assumption' ? `, ${ASSUMED_TEXT}` : ''),
    statusWord(element)?.text ?? null,
    findings > 0 ? findingsText(findings) : null,
  ];
  return parts.filter((part) => part !== null).join(', ');
}

/**
 * A card's whole name, as a screen reader hears it, the grid's way: the type and title, the owner
 * outside a person lane ("No owner" when there is none), then `cardMarksText`. "Action: Visit the
 * same day, Rapid response nurse, At risk, 1 finding".
 */
export function cardName(element: Element, snapshot: JourneySnapshot, findings: number): string {
  const owner = element.ownerRole?.trim() ?? '';
  const parts = [
    `${ELEMENT_TYPE_LABELS[element.type]}: ${element.title}`,
    isPersonStep(snapshot, element) ? '' : owner === '' ? NO_OWNER_TEXT : owner,
    cardMarksText(element, snapshot, findings),
  ];
  return parts.filter((part) => part !== '').join(', ');
}

/** Read by a screen reader, not shown. */
function Hidden({ children }: { children: string }) {
  return <span className="jm-visually-hidden">{children}</span>;
}

/**
 * One step as a full-width card on a phone (VISUAL-CONTRACT 7), as the mock-up's fifth screen
 * draws it. A step in a person lane shows its picture across the top (the `frame`), then its title
 * with the person's face and word; any other step shows its square thumbnail at the left, its
 * title and its owner. Both show their status as the grid does (a dashed grey outline and the
 * word when proposed or planned, the word when built, the word in red when at risk, faded and
 * struck through when retired) and the audit's findings as a red dot with the count.
 *
 * The card is one button, at least 44 px tall and stretched over the whole card, whose name reads
 * it as the grid's card does (`cardName`). The pictures, the face and the marks beside the button
 * are decoration: the name says them in words.
 */
export function StepCard({ element, snapshot, findings, buttonId, onOpen }: StepCardProps) {
  const person = isPersonStep(snapshot, element);
  const status = element.status ?? 'live';
  const word = statusWord(element);
  const owner = element.ownerRole?.trim() ?? '';
  const feeling = person ? element.feeling : undefined;
  const picture = element.picture;
  const marks = cardMarksText(element, snapshot, findings);
  const classes = ['jm-phone-card', person ? 'jm-phone-card--person' : 'jm-phone-card--step'];
  if (status !== 'live') classes.push(`jm-phone-card--status-${status}`);
  if (isDashedStatus(status)) classes.push('jm-phone-card--dashed');

  return (
    <li className={classes.join(' ')} data-status={status}>
      {person && picture !== undefined && (
        <div className="jm-phone-card__frame">
          <PictureFrame element={element} snapshot={snapshot} framing="frame" decorative />
        </div>
      )}
      <div className="jm-phone-card__body">
        {!person && picture !== undefined && (
          <div className="jm-phone-card__thumb">
            <PictureFrame element={element} snapshot={snapshot} framing="thumb" decorative />
          </div>
        )}
        <button
          id={buttonId}
          type="button"
          className="jm-phone-card__open"
          aria-haspopup="dialog"
          onClick={onOpen}
        >
          {/* A name trims the space at the end of an element's text, so each space is a text node
              of its own; the button lays its lines out as flex items, which draw none of them. */}
          <Hidden>{`${ELEMENT_TYPE_LABELS[element.type]}:`}</Hidden>{' '}
          <span className="jm-phone-card__title">{element.title}</span>
          {!person && (
            <>
              <Hidden>,</Hidden>{' '}
              <span
                className={
                  owner === ''
                    ? 'jm-phone-card__owner jm-phone-card__owner--none'
                    : 'jm-phone-card__owner'
                }
              >
                {owner === '' ? NO_OWNER_TEXT : owner}
              </span>
            </>
          )}
          {marks !== '' && (
            <>
              <Hidden>,</Hidden> <Hidden>{marks}</Hidden>
            </>
          )}
        </button>
        {(feeling !== undefined || word !== null || findings > 0) && (
          <span className="jm-phone-card__marks" aria-hidden="true">
            {feeling !== undefined && (
              <span
                className={
                  feeling.score <= -1
                    ? 'jm-phone-card__feeling jm-phone-card__feeling--low'
                    : 'jm-phone-card__feeling'
                }
                data-score={feeling.score}
              >
                <FeelingFace
                  score={feeling.score}
                  filled={feeling.basis !== 'assumption'}
                  size={20}
                />
                {feeling.word}
              </span>
            )}
            {word !== null && (
              <span
                className={
                  word.fix
                    ? 'jm-phone-card__status jm-phone-card__status--fix'
                    : 'jm-phone-card__status'
                }
              >
                {word.text}
              </span>
            )}
            {findings > 0 && (
              <span className="jm-phone-card__findings">
                <span className="jm-phone-card__dot" />
                {findings}
              </span>
            )}
          </span>
        )}
      </div>
    </li>
  );
}

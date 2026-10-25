import type {
  Element as BlueprintElement,
  Feeling,
  JourneySnapshot,
  Touchpoint,
} from '@journeymapper/model';

import { FeelingFace } from './FeelingFace';
import { TouchpointChip } from './TouchpointChip';
import { BASIS_LABELS, FEELING_NAMES, scoreText } from './visual-labels';
import './VisualDetails.css';

// M8's fields as the level 3 card and a read-only panel show them (VISUAL-CONTRACT 5.5): how the
// person feels, and the touchpoints a step uses. Nothing here can be changed.

/**
 * Whether the step is in a person lane: only there does the app show a feeling (B95), though the
 * model allows one anywhere.
 */
export function isPersonStep(snapshot: JourneySnapshot, element: BlueprintElement): boolean {
  return snapshot.lanes[element.laneId]?.kind === 'person';
}

/** The touchpoints a step places, in the order it places them; an unknown id is left out. */
export function placedTouchpoints(
  snapshot: JourneySnapshot,
  element: BlueprintElement,
): Touchpoint[] {
  return (element.touchpointIds ?? []).flatMap((id) => {
    const touchpoint = snapshot.touchpoints?.[id];
    return touchpoint === undefined ? [] : [touchpoint];
  });
}

/** "Anxious, very bad (-2)": the feeling's word with its score in words and as a number. */
export function feelingText(feeling: Feeling): string {
  return `${feeling.word}, ${FEELING_NAMES[feeling.score].toLowerCase()} (${scoreText(feeling.score)})`;
}

/** How the person feels: the face, the word and score, their words, and what it rests on. */
export function FeelingSummary({ feeling }: { feeling: Feeling }) {
  return (
    <div className="jm-feeling" data-score={feeling.score}>
      <FeelingFace score={feeling.score} filled={feeling.basis !== 'assumption'} size={32} />
      <div className="jm-feeling__words">
        <p className="jm-feeling__word">{feelingText(feeling)}</p>
        {feeling.quote !== undefined && (
          <blockquote className="jm-feeling__quote">
            <p>{`“${feeling.quote}”`}</p>
          </blockquote>
        )}
        <p className="jm-feeling__basis">{`Rests on: ${BASIS_LABELS[feeling.basis]}`}</p>
      </div>
    </div>
  );
}

/** The touchpoints as chips in a list, with nothing to change: the level 3 card's. */
export function TouchpointList({
  touchpoints,
  label,
}: {
  touchpoints: readonly Touchpoint[];
  /** The list's accessible name. */
  label?: string;
}) {
  return (
    <ul className="jm-touchpoint-list" aria-label={label}>
      {touchpoints.map((touchpoint) => (
        <li key={touchpoint.id} className="jm-touchpoint-list__item">
          <TouchpointChip touchpoint={touchpoint} />
        </li>
      ))}
    </ul>
  );
}

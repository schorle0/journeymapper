import type { GridLayout, Id, JourneySnapshot } from '@journeymapper/model';
import { useId } from 'react';

import { FeelingFace } from '../../details';
import { prefixedDomId } from '../dom-ids';
import { ROW_ITEM_ATTRIBUTE, useRovingRow } from './row-keys';
import {
  FEELING_ROW_LABEL,
  faceName,
  faceSize,
  feelingBaseline,
  feelingCaption,
  feelingCurve,
  feelingFaces,
  feelingSentence,
} from './visual';
import './FeelingRow.css';

export interface FeelingRowProps {
  layout: GridLayout;
  snapshot: JourneySnapshot;
  /**
   * Selects a face's step; without it the faces are drawn to be seen and take no focus: the child
   * journey at level 4, and the fading layer of a cross-fade.
   */
  onSelectStep?: (elementId: Id) => void;
  /**
   * Put before the sentence's DOM id, so two canvases side by side never share one; none by
   * default.
   */
  idPrefix?: string;
}

/**
 * The feeling row (VISUAL-CONTRACT 5.2): under the person lane, a face for each step with a
 * feeling, at its card's x and high or low by its score over the row's whole height (B107; filled
 * unless assumed, red at -1 and below), its word beside it, and a smooth curve through the faces in
 * reading order, level behind each word. The label at the left is `Feeling`, with
 * `How <lane> feels` in grey.
 *
 * For a screen reader the row reads as one sentence, its description: `How Older person feels:
 * Content at "Keep up daily routines", then Anxious at "Ask for help".` The faces are buttons that
 * select their steps, in a toolbar with one tab stop and the arrows between them. Nothing when the
 * layout has no feeling row.
 */
export function FeelingRow({ layout, snapshot, onSelectStep, idPrefix = '' }: FeelingRowProps) {
  const sentenceId = prefixedDomId(idPrefix, useId());
  const faces = feelingFaces(layout, snapshot);
  const roving = useRovingRow(faces.length);
  const row = layout.feelingRow;
  const baseline = feelingBaseline(layout);
  if (row === undefined || baseline === null) {
    return null;
  }
  const { rect } = row;
  const laneName = snapshot.lanes[row.laneId]?.name ?? '';
  const size = faceSize(layout.metrics);
  const curve = feelingCurve(
    faces.map((face) => ({ x: face.x, y: face.y - rect.y, reach: face.reach })),
  );
  const left = layout.metrics.laneHeaderWidth + layout.metrics.gutter;
  const interactive = onSelectStep !== undefined;
  return (
    <div
      className="jm-feeling-row"
      style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
      {...(interactive
        ? {
            role: 'toolbar',
            'aria-label': FEELING_ROW_LABEL,
            'aria-describedby': sentenceId,
            onKeyDown: roving.onKeyDown,
          }
        : { 'aria-hidden': true })}
    >
      <p id={sentenceId} className="jm-visually-hidden">
        {feelingSentence(laneName, faces)}
      </p>
      <span
        className="jm-feeling-row__label"
        style={{ maxWidth: layout.metrics.laneHeaderWidth - 12 }}
        aria-hidden="true"
      >
        <span className="jm-feeling-row__title">{FEELING_ROW_LABEL}</span>
        <span className="jm-feeling-row__caption">{feelingCaption(laneName)}</span>
      </span>
      <svg
        className="jm-feeling-row__curve"
        width={rect.width}
        height={rect.height}
        viewBox={`0 0 ${rect.width} ${rect.height}`}
        aria-hidden="true"
        focusable="false"
      >
        <line
          className="jm-feeling-row__baseline"
          x1={left}
          x2={rect.width}
          y1={baseline - rect.y}
          y2={baseline - rect.y}
        />
        {faces.length > 1 && <path className="jm-feeling-row__path" d={curve} />}
      </svg>
      {faces.map((face, index) => {
        // The face's centre stays at its x: the word goes after it, or before it at the right edge.
        const style =
          face.wordSide === 'right'
            ? { left: face.x - size / 2, top: face.y - rect.y - size / 2, height: size }
            : {
                right: rect.width - (face.x + size / 2),
                top: face.y - rect.y - size / 2,
                height: size,
              };
        const parts = (
          <>
            <FeelingFace score={face.feeling.score} filled={face.filled} size={size} />
            <span
              className={
                face.low ? 'jm-face-mark__word jm-face-mark__word--low' : 'jm-face-mark__word'
              }
            >
              {face.feeling.word}
            </span>
          </>
        );
        return interactive ? (
          <button
            key={face.elementId}
            type="button"
            className="jm-face-mark"
            style={style}
            data-element-id={face.elementId}
            data-score={face.feeling.score}
            data-word-side={face.wordSide}
            data-word-level={face.wordLevel}
            {...{ [ROW_ITEM_ATTRIBUTE]: '' }}
            tabIndex={roving.tabIndexOf(index)}
            aria-label={faceName(face)}
            onFocus={() => {
              roving.onItemFocus(index);
            }}
            onClick={() => {
              onSelectStep(face.elementId);
            }}
          >
            {parts}
          </button>
        ) : (
          <span
            key={face.elementId}
            className="jm-face-mark"
            style={style}
            data-element-id={face.elementId}
            data-score={face.feeling.score}
            data-word-side={face.wordSide}
            data-word-level={face.wordLevel}
          >
            {parts}
          </span>
        );
      })}
    </div>
  );
}

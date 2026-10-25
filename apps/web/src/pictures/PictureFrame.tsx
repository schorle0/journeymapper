import type { Element, JourneySnapshot } from '@journeymapper/model';

// A step's picture, filling its box (VISUAL-CONTRACT 5.4). This is the stub: until M8-21 draws
// the picture, it is an empty muted box, hidden from assistive technology, which fills whatever
// holds it. Callers can already pass what the real frame will need.

export interface PictureFrameProps {
  /** The step whose picture this shows. */
  element: Element;
  /** The journey's snapshot, for the cast and the feeling that set a scene's look. */
  snapshot: JourneySnapshot;
  /** `frame` on top of a card or in its body; `thumb` for the square thumbnail beside a card. */
  framing: 'frame' | 'thumb';
}

export function PictureFrame({ framing }: PictureFrameProps) {
  return (
    <div
      className="jm-picture-frame"
      data-framing={framing}
      aria-hidden="true"
      style={{ width: '100%', height: '100%', background: 'var(--jm-color-canvas)' }}
    />
  );
}

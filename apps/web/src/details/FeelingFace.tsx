import type { Feeling } from '@journeymapper/model';

import './FeelingFace.css';

// A feeling's face, as the mock-up draws it (VISUAL-CONTRACT 5.2, 5.5): a circle with two eyes
// and a mouth that turns up or down with the score. Filled when what it rests on is more than an
// assumption, hollow when it is assumed; red at -1 and below, near-black above. Decorative: the
// words beside it say the same.

/** The mouth's path in a face drawn on -20..20: flat at 0, a smile up to +2, a frown down to -2. */
export function mouthPath(score: Feeling['score']): string {
  return `M-6.5 5.5 Q0 ${5.5 + 4 * score} 6.5 5.5`;
}

export interface FeelingFaceProps {
  score: Feeling['score'];
  /** Filled for a feeling backed by more than an assumption; hollow when assumed. */
  filled: boolean;
  /** Its width and height in pixels. */
  size?: number;
}

export function FeelingFace({ score, filled, size = 40 }: FeelingFaceProps) {
  const classes = ['jm-face'];
  if (score <= -1) classes.push('jm-face--low');
  if (filled) classes.push('jm-face--filled');
  return (
    <svg
      className={classes.join(' ')}
      width={size}
      height={size}
      viewBox="-20 -20 40 40"
      aria-hidden="true"
      focusable="false"
      data-score={score}
    >
      <circle className="jm-face__head" r="17" strokeWidth="2" />
      <circle className="jm-face__eye" cx="-6" cy="-4" r="2.2" />
      <circle className="jm-face__eye" cx="6" cy="-4" r="2.2" />
      <path
        className="jm-face__mouth"
        d={mouthPath(score)}
        fill="none"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

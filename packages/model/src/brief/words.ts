import { STATUS_WORDS } from '../apply/visual.js';
import type { EvidenceStrength, Feeling } from '../types.js';

// The words the stage brief and the delivery manual share for a step's status and feeling
// (VISUAL-CONTRACT 2.5), kept in one place so the two can't drift apart. The manual imports them
// from the model's public API.

/** The plain word for a status: proposed, planned, built, live, `at risk` or retired. */
export { STATUS_WORDS };

/**
 * What a feeling rests on, in plain words: an assumption reads `assumed` and the other strengths
 * read as they are stored.
 */
export const BASIS_WORDS: Record<EvidenceStrength, string> = {
  assumption: 'assumed',
  anecdote: 'anecdote',
  qualitative: 'qualitative',
  quantitative: 'quantitative',
  tested: 'tested',
};

/** A feeling's score as the briefs write it: `-2`, `-1`, `0`, `+1`, `+2`. */
export function scoreText(score: Feeling['score']): string {
  return score > 0 ? `+${score}` : String(score);
}

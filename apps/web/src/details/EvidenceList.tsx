import type { Evidence } from '@journeymapper/model';

import { formatDate, verifiedByText } from '../format';
import { STRENGTH_LABELS } from '../labels';
import { sortEvidence, STRENGTH_STEP_COUNT, STRENGTH_STEPS } from './helpers';
import './EvidenceList.css';

/**
 * Five steps, filled up to the evidence's strength. Decorative: the label next to it carries the
 * meaning, so a screen reader never meets the meter.
 */
function StrengthMeter({ filled }: { filled: number }) {
  return (
    <span className="jm-strength-meter" aria-hidden="true">
      {Array.from({ length: STRENGTH_STEP_COUNT }, (_, index) => (
        <span
          key={index}
          className={
            index < filled
              ? 'jm-strength-meter__step jm-strength-meter__step--filled'
              : 'jm-strength-meter__step'
          }
        />
      ))}
    </span>
  );
}

export interface EvidenceListProps {
  evidence: readonly Evidence[];
  /** The time zone dates are written in. Defaults to the browser's own. */
  timeZone?: string;
}

/**
 * Evidence, strongest first and then newest first. Each item shows its strength (a word and a
 * five-step meter), the summary, the source, when it was added and by whom. An empty list renders
 * nothing: the section around it decides what to say.
 */
export function EvidenceList({ evidence, timeZone }: EvidenceListProps) {
  if (evidence.length === 0) {
    return null;
  }
  return (
    <ul className="jm-evidence">
      {sortEvidence(evidence).map((item) => (
        <li key={item.id} className="jm-evidence__item">
          <p className="jm-evidence__strength">
            <StrengthMeter filled={STRENGTH_STEPS[item.strength]} />
            <span className="jm-evidence__strength-label">{STRENGTH_LABELS[item.strength]}</span>
          </p>
          <p className="jm-evidence__summary">{item.summary}</p>
          <p className="jm-evidence__source">{`Source: ${item.source}`}</p>
          <p className="jm-evidence__added">
            Added <time dateTime={item.addedAt}>{formatDate(item.addedAt, timeZone)}</time> by{' '}
            {verifiedByText(item.addedBy)}
          </p>
        </li>
      ))}
    </ul>
  );
}

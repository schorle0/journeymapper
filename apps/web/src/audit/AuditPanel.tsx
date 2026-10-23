import type { AuditFinding } from '@journeymapper/model';
import { useId } from 'react';

import { AUDIT_LABEL, auditHeading, NO_JOURNEY_TEXT, NOTHING_TO_FIX_TEXT } from './words.js';
import './AuditPanel.css';

export interface AuditPanelProps {
  /** The name of the journey audited; `null` at level 0 with no journey selected. */
  journeyName: string | null;
  /** The journey's findings as `audit` ranks them: by tier, then rule, then lint's order. */
  findings: readonly AuditFinding[];
  /** Goes to what a finding is about. */
  onChoose: (finding: AuditFinding) => void;
  /** Escape inside the panel closes it. */
  onClose: () => void;
}

/** The findings of one tier, in the order `audit` gave them. */
interface TierGroup {
  tier: AuditFinding['tier'];
  tierName: AuditFinding['tierName'];
  findings: AuditFinding[];
}

/** The tiers that have findings, first to fix first, keeping `audit`'s order within each. */
function byTier(findings: readonly AuditFinding[]): TierGroup[] {
  const groups: TierGroup[] = [];
  for (const finding of findings) {
    const group = groups.find((item) => item.tier === finding.tier);
    if (group === undefined) {
      groups.push({ tier: finding.tier, tierName: finding.tierName, findings: [finding] });
    } else {
      group.findings.push(finding);
    }
  }
  return groups.sort((a, b) => a.tier - b.tier);
}

/** One tier: its name as a heading, then each finding as a button. */
function TierSection({
  group,
  onChoose,
}: {
  group: TierGroup;
  onChoose: (finding: AuditFinding) => void;
}) {
  const headingId = useId();
  return (
    <section className="jm-audit__tier" aria-labelledby={headingId}>
      <h3 id={headingId} className="jm-audit__tier-name">
        {group.tierName}
      </h3>
      <ul className="jm-audit__list">
        {group.findings.map((finding, index) => (
          // A step can carry two findings of one rule (two stale sources), so the place counts.
          <li key={`${finding.rule}-${finding.target.id}-${index}`}>
            <button
              type="button"
              className="jm-audit-finding"
              onClick={() => {
                onChoose(finding);
              }}
            >
              <span className="jm-audit-finding__message">{finding.message}</span>{' '}
              <span className="jm-audit-finding__fix">{finding.fix}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The Audit panel (docs/CONTEXT-CONTRACT.md 3.4), in the side panel's place like the Decisions
 * panel: the journey's name as its heading, then one section for each tier that has findings,
 * headed by the tier's name, first to fix first. Each finding is a button showing lint's message
 * and, under it, the one sentence on what to do about it; choosing it goes to its step or stage,
 * which the shell does. `Nothing to fix.` when the journey has no findings. Everything arrives
 * through its props, so it shows the draft as it is now.
 */
export function AuditPanel({ journeyName, findings, onChoose, onClose }: AuditPanelProps) {
  const groups = byTier(findings);
  return (
    <aside
      className="jm-audit"
      aria-label={AUDIT_LABEL}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          onClose();
        }
      }}
    >
      <h2 className="jm-audit__title">
        {journeyName === null ? AUDIT_LABEL : auditHeading(journeyName)}
      </h2>
      {journeyName === null ? (
        <p className="jm-audit__note">{NO_JOURNEY_TEXT}</p>
      ) : groups.length === 0 ? (
        <p className="jm-audit__note">{NOTHING_TO_FIX_TEXT}</p>
      ) : (
        groups.map((group) => <TierSection key={group.tier} group={group} onChoose={onChoose} />)
      )}
    </aside>
  );
}

import type { Decision, Id, Investigation, Proposal, Version } from '@journeymapper/model';

import { Button } from '../panel/controls';
import { decidersOf } from './proposal-model';
import {
  BACK_LABEL,
  DECISION_LABEL,
  DECISION_WHY_HEADING,
  decidedByText,
  dueText,
  INVESTIGATION_GONE_TEXT,
  INVESTIGATION_HEADING,
  LOOP_TEXT,
  outcomeText,
  ownerText,
  PROPOSAL_HEADING,
  releasedOnText,
  SHOW_PROPOSAL_LABEL,
  statusText,
  VERSION_GONE_TEXT,
  VERSION_HEADING,
  versionText,
} from './proposal-words';
import { Section } from './ProposalView';
import './ProposalView.css';

export interface DecisionViewProps {
  decision: Decision;
  /** The proposal it decided on. */
  proposal: Proposal;
  /** The version a merge released (`decision.versionId`), when it can be found. */
  version?: Version;
  /** The investigation it opened (`decision.investigationId`), when it can be found. */
  investigation?: Investigation;
  /** Back to the Decisions panel. */
  onBack: () => void;
  /** Opens a version's changes: the compare with the version before it (DECISION-CONTRACT 6.4). */
  onOpenVersion: (versionId: Id) => void;
  /** Opens the proposal in the panel. Without it there is no button for it. */
  onOpenProposal?: (id: Id) => void;
}

/**
 * A past decision in the side panel's place (DECISION-CONTRACT 6.4): what it did, who decided
 * and when, the loop, why, the proposal it decided on, and the version it released (a button that
 * opens its changes) or the investigation it opened. Read-only: a decision never changes.
 */
export function DecisionView({
  decision,
  proposal,
  version,
  investigation,
  onBack,
  onOpenVersion,
  onOpenProposal,
}: DecisionViewProps) {
  return (
    <aside className="jm-proposal" aria-label={DECISION_LABEL}>
      <Button
        className="jm-proposal__back"
        onClick={() => {
          onBack();
        }}
      >
        {BACK_LABEL}
      </Button>

      <div className="jm-proposal__heading">
        <h2 className="jm-proposal__title">{outcomeText(decision.outcome, version?.number)}</h2>
        <p className="jm-proposal__meta">
          {decidedByText(decidersOf(decision.decidedBy), decision.decidedAt)}
        </p>
        <p className="jm-proposal__meta">{LOOP_TEXT[decision.loop]}</p>
      </div>

      <Section title={DECISION_WHY_HEADING}>
        <p className="jm-proposal__text">{decision.rationale}</p>
      </Section>

      <Section title={PROPOSAL_HEADING}>
        <p className="jm-proposal__proposal-title">{proposal.title}</p>
        <p className="jm-proposal__text">{proposal.rationale}</p>
        {onOpenProposal !== undefined && (
          <Button
            className="jm-proposal__start"
            onClick={() => {
              onOpenProposal(proposal.id);
            }}
          >
            {SHOW_PROPOSAL_LABEL}
          </Button>
        )}
      </Section>

      {decision.outcome === 'merge' && (
        <Section title={VERSION_HEADING}>
          {version === undefined ? (
            <p className="jm-proposal__note">{VERSION_GONE_TEXT}</p>
          ) : (
            <>
              <Button
                className="jm-proposal__start"
                onClick={() => {
                  onOpenVersion(version.id);
                }}
              >
                {versionText(version.number)}
              </Button>
              <ul className="jm-proposal__facts">
                <li>{releasedOnText(version.releasedAt)}</li>
                <li>{version.note}</li>
              </ul>
            </>
          )}
        </Section>
      )}

      {decision.outcome === 'investigate' && (
        <Section title={INVESTIGATION_HEADING}>
          {investigation === undefined ? (
            <p className="jm-proposal__note">{INVESTIGATION_GONE_TEXT}</p>
          ) : (
            <>
              <p className="jm-proposal__text">{investigation.hypothesis}</p>
              <ul className="jm-proposal__facts">
                <li>{ownerText(investigation.ownerRole)}</li>
                <li>{dueText(investigation.dueAt)}</li>
                <li>{statusText(investigation.status)}</li>
              </ul>
            </>
          )}
        </Section>
      )}
    </aside>
  );
}

import type {
  BoardNarrative,
  Decision,
  Id,
  GapLabel,
  Investigation,
  Proposal,
} from '@journeymapper/model';

// The types the decision flow's components share (DECISION-CONTRACT 6), so the Decisions panel,
// the proposal view and the board page agree without importing each other.

/** What an action answers: done, or the server's message exactly as it is. */
export type ActionResult = { ok: true } | { ok: false; message: string };

/** The decision flow as the app holds it (DECISION-CONTRACT 6.1): everything, for every journey. */
export interface FlowData {
  proposals: readonly Proposal[];
  decisions: readonly Decision[];
  investigations: readonly Investigation[];
  narratives: readonly BoardNarrative[];
  gapLabels: readonly GapLabel[];
}

/** What deciding on a proposal sends (DECISION-CONTRACT 3.2). */
export type DecideInput =
  | { outcome: 'merge'; rationale: string; loop: Decision['loop']; note?: string }
  | { outcome: 'decline'; rationale: string; loop: Decision['loop'] }
  | {
      outcome: 'investigate';
      rationale: string;
      loop: Decision['loop'];
      investigation: { hypothesis: string; ownerRole: string; dueAt?: string; elementId?: Id };
    };

/** What opening an investigation sends (DECISION-CONTRACT 3.2). */
export interface InvestigationInput {
  journeyId: Id;
  gapId?: Id;
  elementId?: Id;
  hypothesis: string;
  ownerRole: string;
  dueAt?: string;
}

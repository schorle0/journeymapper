import type {
  BoardNarrative,
  Decision,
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

// What deciding on a proposal and opening an investigation send (DECISION-CONTRACT 3.2): the data
// layer's own types, so the forms and the requests can't drift apart.
export type { DecideInput, InvestigationInput } from '../api/types';

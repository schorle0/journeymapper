// Decisions (DECISION-CONTRACT 2.3 to 2.5): reviewing a proposal, removing its lines, and the
// inbox's order and states.
export * from './inbox.js';
export { removeProposalLines } from './lines.js';
export { proposalReview, suggestLoop } from './review.js';
export type { ProposalLine, ProposalReview } from './review.js';

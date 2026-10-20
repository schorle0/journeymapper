import type { Decision, Investigation, Proposal } from '../types.js';

// The decision inbox (DECISION-CONTRACT 2.5): the order open proposals come in, and where each one
// stands. Pure: no clock, no randomness, no I/O, and the inputs are never mutated. Dates are ISO
// datetimes in UTC, so they compare as strings, as they do everywhere else in the model.

/** Where a proposal stands: open and waiting, open with an investigation, or decided. */
export type ProposalState = 'waiting' | 'investigating' | 'merged' | 'declined';

function compareStrings(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

/** How many branches stand behind a proposal: those its `branches` source names, else none. */
export function branchCount(proposal: Proposal): number {
  return proposal.source.kind === 'branches' ? proposal.source.branchIds.length : 0;
}

/**
 * The proposals in inbox order: most branches behind them first, then oldest first (`createdAt`),
 * then by id. A new array; the proposals themselves are the ones given. A total order, so the
 * order the proposals arrive in never shows in the result.
 */
export function sortProposals(proposals: readonly Proposal[]): Proposal[] {
  return [...proposals].sort(
    (a, b) =>
      branchCount(b) - branchCount(a) ||
      compareStrings(a.createdAt, b.createdAt) ||
      compareStrings(a.id, b.id),
  );
}

/** The proposal's last decision: the greatest `decidedAt`, then the greatest id. */
function lastDecision(proposal: Proposal, decisions: readonly Decision[]): Decision | undefined {
  let last: Decision | undefined;
  for (const decision of decisions) {
    if (decision.proposalId !== proposal.id) {
      continue;
    }
    if (
      last === undefined ||
      (compareStrings(decision.decidedAt, last.decidedAt) || compareStrings(decision.id, last.id)) >
        0
    ) {
      last = decision;
    }
  }
  return last;
}

/**
 * Where a proposal stands, from the decisions made on it and the investigations they opened.
 *
 * - A decided proposal is `merged` or `declined` by its last decision. A decided proposal with no
 *   decision, or whose last decision opened an investigation, is something the store never writes;
 *   it reads as `declined`, since nothing was released.
 * - An open proposal is `investigating` when its last decision is `investigate` and the
 *   investigation that decision opened exists and isn't `closed`; otherwise `waiting`.
 *
 * Only the decisions whose `proposalId` is the proposal's id count.
 */
export function proposalState(
  proposal: Proposal,
  decisions: readonly Decision[],
  investigations: readonly Investigation[],
): ProposalState {
  const last = lastDecision(proposal, decisions);
  if (proposal.status === 'decided') {
    return last?.outcome === 'merge' ? 'merged' : 'declined';
  }
  const investigationId = last?.outcome === 'investigate' ? last.investigationId : undefined;
  if (investigationId === undefined) {
    return 'waiting';
  }
  const investigation = investigations.find(({ id }) => id === investigationId);
  return investigation !== undefined && investigation.status !== 'closed'
    ? 'investigating'
    : 'waiting';
}

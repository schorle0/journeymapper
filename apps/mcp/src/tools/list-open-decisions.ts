import { branchCount, IdSchema, proposalState, sortProposals } from '@journeymapper/model';
import type { Branch, Id, Proposal, ProposalState, WorkspaceState } from '@journeymapper/model';
import { z } from 'zod';

import type { FlowQuery } from '../api.js';
import { apiErrorResult, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';
import { GONE_JOURNEY_NAME } from './list-suggestions.js';
import { counted, elementTitleIn, own } from './shared.js';

// `list_open_decisions` (DECISION-CONTRACT 5.2): what is waiting for a person to decide: the open
// proposals in the order the app's decision inbox lists them (most branches behind them first,
// then oldest first), and the investigations that are open or reporting, each with its journey's
// name and, for an investigation, its step's title. The proposals' commands and impact are left
// out; `get_decision` gives one in full. It only reads.

const inputSchema = z.strictObject({
  journeyId: IdSchema.optional().describe(
    'Only the open proposals and investigations of this journey: its id, as list_journeys gives ' +
      'it. Leave it out for every journey.',
  ),
});

/** One open proposal, as `list_open_decisions` returns it: no commands and no impact. */
export interface OpenProposal {
  id: Id;
  journeyId: Id;
  journeyName: string;
  title: string;
  /** Where it came from, as stored: shared branches, you, or a person. */
  source: Proposal['source'];
  /** The roles of the people whose branches are behind it, in the order of its source. */
  roles: string[];
  /** How many branches are behind it: 0 unless its source is branches. */
  branchCount: number;
  /** `waiting` for a decision, or `investigating` while an investigation it opened is open. */
  state: ProposalState;
  createdAt: string;
  lineCount: number;
}

/** One open investigation, as `list_open_decisions` returns it. */
export interface OpenInvestigation {
  id: Id;
  journeyId: Id;
  journeyName: string;
  hypothesis: string;
  ownerRole: string;
  status: 'open' | 'reporting';
  dueAt?: string;
  gapId?: Id;
  elementId?: Id;
  /** The step's title, from the draft or the official version; only when `elementId` resolves. */
  elementTitle?: string;
}

/** What `list_open_decisions` returns. */
export interface ListOpenDecisionsResult {
  proposals: OpenProposal[];
  investigations: OpenInvestigation[];
}

/** The journey's name in the workspace, or `a journey that no longer exists`. */
function journeyNameOf(journeyId: Id, state: WorkspaceState): string {
  return own(state.journeys, journeyId)?.draft.journey.name ?? GONE_JOURNEY_NAME;
}

/** The roles of the branches behind a proposal, in its source's order; a branch not seen is skipped. */
function rolesBehind(proposal: Proposal, branches: readonly Branch[]): string[] {
  if (proposal.source.kind !== 'branches') {
    return [];
  }
  const roles = new Map(branches.map((branch) => [branch.id, branch.authorRole]));
  return proposal.source.branchIds.flatMap((id) => {
    const role = roles.get(id);
    return role === undefined ? [] : [role];
  });
}

/**
 * The sentence before the result: `2 open proposals, 1 open investigation.`, leaving out what
 * there is none of, or `No open proposals or investigations.`
 */
export function openDecisionsSentence(proposalCount: number, investigationCount: number): string {
  if (proposalCount === 0 && investigationCount === 0) {
    return 'No open proposals or investigations.';
  }
  const parts = [
    ...(proposalCount === 0 ? [] : [counted(proposalCount, 'open proposal')]),
    ...(investigationCount === 0 ? [] : [counted(investigationCount, 'open investigation')]),
  ];
  return `${parts.join(', ')}.`;
}

export const listOpenDecisionsTool: ToolDefinition<typeof inputSchema> = {
  name: 'list_open_decisions',
  title: 'List open decisions',
  description:
    'Lists what is waiting for a person to decide in the journeymapper app: the open proposals, ' +
    'most branches behind them first and then the oldest, and the investigations that are open ' +
    'or reporting. A proposal has its id, its journey by id and name, its title, its source ' +
    '(shared branches, you, or a person), the roles of the people behind its branches, how many ' +
    'branches are behind it, whether it is waiting or investigating (an investigation it ' +
    'opened is still open), when it was filed and how many lines it has. An investigation has ' +
    'its hypothesis, the role that owns it, its status, when it is due, and the gap and step it ' +
    'is about. ' +
    'Use it to see what is already waiting before you propose more for the same journey, and to ' +
    'find the id of a proposal for get_decision, which gives one in full. Filter by journeyId. ' +
    'It only reads: nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ journeyId }, ctx) {
    const query: FlowQuery = journeyId === undefined ? {} : { journeyId };
    const flow = await ctx.api.flow(query);
    if (!flow.ok) {
      return apiErrorResult(flow.error);
    }
    // The flow doesn't hold names or the branches' roles; the state and the branches do.
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const { state } = answer.value;
    const listed = await ctx.api.listBranches(query);
    if (!listed.ok) {
      return apiErrorResult(listed.error);
    }
    const { decisions, investigations } = flow.value;

    const proposals = sortProposals(
      flow.value.proposals.filter((proposal) => proposal.status === 'open'),
    ).map((proposal): OpenProposal => ({
      id: proposal.id,
      journeyId: proposal.journeyId,
      journeyName: journeyNameOf(proposal.journeyId, state),
      title: proposal.title,
      source: proposal.source,
      roles: rolesBehind(proposal, listed.value.branches),
      branchCount: branchCount(proposal),
      state: proposalState(proposal, decisions, investigations),
      createdAt: proposal.createdAt,
      lineCount: proposal.commands.length,
    }));

    const open = investigations.flatMap((investigation) =>
      investigation.status === 'closed' ? [] : [{ ...investigation, status: investigation.status }],
    );
    const result: ListOpenDecisionsResult = {
      proposals,
      investigations: open.map((investigation): OpenInvestigation => {
        const elementTitle =
          investigation.elementId === undefined
            ? undefined
            : elementTitleIn(state, investigation.journeyId, investigation.elementId);
        return {
          id: investigation.id,
          journeyId: investigation.journeyId,
          journeyName: journeyNameOf(investigation.journeyId, state),
          hypothesis: investigation.hypothesis,
          ownerRole: investigation.ownerRole,
          status: investigation.status,
          ...(investigation.dueAt === undefined ? {} : { dueAt: investigation.dueAt }),
          ...(investigation.gapId === undefined ? {} : { gapId: investigation.gapId }),
          ...(investigation.elementId === undefined ? {} : { elementId: investigation.elementId }),
          ...(elementTitle === undefined ? {} : { elementTitle }),
        };
      }),
    };
    return toolResult(
      openDecisionsSentence(result.proposals.length, result.investigations.length),
      result,
    );
  },
};

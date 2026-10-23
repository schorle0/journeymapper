import {
  describeCommands,
  diffSnapshots,
  IdSchema,
  proposalReview,
  sourceChanges,
} from '@journeymapper/model';
import type { Decision, Id, Investigation, Proposal } from '@journeymapper/model';
import { z } from 'zod';

import type { ApiError, LocalApi } from '../api.js';
import { apiErrorResult, toolError, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';
import { conflictLine, counted, describeNamesFor, numbered, own } from './shared.js';

// `get_decision` (DECISION-CONTRACT 5.2): one proposal in full, found by its own id or by the id
// of a decision made on it: its lines in plain words, what a merge would do now when it is still
// open (the conflicts, the checks after it, the draft's unreleased changes, the loop the app
// suggests and what blocks a merge), and what was decided on it: the decisions, the versions a
// merge released and the investigations an investigation opened. It only reads.

const inputSchema = z.strictObject({
  id: IdSchema.describe(
    'The id of a proposal, as propose_change or list_open_decisions gives it, or of a decision ' +
      'made on one. A decision gives its proposal, with everything decided on it.',
  ),
});

/** One of a proposal's lines, with its conflict when it can't be applied to the draft now. */
export interface DecisionLine {
  line: number;
  text: string;
  /** The model's message when this line conflicts with the draft as it is now; else null. */
  conflict: string | null;
}

/** What merging an open proposal would do now. */
export interface DecisionReview {
  /** The number of the version a merge would release. */
  nextVersion: number;
  /** `Line 2: <the model's message>`, one per conflict. */
  conflicts: string[];
  /** How many lint warnings the draft would have after the proposal. */
  checksAfter: number;
  /**
   * One line for each step whose sources a merge changes, as the model words it
   * (CONTEXT-CONTRACT 2.3): `Sources on "Assess": 1 added, 1 changed`. The draft as it is now
   * against the next version, so the draft's own changes to sources count. Empty when none.
   */
  sourceChanges: string[];
  /** The draft's own changes since the official version, which a merge releases too. */
  unreleased: string[];
  suggestedLoop: Decision['loop'];
  /** Why it can't be merged now; null when it can. */
  blocked: string | null;
}

/** What `get_decision` returns. */
export interface GetDecisionResult {
  /** The proposal as stored, without its impact, and with its lines in plain words. */
  proposal: Omit<Proposal, 'impact'> & { lines: DecisionLine[] };
  /** Only for an open proposal; null once it is decided. */
  review: DecisionReview | null;
  /** The decisions made on the proposal, newest first. */
  decisions: Decision[];
  /** The versions those decisions released. */
  versions: { id: Id; number: number; releasedAt: string }[];
  /** The investigations those decisions opened. */
  investigations: Investigation[];
}

/** The message for an id that is neither a proposal nor a decision. */
export function unknownDecisionMessage(id: Id): string {
  return (
    `There is no proposal or decision with the id ${id}. Call list_open_decisions to see the ` +
    'open proposals and their ids.'
  );
}

/** Whether a failed request means the server holds nothing with that id. */
function isMissing(error: ApiError): boolean {
  return error.status === 404 && error.code === 'NOT_FOUND';
}

/** The proposal `id` names, as a proposal's id or a decision's: the proposal route, then the decision route. */
async function findProposal(
  api: LocalApi,
  id: Id,
): Promise<{ ok: true; proposal: Proposal } | { ok: false; error: ApiError | undefined }> {
  const asProposal = await api.getProposal(id);
  if (asProposal.ok) {
    return { ok: true, proposal: asProposal.value.proposal };
  }
  if (!isMissing(asProposal.error)) {
    return { ok: false, error: asProposal.error };
  }
  const asDecision = await api.getDecision(id);
  if (asDecision.ok) {
    return { ok: true, proposal: asDecision.value.proposal };
  }
  return { ok: false, error: isMissing(asDecision.error) ? undefined : asDecision.error };
}

/**
 * The proposal without its impact. Every other field is named, so a field the model adds to a
 * proposal is a type error here until it is decided whether Claude reads it.
 */
function withoutImpact(proposal: Proposal): Omit<Proposal, 'impact'> {
  return {
    id: proposal.id,
    journeyId: proposal.journeyId,
    baseVersionId: proposal.baseVersionId,
    title: proposal.title,
    source: proposal.source,
    commands: proposal.commands,
    rationale: proposal.rationale,
    evidenceIds: proposal.evidenceIds,
    status: proposal.status,
    createdAt: proposal.createdAt,
  };
}

/**
 * The sentence before the result. An open proposal: `The proposal 'Title' is open with 3 lines;
 * it would release version 2.` or, when it can't be merged, `…; it can't be merged yet.` A
 * decided one: `The proposal 'Title' was merged into version 2.` or `…was declined.`
 */
export function decisionSentence(proposal: Proposal, result: GetDecisionResult): string {
  const title = `'${proposal.title}'`;
  if (result.review !== null) {
    const lines = counted(proposal.commands.length, 'line');
    return result.review.blocked === null
      ? `The proposal ${title} is open with ${lines}; it would release version ${result.review.nextVersion}.`
      : `The proposal ${title} is open with ${lines}; it can't be merged yet.`;
  }
  const last = result.decisions[0];
  const version = result.versions[0];
  if (last?.outcome === 'merge') {
    return version === undefined
      ? `The proposal ${title} was merged.`
      : `The proposal ${title} was merged into version ${version.number}.`;
  }
  return `The proposal ${title} was declined.`;
}

export const getDecisionTool: ToolDefinition<typeof inputSchema> = {
  name: 'get_decision',
  title: 'Get a proposal or decision',
  description:
    'Gives one proposal in full, found by its id or by the id of a decision made on it. It has ' +
    'the proposal as filed (its journey, the version it is written against, its title, ' +
    'rationale, source, evidence ids, status and commands) and its lines in plain words, each ' +
    'with its conflict when it no longer fits the draft. For an open proposal, review says what ' +
    'a merge would do now: the number of the next version, the conflicts, how many lint ' +
    'warnings follow (checksAfter), a line for each step whose sources a merge changes ' +
    "(sourceChanges), the draft's own unreleased changes that a merge releases " +
    'too, the loop level the app suggests, and why it cannot be merged yet (blocked), if it ' +
    'cannot. review is null once the proposal is decided. It also has what was decided on the ' +
    'proposal: the decisions with their rationale and loop level, the versions they released ' +
    'and the investigations they opened. ' +
    'Use it to see what became of a proposal and why, or what is left to resolve before a ' +
    'person can merge it. You never decide: only a person merges, declines or investigates, in ' +
    'the app. It only reads: nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ id }, ctx) {
    const found = await findProposal(ctx.api, id);
    if (!found.ok) {
      return found.error === undefined
        ? toolError(unknownDecisionMessage(id))
        : apiErrorResult(found.error);
    }
    const { proposal } = found;

    // What was decided on it comes from the flow, and the names and versions from the state.
    const flow = await ctx.api.flow({ journeyId: proposal.journeyId });
    if (!flow.ok) {
      return apiErrorResult(flow.error);
    }
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const { state } = answer.value;
    const names = describeNamesFor(state, proposal.journeyId);

    let lines: DecisionLine[];
    let review: DecisionReview | null = null;
    if (proposal.status === 'open') {
      const reviewed = proposalReview(state, proposal, ctx.now());
      if (!reviewed.ok) {
        return toolError(reviewed.error.message);
      }
      const { review: now } = reviewed;
      const draft = own(state.journeys, proposal.journeyId)?.draft;
      if (draft === undefined) {
        throw new Error(
          `The journey ${proposal.journeyId} has no draft to compare the proposal to.`,
        );
      }
      lines = now.lines.map((line) => ({
        line: line.index + 1,
        text: line.text,
        conflict: line.conflict?.message ?? null,
      }));
      review = {
        nextVersion: now.nextVersion,
        conflicts: now.impact.conflicts.map(conflictLine),
        checksAfter: now.impact.lintAfter.length,
        sourceChanges: sourceChanges(diffSnapshots(draft, now.after)).map((change) => change.line),
        unreleased: now.unreleased,
        suggestedLoop: now.suggestedLoop,
        blocked: now.blocked,
      };
    } else {
      // A decided proposal has no live review: its lines read as they did against its base.
      const base = own(state.versions, proposal.baseVersionId);
      if (base === undefined) {
        return toolError('The version this proposal was written against is gone.');
      }
      lines = numbered(describeCommands(base.snapshot, proposal.commands, names)).map((line) => ({
        ...line,
        conflict: null,
      }));
    }

    const decisions = flow.value.decisions.filter(
      (decision) => decision.proposalId === proposal.id,
    );
    const versions = decisions.flatMap((decision) => {
      const version =
        decision.versionId === undefined ? undefined : own(state.versions, decision.versionId);
      return version === undefined
        ? []
        : [{ id: version.id, number: version.number, releasedAt: version.releasedAt }];
    });
    const opened = new Set(decisions.flatMap((decision) => decision.investigationId ?? []));
    const result: GetDecisionResult = {
      proposal: { ...withoutImpact(proposal), lines },
      review,
      decisions,
      versions,
      investigations: flow.value.investigations.filter((investigation) =>
        opened.has(investigation.id),
      ),
    };
    return toolResult(decisionSentence(proposal, result), result);
  },
};

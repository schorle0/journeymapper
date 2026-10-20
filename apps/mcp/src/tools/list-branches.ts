import { describeCommands, IdSchema } from '@journeymapper/model';
import type { Branch, Id, Version, WorkspaceState } from '@journeymapper/model';
import { z } from 'zod';

import { apiErrorResult, toolError, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';
import { unknownJourneyMessage } from './lint-blueprint.js';
import { counted, describeNamesFor, journeyIn, numbered, own } from './shared.js';
import type { ReadableLine } from './shared.js';

// `list_branches` (DECISION-CONTRACT 5.2): the branches that people have shared in a journey, and
// the ones already in a proposal, newest first as the server lists them, each with its author's
// role, the account it comes from and what its commands do as the author sees them. It is what
// `draft_proposal` reads behind each gap, since `list_gaps` gives only the ids. Branches that are
// private, drafts or waiting accounts are never listed, even when `branchIds` names them: they
// aren't Claude's to read. It only reads.

const inputSchema = z.strictObject({
  journeyId: IdSchema.describe(
    'The id of the journey to read the shared branches of, as list_journeys gives it.',
  ),
  branchIds: z
    .array(IdSchema)
    .min(1, 'must name at least one branch, or be left out')
    .optional()
    .describe(
      'Only these branches: the branchIds of a gap from list_gaps, or the ids of the source of a ' +
        'proposal. Ids that are not shared or proposed branches of this journey are left out. ' +
        'Leave it out for every shared and proposed branch of the journey.',
    ),
});

/** The statuses a listed branch can have: shared with everyone, or already in a proposal. */
const LISTED_STATUSES: readonly Branch['status'][] = ['shared', 'proposed'];

/** One branch, as `list_branches` returns it. */
export interface ListedBranch {
  id: Id;
  journeyId: Id;
  journeyName: string;
  /** The role of the person whose branch it is, never their name. */
  authorRole: string;
  status: 'shared' | 'proposed';
  createdAt: string;
  /** The official version the branch's commands are written against. */
  baseVersion: { id: Id; number: number };
  account: {
    /** The account, word for word. */
    text: string;
    /** The stage the account is about, when the author picked one. */
    stageId?: Id;
    /** The stage's name in the base version; only when `stageId` resolves there. */
    stageName?: string;
  };
  /** One readable line per command, numbered from 1, as the author sees them. */
  lines: ReadableLine[];
}

/** What `list_branches` returns. */
export interface ListBranchesResult {
  branches: ListedBranch[];
}

/** The message for a branch whose base version the server's state doesn't hold. */
export function missingBaseMessage(branchId: Id, versionId: Id): string {
  return (
    `The branch ${branchId} is based on the version ${versionId}, which journeymapper doesn't ` +
    "hold, so it can't be listed. Ask the person to check it in the app."
  );
}

/** A branch as listed, with the names and lines the state's base version gives. */
function listedBranch(
  branch: Branch & { status: 'shared' | 'proposed' },
  version: Version,
  state: WorkspaceState,
  journeyName: string,
): ListedBranch {
  const { stageId } = branch.account;
  const stageName = stageId === undefined ? undefined : own(version.snapshot.stages, stageId)?.name;
  return {
    id: branch.id,
    journeyId: branch.journeyId,
    journeyName,
    authorRole: branch.authorRole,
    status: branch.status,
    createdAt: branch.createdAt,
    baseVersion: { id: version.id, number: version.number },
    account: {
      text: branch.account.text,
      ...(stageId === undefined ? {} : { stageId }),
      ...(stageName === undefined ? {} : { stageName }),
    },
    lines: numbered(
      describeCommands(
        version.snapshot,
        branch.commands,
        describeNamesFor(state, branch.journeyId),
      ),
    ),
  };
}

/** Whether a branch is one `list_branches` may show, narrowing its status. */
function isListed(branch: Branch): branch is Branch & { status: 'shared' | 'proposed' } {
  return LISTED_STATUSES.includes(branch.status);
}

/**
 * The sentence before the result: `3 branches in 'Frailty pathway': 2 shared, 1 in a proposal.`,
 * or `No shared or proposed branches in 'Frailty pathway'.` When `branchIds` named ids that
 * aren't listed, it says how many were left out.
 */
export function branchesSentence(
  branches: readonly Pick<ListedBranch, 'status'>[],
  journeyName: string | undefined,
  leftOut = 0,
): string {
  const journey = journeyIn(journeyName);
  const shared = branches.filter((branch) => branch.status === 'shared').length;
  const proposed = branches.length - shared;
  const parts = [
    ...(shared === 0 ? [] : [`${shared} shared`]),
    ...(proposed === 0 ? [] : [`${proposed} in a proposal`]),
  ];
  const start =
    branches.length === 0
      ? `No shared or proposed branches in ${journey}.`
      : `${counted(branches.length, 'branch', 'branches')} in ${journey}: ${parts.join(', ')}.`;
  if (leftOut === 0) {
    return start;
  }
  const notListed =
    leftOut === 1
      ? 'is not a shared or proposed branch of this journey, so it is'
      : 'are not shared or proposed branches of this journey, so they are';
  return `${start} ${leftOut} of the ids you named ${notListed} left out.`;
}

export const listBranchesTool: ToolDefinition<typeof inputSchema> = {
  name: 'list_branches',
  title: 'List shared branches',
  description:
    'Lists the branches that people have shared in a journey, and the ones that are already in a ' +
    'proposal, newest first. Each has its id, its status (shared, or proposed when it is in a ' +
    'proposal), the role of the person whose branch it is, the account they gave word for word ' +
    'with the stage it is about when they picked one, the official version it is written ' +
    'against, and one readable line per command in the branch, as its author sees them. Private ' +
    'branches, drafts and accounts still waiting are never listed. ' +
    'Use it to read what the branches behind a gap say before you write a proposal: list_gaps ' +
    'gives the ids of the branches (branchIds), and passing them here gives each one. Leave ' +
    'branchIds out for every shared and proposed branch of the journey. It only reads: nothing ' +
    'changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ journeyId, branchIds }, ctx) {
    const listed = await ctx.api.listBranches({ journeyId });
    if (!listed.ok) {
      return apiErrorResult(listed.error);
    }
    // The branches don't hold names or their version's stages; the state does.
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const { state } = answer.value;
    const journey = own(state.journeys, journeyId);
    if (journey === undefined) {
      return toolError(unknownJourneyMessage(journeyId));
    }
    const journeyName = journey.draft.journey.name;

    // Only shared and proposed branches, of this journey, even when `branchIds` names others.
    const named = branchIds === undefined ? undefined : new Set(branchIds);
    const shown = listed.value.branches
      .filter(isListed)
      .filter((branch) => branch.journeyId === journeyId)
      .filter((branch) => named === undefined || named.has(branch.id));

    const branches: ListedBranch[] = [];
    for (const branch of shown) {
      const version = own(state.versions, branch.baseVersionId);
      if (version === undefined) {
        return toolError(missingBaseMessage(branch.id, branch.baseVersionId));
      }
      branches.push(listedBranch(branch, version, state, journeyName));
    }
    const leftOut = named === undefined ? 0 : named.size - branches.length;
    const result: ListBranchesResult = { branches };
    return toolResult(branchesSentence(branches, journeyName, leftOut), result);
  },
};

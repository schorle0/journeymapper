import { IdSchema } from '@journeymapper/model';
import type { Branch, Id, Version, WorkspaceState } from '@journeymapper/model';
import { z } from 'zod';

import type { BranchQuery } from '../api.js';
import { apiErrorResult, toolError, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';
import { GONE_JOURNEY_NAME } from './list-suggestions.js';

// `list_pending_accounts` (BRANCH-CONTRACT 5): the accounts that people saved in My step and that
// wait for Claude to structure them into a branch, newest first as the server lists them. Each
// comes with its journey's name, the stage it is about when it names one, and the official
// version it will be recorded against. It only reads.

const inputSchema = z.strictObject({
  journeyId: IdSchema.optional().describe(
    'Only the pending accounts for this journey: its id, as list_journeys gives it. Leave it ' +
      'out for every journey.',
  ),
});

/** One pending account, as `list_pending_accounts` returns it. */
export interface PendingAccount {
  /** The branch the account is saved as: pass it to record_branch. */
  branchId: Id;
  journeyId: Id;
  journeyName: string;
  /** The role of the person whose account it is. */
  authorRole: string;
  /** The stage the account is about, when the author picked one. */
  stageId?: Id;
  /** The stage's name in the base version; only when `stageId` resolves there. */
  stageName?: string;
  /** The account, word for word. */
  text: string;
  createdAt: string;
  /** The official version the branch will be recorded against. */
  baseVersion: { id: Id; number: number };
}

/** What `list_pending_accounts` returns. */
export interface ListPendingAccountsResult {
  accounts: PendingAccount[];
}

/** A value of `record` under its own key `key`, never one from the prototype chain. */
function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** The message for an account whose base version the server's state doesn't hold. */
export function missingVersionMessage(branchId: Id, versionId: Id): string {
  return (
    `The pending account ${branchId} is based on the version ${versionId}, which journeymapper ` +
    "doesn't hold, so it can't be listed. Ask the person to check it in My step."
  );
}

/** A branch as a pending account, with the names the state holds. */
function pendingAccount(branch: Branch, version: Version, state: WorkspaceState): PendingAccount {
  const { stageId } = branch.account;
  const stageName = stageId === undefined ? undefined : own(version.snapshot.stages, stageId)?.name;
  return {
    branchId: branch.id,
    journeyId: branch.journeyId,
    journeyName: own(state.journeys, branch.journeyId)?.draft.journey.name ?? GONE_JOURNEY_NAME,
    authorRole: branch.authorRole,
    ...(stageId === undefined ? {} : { stageId }),
    ...(stageName === undefined ? {} : { stageName }),
    text: branch.account.text,
    createdAt: branch.createdAt,
    baseVersion: { id: version.id, number: version.number },
  };
}

/** The sentence before the result: `2 pending accounts.` or `No pending accounts.` */
export function pendingAccountsSentence(count: number): string {
  if (count === 0) {
    return 'No pending accounts.';
  }
  return `${count} pending account${count === 1 ? '' : 's'}.`;
}

export const listPendingAccountsTool: ToolDefinition<typeof inputSchema> = {
  name: 'list_pending_accounts',
  title: 'List pending accounts',
  description:
    'Lists the accounts that people saved in the journeymapper app, in My step, and that wait ' +
    'for you to structure them into a branch. Each has the id of its branch (branchId, which ' +
    'record_branch takes), its journey by id and name, the role of the person whose account it ' +
    'is, the stage it is about when the person picked one (stageId and stageName), the account ' +
    'itself word for word, when it was saved and the official version it will be recorded ' +
    'against. ' +
    'Use it when the person asks you to structure their pending accounts: for each account, read ' +
    "the journey's official version with get_blueprint_context and version official, then call " +
    "record_branch with the account's branchId. Filter by journeyId to see one journey's. It " +
    'only reads: nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ journeyId }, ctx) {
    const query: BranchQuery = {
      status: 'pending',
      ...(journeyId === undefined ? {} : { journeyId }),
    };
    const listed = await ctx.api.listBranches(query);
    if (!listed.ok) {
      return apiErrorResult(listed.error);
    }
    // The branches don't hold names or their version's stages; the state does.
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const { state } = answer.value;

    const accounts: PendingAccount[] = [];
    for (const branch of listed.value.branches) {
      const version = own(state.versions, branch.baseVersionId);
      if (version === undefined) {
        return toolError(missingVersionMessage(branch.id, branch.baseVersionId));
      }
      accounts.push(pendingAccount(branch, version, state));
    }
    const result: ListPendingAccountsResult = { accounts };
    return toolResult(pendingAccountsSentence(accounts.length), result);
  },
};

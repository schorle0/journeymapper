import {
  DraftCommandSchema,
  IdSchema,
  MAX_ACCOUNT_LENGTH,
  MAX_SUGGESTION_COMMANDS,
  NonBlankSchema,
} from '@journeymapper/model';
import type { Id } from '@journeymapper/model';
import { z } from 'zod';

import type { RecordBranchRequest } from '../api.js';
import { apiErrorResult, toolError, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';
import { officialCast, refuseUndrawableScenes, versionCast } from './recipe-check.js';
import { UNKNOWN_JOURNEY_NAME } from './suggest-changes.js';

// `record_branch` (BRANCH-CONTRACT 5): records Claude's draft commands with the local server as a
// branch of a journey's official version, for an account waiting in My step (`branchId`) or for
// one the person told Claude in the chat (`journeyId`, `authorRole` and `account`). The branch
// becomes a `draft` that its author reviews in the app, adjusts, saves privately and shares there.
// Claude can record a branch and nothing else: the draft and the official version never change,
// and the routes that save, share or discard a branch refuse a client with no `Origin` (the MCP
// rule, MCP-CONTRACT 6 as BRANCH-CONTRACT 5 restates it).
//
// As in `suggest_changes`, `tools/list` shows Claude the full draft-command schema, but the tool
// itself checks only the envelope. The commands go to the server as written, whose `resolveDraft`
// checks them against the branch's official version in four passes and names every problem as
// `Command N (type "label")`, with the placeholders as Claude wrote them. Its issues come back
// word for word under `The branch has N problems, so nothing was recorded.`

/** The input error when the call gives neither form of the branch's identity, or both. */
export const ONE_BRANCH_MESSAGE =
  'Give either branchId, to record a branch that already exists, or journeyId, authorRole and ' +
  'account together, to record a new one. Not both.';

/** The fields of the second form, which tell the server a branch that doesn't exist yet. */
const TOLD_FIELDS = ['journeyId', 'authorRole', 'account'] as const;

/** The input error for a field of the second form that is left out; the path names the field. */
export const MISSING_TOLD_FIELD_MESSAGE =
  'is needed when branchId is left out. Give journeyId, authorRole and account together, or ' +
  'give branchId instead.';

const branchIdField = IdSchema.optional().describe(
  'The id of the branch to record the commands for: the branchId that list_pending_accounts ' +
    'gives for an account waiting in My step. The branch must be pending or draft. Give this, or ' +
    'journeyId with authorRole and account, not both.',
);

const journeyIdField = IdSchema.optional().describe(
  'For an account the person told you in the chat, which is not saved in My step: the id of the ' +
    "journey it is about, as list_journeys gives it. The branch starts from that journey's " +
    'official version, so the journey needs one. Give this together with authorRole and account, ' +
    'or give branchId instead.',
);

const authorRoleField = NonBlankSchema.optional().describe(
  'For an account told in the chat: the role of the person whose account it is, as a job and ' +
    'never a name, for example "Community nurse". Give this together with journeyId and account.',
);

const accountField = z
  .strictObject({
    text: NonBlankSchema.max(
      MAX_ACCOUNT_LENGTH,
      'can be at most 20,000 characters; send only the part the branch comes from',
    ).describe('The account word for word, as the person told it, in their own words.'),
    stageId: IdSchema.optional().describe(
      'The id of the stage the account is about, from get_blueprint_context with version ' +
        '"official". Leave it out when the account is not about one stage.',
    ),
  })
  .optional()
  .describe(
    'For an account told in the chat: what the person said, and optionally the stage it is ' +
      'about. Give this together with journeyId and authorRole.',
  );

const COMMANDS_DESCRIPTION =
  `The whole branch as draft commands, 1 to ${MAX_SUGGESTION_COMMANDS}, applied in order to the ` +
  "journey's OFFICIAL version, not its draft: read the official version with " +
  'get_blueprint_context and version "official", and take every id from that. Record only what ' +
  'the account says differs from it, all in this one call. Refer to what exists by those ids, ' +
  'and to what an earlier command in this call creates by a placeholder such as "$check", ' +
  'defined where it stands as the created id (stage.id, lane.id, element.id, link.id, ' +
  'outcome.id, page.id, hardLimit.id). Created ids, positions (order, slot), freshness and ' +
  'empty lists may be left out. The modelling guide, journeymapper://guide/modelling, lists ' +
  "every command's fields.";

const TOO_FEW_COMMANDS = 'must hold at least one command';

const TOO_MANY_COMMANDS =
  `can hold at most ${MAX_SUGGESTION_COMMANDS} commands; record only the differences that ` +
  `matter most, in ${MAX_SUGGESTION_COMMANDS} commands or fewer`;

/**
 * What `tools/list` shows Claude: the envelope, and every draft command's own schema with its
 * descriptions, so Claude can write commands the server accepts.
 */
const advertisedSchema = z.strictObject({
  branchId: branchIdField,
  journeyId: journeyIdField,
  authorRole: authorRoleField,
  account: accountField,
  commands: z
    .array(DraftCommandSchema)
    .min(1, TOO_FEW_COMMANDS)
    .max(MAX_SUGGESTION_COMMANDS, TOO_MANY_COMMANDS)
    .describe(COMMANDS_DESCRIPTION),
});

/**
 * What the tool checks itself: the envelope only. Each command goes to the server as Claude
 * wrote it, so every problem in one comes back in the server's words (BRANCH-CONTRACT 3.2).
 */
const inputSchema = z
  .strictObject({
    branchId: branchIdField,
    journeyId: journeyIdField,
    authorRole: authorRoleField,
    account: accountField,
    commands: z
      .array(z.unknown())
      .min(1, TOO_FEW_COMMANDS)
      .max(MAX_SUGGESTION_COMMANDS, TOO_MANY_COMMANDS)
      .describe(COMMANDS_DESCRIPTION),
  })
  .superRefine((input, ctx) => {
    const told = TOLD_FIELDS.filter((field) => input[field] !== undefined);
    if (input.branchId !== undefined) {
      if (told.length > 0) {
        ctx.addIssue({ code: 'custom', message: ONE_BRANCH_MESSAGE });
      }
      return;
    }
    if (told.length === 0) {
      ctx.addIssue({ code: 'custom', message: ONE_BRANCH_MESSAGE });
      return;
    }
    for (const field of TOLD_FIELDS) {
      if (input[field] === undefined) {
        ctx.addIssue({ code: 'custom', path: [field], message: MISSING_TOLD_FIELD_MESSAGE });
      }
    }
  });

/** What `record_branch` returns. */
export interface RecordBranchResult {
  branchId: Id;
  journeyId: Id;
  journeyName: string;
  /** A recorded branch is always a draft; its author saves and shares it. */
  status: 'draft';
  /** One readable line per command, numbered from 1, as the author sees them. */
  lines: { line: number; text: string }[];
  /** Each placeholder, with its `$`, and the id it got. */
  ids: Record<string, Id>;
  /** Where the author reviews the branch in My step. */
  reviewUrl: string;
}

/** Counts a noun in plain words: `1 change`, `8 changes`. */
function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * The sentence before the result: `Recorded a draft branch with 8 changes for 'Frailty
 * pathway'. The author reviews it in My step before saving or sharing: <reviewUrl>`. A journey
 * whose name couldn't be read is `the journey`, without quotes.
 */
export function recordSentence(
  changeCount: number,
  journeyName: string | undefined,
  reviewUrl: string,
): string {
  const journey = journeyName === undefined ? UNKNOWN_JOURNEY_NAME : `'${journeyName}'`;
  return (
    `Recorded a draft branch with ${counted(changeCount, 'change')} for ${journey}. ` +
    `The author reviews it in My step before saving or sharing: ${reviewUrl}`
  );
}

export const recordBranchTool: ToolDefinition<typeof inputSchema> = {
  name: 'record_branch',
  title: 'Record a branch',
  description:
    "Records how a person says the work really goes as a branch of a journey's official " +
    'version: your draft commands turn the official version into what their account describes. ' +
    "Nothing in the journey's draft or its official version changes. The branch is a draft " +
    'that its author reviews in the journeymapper app, in My step: they see it with the ' +
    'differences marked, adjust it, save it privately and share it when they are ready. You ' +
    "can't save or share it. " +
    'Read the resource journeymapper://guide/modelling first: it explains the model, every ' +
    'draft command and how to read an error. Then call list_pending_accounts for the accounts ' +
    'waiting in My step, and read the journey with get_blueprint_context, version "official" ' +
    'and depth 2. Take every id from that, not from the draft. ' +
    'Give branchId to record a pending account (or to record a draft branch again), or, for an ' +
    'account the person told you in the chat, journeyId, authorRole (their role, never their ' +
    'name) and account with their words. ' +
    'Put the whole branch in one call, using placeholders such as "$check" so that later ' +
    'commands can refer to what earlier ones create, and record only what differs from the ' +
    'official version. ' +
    'The server checks every command against the official version. If anything is wrong, ' +
    'nothing is recorded and you get every problem in plain words, naming each command and your ' +
    'placeholders as you wrote them: fix every one and send the whole branch again. ' +
    'The result has the branch id, one readable line per command as the author will see it, ' +
    'the id each placeholder got, and the link where the author reviews it, which you should ' +
    'give them. The picture kit checks any scene recipe (get_picture_kit lists what it can draw) ' +
    'before the branch is recorded.',
  inputSchema,
  advertisedSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  async handler({ branchId, journeyId, authorRole, account, commands }, ctx) {
    const client = ctx.client();
    let body: RecordBranchRequest;
    if (branchId !== undefined) {
      body = { client, branchId, commands };
    } else if (journeyId !== undefined && authorRole !== undefined && account !== undefined) {
      body = {
        client,
        journeyId,
        authorRole,
        account: {
          text: account.text,
          ...(account.stageId === undefined ? {} : { stageId: account.stageId }),
        },
        commands,
      };
    } else {
      // The input check already refuses this; kept so the branch is never guessed.
      return toolError(ONE_BRANCH_MESSAGE);
    }

    // The picture kit's check (VISUAL-CONTRACT 6), against the version the branch starts from: a
    // scene recipe it can't draw never reaches the author.
    const refused = await refuseUndrawableScenes(ctx, 'branch', commands, async (state) => {
      if (branchId === undefined) {
        return journeyId === undefined ? { kind: 'unknown' } : officialCast(state, journeyId);
      }
      const listed = await ctx.api.listBranches();
      if (!listed.ok) {
        return { kind: 'error', result: apiErrorResult(listed.error) };
      }
      const branch = listed.value.branches.find((found) => found.id === branchId);
      return branch === undefined ? { kind: 'unknown' } : versionCast(state, branch.baseVersionId);
    });
    if (refused !== undefined) {
      return refused;
    }

    const recorded = await ctx.api.recordBranch(body);
    if (!recorded.ok) {
      // The server's own words, then each issue as it wrote it, naming placeholders as Claude did.
      return apiErrorResult(recorded.error);
    }

    const { branch, ids, lines, reviewUrl } = recorded.value;
    // The branch doesn't hold the journey's name; the state does.
    const answer = await ctx.api.state();
    const journeyName = answer.ok
      ? answer.value.state.journeys[branch.journeyId]?.draft.journey.name
      : undefined;

    const result: RecordBranchResult = {
      branchId: branch.id,
      journeyId: branch.journeyId,
      journeyName: journeyName ?? UNKNOWN_JOURNEY_NAME,
      status: 'draft',
      lines: lines.map((text, index) => ({ line: index + 1, text })),
      ids,
      reviewUrl,
    };
    return toolResult(recordSentence(result.lines.length, journeyName, reviewUrl), result);
  },
};

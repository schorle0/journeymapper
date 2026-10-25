import {
  DraftCommandSchema,
  IdSchema,
  MAX_SUGGESTION_COMMANDS,
  NonBlankSchema,
} from '@journeymapper/model';
import type { Id, LintIssue } from '@journeymapper/model';
import { z } from 'zod';

import type { FileSuggestionRequest } from '../api.js';
import { apiErrorResult, toolError, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';
import { draftCast, refuseUndrawableScenes } from './recipe-check.js';

// `suggest_changes` (MCP-CONTRACT 7.5): files Claude's draft commands with the local server as
// one pending suggestion, for a journey's draft or for a whole new journey. Nothing changes until
// a person accepts it in the app (section 6).
//
// `tools/list` shows Claude the full draft-command schema, but the tool itself checks only the
// envelope: the target, the number of commands and the source text. The commands go to the
// server as written, whose `resolveDraft` checks them in four passes and names every problem as
// `Command N (type "label")` with the placeholders as Claude wrote them (3.3), which is what the
// modelling guide teaches Claude to read. Its issues come back word for word.

/** The most characters of the document or account a suggestion may carry (MCP-CONTRACT 5.2). */
export const MAX_SOURCE_TEXT_LENGTH = 200_000;

/** The input error when the call names no target, or both. */
export const ONE_TARGET_MESSAGE =
  'Give exactly one of journeyId, to change an existing journey, or newJourney, to propose a new one.';

/** What `journeyName` says when the journey's name couldn't be read after filing. */
export const UNKNOWN_JOURNEY_NAME = 'the journey';

const journeyIdField = IdSchema.optional().describe(
  'The id of the existing journey to change, as list_journeys gives it. The suggestion is ' +
    "filed against that journey's draft. Give this or newJourney, not both.",
);

const newJourneyField = z
  .strictObject({
    serviceId: IdSchema.describe(
      'The id of the service the new journey goes in, as list_journeys gives it. You ' +
        "can't create a service.",
    ),
    name: NonBlankSchema.describe(
      'The new journey\'s name: short and plain, such as "Hospital discharge".',
    ),
  })
  .optional()
  .describe(
    'Proposes a whole new journey in a service, instead of changing one. The journey only ' +
      'exists once the person accepts the suggestion, so no tool can read it before then. It ' +
      'starts empty: your commands must create every stage, lane and element it needs. Give ' +
      'this or journeyId, not both.',
  );

const COMMANDS_DESCRIPTION =
  `The whole job as draft commands, 1 to ${MAX_SUGGESTION_COMMANDS}, applied in order: ` +
  'put everything in this one call rather than one call per change. Refer to what ' +
  'exists by the ids get_blueprint_context gives, and to what an earlier command in ' +
  'this call creates by a placeholder such as "$assess", defined where it stands as the ' +
  'created id (stage.id, lane.id, element.id, link.id, outcome.id, page.id, ' +
  'hardLimit.id). Created ids, positions (order, slot), freshness and empty lists may ' +
  'be left out. The modelling guide, journeymapper://guide/modelling, lists every ' +
  "command's fields.";

const TOO_FEW_COMMANDS = 'must hold at least one command';

const TOO_MANY_COMMANDS =
  `can hold at most ${MAX_SUGGESTION_COMMANDS} commands; split the job into suggestions ` +
  `of ${MAX_SUGGESTION_COMMANDS} or fewer`;

const sourceTextField = z
  .string()
  .max(
    MAX_SOURCE_TEXT_LENGTH,
    'can be at most 200,000 characters; leave it out, or send only the part the suggestion ' +
      'comes from',
  )
  .optional()
  .describe(
    'Optional. The document or account the suggestion comes from, word for word, so the ' +
      'person can read what you worked from. At most 200,000 characters: leave it out when ' +
      'it is longer.',
  );

/**
 * What `tools/list` shows Claude: the envelope, and every draft command's own schema with its
 * descriptions, so Claude can write commands the server accepts.
 */
const advertisedSchema = z.strictObject({
  journeyId: journeyIdField,
  newJourney: newJourneyField,
  commands: z
    .array(DraftCommandSchema)
    .min(1, TOO_FEW_COMMANDS)
    .max(MAX_SUGGESTION_COMMANDS, TOO_MANY_COMMANDS)
    .describe(COMMANDS_DESCRIPTION),
  sourceText: sourceTextField,
});

/**
 * What the tool checks itself: the envelope only. Each command goes to the server as Claude
 * wrote it, so every problem in one comes back in the server's words (MCP-CONTRACT 3.3).
 */
const inputSchema = z
  .strictObject({
    journeyId: journeyIdField,
    newJourney: newJourneyField,
    commands: z
      .array(z.unknown())
      .min(1, TOO_FEW_COMMANDS)
      .max(MAX_SUGGESTION_COMMANDS, TOO_MANY_COMMANDS)
      .describe(COMMANDS_DESCRIPTION),
    sourceText: sourceTextField,
  })
  .refine(
    (input) => (input.journeyId === undefined) !== (input.newJourney === undefined),
    ONE_TARGET_MESSAGE,
  );

/** What `suggest_changes` returns. */
export interface SuggestChangesResult {
  suggestionId: Id;
  /** The journey's id; for a new journey, the id it gets once the suggestion is accepted. */
  journeyId: Id;
  journeyName: string;
  status: 'pending';
  /** One readable line per command, numbered from 1, as the person sees them. */
  lines: { line: number; text: string }[];
  /** Each placeholder, with its `$`, and the id it got. */
  ids: Record<string, Id>;
  /** Lint of the journey with every line accepted. */
  lintAfter: LintIssue[];
  /** Where the person reviews the suggestion in the app. */
  reviewUrl: string;
}

/** Counts a noun in plain words: `1 line`, `12 lines`. */
function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** The app's address that opens a suggestion's review: `<server>/?suggestion=<id>`. */
export function reviewUrlOf(baseUrl: string, suggestionId: Id): string {
  return `${baseUrl}/?suggestion=${suggestionId}`;
}

/**
 * The sentence before the result: `Filed a suggestion with 12 lines for 'Hospital discharge'.
 * Nothing changes until the person accepts it in the app: <reviewUrl>`, then, when lint would
 * warn, ` If every line were accepted, lint would warn about 3 things; see lintAfter.` A journey
 * whose name couldn't be read is `the journey`, without quotes.
 */
export function suggestSentence(
  lineCount: number,
  journeyName: string | undefined,
  reviewUrl: string,
  lintCount: number,
): string {
  const journey = journeyName === undefined ? UNKNOWN_JOURNEY_NAME : `'${journeyName}'`;
  const filed =
    `Filed a suggestion with ${counted(lineCount, 'line')} for ${journey}. ` +
    `Nothing changes until the person accepts it in the app: ${reviewUrl}`;
  return lintCount === 0
    ? filed
    : `${filed} If every line were accepted, lint would warn about ` +
        `${counted(lintCount, 'thing')}; see lintAfter.`;
}

export const suggestChangesTool: ToolDefinition<typeof inputSchema> = {
  name: 'suggest_changes',
  title: 'Suggest changes',
  description:
    "Suggests changes to a journey's blueprint, or a whole new journey, as one suggestion that " +
    'a person reviews in the journeymapper app. Nothing changes until they accept it, and they ' +
    'may accept only some of its lines. ' +
    'Read the resource journeymapper://guide/modelling first: it explains the model, every ' +
    'draft command and how to read an error. Before you change a journey, read it with ' +
    'get_blueprint_context at depth 2. ' +
    'Put the whole job in one call, using placeholders such as "$assess" so that later commands ' +
    'can refer to what earlier ones create. Give journeyId to change an existing journey, or ' +
    'newJourney to propose a new one, which only exists once the person accepts it. ' +
    'The server checks every command. If anything is wrong, nothing is filed and you get every ' +
    'problem in plain words, naming each command and your placeholders as you wrote them: fix ' +
    'every one and send the whole suggestion again. ' +
    "The result has the suggestion's id, one readable line per command as the person will see " +
    'it, the id each placeholder got, the lint warnings the journey would have with every line ' +
    'accepted, and the link where the person reviews it, which you should give them. ' +
    'A picture is a scene recipe: read get_picture_kit first, and the kit refuses a recipe it ' +
    'cannot draw before anything is filed. A recipe may name a cast member this call adds with ' +
    'addCastMember, by the placeholder it gave them.',
  inputSchema,
  advertisedSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  async handler({ journeyId, newJourney, commands, sourceText }, ctx) {
    let target: FileSuggestionRequest['target'];
    if (newJourney !== undefined) {
      target = { newJourney };
    } else if (journeyId !== undefined) {
      target = { journeyId };
    } else {
      // The input check already refuses this; kept so the target is never guessed.
      return toolError(ONE_TARGET_MESSAGE);
    }

    // The picture kit's check (VISUAL-CONTRACT 6): a scene recipe it can't draw never reaches a
    // person. A new journey starts with no cast, so a recipe there names someone this draft adds.
    const refused = await refuseUndrawableScenes(ctx, 'suggestion', commands, (state) =>
      journeyId === undefined ? { kind: 'cast', cast: [] } : draftCast(state, journeyId),
    );
    if (refused !== undefined) {
      return refused;
    }

    const filed = await ctx.api.fileSuggestion({
      client: ctx.client(),
      target,
      commands,
      ...(sourceText === undefined || sourceText === '' ? {} : { sourceText }),
    });
    if (!filed.ok) {
      const { error } = filed;
      // The server's own words, then each issue as it wrote it, naming placeholders as Claude did.
      return error.code === 'INVALID_SUGGESTION'
        ? toolError(error.message, error.issues ?? [])
        : apiErrorResult(error);
    }

    const { suggestion, ids, lintAfter } = filed.value;
    let journeyName: string | undefined;
    if (suggestion.target.kind === 'newJourney') {
      journeyName = suggestion.target.name;
    } else {
      // The suggestion doesn't hold the journey's name; the state does.
      const answer = await ctx.api.state();
      journeyName = answer.ok
        ? answer.value.state.journeys[suggestion.journeyId]?.draft.journey.name
        : undefined;
    }

    const reviewUrl = reviewUrlOf(ctx.api.baseUrl, suggestion.id);
    const result: SuggestChangesResult = {
      suggestionId: suggestion.id,
      journeyId: suggestion.journeyId,
      journeyName: journeyName ?? UNKNOWN_JOURNEY_NAME,
      status: 'pending',
      lines: suggestion.summary.map((text, index) => ({ line: index + 1, text })),
      ids,
      lintAfter,
      reviewUrl,
    };
    return toolResult(
      suggestSentence(result.lines.length, journeyName, reviewUrl, lintAfter.length),
      result,
    );
  },
};

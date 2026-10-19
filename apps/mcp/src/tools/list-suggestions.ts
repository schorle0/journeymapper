import { IdSchema } from '@journeymapper/model';
import type { Actor, Id, Suggestion, WorkspaceState } from '@journeymapper/model';
import { z } from 'zod';

import type { SuggestionQuery } from '../api.js';
import { apiErrorResult, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';

// `list_suggestions` (MCP-CONTRACT 7.5): the suggestions filed with `suggest_changes`, newest
// first, and what became of each, so Claude can see what the person accepted before it suggests
// more. Each comes with its journey's name and its summary lines, never its commands. It only
// reads.

/** The four statuses, in the order the sentence counts them. */
const STATUSES = ['pending', 'accepted', 'partly', 'rejected'] as const;

/** How the sentence names each status. */
const STATUS_WORDS: Readonly<Record<Suggestion['status'], string>> = {
  pending: 'pending',
  accepted: 'accepted',
  partly: 'partly accepted',
  rejected: 'rejected',
};

/** `journeyName` for a suggestion whose journey isn't in the workspace. */
export const GONE_JOURNEY_NAME = 'a journey that no longer exists';

const inputSchema = z.strictObject({
  journeyId: IdSchema.optional().describe(
    'Only the suggestions for this journey: its id, as list_journeys gives it, or for a ' +
      'suggested new journey the journeyId suggest_changes returned. Leave it out for every ' +
      'journey.',
  ),
  status: z
    .enum(STATUSES, { error: 'must be pending, accepted, partly or rejected' })
    .optional()
    .describe(
      'Only the suggestions with this status: pending (waiting for the person), accepted (every ' +
        'line), partly (some lines) or rejected. Leave it out for every status.',
    ),
});

/** One suggestion as `list_suggestions` returns it: no commands, and the journey's name. */
export interface ListedSuggestion {
  id: Id;
  /** For a new journey, the id it gets once the suggestion is accepted. */
  journeyId: Id;
  journeyName: string;
  target: Suggestion['target'];
  status: Suggestion['status'];
  createdAt: string;
  source: Actor;
  lineCount: number;
  /** The summary: one readable line per command, as the person sees them. */
  lines: string[];
}

/** What `list_suggestions` returns. */
export interface ListSuggestionsResult {
  suggestions: ListedSuggestion[];
}

/**
 * The journey a suggestion is for, by name: the new journey's own name, else the journey's name
 * in the workspace, else `a journey that no longer exists`.
 */
function journeyNameOf(suggestion: Suggestion, state: WorkspaceState): string {
  if (suggestion.target.kind === 'newJourney') {
    return suggestion.target.name;
  }
  const journeys = state.journeys;
  return Object.hasOwn(journeys, suggestion.journeyId)
    ? (journeys[suggestion.journeyId]?.draft.journey.name ?? GONE_JOURNEY_NAME)
    : GONE_JOURNEY_NAME;
}

/** A suggestion as listed: everything but its commands and source text. */
function listed(suggestion: Suggestion, state: WorkspaceState): ListedSuggestion {
  return {
    id: suggestion.id,
    journeyId: suggestion.journeyId,
    journeyName: journeyNameOf(suggestion, state),
    target: suggestion.target,
    status: suggestion.status,
    createdAt: suggestion.createdAt,
    source: suggestion.source,
    lineCount: suggestion.summary.length,
    lines: suggestion.summary,
  };
}

/**
 * The sentence before the result: `3 suggestions: 1 pending, 1 accepted, 1 rejected.`, leaving
 * out the statuses none has, or `No suggestions yet.`
 */
export function listSuggestionsSentence(statuses: readonly Suggestion['status'][]): string {
  if (statuses.length === 0) {
    return 'No suggestions yet.';
  }
  const counts = STATUSES.flatMap((status) => {
    const count = statuses.filter((each) => each === status).length;
    return count === 0 ? [] : [`${count} ${STATUS_WORDS[status]}`];
  });
  const total = `${statuses.length} suggestion${statuses.length === 1 ? '' : 's'}`;
  return `${total}: ${counts.join(', ')}.`;
}

export const listSuggestionsTool: ToolDefinition<typeof inputSchema> = {
  name: 'list_suggestions',
  title: 'List suggestions',
  description:
    'Lists the suggestions filed with suggest_changes, newest first, and what became of each: ' +
    'pending (waiting for the person to review it), accepted, partly accepted (only some lines) ' +
    'or rejected. Each has its id, the journey it is for by id and name (a suggested new ' +
    'journey has the id it gets once accepted), its target, who wrote it and when, and its ' +
    'lines as the person sees them; the commands themselves are left out. ' +
    'Use it to see what the person did with your suggestions before you suggest more for the ' +
    'same journey, so you neither repeat a suggestion nor build on lines they rejected. Filter ' +
    'by journeyId and status. It only reads: nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ journeyId, status }, ctx) {
    const query: SuggestionQuery = {
      ...(status === undefined ? {} : { status }),
      ...(journeyId === undefined ? {} : { journeyId }),
    };
    const answer = await ctx.api.listSuggestions(query);
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    // The suggestions don't hold their journeys' names; the state does.
    const state = await ctx.api.state();
    if (!state.ok) {
      return apiErrorResult(state.error);
    }
    const { suggestions } = answer.value;
    const result: ListSuggestionsResult = {
      suggestions: suggestions.map((suggestion) => listed(suggestion, state.value.state)),
    };
    return toolResult(
      listSuggestionsSentence(suggestions.map((suggestion) => suggestion.status)),
      result,
    );
  },
};

import { IdSchema, MAX_NARRATIVE_LENGTH, NonBlankSchema } from '@journeymapper/model';
import type { BoardNarrative, Id } from '@journeymapper/model';
import { z } from 'zod';

import { apiErrorResult, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';
import { boardUrlOf } from './get-board-data.js';
import { journeyIn, own } from './shared.js';
import { UNKNOWN_JOURNEY_NAME } from './suggest-changes.js';

// `set_board_narrative` (DECISION-CONTRACT 5.2, D33, B63): writes the summary at the top of a
// journey's board page, for leaders. It is one of the three things Claude writes directly, and the
// page shows the summary as Claude's. There is one summary per journey and a new one replaces the
// old; only a person can remove it, in the app. It changes nothing else: not the draft, not a
// version and not the log.

const inputSchema = z.strictObject({
  journeyId: IdSchema.describe(
    'The id of the journey whose board page the summary is for, as list_journeys gives it. It ' +
      'replaces the summary that journey has now.',
  ),
  text: NonBlankSchema.max(
    MAX_NARRATIVE_LENGTH,
    'can be at most 4,000 characters; the board summary is meant to be short',
  ).describe(
    'The summary for leaders who have not read the blueprint, 1 to 4,000 characters, in plain ' +
      'words, about 150 words. Use only the figures in get_board_data, as they are there, and ' +
      'call synthetic data synthetic. Say what the data shows, and say when something is your ' +
      'suggestion.',
  ),
});

/** What `set_board_narrative` returns. */
export interface SetBoardNarrativeResult {
  journeyId: Id;
  journeyName: string;
  /** The summary as saved: its text trimmed, who wrote it and when. */
  narrative: BoardNarrative;
  /** Where a person sees the board page. */
  boardUrl: string;
}

/**
 * The sentence before the result: `Wrote the board summary for 'Frailty pathway'. It shows on the
 * board page, marked as Claude's: <boardUrl>`. A journey whose name couldn't be read is `the
 * journey`, without quotes.
 */
export function narrativeSentence(journeyName: string | undefined, boardUrl: string): string {
  return (
    `Wrote the board summary for ${journeyIn(journeyName)}. ` +
    `It shows on the board page, marked as Claude's: ${boardUrl}`
  );
}

export const setBoardNarrativeTool: ToolDefinition<typeof inputSchema> = {
  name: 'set_board_narrative',
  title: 'Write the board summary',
  description:
    "Writes the summary at the top of a journey's board page in the journeymapper app, for " +
    'leaders. There is one summary per journey, and a new one replaces the old. It shows on the ' +
    'page marked as yours, and a person can remove it in the app. It changes nothing else: not ' +
    'the draft and not any version. ' +
    'Read the board first with get_board_data. Write for leaders who have not read the ' +
    'blueprint, in plain words and about 150 words, 4,000 characters at most. Say how the ' +
    'journey is doing against its metrics, what the biggest gaps are, which decisions are ' +
    'waiting and which investigations are open. Use only the figures that are in the data, as ' +
    'they are there, and never work one out or invent one. Call a metric marked synthetic ' +
    'synthetic. Say when something is your suggestion rather than what the data shows. ' +
    'The result has the summary as saved and the link to the board page, which you should give ' +
    'the person.',
  inputSchema,
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  async handler({ journeyId, text }, ctx) {
    const written = await ctx.api.setNarrative(journeyId, { client: ctx.client(), text });
    if (!written.ok) {
      return apiErrorResult(written.error);
    }

    // The summary is saved whatever happens here; the journey's name only shortens the answer.
    const state = await ctx.api.state();
    const journeyName = state.ok
      ? own(state.value.state.journeys, journeyId)?.draft.journey.name
      : undefined;
    const result: SetBoardNarrativeResult = {
      journeyId,
      journeyName: journeyName ?? UNKNOWN_JOURNEY_NAME,
      narrative: written.value.narrative,
      boardUrl: boardUrlOf(ctx.api.baseUrl, journeyId),
    };
    return toolResult(narrativeSentence(journeyName, result.boardUrl), result);
  },
};

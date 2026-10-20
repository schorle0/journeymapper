import { IdSchema } from '@journeymapper/model';
import type { BoardData } from '@journeymapper/model';
import { z } from 'zod';

import { apiErrorResult, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';
import { counted, journeyIn } from './shared.js';

// `get_board_data` (DECISION-CONTRACT 5.2, 2.7, B62): what one journey's board page shows, exactly
// as the page draws it, and the link to the page. The server works it out on every request from
// the official version and the decision flow, so it is never stale, and the page and Claude never
// disagree. It is what `write_board_summary` reads. It only reads.

const inputSchema = z.strictObject({
  journeyId: IdSchema.describe(
    'The id of the journey to read the board data of, as list_journeys gives it.',
  ),
});

/** What `get_board_data` returns. */
export interface GetBoardDataResult {
  /** The board page's own data: metrics, top gaps, investigations, decisions waiting, last decisions. */
  board: BoardData;
  /** Where a person sees the board page: `<server>/board?journey=<id>`. */
  boardUrl: string;
}

/** The link to a journey's board page on the local server at `baseUrl`. */
export function boardUrlOf(baseUrl: string, journeyId: string): string {
  return `${baseUrl}/board?journey=${journeyId}`;
}

/**
 * The sentence before the result: `Board data for 'Frailty pathway' on version 1: 2 metrics, 7
 * gaps, 1 open investigation, 1 decision waiting.` followed by `It has no summary yet.` when
 * nobody has written one. A journey with no official version says `with no official version`.
 */
export function boardSentence(board: BoardData): string {
  const where =
    board.official === null ? 'with no official version' : `on version ${board.official.number}`;
  const metrics = board.metrics.person.length + board.metrics.business.length;
  const counts = [
    counted(metrics, 'metric'),
    counted(board.gapCount, 'gap'),
    counted(board.investigations.length, 'open investigation'),
    `${counted(board.waiting.length, 'decision')} waiting`,
  ];
  const summary = board.narrative === null ? ' It has no summary yet.' : '';
  return `Board data for ${journeyIn(board.journey.name)} ${where}: ${counts.join(', ')}.${summary}`;
}

export const getBoardDataTool: ToolDefinition<typeof inputSchema> = {
  name: 'get_board_data',
  title: 'Get board data',
  description:
    "Gives what a journey's board page shows, exactly as the page draws it, and the link to the " +
    'page (boardUrl). The board is one journey on one page for leaders: the official version, ' +
    "Claude's summary if one is written (narrative), up to three metrics for the people served " +
    'and up to three for the business, each with its latest value, its target and where it ' +
    'stands (on target, off target or no data) and whether it is synthetic demo data, the top ' +
    'five gaps with their proposals and labels, the open and reporting investigations, the ' +
    'proposals waiting for a decision and the last five decisions. ' +
    'Use it to write the board summary with set_board_narrative: use only the figures that are ' +
    'in it, as they are there, and call synthetic data synthetic. It only reads: nothing ' +
    'changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ journeyId }, ctx) {
    const answer = await ctx.api.board(journeyId);
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const { board } = answer.value;
    const result: GetBoardDataResult = {
      board,
      boardUrl: boardUrlOf(ctx.api.baseUrl, journeyId),
    };
    return toolResult(boardSentence(board), result);
  },
};

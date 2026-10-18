import { elementDetail, IdSchema } from '@journeymapper/model';
import type { ElementDetail } from '@journeymapper/model';
import { z } from 'zod';

import { apiErrorResult, toolError, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';

// `get_element_detail` (MCP-CONTRACT 7.5): one element with its detail pages in full and the
// journey it opens, from the model's `elementDetail`. It only reads.

const inputSchema = z.strictObject({
  elementId: IdSchema.describe(
    'The id of the element to read: 26 letters and digits, as get_blueprint_context gives it.',
  ),
});

/**
 * The sentence before the result:
 * `'Reconcile the medicines list' has 1 detail page and a child journey, 'Medicines review'.`
 */
export function elementDetailSentence(detail: ElementDetail): string {
  const pageCount = detail.detailPages.length;
  const pages =
    pageCount === 0 ? 'no detail pages' : `${pageCount} detail page${pageCount === 1 ? '' : 's'}`;
  const child =
    detail.childJourney === undefined
      ? 'no child journey'
      : `a child journey, '${detail.childJourney.name}'`;
  return `'${detail.element.title}' has ${pages} and ${child}.`;
}

export const getElementDetailTool: ToolDefinition<typeof inputSchema> = {
  name: 'get_element_detail',
  title: 'Read an element in detail',
  description:
    'Reads one element in full: its title, type, stage and lane, every detail page it has ' +
    '(kind, title, body, the roles it is for and the systems it refers to), and, if the ' +
    'element opens a child journey, that journey in brief: its id, name, stages and number of ' +
    'elements. ' +
    'Use it when get_blueprint_context shows an element has detail pages (detailCount) or a ' +
    'child journey (childJourneyId) and you need to read them before you suggest changes. Get ' +
    'the element id from get_blueprint_context; never guess one. To read a child journey as a ' +
    "whole, call get_blueprint_context with that journey's id. " +
    'It only reads: nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ elementId }, ctx) {
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const result = elementDetail(answer.value.state, elementId);
    if (!result.ok) {
      return toolError(result.error.message);
    }
    return toolResult(elementDetailSentence(result.detail), result.detail);
  },
};

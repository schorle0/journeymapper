import { journeyList } from '@journeymapper/model';
import type { Id, JourneyList, Suggestion } from '@journeymapper/model';
import { z } from 'zod';

import { apiErrorResult, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';

// `list_journeys` (MCP-CONTRACT 7.5): every service with its journeys, from the model's
// `journeyList`, with the number of pending suggestions waiting for each journey. It only reads.

const inputSchema = z.strictObject({});

/** How many pending suggestions wait for each journey, by journey id. */
function pendingByJourney(suggestions: readonly Suggestion[]): Record<Id, number> {
  const counts = new Map<Id, number>();
  for (const { journeyId } of suggestions) {
    counts.set(journeyId, (counts.get(journeyId) ?? 0) + 1);
  }
  return Object.fromEntries(counts);
}

/** The sentence before the result: `2 services, 3 journeys.` */
export function listJourneysSentence(serviceCount: number, journeyCount: number): string {
  if (serviceCount === 0) {
    return 'No services yet.';
  }
  const services = `${serviceCount} service${serviceCount === 1 ? '' : 's'}`;
  const journeys = `${journeyCount} journey${journeyCount === 1 ? '' : 's'}`;
  return `${services}, ${journeys}.`;
}

/** The words added to the sentence when the pending suggestions couldn't be read. */
export function pendingUnreadableNote(reason: string): string {
  return ` Pending suggestions couldn't be read: ${reason}`;
}

export const listJourneysTool: ToolDefinition<typeof inputSchema> = {
  name: 'list_journeys',
  title: 'List services and journeys',
  description:
    'Lists every service in journeymapper with its journeys: each journey has its id, name, ' +
    'number of stages, lanes and elements, the number of pending suggestions waiting for a ' +
    'person to review, and, when another journey opens it from one of its elements, which ' +
    'journey and element that is (childOf). ' +
    'Call this first, before anything else: the ids it gives are the ones every other tool ' +
    'needs, and ids are never guessed. Use get_blueprint_context for what is inside a journey. ' +
    'It only reads: nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler(_input, ctx) {
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    // An older local server may not have the suggestions route yet; the journeys still matter.
    const suggestions = await ctx.api.listSuggestions({ status: 'pending' });
    const list: JourneyList = journeyList(
      answer.value.state,
      suggestions.ok ? pendingByJourney(suggestions.value.suggestions) : {},
    );
    const journeyCount = list.services.reduce(
      (total, service) => total + service.journeys.length,
      0,
    );
    const sentence = listJourneysSentence(list.services.length, journeyCount);
    return toolResult(
      suggestions.ok ? sentence : `${sentence}${pendingUnreadableNote(suggestions.error.message)}`,
      list,
    );
  },
};

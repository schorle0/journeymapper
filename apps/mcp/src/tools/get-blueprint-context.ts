import { blueprintContext, IdSchema } from '@journeymapper/model';
import type { BlueprintContext, ContextFocus } from '@journeymapper/model';
import { z } from 'zod';

import { apiErrorResult, toolError, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';

// `get_blueprint_context` (MCP-CONTRACT 7.5): the blueprint as plain JSON, from the model's
// `blueprintContext` with the MCP process's clock, at the depth Claude asks for. It only reads.

const inputSchema = z.strictObject({
  depth: z
    .literal([0, 1, 2, 3, 4], { error: 'must be 0, 1, 2, 3 or 4' })
    .default(1)
    .describe(
      'How much to return, from 0 to 4. Each depth has everything the one before it has. ' +
        '0: the overview of every service, with each journey, its stage names and its health; ' +
        'no journey needed. ' +
        "1 (the default): one journey's stages, lanes, elements (title, type and where each sits) " +
        'and the links between them. ' +
        '2: for each element, its owner role, agent, when it was last verified, the child ' +
        'journey it opens and how many detail pages it has; and the outcomes of the stages and ' +
        "the journey's purpose with its hard limits. " +
        "3: each element's description and its evidence, and the metrics the outcomes name. " +
        '4: the detail pages in full, and a summary of each child journey.',
    ),
  journeyId: IdSchema.optional().describe(
    'The id of the journey to read, as list_journeys gives it. Needed at depths 1 to 4 unless ' +
      'focus names a journey, stage, lane or element, which already says which journey. If you ' +
      'give both, they must be in the same journey. Not used at depth 0.',
  ),
  focus: z
    .strictObject({
      kind: z
        .enum(['service', 'journey', 'stage', 'lane', 'element'])
        .describe(
          'What the id names. service only means something at depth 0, where it keeps that ' +
            'service; at depths 1 to 4 use journey, stage, lane or element.',
        ),
      id: IdSchema.describe(
        'The id of the service, journey, stage, lane or element, as an earlier result gave it.',
      ),
    })
    .optional()
    .describe(
      'Narrows the elements to one part of the journey; leave it out for all of them. Stages ' +
        'and lanes are always all listed, because they are the frame changes go into. A stage ' +
        'keeps the elements in that stage, a lane the elements in that lane, an element only ' +
        'that element, and a journey all of them. Links stay when at least one end is kept.',
    ),
  version: z
    .literal('draft')
    .default('draft')
    .describe('Which version to read. Only the draft can be read so far, so leave this out.'),
});

/** Counts a noun in plain words: `1 stage`, `5 stages`. */
function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/** What the focus names in the context, or undefined when the context has no such thing. */
function focusName(context: BlueprintContext, focus: ContextFocus): string | undefined {
  if (context.depth === 0) {
    return context.services.find((service) => service.id === focus.id)?.name;
  }
  switch (focus.kind) {
    case 'journey':
      return context.journey.name;
    case 'stage':
      return context.stages.find((stage) => stage.id === focus.id)?.name;
    case 'lane':
      return context.lanes.find((lane) => lane.id === focus.id)?.name;
    case 'element':
      return context.elements.find((element) => element.id === focus.id)?.title;
    case 'service':
      return undefined;
  }
}

/**
 * The words that say what the result was narrowed to: ` Focused on the stage 'Access care'.`,
 * naming it by its name or title, or by kind and id when the context doesn't hold it. At depth 0
 * only a service focus narrows anything, so no other focus is mentioned.
 */
function focusNote(context: BlueprintContext, focus: ContextFocus | undefined): string {
  if (focus === undefined || (context.depth === 0 && focus.kind !== 'service')) {
    return '';
  }
  const name = focusName(context, focus);
  return ` Focused on the ${focus.kind} ${name === undefined ? focus.id : `'${name}'`}.`;
}

/**
 * The sentence before the result: `The service overview: 2 services.` at depth 0, otherwise
 * `'Hospital discharge' at depth 2: 5 stages, 6 lanes, 27 elements.`, counting what the context
 * includes, then the focus if there was one.
 */
export function contextSentence(context: BlueprintContext, focus?: ContextFocus): string {
  const note = focusNote(context, focus);
  if (context.depth === 0) {
    return `The service overview: ${counted(context.services.length, 'service')}.${note}`;
  }
  const stages = counted(context.stages.length, 'stage');
  const lanes = counted(context.lanes.length, 'lane');
  const elements = counted(context.elements.length, 'element');
  return `'${context.journey.name}' at depth ${context.depth}: ${stages}, ${lanes}, ${elements}.${note}`;
}

export const getBlueprintContextTool: ToolDefinition<typeof inputSchema> = {
  name: 'get_blueprint_context',
  title: 'Read a blueprint',
  description:
    "Reads a journey's blueprint as JSON: its stages across, its lanes down and the elements in " +
    'the cells, with the links between them, all with ids and names. The depth sets how much ' +
    'comes back: 0 is the overview of every service, 1 the journey as a grid, 2 adds owners, ' +
    'agents, freshness, outcomes and purpose, 3 adds descriptions, evidence and metrics, and 4 ' +
    'adds detail pages and child journeys. It reads the draft. ' +
    'Get the journey id from list_journeys first. Before you suggest changes to a journey, ' +
    'read it here at depth 2, so you build on what is there. For a big journey, give a focus on ' +
    'one stage, lane or element to read just that part, and use get_element_detail for one ' +
    "element's detail pages. The ids in the result are the ones to use in your suggestions; " +
    'never guess one. It only reads: nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ depth, journeyId, focus }, ctx) {
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const result = blueprintContext(answer.value.state, { depth, journeyId, focus }, ctx.now());
    if (!result.ok) {
      return toolError(result.error.message);
    }
    return toolResult(contextSentence(result.context, focus), result.context);
  },
};

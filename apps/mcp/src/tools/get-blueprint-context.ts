import {
  blueprintContext,
  IdSchema,
  journeyBrief,
  officialVersion,
  stageBrief,
} from '@journeymapper/model';
import type {
  BlueprintContext,
  BlueprintContextInput,
  ContextFocus,
  Id,
  JourneySnapshot,
  WorkspaceState,
} from '@journeymapper/model';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';

import { apiErrorResult, toolError, toolResult } from '../format.js';
import type { ToolDefinition } from './index.js';

// `get_blueprint_context` (MCP-CONTRACT 7.5, BRANCH-CONTRACT 5, DEPTH-CONTRACT 5): the blueprint
// as plain JSON, from the model's `blueprintContext` with the MCP process's clock, at the depth
// Claude asks for. It reads the journey's draft, or with `version: 'official'` its official
// version, which is what a branch is written against (B49). At depths 1 to 4 the result also has
// a `brief`: the plain-language Markdown summary of the stage Claude is working in, or of the
// journey, from the same snapshot the call read. It only reads.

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
    .enum(['draft', 'official'], { error: 'must be draft or official' })
    .default('draft')
    .describe(
      'Which version of the journey to read. draft (the default) is the working blueprint ' +
        "people edit. official is the journey's official version, as it was released: read it " +
        'before you record a branch, because a branch is written against it and takes its ids ' +
        'from it. A journey with no official version answers that it has none. At depth 0 the ' +
        'version makes no difference.',
    ),
});

/** The error when a journey has no official version to read (the code is `NO_VERSION`). */
export function noVersionMessage(journeyName: string): string {
  return (
    `"${journeyName}" has no official version yet. ` +
    'Ask the person to release version 1 in My step.'
  );
}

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
 * includes, then the focus if there was one. For an official version, `officialNumber` adds it:
 * `'Hospital discharge' at depth 2, official version 1: 5 stages, ...`.
 */
export function contextSentence(
  context: BlueprintContext,
  focus?: ContextFocus,
  officialNumber?: number,
): string {
  const note = focusNote(context, focus);
  if (context.depth === 0) {
    return `The service overview: ${counted(context.services.length, 'service')}.${note}`;
  }
  const stages = counted(context.stages.length, 'stage');
  const lanes = counted(context.lanes.length, 'lane');
  const elements = counted(context.elements.length, 'element');
  const which = officialNumber === undefined ? '' : `, official version ${officialNumber}`;
  return `'${context.journey.name}' at depth ${context.depth}${which}: ${stages}, ${lanes}, ${elements}.${note}`;
}

/** The stage a stage or element focus is in; undefined for a journey focus, a lane focus or none. */
function focusedStageId(
  snapshot: JourneySnapshot,
  focus: ContextFocus | undefined,
): Id | undefined {
  if (focus?.kind === 'stage') {
    return focus.id;
  }
  if (focus?.kind === 'element') {
    const element = Object.hasOwn(snapshot.elements, focus.id)
      ? snapshot.elements[focus.id]
      : undefined;
    if (element === undefined) {
      throw new Error(`The element ${focus.id} is not in the snapshot the brief is read from.`);
    }
    return element.stageId;
  }
  return undefined;
}

/**
 * The brief for a result (DEPTH-CONTRACT 5): the stage brief when the focus is a stage, or an
 * element (the element's stage); the journey brief for a journey focus, a lane focus or no focus.
 * Read from `snapshot`, the one the call read. A focus the context accepted is in that snapshot,
 * and so is an element's stage, so one that can't be found means the snapshot breaks the model's
 * invariants: that is an internal error, which the runner answers in plain words, not a guess.
 * A stage brief is given the call's clock, so a source not checked for more than 90 days ends
 * `, not checked for <n> days` (CONTEXT-CONTRACT 2.5); the journey brief doesn't change.
 */
function briefFor(snapshot: JourneySnapshot, focus: ContextFocus | undefined, now: string): string {
  const stageId = focusedStageId(snapshot, focus);
  if (stageId === undefined) {
    return journeyBrief(snapshot);
  }
  const brief = stageBrief(snapshot, stageId, now);
  if (!brief.ok) {
    throw new Error(brief.error.message);
  }
  return brief.brief;
}

/** `state` with the draft of journey `journeyId` replaced by `draft`. */
function withDraft(state: WorkspaceState, journeyId: Id, draft: JourneySnapshot): WorkspaceState {
  const journey = state.journeys[journeyId];
  return journey === undefined
    ? state
    : { ...state, journeys: { ...state.journeys, [journeyId]: { ...journey, draft } } };
}

/**
 * `state` as the official versions show it: every journey that has one has its draft replaced
 * by the official version's snapshot. Used only to find which journey a call is about, so that a
 * stage, lane or element that exists only in the official version (the draft has moved on) still
 * finds its journey.
 */
function withOfficialDrafts(state: WorkspaceState): WorkspaceState {
  return Object.keys(state.journeys).reduce((shown, journeyId) => {
    const official = officialVersion(state, journeyId);
    return official === undefined ? shown : withDraft(shown, journeyId, official.snapshot);
  }, state);
}

/**
 * The context of a journey's official version (`input.depth` 1 to 4; depth 0 has no journey and
 * is never read here): the model's `blueprintContext` on a state whose journey draft is replaced
 * by the official version's snapshot, saying `version: 'official'`. A journey with no official
 * version is `NO_VERSION`; the model's own plain messages answer an id that isn't found.
 */
function officialContext(
  state: WorkspaceState,
  input: BlueprintContextInput,
  now: string,
): CallToolResult {
  // Which journey is it? Ask about a state that shows every official version, so the journey is
  // found by what its official version holds, and an unknown id gets the model's own message.
  const probe = blueprintContext(withOfficialDrafts(state), input, now);
  if (!probe.ok) {
    return toolError(probe.error.message);
  }
  if (probe.context.depth === 0) {
    throw new Error('The official version was asked for at depth 0, which has no journey.');
  }
  const { id, name } = probe.context.journey;
  const official = officialVersion(state, id);
  if (official === undefined) {
    return toolError(noVersionMessage(name));
  }

  // Only this journey shows its official version; every other journey stays as it is.
  const result = blueprintContext(withDraft(state, id, official.snapshot), input, now);
  if (!result.ok) {
    return toolError(result.error.message);
  }
  return toolResult(contextSentence(result.context, input.focus, official.number), {
    ...result.context,
    version: 'official',
    brief: briefFor(official.snapshot, input.focus, now),
  });
}

export const getBlueprintContextTool: ToolDefinition<typeof inputSchema> = {
  name: 'get_blueprint_context',
  title: 'Read a blueprint',
  description:
    "Reads a journey's blueprint as JSON: its stages across, its lanes down and the elements in " +
    'the cells, with the links between them, all with ids and names. The depth sets how much ' +
    'comes back: 0 is the overview of every service, 1 the journey as a grid with its touchpoints ' +
    "and cast, 2 adds owners, agents, freshness, outcomes and purpose, and each step's picture, " +
    'feeling, status and touchpoints, 3 adds descriptions, evidence and metrics, and 4 ' +
    'adds detail pages and child journeys. It reads the draft, or with version official the ' +
    "journey's official version, which is what a branch is written against. " +
    'Get the journey id from list_journeys first. Before you suggest changes to a journey, ' +
    'read it here at depth 2, so you build on what is there. Before you record a branch, read ' +
    'the official version at depth 2 and take every id from it. For a big journey, give a focus on ' +
    'one stage, lane or element to read just that part, and use get_element_detail for one ' +
    "element's detail pages. At depths 1 to 4 the result also has a brief, the plain-language " +
    'summary an agent working there should follow, including when to escalate and the hard ' +
    "limits: the stage's brief for a stage or element focus, otherwise the journey's. The ids in " +
    'the result are the ones to use in your suggestions; never guess one. It only reads: ' +
    'nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ depth, journeyId, focus, version }, ctx) {
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const input: BlueprintContextInput = { depth, journeyId, focus };
    // One reading of the clock, so the context and its brief agree on which sources are stale.
    const now = ctx.now();
    // Depth 0 is the overview of every service: there is no journey whose version could differ.
    if (version === 'official' && depth !== 0) {
      return officialContext(answer.value.state, input, now);
    }
    const result = blueprintContext(answer.value.state, input, now);
    if (!result.ok) {
      return toolError(result.error.message);
    }
    const { context } = result;
    const sentence = contextSentence(context, focus);
    if (context.depth === 0) {
      return toolResult(sentence, context);
    }
    // The context found its journey, so its draft is in the state the call read.
    const draft = answer.value.state.journeys[context.journey.id]?.draft;
    if (draft === undefined) {
      throw new Error(`The journey ${context.journey.id} has no draft to read a brief from.`);
    }
    return toolResult(sentence, { ...context, brief: briefFor(draft, focus, now) });
  },
};

import { IdSchema } from '@journeymapper/model';
import type { CastMember, Id } from '@journeymapper/model';
import { describeKit, expressionFor } from '@journeymapper/scenes/recipe';
import type { Expression, KitVocabulary } from '@journeymapper/scenes/recipe';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';

import { apiErrorResult, toolError } from '../format.js';
import type { ToolDefinition } from './index.js';
import { unknownJourneyMessage } from './lint-blueprint.js';
import { counted, own } from './shared.js';

// `get_picture_kit` (VISUAL-CONTRACT 6, B93): everything Claude needs to write a scene recipe the
// kit can draw. The vocabulary and the recipe's JSON Schema are the kit's own (`describeKit`), the
// cast is the journey's draft cast with each person's look, and the rule that ties a step's
// feeling to a face is written out. The structured result has all of it; the text block, which
// is what Claude reads, spares its context: two lines, then the vocabulary and the cast as compact
// JSON without the recipe's JSON Schema (the schema is a third of the vocabulary again). It only
// reads. The kit's pure half is all this imports: the
// half that draws needs `three`, which the bundled server must not contain.

const inputSchema = z.strictObject({
  journeyId: IdSchema.optional().describe(
    "The id of the journey whose cast to read, as list_journeys gives it. Leave it out when you only need the kit's vocabulary, or when journeymapper holds a single journey: then that one is used.",
  ),
});

/** A person in the journey's pictures, with the look a recipe's drawing of them uses. */
export interface CastEntry {
  id: Id;
  name: string;
  role: string;
  /** The kit's appearance fields; see the vocabulary's `cast`. */
  look: CastMember['look'];
}

/** How a step's feeling gives its recipe's subject a face. */
export interface FeelingRule {
  /** The rule, in words. */
  rule: string;
  /** The expression each score gives, from the kit's `expressionFor`. */
  expressions: Record<'-2' | '-1' | '0' | '1' | '2', Expression>;
}

/** What `get_picture_kit` returns. */
export interface GetPictureKitResult {
  /** The kit's vocabulary and the JSON Schema of a recipe (`describeKit`). */
  kit: KitVocabulary;
  /** The journey the cast is from; left out when no journey was named and there are several. */
  journeyId?: Id;
  journeyName?: string;
  /** The journey's draft cast, by name; left out with the journey. */
  cast?: CastEntry[];
  feelingRule: FeelingRule;
}

/** The rule that a step's feeling sets its recipe's subject's expression, with the scale it uses. */
export function feelingRule(): FeelingRule {
  return {
    rule:
      "A step's feeling sets the expression of its recipe's subject, through the score: -2 " +
      'upset, -1 worried, 0 neutral, +1 content, +2 happy. The subject is the cast id in ' +
      "the recipe's subject field, or the recipe's first person when it has none. The exception is " +
      'a person whose expression the recipe sets itself: that stays as written. So write a person ' +
      "lane step's recipe without an expression for its subject, and the picture follows the " +
      'feeling, even when the feeling changes later; set expression only for someone whose ' +
      "feeling isn't the step's, or for a step with no feeling.",
    expressions: {
      '-2': expressionFor(-2),
      '-1': expressionFor(-1),
      '0': expressionFor(0),
      '1': expressionFor(1),
      '2': expressionFor(2),
    },
  };
}

/** Cast members by name (then id), the order a person reads them in. */
function orderedCast(cast: Readonly<Record<Id, CastMember>> | undefined): CastEntry[] {
  return Object.values(cast ?? {})
    .map(({ id, name, role, look }) => ({ id, name, role, look }))
    .toSorted((a, b) => a.name.localeCompare(b.name, 'en') || a.id.localeCompare(b.id, 'en'));
}

/**
 * The sentence before the result: `The picture kit (version 1.2.0), and the cast of 'Frailty
 * pathway': Grace, Amara.` Without a journey it says how to get a cast.
 */
export function pictureKitSentence(
  kit: KitVocabulary,
  journeyName: string | undefined,
  cast: readonly CastEntry[] | undefined,
): string {
  const head = `The picture kit, version ${kit.kit}`;
  if (cast === undefined || journeyName === undefined) {
    return `${head}. Give journeyId to read a journey's cast.`;
  }
  const people =
    cast.length === 0
      ? 'has no cast yet: add the people the pictures need with addCastMember in the same suggestion as the recipes that name them'
      : `has ${counted(cast.length, 'person', 'people')} in its cast: ${cast.map((member) => member.name).join(', ')}`;
  return `${head}. '${journeyName}' ${people}.`;
}

/** The second line of the text: the rule in a sentence, and where the left-out schema is. */
export const PICTURE_KIT_SUMMARY =
  "A step's feeling sets the expression of its recipe's subject, unless the recipe sets it: -2 " +
  "upset, -1 worried, 0 neutral, +1 content, +2 happy. The recipe's JSON Schema is left out of " +
  'this text to spare your context; it is in the structured result.';

/**
 * The text Claude reads: the sentence, a second line (`PICTURE_KIT_SUMMARY`), a blank line, then
 * the result as compact JSON (no indentation) without the recipe's JSON Schema and without the
 * feeling rule, which the second line states.
 */
export function pictureKitText(sentence: string, result: GetPictureKitResult): string {
  const vocabulary = Object.fromEntries(
    Object.entries(result.kit).filter(([key]) => key !== 'schema'),
  );
  const rest = Object.fromEntries(
    Object.entries(result).filter(([key]) => key !== 'kit' && key !== 'feelingRule'),
  );
  return `${sentence}\n${PICTURE_KIT_SUMMARY}\n\n${JSON.stringify({ kit: vocabulary, ...rest })}`;
}

/** The answer: the text above, and the whole result, schema included, as structured content. */
function pictureKitAnswer(sentence: string, result: GetPictureKitResult): CallToolResult {
  return {
    content: [{ type: 'text', text: pictureKitText(sentence, result) }],
    structuredContent: result,
  };
}

export const getPictureKitTool: ToolDefinition<typeof inputSchema> = {
  name: 'get_picture_kit',
  title: 'Read the picture kit',
  description:
    'Reads what you need to write a picture for a step: the vocabulary of the picture kit and the ' +
    "journey's cast. (The JSON Schema of a scene recipe is in the structured result, not in the " +
    'text.) The vocabulary lists the settings ' +
    'with their places (where people sit or stand, and what can stand on or against each), the ' +
    'poses, actions, props, bubbles, facings, framings, lights and expressions, and the fields ' +
    "that describe how a cast member looks. The cast is the journey's draft cast, with each " +
    "person's id, name, role and look: a recipe names its people by those ids. The result also " +
    "states the rule that a step's feeling sets the expression of its recipe's subject. " +
    'Call it before you write a scene recipe for updateElement or addElement, and use only what ' +
    'it lists: a recipe the kit cannot draw is refused before it is filed. To add someone to the ' +
    'cast, use addCastMember in the same suggestion as the recipes that name them, giving them a ' +
    'placeholder as their id. It only reads: nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ journeyId }, ctx) {
    const kit = describeKit();
    const rule = feelingRule();
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const { state } = answer.value;

    // The journey whose cast to read: the one named, else the only one there is.
    let chosen: Id | undefined = journeyId;
    if (chosen === undefined) {
      const ids = Object.keys(state.journeys);
      const [only] = ids;
      chosen = ids.length === 1 ? only : undefined;
    }
    if (chosen === undefined) {
      const result: GetPictureKitResult = { kit, feelingRule: rule };
      return pictureKitAnswer(pictureKitSentence(kit, undefined, undefined), result);
    }
    const journey = own(state.journeys, chosen);
    if (journey === undefined) {
      return toolError(unknownJourneyMessage(chosen));
    }

    const cast = orderedCast(journey.draft.cast);
    const result: GetPictureKitResult = {
      kit,
      journeyId: chosen,
      journeyName: journey.draft.journey.name,
      cast,
      feelingRule: rule,
    };
    return pictureKitAnswer(pictureKitSentence(kit, result.journeyName, cast), result);
  },
};

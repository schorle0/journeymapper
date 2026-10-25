import { Buffer } from 'node:buffer';

import { IdSchema, officialVersion } from '@journeymapper/model';
import type {
  Element,
  Id,
  JourneySnapshot,
  SceneRecipe,
  WorkspaceState,
} from '@journeymapper/model';
import { expressionFor, renderKey, validateRecipe } from '@journeymapper/scenes/recipe';
import type {
  CastMember,
  Expression,
  SceneRecipe as KitRecipe,
} from '@journeymapper/scenes/recipe';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';

import { apiErrorResult, toolError } from '../format.js';
import { noVersionMessage } from './get-blueprint-context.js';
import type { ToolDefinition } from './index.js';
import { unknownJourneyMessage } from './lint-blueprint.js';
import { own } from './shared.js';

// `get_picture` (VISUAL-CONTRACT 6, B90): a step's picture as the image Claude can look at, with
// its description. A picture someone added is read from the local server's pictures; a scene is
// a drawing the app made from the recipe and keeps by its render key, so the tool works out the
// key exactly as the app does (`renderKey`, with the step's feeling and the cast the recipe
// names) and asks for that drawing. A scene nobody has opened in the app yet has no drawing, and
// the tool says so rather than drawing it: drawing needs `three`, which the MCP server never
// loads. It only reads.

const inputSchema = z.strictObject({
  elementId: IdSchema.describe(
    'The id of the step whose picture to read, as get_blueprint_context gives it.',
  ),
  journeyId: IdSchema.optional().describe(
    'The id of the journey the step is in, as list_journeys gives it. Leave it out and the ' +
      'journey that holds the step is found.',
  ),
  version: z
    .enum(['draft', 'official'], { error: 'must be draft or official' })
    .default('draft')
    .describe(
      'Which version of the journey to read the picture from. draft (the default) is the working ' +
        "blueprint people edit. official is the journey's official version, as it was released.",
    ),
});

/** What the tool says when a scene has no drawing yet (VISUAL-CONTRACT 6). */
export const NOT_DRAWN_MESSAGE = 'Not drawn yet. Open journeymapper and it draws the picture.';

/** What the tool says about a step that has no picture. */
export function noPictureMessage(title: string): string {
  return (
    `'${title}' has no picture. A picture is a scene the app draws from a recipe, or an image ` +
    'someone adds: read get_picture_kit and suggest a scene with suggest_changes.'
  );
}

/**
 * The sizes the tool asks for, in this order: `frame`, the drawing for cards, the panel and exports,
 * and, when that isn't there, `thumb`, the square one for cards outside the person lanes
 * (VISUAL-CONTRACT 3.4). The app draws a thumbnail without a frame for a step in another lane
 * until someone opens its panel.
 */
const FRAME = 'frame';
const THUMB = 'thumb';

/** What the structured result of `get_picture` says about the step's picture. */
export interface GetPictureResult {
  journeyId: Id;
  version: 'draft' | 'official';
  elementId: Id;
  /** The step's title. */
  title: string;
  /** Whether the step has a picture at all. */
  hasPicture: boolean;
  /**
   * Whether the call returned the picture itself: false for a step without a picture, a scene not
   * drawn yet and a scene the kit can't draw.
   */
  drawn: boolean;
  kind?: 'scene' | 'image';
  description?: string;
  /** The image the step names, for an image. */
  imageId?: string;
  /** The recipe, for a scene: what `updateElement` changes to redraw it. */
  recipe?: SceneRecipe;
  /**
   * The key of the drawing asked for, for a scene; the drawing is `/api/renders/<renderKey>`. The
   * thumbnail's when that is what was returned, else the frame's.
   */
  renderKey?: string;
  /** Which drawing was returned, when `drawn`: the frame, or the thumbnail when there is no frame. */
  framing?: 'frame' | 'thumb';
  /** The returned image's media type, when `drawn`. */
  mimeType?: string;
}

/** A snapshot of a journey to read, and which version it is. */
interface Located {
  journeyId: Id;
  snapshot: JourneySnapshot;
  element: Element;
}

/** The message for a step id that no snapshot holds. */
export function unknownStepMessage(
  elementId: Id,
  version: 'draft' | 'official',
  journeyName?: string,
): string {
  const where =
    journeyName === undefined
      ? version === 'official'
        ? 'in any official version'
        : 'in any journey'
      : version === 'official'
        ? `in the official version of "${journeyName}"`
        : `in "${journeyName}"`;
  return (
    `There is no step with the id ${elementId} ${where}. ` +
    'Take the id from get_blueprint_context' +
    `${version === 'official' ? ', and note that a step added since the last release is only in the draft' : ''}.`
  );
}

/** The snapshot of a journey at a version, or an error message when it can't be read. */
function snapshotOf(
  state: WorkspaceState,
  journeyId: Id,
  version: 'draft' | 'official',
): JourneySnapshot | { message: string } {
  const journey = own(state.journeys, journeyId);
  if (journey === undefined) {
    return { message: unknownJourneyMessage(journeyId) };
  }
  if (version === 'draft') {
    return journey.draft;
  }
  const official = officialVersion(state, journeyId);
  return official === undefined
    ? { message: noVersionMessage(journey.draft.journey.name) }
    : official.snapshot;
}

/** Finds the step: in the journey named, else in the first journey (by id) that holds it. */
function locate(
  state: WorkspaceState,
  elementId: Id,
  journeyId: Id | undefined,
  version: 'draft' | 'official',
): Located | { message: string } {
  if (journeyId !== undefined) {
    const snapshot = snapshotOf(state, journeyId, version);
    if ('message' in snapshot) {
      return snapshot;
    }
    const element = own(snapshot.elements, elementId);
    return element === undefined
      ? { message: unknownStepMessage(elementId, version, snapshot.journey.name) }
      : { journeyId, snapshot, element };
  }
  for (const id of Object.keys(state.journeys).toSorted()) {
    const snapshot = snapshotOf(state, id, version);
    if ('message' in snapshot) {
      continue;
    }
    const element = own(snapshot.elements, elementId);
    if (element !== undefined) {
      return { journeyId: id, snapshot, element };
    }
  }
  return { message: unknownStepMessage(elementId, version) };
}

/** The sentence that goes with a picture: what it is of, and what it shows. */
export function pictureSentence(
  title: string,
  kind: 'scene' | 'image',
  description: string,
): string {
  const what = kind === 'scene' ? 'a scene the app draws from a recipe' : 'an image someone added';
  return `The picture of '${title}' (${what}): ${description}`;
}

/** The sentence for a scene whose full-size drawing isn't there, but whose thumbnail is. */
export function thumbnailSentence(title: string, description: string): string {
  return (
    `The picture of '${title}' (a scene the app draws from a recipe), as its thumbnail because ` +
    `the full-size drawing isn't made yet: ${description}`
  );
}

/**
 * The answer: the image first when there is one, then one text block that is the sentence, a blank
 * line and the result as JSON with two-space indents, as every tool answers (MCP-CONTRACT 7.5). The
 * result is also the structured content. A scene's recipe is in it, so the text shows what the
 * picture is drawn from.
 */
function pictureAnswer(
  sentence: string,
  result: GetPictureResult,
  image?: { bytes: Uint8Array; mimeType: string },
): CallToolResult {
  const text = { type: 'text' as const, text: `${sentence}\n\n${JSON.stringify(result, null, 2)}` };
  return {
    content:
      image === undefined
        ? [text]
        : [
            {
              type: 'image',
              data: Buffer.from(image.bytes).toString('base64'),
              mimeType: image.mimeType,
            },
            text,
          ],
    structuredContent: result,
  };
}

/** The cast members a recipe names, in the kit's shape, from the snapshot's cast. */
function namedCast(snapshot: JourneySnapshot, recipe: SceneRecipe): CastMember[] {
  const named = new Set(recipe.people.map((person) => person.who));
  return Object.values(snapshot.cast ?? {}).filter((member) => named.has(member.id));
}

export const getPictureTool: ToolDefinition<typeof inputSchema> = {
  name: 'get_picture',
  title: 'Look at a step’s picture',
  description:
    "Returns a step's picture as an image you can look at, with its description and, for a " +
    'scene, the recipe it is drawn from. A picture is either an image someone added or a scene ' +
    'the journeymapper app draws on the computer from a recipe. A scene nobody has opened in ' +
    'the app yet has no drawing: the tool then says it is not drawn yet, and the person opens ' +
    'journeymapper to have it drawn. When only the small thumbnail has been drawn, you get that ' +
    'and the text says so. A step without a picture says so. The picture of a step ' +
    'with a feeling shows the face the feeling gives, as the app draws it. Use it to see what ' +
    'a step looks like before you suggest changing it. It reads the draft, or with version ' +
    'official the official version. To give a step a picture, write a recipe with ' +
    'get_picture_kit and suggest it with suggest_changes. It only reads: nothing changes.',
  inputSchema,
  annotations: { readOnlyHint: true, openWorldHint: false },
  async handler({ elementId, journeyId, version }, ctx): Promise<CallToolResult> {
    const answer = await ctx.api.state();
    if (!answer.ok) {
      return apiErrorResult(answer.error);
    }
    const found = locate(answer.value.state, elementId, journeyId, version);
    if ('message' in found) {
      return toolError(found.message);
    }
    const { snapshot, element } = found;
    const { picture } = element;
    const base = { journeyId: found.journeyId, version, elementId, title: element.title };

    if (picture === undefined) {
      return pictureAnswer(noPictureMessage(element.title), {
        ...base,
        hasPicture: false,
        drawn: false,
      });
    }

    // An image someone added: its bytes are in the local server, under its id.
    if (picture.kind === 'image') {
      const fetched = await ctx.api.picture(picture.imageId);
      if (!fetched.ok) {
        return apiErrorResult(fetched.error);
      }
      return pictureAnswer(
        pictureSentence(element.title, 'image', picture.description),
        {
          ...base,
          hasPicture: true,
          drawn: true,
          kind: 'image',
          description: picture.description,
          imageId: picture.imageId,
          mimeType: fetched.value.mimeType,
        },
        fetched.value,
      );
    }

    // A scene: first whether the kit can draw it at all, then the drawing the app made of it.
    const { recipe } = picture;
    const scene: GetPictureResult = {
      ...base,
      hasPicture: true,
      drawn: false,
      kind: 'scene',
      description: picture.description,
      recipe,
    };
    const issues = validateRecipe(recipe, Object.values(snapshot.cast ?? {}));
    if (issues.length > 0) {
      return pictureAnswer(
        `The kit can't draw this scene, so there is no picture: ${issues.map((issue) => issue.message).join(' ')}`,
        scene,
      );
    }

    // The step's feeling gives the subject their face, and the face is part of the key. The kit
    // read the recipe above and found nothing it can't draw, so it is the kit's own shape.
    const expression: Expression | undefined =
      element.feeling === undefined ? undefined : expressionFor(element.feeling.score);
    const input = {
      recipe: recipe as unknown as KitRecipe,
      cast: namedCast(snapshot, recipe),
      ...(expression === undefined ? {} : { expression }),
    };
    const frameKey = await renderKey({ ...input, framing: FRAME });
    const frame = await ctx.api.render(frameKey);
    // A drawing the app hasn't made yet comes back as `null` (the server's 204, B102) and is not
    // an error; any error, a 404 included, is one.
    if (!frame.ok) {
      return apiErrorResult(frame.error);
    }
    if (frame.value !== null) {
      return pictureAnswer(
        pictureSentence(element.title, 'scene', picture.description),
        {
          ...scene,
          drawn: true,
          renderKey: frameKey,
          framing: FRAME,
          mimeType: frame.value.mimeType,
        },
        frame.value,
      );
    }
    // No frame: the thumbnail, which has the same face and people, only smaller.
    const thumbKey = await renderKey({ ...input, framing: THUMB });
    const thumb = await ctx.api.render(thumbKey);
    if (!thumb.ok) {
      return apiErrorResult(thumb.error);
    }
    if (thumb.value !== null) {
      return pictureAnswer(
        thumbnailSentence(element.title, picture.description),
        {
          ...scene,
          drawn: true,
          renderKey: thumbKey,
          framing: THUMB,
          mimeType: thumb.value.mimeType,
        },
        thumb.value,
      );
    }
    return pictureAnswer(NOT_DRAWN_MESSAGE, { ...scene, renderKey: frameKey });
  },
};

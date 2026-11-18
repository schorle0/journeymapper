import { describeKit, expressionFor, validateRecipe } from '@journeymapper/scenes/recipe';
import type { CastMember, Expression, Framing, SceneRecipe } from '@journeymapper/scenes/recipe';
import { MAX_PICTURE_DESCRIPTION_LENGTH } from '@journeymapper/model';
import type { Command, Element, Id, JourneySnapshot } from '@journeymapper/model';

// A picture for a step the branch adds (demo/artifact/README.md): Claude writes a scene recipe in
// the picture kit's own vocabulary, the kit's `validateRecipe` checks it against version 1's cast,
// and the page draws it with the kit's render half. Pure: no DOM, no drawing.

/** The page tool Claude checks its recipe with. */
export const CHECK_RECIPE_TOOL_NAME = 'check_recipe';

export const CHECK_RECIPE_TOOL_DESCRIPTION =
  "Checks a scene recipe with the picture kit's own validateRecipe, against the journey's cast. " +
  'Returns "ok", or every problem with where it is in the recipe. You may call it once; fix ' +
  'what it reports, then answer.';

export const CHECK_RECIPE_TOOL_SCHEMA = {
  type: 'object' as const,
  properties: {
    recipe: { type: 'object', description: 'The whole scene recipe, version 1.' },
  },
  required: ['recipe'],
};

/** The picture a step gets, as the model stores it. */
export interface ScenePicture {
  kind: 'scene';
  recipe: SceneRecipe;
  description: string;
}

/** Version 1's cast, in the kit's shape. */
export function castOf(snapshot: JourneySnapshot): CastMember[] {
  return Object.values(snapshot.cast ?? {}).map(({ id, name, role, look }) => ({
    id,
    name,
    role,
    look,
  }));
}

/** Every problem the kit finds, as "path: message"; empty when it can draw the recipe. */
export function recipeProblems(recipe: unknown, cast: readonly CastMember[]): string[] {
  return validateRecipe(recipe, cast).map((issue) =>
    issue.path === '' ? issue.message : `${issue.path}: ${issue.message}`,
  );
}

/** What `check_recipe` hands back to Claude. */
export function recipeReport(problems: readonly string[]): string {
  if (problems.length === 0) {
    return 'ok. The kit can draw this recipe.';
  }
  return (
    `The kit can't draw this recipe: ${problems.length} problem${problems.length === 1 ? '' : 's'}. ` +
    `Fix every one, then answer:\n${problems.map((problem) => `- ${problem}`).join('\n')}`
  );
}

/** The framing the grid gives the step's card: a frame in a person lane, a thumbnail elsewhere. */
export function framingFor(snapshot: JourneySnapshot, element: Element): Framing {
  return snapshot.lanes[element.laneId]?.kind === 'person' ? 'frame' : 'thumb';
}

/** The expression the step's feeling gives its subject, as the app's PictureFrame works it out. */
export function expressionOf(element: Element): Expression | undefined {
  return element.feeling === undefined ? undefined : expressionFor(element.feeling.score);
}

/**
 * Up to `count` scene recipes of version 1 to show Claude as style references: the steps nearest
 * the new one, the same lane first, then by distance in stages.
 */
export function referenceRecipes(
  base: JourneySnapshot,
  element: Element,
  count = 2,
): { title: string; recipe: unknown }[] {
  const stage = new Map(base.journey.stageIds.map((id, index) => [id, index]));
  const at = stage.get(element.stageId) ?? 0;
  return Object.values(base.elements)
    .filter((candidate) => candidate.picture?.kind === 'scene')
    .map((candidate) => ({
      candidate,
      rank:
        (candidate.laneId === element.laneId ? 0 : 100) +
        Math.abs((stage.get(candidate.stageId) ?? 0) - at),
    }))
    .sort((a, b) => a.rank - b.rank || a.candidate.slot - b.candidate.slot)
    .slice(0, count)
    .flatMap(({ candidate }) =>
      candidate.picture?.kind === 'scene'
        ? [{ title: candidate.title, recipe: candidate.picture.recipe }]
        : [],
    );
}

/** The kit's vocabulary for Claude: everything a recipe uses, without the JSON Schema and looks. */
export function kitForClaude(): string {
  const kit = describeKit();
  const vocabulary = {
    kit: kit.kit,
    recipe: kit.recipe,
    settings: kit.settings,
    poses: kit.poses,
    actions: kit.actions,
    props: kit.props,
    relations: kit.relations,
    facing: kit.facing,
    framings: kit.framings,
    lights: kit.lights,
    bubbles: kit.bubbles,
    expressions: kit.expressions,
  };
  return JSON.stringify(vocabulary);
}

/** The prompt for one picture. `withTool` says whether Claude has `check_recipe`. */
export function buildPicturePrompt(input: {
  snapshot: JourneySnapshot;
  base: JourneySnapshot;
  element: Element;
  withTool: boolean;
}): string {
  const { snapshot, base, element, withTool } = input;
  const cast = castOf(base).map(({ id, name, role, look }) => ({
    id,
    name,
    role,
    look: typeof look['about'] === 'string' ? look['about'] : '',
  }));
  const step = {
    title: element.title,
    description: element.description ?? '',
    type: element.type,
    stage: snapshot.stages[element.stageId]?.name,
    lane: snapshot.lanes[element.laneId]?.name,
    laneKind: snapshot.lanes[element.laneId]?.kind,
    ownerRole: element.ownerRole,
    ...(element.feeling === undefined ? {} : { feeling: element.feeling }),
  };
  const references = referenceRecipes(base, element);
  const check = withTool
    ? `BEFORE YOU ANSWER, call the tool ${CHECK_RECIPE_TOOL_NAME} once with your recipe. It runs the kit's own check against the cast and answers "ok" or lists every problem. Fix what it lists, then answer. You get one check.`
    : "The page checks your recipe with the kit's own check when you answer, and draws nothing if it fails, so use only the vocabulary below.";

  return `You draw pictures for journeymapper, a living service blueprint, with its picture kit. The kit draws a small isometric scene from a recipe: one setting, up to three people from the journey's cast, up to six props. A step was just added to the blueprint. Write the scene recipe for its picture.

How to write the recipe:
- Use only what the kit's vocabulary below lists: settings, their spots, poses, actions, props and where each prop can go. Invent nothing.
- People are cast members, named by their id in "who". Put each at a spot of the setting where people can be.
- Night unless the step says otherwise: set "setting": {"kind": …, "light": "night"}.
- Keep it simple and calm, as the reference recipes are: the person who does the step, doing it, with two or three props that say where they are.
- Fill "v": 1, "frame" (a short id such as "send-to-emergency"), "step" (the step's title), "description" (one sentence of what happens) and "subject" (the cast id of the person whose step it is).

THE STEP
${JSON.stringify(step)}

THE CAST (ids to use in "who")
${cast.map((member) => JSON.stringify(member)).join('\n')}

REFERENCE RECIPES from the same blueprint, for the style
${references.map((reference) => JSON.stringify(reference)).join('\n')}

THE KIT'S VOCABULARY
${kitForClaude()}

${check}

ANSWER with only this JSON object and no other text:
{"recipe": { … }, "description": "One sentence of what the picture shows, for screen readers, at most 200 characters."}`;
}

/** Reads Claude's answer; `null` when it isn't `{ recipe, description }` with a recipe object. */
export function readPictureAnswer(
  value: unknown,
): { recipe: Record<string, unknown>; description: string } | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const { recipe, description } = value as Record<string, unknown>;
  if (typeof recipe !== 'object' || recipe === null || Array.isArray(recipe)) {
    return null;
  }
  const own = typeof description === 'string' ? description.trim() : '';
  const fromRecipe = (recipe as Record<string, unknown>)['description'];
  return {
    recipe: recipe as Record<string, unknown>,
    description: own !== '' ? own : typeof fromRecipe === 'string' ? fromRecipe.trim() : '',
  };
}

/**
 * The picture to store for a checked answer, or the problems. The kit must be able to draw the
 * recipe with version 1's cast, and the description is cut to the model's 300 characters.
 */
export function pictureFrom(
  answer: { recipe: Record<string, unknown>; description: string },
  cast: readonly CastMember[],
  title: string,
): { ok: true; picture: ScenePicture } | { ok: false; problems: string[] } {
  const problems = recipeProblems(answer.recipe, cast);
  if (problems.length > 0) {
    return { ok: false, problems };
  }
  const text = answer.description === '' ? `A picture of "${title}".` : answer.description;
  const description =
    Array.from(text).length > MAX_PICTURE_DESCRIPTION_LENGTH
      ? `${Array.from(text)
          .slice(0, MAX_PICTURE_DESCRIPTION_LENGTH - 1)
          .join('')}…`
      : text;
  return {
    ok: true,
    picture: { kind: 'scene', recipe: answer.recipe as unknown as SceneRecipe, description },
  };
}

/**
 * The branch's commands with the picture given to the step it adds: an `updateElement` that sets
 * it, right after the `addElement`, so My step's lines say "Draw a picture for …" (the model's
 * line for an added step doesn't name its picture). Unchanged when no command adds that step.
 */
export function withPicture(
  commands: readonly Command[],
  elementId: Id,
  picture: ScenePicture,
): Command[] {
  const at = commands.findIndex(
    (command) => command.type === 'addElement' && command.element.id === elementId,
  );
  if (at < 0) {
    return [...commands];
  }
  const set = {
    type: 'updateElement',
    elementId,
    patch: { picture },
  } as unknown as Command;
  return [...commands.slice(0, at + 1), set, ...commands.slice(at + 1)];
}

import { officialVersion } from '@journeymapper/model';
import type { Id, JourneySnapshot, SuggestionIssue, WorkspaceState } from '@journeymapper/model';
import { validateRecipe } from '@journeymapper/scenes/recipe';
import type { CastMember } from '@journeymapper/scenes/recipe';
import type { CallToolResult } from '@modelcontextprotocol/server';

import { apiErrorResult, toolError } from '../format.js';
import type { McpContext } from './index.js';

// The picture kit's check on a draft (VISUAL-CONTRACT 6, B93). The model checks a scene recipe's
// shape and that the people it names are in the cast; only the kit knows the vocabulary (settings,
// places, poses, props). So before `suggest_changes`, `record_branch` or `propose_change` files
// anything, every scene recipe in the commands goes through the kit's `validateRecipe`, against
// the cast of the snapshot the commands are written against plus every `addCastMember` in the same
// draft, placeholders included. A recipe the kit can't draw stops the call, and the kit's own
// sentences come back as the error, in the form the server uses for a problem in a command
// (`Command N (type "label"), path: what is wrong`), with nothing filed.
//
// Only the MCP process does this, and only with `@journeymapper/scenes/recipe`, the half of the
// kit that needs no `three` (the bundled server must not contain it).

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Where a scene recipe sits in a draft command: the command's index, the command, and the path. */
interface SceneRecipeAt {
  index: number;
  command: Record<string, unknown>;
  /** The recipe's path inside the command, such as `element.picture.recipe`. */
  path: string;
  recipe: Record<string, unknown>;
}

/** The recipe of a picture that is a scene with a recipe the model's shape check lets through. */
function recipeOf(picture: unknown): Record<string, unknown> | undefined {
  if (!isRecord(picture) || picture.kind !== 'scene' || !isRecord(picture.recipe)) {
    return undefined;
  }
  return picture.recipe;
}

/**
 * Every scene recipe in `commands`: the picture of an `addElement`'s element and of an
 * `updateElement`'s patch. A recipe that isn't even an object is left to the server, whose shape
 * check names it in the model's words.
 */
function sceneRecipesIn(commands: readonly unknown[]): SceneRecipeAt[] {
  const found: SceneRecipeAt[] = [];
  commands.forEach((command, index) => {
    if (!isRecord(command)) {
      return;
    }
    if (command.type === 'addElement' && isRecord(command.element)) {
      const recipe = recipeOf(command.element.picture);
      if (recipe !== undefined) {
        found.push({ index, command, path: 'element.picture.recipe', recipe });
      }
    } else if (command.type === 'updateElement' && isRecord(command.patch)) {
      const recipe = recipeOf(command.patch.picture);
      if (recipe !== undefined) {
        found.push({ index, command, path: 'patch.picture.recipe', recipe });
      }
    }
  });
  return found;
}

/** Whether any command in the draft carries a scene recipe, so the kit has something to check. */
export function hasSceneRecipe(commands: readonly unknown[]): boolean {
  return sceneRecipesIn(commands).length > 0;
}

/**
 * The cast members the draft adds, as the kit reads them: an id (a placeholder such as `$grace`
 * counts), and a name, role and look where the command gives them. A member without an id can't
 * be named by a recipe, so it is left out; one whose look isn't an object is left to the server.
 */
function draftedCast(commands: readonly unknown[]): CastMember[] {
  const members: CastMember[] = [];
  for (const command of commands) {
    if (!isRecord(command) || command.type !== 'addCastMember' || !isRecord(command.member)) {
      continue;
    }
    const { id, name, role, look } = command.member;
    if (typeof id !== 'string') {
      continue;
    }
    members.push({
      id,
      name: typeof name === 'string' ? name : '',
      role: typeof role === 'string' ? role : '',
      look: isRecord(look) ? look : {},
    });
  }
  return members;
}

/** The command as the server names it in a problem: `Command 3 (addElement "Visit at home")`. */
function commandPrefix(index: number, command: Record<string, unknown>): string {
  const type = typeof command.type === 'string' ? command.type : 'command';
  const source = command.type === 'addElement' ? command.element : command.patch;
  const title = isRecord(source) ? source.title : undefined;
  const label = typeof title === 'string' && title.trim() !== '' ? ` "${title}"` : '';
  return `Command ${index + 1} (${type}${label})`;
}

/**
 * Every problem the kit finds with the scene recipes in `commands`, written as the server writes
 * a problem in a command. `cast` is the cast of the snapshot the commands are written against.
 * The draft's own `addCastMember` commands are added to it, so a recipe may name someone the same
 * draft adds, by the placeholder they were given.
 */
export function recipeProblems(
  commands: readonly unknown[],
  cast: readonly CastMember[],
): SuggestionIssue[] {
  const recipes = sceneRecipesIn(commands);
  if (recipes.length === 0) {
    return [];
  }
  const everyone = [...cast, ...draftedCast(commands)];
  return recipes.flatMap(({ index, command, path, recipe }) =>
    validateRecipe(recipe, everyone).map((issue): SuggestionIssue => {
      // A problem with a cast member's look is about the member, not about the recipe's own fields.
      const where = issue.path.startsWith('cast.')
        ? issue.path
        : issue.path === ''
          ? path
          : `${path}.${issue.path}`;
      return {
        index,
        path: where,
        code: 'INVALID_DRAFT',
        message: `${commandPrefix(index, command)}, ${where}: ${issue.message}`,
      };
    }),
  );
}

/** What a tool files: a suggestion, a branch or a proposal. */
export type Filing = 'suggestion' | 'branch' | 'proposal';

/**
 * The first line of a refusal, in the server's words for the same refusal: `The suggestion has 2
 * problems, so nothing was filed. Fix them and send it again.` A branch is recorded, not filed.
 */
export function problemsHeader(filing: Filing, count: number): string {
  const outcome = filing === 'branch' ? 'recorded' : 'filed';
  const problems = count === 1 ? '1 problem' : `${count} problems`;
  return (
    `The ${filing} has ${problems}, so nothing was ${outcome}. ` +
    `${count === 1 ? 'Fix it' : 'Fix them'} and send it again.`
  );
}

/**
 * The cast a tool's commands are written against: `cast` for a snapshot or a new journey, `unknown`
 * when the journey, the branch or the version isn't there (the server will answer that itself, and
 * the kit has nothing to check against), or `error` when the server couldn't be asked.
 */
export type LocatedCast =
  | { kind: 'cast'; cast: readonly CastMember[] }
  | { kind: 'unknown' }
  | { kind: 'error'; result: CallToolResult };

/** The cast a snapshot holds, in the kit's shape; an empty list for a journey with none. */
export function castOf(snapshot: JourneySnapshot | undefined): LocatedCast {
  return snapshot === undefined
    ? { kind: 'unknown' }
    : { kind: 'cast', cast: Object.values(snapshot.cast ?? {}) };
}

/** The cast of a journey's draft, which a suggestion is written against. */
export function draftCast(state: WorkspaceState, journeyId: Id): LocatedCast {
  return castOf(
    Object.hasOwn(state.journeys, journeyId) ? state.journeys[journeyId]?.draft : undefined,
  );
}

/** The cast of a journey's official version, which a proposal is written against. */
export function officialCast(state: WorkspaceState, journeyId: Id): LocatedCast {
  return castOf(officialVersion(state, journeyId)?.snapshot);
}

/** The cast of the version a snapshot-less branch was started from, which a branch is written against. */
export function versionCast(state: WorkspaceState, versionId: Id): LocatedCast {
  return castOf(
    Object.hasOwn(state.versions, versionId) ? state.versions[versionId]?.snapshot : undefined,
  );
}

/** Finds the cast a tool's commands are written against, from the state a call read. */
export type CastLocator = (state: WorkspaceState) => LocatedCast | Promise<LocatedCast>;

/**
 * Checks the scene recipes in `commands` with the kit before anything is filed. Returns the error
 * a tool answers with when a recipe can't be drawn (every problem, nothing filed), the local
 * server's own error when it can't be asked for the cast, and `undefined` when the call may go
 * on: no scene recipe, nothing to check against, or every recipe can be drawn. It asks the server
 * for the state only when a recipe is there to check.
 */
export async function refuseUndrawableScenes(
  ctx: McpContext,
  filing: Filing,
  commands: readonly unknown[],
  locateCast: CastLocator,
): Promise<CallToolResult | undefined> {
  if (!hasSceneRecipe(commands)) {
    return undefined;
  }
  const answer = await ctx.api.state();
  if (!answer.ok) {
    return apiErrorResult(answer.error);
  }
  const located = await locateCast(answer.value.state);
  if (located.kind === 'error') {
    return located.result;
  }
  if (located.kind === 'unknown') {
    return undefined;
  }
  const problems = recipeProblems(commands, located.cast);
  return problems.length === 0
    ? undefined
    : toolError(problemsHeader(filing, problems.length), problems);
}

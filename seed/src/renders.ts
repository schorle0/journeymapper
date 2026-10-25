import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Id } from '@journeymapper/model';
import { expressionFor, KIT_VERSION, renderKey } from '@journeymapper/scenes/recipe';
import type { CastMember, Framing, SceneInput, SceneRecipe } from '@journeymapper/scenes/recipe';

import type { SeedPlan } from './plan.js';

// The drawings that ship with the seed (VISUAL-CONTRACT 8, B96). Drawing a scene takes seconds in
// software rendering, so the demo carries its pictures as files, one `<render key>.png` each in
// `seed/renders`, and the loader puts them into the store's `renders` table (apps/server). A
// render key says everything that changes a drawing, the kit's version included, so a file is
// never mistaken for the drawing of something else. `pnpm seed:renders` makes the files (task
// scripts/seed-renders.mjs); a test fails when the plan needs a key that has no file, or a file
// matches no key.

/**
 * The folder of the drawings: `seed/renders`, whether this runs from `src` or from `dist`. Worked
 * out when asked, not when the package loads: the web app's tests import the seed in a page whose
 * address isn't a file.
 */
export function seedRendersDir(): string {
  return fileURLToPath(new URL('../renders/', import.meta.url));
}

/** A drawing the seed needs: the step it is for, how it is framed, and what draws it. */
export interface SeedRender {
  /** The render key, as the app works it out for this step. */
  key: string;
  framing: Framing;
  /** The title of the step whose picture this is. */
  step: string;
  /** Everything the kit draws from, as the app hands it over. */
  input: SceneInput;
}

/** A drawing on disk, as the loader stores it. */
export interface SeedRenderFile {
  key: string;
  png: Uint8Array;
  /** The kit's version the file's key was made for. */
  kitVersion: string;
}

const FILE_PATTERN = /^([0-9a-f]{64})\.png$/;

/** The name of the file that holds the drawing with this render key. */
export function seedRenderFileName(key: string): string {
  return `${key}.png`;
}

/**
 * The drawings the plan's pictures need, in plan order: a `frame` for every step with a scene,
 * since the panel and the expanded card show one for any step, and a `thumb` for the steps that
 * aren't in a person lane, where the grid shows a thumbnail instead of a frame (VISUAL-CONTRACT
 * 5.2). Each key is worked out as the app works it out: the recipe, the cast members it names,
 * the framing, and the expression the step's feeling gives. Reads the commands that add the cast,
 * the lanes and the steps, which is where the seed puts them.
 */
export async function seedRenders(plan: SeedPlan): Promise<SeedRender[]> {
  const renders: SeedRender[] = [];
  const seen = new Set<string>();
  for (const { commands } of plan.journeys) {
    const cast: CastMember[] = [];
    const laneKinds = new Map<Id, string>();
    for (const command of commands) {
      if (command.type === 'addCastMember') {
        cast.push(command.member);
      } else if (command.type === 'addLane') {
        laneKinds.set(command.lane.id, command.lane.kind);
      }
    }
    for (const command of commands) {
      if (command.type !== 'addElement') {
        continue;
      }
      const { element } = command;
      const { picture } = element;
      if (picture?.kind !== 'scene') {
        continue;
      }
      // The model's recipe is the kit's, checked for its shape only (B93).
      const recipe = picture.recipe as unknown as SceneRecipe;
      const named = new Set(recipe.people.map((person) => person.who));
      const expression =
        element.feeling === undefined ? undefined : expressionFor(element.feeling.score);
      const framings: Framing[] =
        laneKinds.get(element.laneId) === 'person' ? ['frame'] : ['frame', 'thumb'];
      for (const framing of framings) {
        const input: SceneInput = {
          recipe,
          cast: cast.filter((member) => named.has(member.id)),
          framing,
          ...(expression === undefined ? {} : { expression }),
        };
        const key = await renderKey(input);
        if (!seen.has(key)) {
          seen.add(key);
          renders.push({ key, framing, step: element.title, input });
        }
      }
    }
  }
  return renders;
}

/** The render key a file name holds, or undefined when the name isn't `<64 hex characters>.png`. */
export function seedRenderKeyOf(fileName: string): string | undefined {
  return FILE_PATTERN.exec(fileName)?.[1];
}

/**
 * The drawings in `dir`, by key. A folder that isn't there holds none, and the app then draws
 * each picture the first time it is shown. Files that aren't `<render key>.png` are left out.
 */
export function readSeedRenders(dir: string = seedRendersDir()): SeedRenderFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return [];
    }
    throw error;
  }
  return names
    .flatMap((name) => {
      const key = seedRenderKeyOf(name);
      return key === undefined ? [] : [key];
    })
    .toSorted()
    .map((key) => ({
      key,
      png: new Uint8Array(readFileSync(join(dir, seedRenderFileName(key)))),
      kitVersion: KIT_VERSION,
    }));
}

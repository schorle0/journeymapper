import { TextEncoder } from 'node:util';

import { describe, expect, it } from 'vitest';

import { NIGHT_CAST, NIGHT_SCENES } from '../../../packages/scenes/src/fixtures/night.ts';
import data from '../data/night-helpline.json';
import { checkBranch } from '../src/branch.ts';
import {
  buildPicturePrompt,
  castOf,
  framingFor,
  pictureFrom,
  readPictureAnswer,
  recipeProblems,
  recipeReport,
  withPicture,
} from '../src/picture.ts';
import { nightDeskRecipe, storyBranch } from './story-branch.mjs';

// The picture for a step a branch adds (demo/artifact/README.md): the kit's own recipe check,
// the prompt, and the picture going into the branch as a command the model checks again.

const BASE = data.snapshot;
const CAST = castOf(BASE);

function ids() {
  let count = 0;
  return () => `01ARZ3NDEKTSV4RRFFQ69G5F${String(count++).padStart(2, '0')}`;
}

const check = (commands) => checkBranch(BASE, commands, { newId: ids(), now: data.exportedAt });

const titled = (snapshot, title) =>
  Object.values(snapshot.elements).find((element) => element.title === title);

describe('the recipe check', () => {
  it("passes every night scene from the kit's fixtures", () => {
    for (const [name, { recipe }] of Object.entries(NIGHT_SCENES)) {
      expect(recipeProblems(recipe, NIGHT_CAST), name).toEqual([]);
    }
    expect(recipeReport([])).toBe('ok. The kit can draw this recipe.');
  });

  it('fails a prop the kit does not have, and names where it is', () => {
    const recipe = { ...NIGHT_SCENES.assess.recipe, props: [{ kind: 'teapot', on: 'desk.top' }] };
    const problems = recipeProblems(recipe, NIGHT_CAST);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0]).toMatch(/^props\[0\]\.kind: /);
    expect(problems[0]).toContain('teapot');
    expect(recipeReport(problems)).toMatch(/^The kit can't draw this recipe: 1 problem\./);
  });

  it('fails a spot the setting does not have', () => {
    const recipe = {
      ...NIGHT_SCENES.assess.recipe,
      people: [{ who: 'lene', at: 'sofa', action: 'phone', device: 'headset' }],
    };
    const problems = recipeProblems(recipe, NIGHT_CAST);
    expect(problems[0]).toMatch(/^people\[0\]\.at: /);
    expect(problems[0]).toContain('sofa');
  });

  it("checks people against version 1's cast", () => {
    expect(recipeProblems(nightDeskRecipe(BASE), CAST)).toEqual([]);
    expect(recipeProblems(NIGHT_SCENES.assess.recipe, CAST)[0]).toMatch(/^people\[0\]\.who: /);
  });
});

describe('a picture in the branch', () => {
  const branch = check(storyBranch(BASE));
  const created = branch.ids['$send-to-emergency'];

  it('goes in as a command right after the step, and My step says so', () => {
    const picture = {
      kind: 'scene',
      recipe: nightDeskRecipe(BASE),
      description: 'Lene at her desk at night, on the phone with a headset.',
    };
    const commands = withPicture(branch.commands, created, picture);
    expect(commands).toHaveLength(branch.commands.length + 1);
    expect(commands[1]).toEqual({ type: 'updateElement', elementId: created, patch: { picture } });
    const again = check(commands);
    expect(again.ok).toBe(true);
    // The real ids carry through, so the overlay marks the same step.
    expect(again.overlay.marks.added.has(created)).toBe(true);
    expect(again.after.elements[created].picture).toEqual(picture);
    expect(again.lines[1]).toBe(
      "Draw a picture for 'Send babies under three months straight to the children's e…': Lene at her desk at night, on the phone with a headset.",
    );
  });

  it('refuses an image and a scene the kit cannot draw', () => {
    const [add, ...rest] = storyBranch(BASE);
    const image = check([
      {
        ...add,
        element: { ...add.element, picture: { kind: 'image', imageId: 'x', description: 'x' } },
      },
      ...rest,
    ]);
    expect(image.ok).toBe(false);
    expect(image.problems[0]).toMatch(
      /^Command 1 \(addElement\), element\.picture: this demo draws scene pictures only/,
    );
    const recipe = { ...nightDeskRecipe(BASE), props: [{ kind: 'teapot', on: 'desk.top' }] };
    const scene = check([
      { ...add, element: { ...add.element, picture: { kind: 'scene', recipe, description: 'x' } } },
      ...rest,
    ]);
    expect(scene.ok).toBe(false);
    expect(scene.problems[0]).toMatch(
      /^Command 1 \(addElement\), element\.picture\.recipe: props\[0\]\.kind: /,
    );
  });
});

describe('the picture prompt', () => {
  const branch = check(storyBranch(BASE));
  const step = branch.after.elements[branch.ids['$send-to-emergency']];

  it("gives the step, the cast with ids, two neighbours' recipes, the kit and the hint", () => {
    const prompt = buildPicturePrompt({
      snapshot: branch.after,
      base: BASE,
      element: step,
      withTool: true,
    });
    expect(prompt).toContain(step.title);
    for (const member of CAST) {
      expect(prompt).toContain(member.id);
    }
    expect(prompt).toContain('"title":"Assess the baby by phone"');
    expect(prompt).toContain('"title":"Examine the baby"');
    expect(prompt).toContain('Night unless the step says otherwise');
    expect(prompt).toContain('"desk.chair"');
    expect(prompt).toContain('check_recipe');
    expect(new TextEncoder().encode(prompt).length).toBeLessThan(64 * 1024);
  });

  it('frames a person-lane step and gives other lanes a thumbnail', () => {
    expect(framingFor(branch.after, step)).toBe('thumb');
    expect(framingFor(BASE, titled(BASE, 'Notice the baby is hot and crying'))).toBe('frame');
  });

  it('reads the answer, and keeps a description within 300 characters', () => {
    expect(readPictureAnswer({ description: 'no recipe' })).toBeNull();
    const answer = readPictureAnswer({
      recipe: nightDeskRecipe(BASE),
      description: 'x'.repeat(400),
    });
    const picture = pictureFrom(answer, CAST, step.title);
    expect(picture.ok).toBe(true);
    expect(Array.from(picture.picture.description)).toHaveLength(300);
    const fallback = pictureFrom(
      readPictureAnswer({ recipe: { ...nightDeskRecipe(BASE), description: undefined } }),
      CAST,
      'A step',
    );
    expect(fallback.picture.description).toBe('A picture of "A step".');
    const bad = pictureFrom({ recipe: { v: 2 }, description: 'x' }, CAST, 'A step');
    expect(bad.ok).toBe(false);
  });
});

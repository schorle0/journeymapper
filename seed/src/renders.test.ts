import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { applyAll, emptySnapshot, LOCAL_USER } from '@journeymapper/model';
import type { Element, JourneySnapshot } from '@journeymapper/model';
import { expressionFor, KIT_VERSION, OUTPUTS, renderKey } from '@journeymapper/scenes/recipe';
import type {
  CastMember,
  FeelingScore,
  Framing,
  SceneInput,
  SceneRecipe,
} from '@journeymapper/scenes/recipe';
import { afterEach, describe, expect, it } from 'vitest';

import { buildFrailtySeed } from './frailty.js';
import { createSeedContext } from './plan.js';
import {
  readSeedRenders,
  seedRendersDir,
  seedRenderFileName,
  seedRenderKeyOf,
  seedRenders,
} from './renders.js';

// The drawings that ship with the seed (VISUAL-CONTRACT 8, B96): the keys the seed's pictures need,
// worked out here a second way, as the app works them out from the journey it shows; one file for
// each key in `seed/renders`, and no file for anything else. A test that fails when the kit's
// version moves on, or a recipe, a look or a feeling changes, without `pnpm seed:renders`.

const NOW = '2026-10-17T12:00:00.000Z';
const FIVE_MEGABYTES = 5 * 1024 * 1024;

const plan = buildFrailtySeed(createSeedContext(NOW));
const found = plan.journeys.find((journey) => journey.key === 'frailty');
if (found === undefined) {
  throw new Error('Expected the plan to hold the frailty journey.');
}
const frailty = found;

const PERSON_STEPS = [
  'Keep up daily routines',
  'Ask for help',
  'Tell the team what matters',
  'Say when things get harder',
  'Settle back at home',
];
const FRONTSTAGE_STEPS = [
  'Make a friendly check-in call',
  'Visit at home each week',
  'Review the plan together',
];

function version1(): JourneySnapshot {
  const start = emptySnapshot({
    id: frailty.journey.id,
    serviceId: frailty.journey.serviceId,
    name: frailty.journey.name,
    stageIds: [],
    laneIds: [],
    gapThreshold: 3,
  });
  const result = applyAll(start, frailty.commands, LOCAL_USER);
  if (!result.ok) {
    throw new Error(`Command ${result.index} failed: ${result.error.message}`);
  }
  return result.snapshot;
}

/**
 * The key the app gives a step's picture in one framing, from the journey as the model builds it:
 * the recipe, the cast members it names, the framing, and the expression the step's feeling gives
 * (apps/web/src/pictures/PictureFrame.tsx).
 */
async function appKey(
  snapshot: JourneySnapshot,
  element: Element,
  framing: Framing,
  feeling = element.feeling?.score,
): Promise<string> {
  if (element.picture?.kind !== 'scene') {
    throw new Error(`"${element.title}" has no scene.`);
  }
  const recipe = element.picture.recipe as unknown as SceneRecipe;
  const named = new Set(recipe.people.map((person) => person.who));
  const cast: CastMember[] = Object.values(snapshot.cast ?? {}).filter((member) =>
    named.has(member.id),
  );
  const input: SceneInput = {
    recipe,
    cast,
    framing,
    ...(feeling === undefined ? {} : { expression: expressionFor(feeling) }),
  };
  return renderKey(input);
}

const needed = await seedRenders(plan);

const filesOnDisk = (): string[] =>
  existsSync(seedRendersDir()) ? readdirSync(seedRendersDir()) : [];

describe('the drawings the seed needs', () => {
  it('are a frame for each of the eight pictures and a thumbnail for the three outside the Person lane', () => {
    const stepsOf = (framing: Framing): string[] =>
      needed
        .filter((render) => render.framing === framing)
        .map((render) => render.step)
        .toSorted();
    expect(stepsOf('frame')).toStrictEqual([...PERSON_STEPS, ...FRONTSTAGE_STEPS].toSorted());
    expect(stepsOf('thumb')).toStrictEqual([...FRONTSTAGE_STEPS].toSorted());
    expect(needed).toHaveLength(11);
  });

  it('have render keys of 64 lower-case hex characters, none twice', () => {
    for (const render of needed) {
      expect(render.key).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(new Set(needed.map((render) => render.key)).size).toBe(needed.length);
  });

  it('are keyed as the app keys the journey it shows', async () => {
    const snapshot = version1();
    for (const render of needed) {
      const element = Object.values(snapshot.elements).find((step) => step.title === render.step);
      expect(element, render.step).toBeDefined();
      expect(
        await appKey(snapshot, element as Element, render.framing),
        `${render.step} (${render.framing})`,
      ).toBe(render.key);
    }
  });

  it('do not depend on the time the plan is built at', async () => {
    const later = await seedRenders(
      buildFrailtySeed(createSeedContext('2027-03-01T08:30:00.000Z')),
    );
    expect(later.map((render) => render.key)).toStrictEqual(needed.map((render) => render.key));
  });

  it('hand the kit the cast it names and the expression the feeling gives', () => {
    for (const render of needed) {
      const named = new Set(render.input.recipe.people.map((person) => person.who));
      expect(render.input.cast.map((member) => member.id).toSorted()).toStrictEqual(
        [...named].toSorted(),
      );
      const step = Object.values(version1().elements).find(
        (element) => element.title === render.step,
      );
      expect(render.input.expression, render.step).toBe(
        step?.feeling === undefined ? undefined : expressionFor(step.feeling.score),
      );
    }
  });

  it('follow the feeling: another score on a person step is another drawing', async () => {
    const snapshot = version1();
    const scores: FeelingScore[] = [-2, -1, 0, 1, 2];
    for (const title of PERSON_STEPS) {
      const element = Object.values(snapshot.elements).find((step) => step.title === title);
      const current = element?.feeling?.score;
      expect(current, title).toBeDefined();
      const keys = new Set<string>();
      for (const score of scores) {
        keys.add(await appKey(snapshot, element as Element, 'frame', score));
      }
      // Five scores, five expressions, five drawings; the seed's own is one of them.
      expect(keys.size, title).toBe(5);
      expect(
        keys.has(
          needed.find((render) => render.step === title && render.framing === 'frame')?.key ?? '',
        ),
        title,
      ).toBe(true);
    }
  });

  it('do not follow a feeling on a frontstage step, whose recipe sets its own expression', async () => {
    const snapshot = version1();
    for (const title of FRONTSTAGE_STEPS) {
      const element = Object.values(snapshot.elements).find((step) => step.title === title);
      const plain = await appKey(snapshot, element as Element, 'frame', undefined);
      const felt = await appKey(snapshot, element as Element, 'frame', -2);
      expect(felt, title).toBe(plain);
    }
  });
});

describe('seed/renders', () => {
  it('holds a file for every drawing the seed needs (run pnpm seed:renders when one is missing)', () => {
    const present = new Set(filesOnDisk());
    const missing = needed
      .filter((render) => !present.has(seedRenderFileName(render.key)))
      .map((render) => `"${render.step}" (${render.framing})`);
    expect(missing, 'drawings with no file; run pnpm seed:renders').toStrictEqual([]);
  });

  it('holds nothing else: every file is the drawing of a key the seed needs', () => {
    const keys = new Set(needed.map((render) => render.key));
    const strays = filesOnDisk().filter((name) => {
      const key = seedRenderKeyOf(name);
      return key === undefined || !keys.has(key);
    });
    expect(strays, 'files that match no key; run pnpm seed:renders').toStrictEqual([]);
  });

  it('holds PNGs of the size of their framing', () => {
    const bySize = new Map(needed.map((render) => [render.key, render.framing]));
    for (const name of filesOnDisk()) {
      const key = seedRenderKeyOf(name);
      const framing = key === undefined ? undefined : bySize.get(key);
      if (framing === undefined) {
        continue;
      }
      const bytes = readFileSync(join(seedRendersDir(), name));
      expect(Array.from(bytes.subarray(0, 8)), name).toStrictEqual([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ]);
      // The IHDR chunk comes first: width and height are big-endian at bytes 16 and 20.
      expect(bytes.subarray(12, 16).toString('latin1'), name).toBe('IHDR');
      expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], name).toStrictEqual([
        OUTPUTS[framing].width,
        OUTPUTS[framing].height,
      ]);
    }
  });

  it('stays under 5 MB in all, which is what the demo is willing to carry', () => {
    const total = filesOnDisk().reduce(
      (sum, name) => sum + statSync(join(seedRendersDir(), name)).size,
      0,
    );
    expect(total).toBeLessThan(FIVE_MEGABYTES);
  });
});

describe('readSeedRenders', () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  const folder = (): string => {
    const made = mkdtempSync(join(tmpdir(), 'seed-renders-read-'));
    folders.push(made);
    return made;
  };

  it('reads the shipped drawings, in key order, each with the kit’s version', () => {
    const read = readSeedRenders();
    expect(read.map((render) => render.key)).toStrictEqual(
      needed.map((render) => render.key).toSorted(),
    );
    for (const render of read) {
      expect(render.kitVersion).toBe(KIT_VERSION);
      expect(render.png.length).toBeGreaterThan(8);
      expect(
        Buffer.from(render.png).equals(
          readFileSync(join(seedRendersDir(), seedRenderFileName(render.key))),
        ),
      ).toBe(true);
    }
  });

  it('reads only the files named <render key>.png', () => {
    const dir = folder();
    const key = 'ab'.repeat(32);
    writeFileSync(join(dir, `${key}.png`), Buffer.from([1, 2, 3]));
    writeFileSync(join(dir, 'README.md'), 'notes');
    writeFileSync(join(dir, `${'AB'.repeat(32)}.png`), Buffer.from([4]));
    writeFileSync(join(dir, `${key}.png.tmp`), Buffer.from([5]));
    mkdirSync(join(dir, 'nested'));
    expect(readSeedRenders(dir).map((render) => render.key)).toStrictEqual([key]);
  });

  it('reads none from a folder that is not there, so the app draws on first open', () => {
    expect(readSeedRenders(join(folder(), 'missing'))).toStrictEqual([]);
  });
});

describe('seedRenderKeyOf and seedRenderFileName', () => {
  it('go back and forth for a render key', () => {
    const key = '0123456789abcdef'.repeat(4);
    expect(seedRenderFileName(key)).toBe(`${key}.png`);
    expect(seedRenderKeyOf(seedRenderFileName(key))).toBe(key);
  });

  it('refuse a name that is not a lower-case 64 character key and .png', () => {
    expect(seedRenderKeyOf('abc.png')).toBeUndefined();
    expect(seedRenderKeyOf(`${'A'.repeat(64)}.png`)).toBeUndefined();
    expect(seedRenderKeyOf(`${'a'.repeat(64)}.jpg`)).toBeUndefined();
    expect(seedRenderKeyOf(`${'a'.repeat(65)}.png`)).toBeUndefined();
  });
});

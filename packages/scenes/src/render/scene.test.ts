import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { NIGHT_CAST, NIGHT_SCENES } from '../fixtures/night.js';
import {
  DEMO_CAST,
  DEMO_RECIPES,
  EDITH_CAST,
  EDITH_MOMENTS,
  EDITH_RECIPES,
} from '../fixtures/reference.js';
import { RecipeError } from '../recipe/errors.js';
import { expressionFor } from '../recipe/expression.js';
import { sha256Hex } from '../recipe/key.js';
import type { CastMember, SceneRecipe } from '../recipe/types.js';
import { COT } from './furniture.js';
import { LIGHT_RIGS, buildScene, cameraFraming } from './scene.js';
import type { BuildFraming, BuiltScene } from './scene.js';

// What the reference kit (1.2.0, the picture tests' own code) builds for each reference recipe, in
// Node, at 832 × 480 and in the 192 × 192 thumbnail framing: the mesh and triangle counts, a
// fingerprint of every mesh (vertex count, world matrix, colour, roughness, glow), the camera's
// frame and the tallest person's share of it. The port must build the same scenes. Each is what the
// scene gives built first: the reference tool built them one after another, and shared geometry
// then carried a few tenths of a millimetre from one scene into the next (M8-12b), which moved
// edith/gp's frame camera in the fifth decimal; its entry is the value built first.
const REFERENCE: Record<
  string,
  { meshes: number; tris: number; hash: string; camera: number[]; tallest: number }
> = {
  'demo/routines': {
    meshes: 148,
    tris: 120042,
    hash: 'd8f195e72b20a013',
    camera: [-1.13018, 2.5064, 1.23416, -0.86387],
    tallest: 0.64,
  },
  'demo/routines#thumb': {
    meshes: 148,
    tris: 120042,
    hash: 'd8f195e72b20a013',
    camera: [-0.03428, 1.14062, 0.90183, -0.27306],
    tallest: 0.8,
  },
  'demo/ask-for-help': {
    meshes: 146,
    tris: 129930,
    hash: 'c907c5cd2b2e3fe8',
    camera: [-2.23246, 1.0799, 0.98449, -0.92649],
    tallest: 0.64,
  },
  'demo/ask-for-help#thumb': {
    meshes: 146,
    tris: 129930,
    hash: 'c907c5cd2b2e3fe8',
    camera: [-1.16078, -0.09063, 0.68179, -0.38836],
    tallest: 0.8,
  },
  'demo/what-matters': {
    meshes: 183,
    tris: 163890,
    hash: '95b84a77f0b8994f',
    camera: [-1.86562, 1.89455, 0.94067, -1.22866],
    tallest: 0.64,
  },
  'demo/what-matters#thumb': {
    meshes: 183,
    tris: 163890,
    hash: '95b84a77f0b8994f',
    camera: [-1.06631, 1.12865, 1.20567, -0.9893],
    tallest: 0.4428,
  },
  'demo/harder': {
    meshes: 171,
    tris: 142126,
    hash: '5581bd14eab834cd',
    camera: [-2.03652, 1.55845, 0.88733, -1.18669],
    tallest: 0.64,
  },
  'demo/harder#thumb': {
    meshes: 171,
    tris: 142126,
    hash: '5581bd14eab834cd',
    camera: [-1.54657, -0.34211, 0.7593, -0.44517],
    tallest: 0.7714,
  },
  'demo/settle-home': {
    meshes: 168,
    tris: 145662,
    hash: '6e7616969775a7e0',
    camera: [-1.90343, 2.14287, 1.11446, -1.21995],
    tallest: 0.64,
  },
  'demo/settle-home#thumb': {
    meshes: 168,
    tris: 145662,
    hash: '6e7616969775a7e0',
    camera: [-0.95313, 0.96904, 1.04279, -0.87939],
    tallest: 0.5441,
  },
  'demo/checkin': {
    meshes: 78,
    tris: 75806,
    hash: '636df40a6bdf491b',
    camera: [-1.90269, 1.90269, 1.27966, -0.91575],
    tallest: 0.64,
  },
  'demo/checkin#thumb': {
    meshes: 78,
    tris: 75806,
    hash: '636df40a6bdf491b',
    camera: [-0.62703, 0.62703, 0.94446, -0.30959],
    tallest: 0.7843,
  },
  'demo/visit': {
    meshes: 104,
    tris: 99942,
    hash: '1ea5079e0bb13b01',
    camera: [-2.03554, 2.02945, 1.29043, -1.05476],
    tallest: 0.64,
  },
  'demo/visit#thumb': {
    meshes: 104,
    tris: 99942,
    hash: '1ea5079e0bb13b01',
    camera: [-0.6597, 0.65361, 0.91896, -0.39435],
    tallest: 0.8,
  },
  'demo/plan': {
    meshes: 183,
    tris: 162862,
    hash: '41e029c8fa3dba20',
    camera: [-1.72555, 1.84714, 1.01826, -1.04291],
    tallest: 0.64,
  },
  'demo/plan#thumb': {
    meshes: 183,
    tris: 162862,
    hash: '41e029c8fa3dba20',
    camera: [-1.07411, 0.48077, 0.89609, -0.65879],
    tallest: 0.5939,
  },
  'edith/dizzy': {
    meshes: 90,
    tris: 79006,
    hash: '4efefcbeb7af7ddb',
    camera: [-2.02015, 1.59589, 0.69586, -1.39032],
    tallest: 0.5922,
  },
  'edith/dizzy#thumb': {
    meshes: 90,
    tris: 79006,
    hash: '4efefcbeb7af7ddb',
    camera: [-0.90904, 0.17198, 0.62702, -0.454],
    tallest: 0.8,
  },
  'edith/gp': {
    meshes: 140,
    tris: 111706,
    hash: '7433510e3a175a61',
    camera: [-1.60295, 1.74907, 0.94229, -0.99156],
    tallest: 0.64,
  },
  'edith/gp#thumb': {
    meshes: 140,
    tris: 111706,
    hash: '7433510e3a175a61',
    camera: [-1.2137, -0.13074, 0.63597, -0.44699],
    tallest: 0.8,
  },
  'edith/son': {
    meshes: 92,
    tris: 79122,
    hash: 'd501c0e6e0e0cd42',
    camera: [-1.83456, 1.90171, 1.23821, -0.91733],
    tallest: 0.64,
  },
  'edith/son#thumb': {
    meshes: 92,
    tris: 79122,
    hash: 'd501c0e6e0e0cd42',
    camera: [-0.61679, 0.60303, 0.90326, -0.31656],
    tallest: 0.7917,
  },
  'edith/nurse': {
    meshes: 155,
    tris: 133834,
    hash: '8509d0477b615871',
    camera: [-2.13296, 1.55793, 0.86752, -1.26184],
    tallest: 0.64,
  },
  'edith/nurse#thumb': {
    meshes: 155,
    tris: 133834,
    hash: '8509d0477b615871',
    camera: [-1.64787, -0.29887, 0.78537, -0.56363],
    tallest: 0.7072,
  },
  'edith/fall': {
    meshes: 90,
    tris: 78638,
    hash: '2a8111c6ae9f6628',
    camera: [-1.3286, 1.73337, 0.73207, -1.03445],
    tallest: 0.64,
  },
  'edith/fall#thumb': {
    meshes: 90,
    tris: 78638,
    hash: '2a8111c6ae9f6628',
    camera: [-0.58247, 0.40678, 0.53544, -0.45381],
    tallest: 0.8,
  },
  'edith/ward': {
    meshes: 158,
    tris: 130182,
    hash: '3da6769992992b3d',
    camera: [-1.62057, 2.43977, 1.50471, -0.8378],
    tallest: 0.64,
  },
  'edith/ward#thumb': {
    meshes: 158,
    tris: 130182,
    hash: '3da6769992992b3d',
    camera: [-0.34548, 1.16468, 1.23482, -0.27534],
    tallest: 0.6949,
  },
  'edith/wait': {
    meshes: 121,
    tris: 97262,
    hash: '99a683290070fd86',
    camera: [-1.13014, 2.26703, 1.0559, -0.90401],
    tallest: 0.64,
  },
  'edith/wait#thumb': {
    meshes: 121,
    tris: 97262,
    hash: '99a683290070fd86',
    camera: [-0.20723, 0.89032, 0.80567, -0.29187],
    tallest: 0.8,
  },
  'edith/home': {
    meshes: 142,
    tris: 124566,
    hash: 'c27ad7d2f629cc37',
    camera: [-1.72493, 1.65443, 1.08015, -0.86948],
    tallest: 0.64,
  },
  'edith/home#thumb': {
    meshes: 142,
    tris: 124566,
    hash: 'c27ad7d2f629cc37',
    camera: [-1.19722, -0.10543, 0.64704, -0.44475],
    tallest: 0.8,
  },
  'edith/plan': {
    meshes: 168,
    tris: 151018,
    hash: '43d79760b716b053',
    camera: [-1.85334, 1.88005, 0.85621, -1.29767],
    tallest: 0.64,
  },
  'edith/plan#thumb': {
    meshes: 168,
    tris: 151018,
    hash: '43d79760b716b053',
    camera: [-1.0605, 1.12618, 1.12384, -1.06284],
    tallest: 0.4413,
  },
};

type Built = ReturnType<typeof buildScene>;

/** The reference tool's fingerprint of a built scene. */
async function fingerprint(b: Built) {
  b.scene.updateMatrixWorld(true);
  const lines: string[] = [];
  let meshes = 0;
  let tris = 0;
  b.scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    meshes++;
    const geometry = o.geometry as THREE.BufferGeometry;
    const count = geometry.attributes['position']?.count ?? 0;
    tris += (geometry.index ? geometry.index.count : count) / 3;
    const m = o.material as THREE.MeshPhysicalMaterial;
    const c = [m.color.r, m.color.g, m.color.b].map((v) => v.toFixed(5)).join(',');
    const roughness = (m as Partial<THREE.MeshPhysicalMaterial>).roughness ?? '-';
    const glow = (m as Partial<THREE.MeshPhysicalMaterial>).emissiveIntensity ?? '-';
    lines.push(
      `${count}|${o.matrixWorld.elements.map((e) => e.toFixed(5)).join(',')}|${c}|${roughness}|${glow}`,
    );
  });
  return {
    meshes,
    tris,
    hash: (await sha256Hex(lines.join('\n'))).slice(0, 16),
    camera: [b.camera.left, b.camera.right, b.camera.top, b.camera.bottom].map(
      (v) => +v.toFixed(5),
    ),
    tallest: +b.stats.tallestShare.toFixed(4),
  };
}

/**
 * Every mesh's geometry to the bit (each attribute's words and the index), in scene order. The
 * reference fingerprint counts vertices but doesn't look at where they are, so a sphere a tenth of
 * a millimetre larger passes it; this doesn't.
 */
function geometryPrint(b: Built): string {
  let h = 2166136261;
  const mix = (word: number) => {
    h = Math.imul(h ^ word, 16777619);
  };
  b.scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const geometry = o.geometry as THREE.BufferGeometry;
    for (const name of Object.keys(geometry.attributes).sort()) {
      const array = geometry.attributes[name]?.array;
      if (!(array instanceof Float32Array)) throw new Error(`${name} isn't Float32.`);
      for (const word of new Uint32Array(array.buffer, array.byteOffset, array.length)) mix(word);
    }
    for (const index of geometry.index?.array ?? []) mix(index);
  });
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Each mesh's material by its rank among the scene's material ids, in scene order. */
function materialOrder(b: Built): number[] {
  const ids: number[] = [];
  b.scene.traverse((o) => {
    if (o instanceof THREE.Mesh) ids.push((o.material as unknown as { id: number }).id);
  });
  const sorted = [...new Set(ids)].sort((x, y) => x - y);
  return ids.map((id) => sorted.indexOf(id));
}

/**
 * The reference fingerprint, the geometry to the bit, and the material order: three draws opaque
 * meshes sorted by material id, so where two surfaces meet, the order can change a pixel.
 */
const scenePrint = async (b: Built) => ({
  ...(await fingerprint(b)),
  geometry: geometryPrint(b),
  materials: materialOrder(b),
});

const ALL_CAST: CastMember[] = [...DEMO_CAST, ...EDITH_CAST.filter((m) => m.id !== 'nurse')];
const build = (
  recipe: SceneRecipe,
  framing: BuildFraming = 'close',
  cast: readonly CastMember[] = ALL_CAST,
): BuiltScene =>
  framing === 'thumb'
    ? buildScene(recipe, cast, { width: 192, height: 192, framing })
    : buildScene(recipe, cast, { width: 832, height: 480, framing });

const CASES = [
  ...Object.entries(DEMO_RECIPES).map(([k, r]) => [`demo/${k}`, r] as const),
  ...Object.entries(EDITH_RECIPES).map(([k, r]) => [`edith/${k}`, r] as const),
];

describe('buildScene: the reference scenes, built in Node', () => {
  it.each(CASES)(
    '%s builds as the reference kit builds it, in both framings',
    async (name, recipe) => {
      const frame = build(recipe);
      expect(await fingerprint(frame)).toEqual(REFERENCE[name]);
      frame.dispose();
      const thumb = build(recipe, 'thumb');
      expect(await fingerprint(thumb)).toEqual(REFERENCE[`${name}#thumb`]);
      thumb.dispose();
    },
  );

  it.each(CASES)('%s has its people, props and framing', (_name, recipe) => {
    const b = build(recipe);
    expect(b.stats.framing).toBe('close');
    expect(b.stats.people.map((p) => p.who)).toEqual(recipe.people.map((p) => p.who));
    expect(b.stats.props).toEqual((recipe.props ?? []).map((p) => p.kind));
    expect(b.stats.held).toEqual(recipe.people.flatMap((p) => p.holds ?? []));
    expect(b.stats.light).toBe(recipe.setting.light);
    // every person is a named group in the scene, every prop and held thing an object
    for (const p of recipe.people)
      expect(b.scene.getObjectByName(p.who)).toBeInstanceOf(THREE.Group);
    const names: string[] = [];
    b.scene.traverse((o) => names.push(o.name));
    expect(names.filter((n) => n.startsWith('prop:'))).toEqual(
      (recipe.props ?? []).map((p) => `prop:${p.kind}`),
    );
    expect(names.filter((n) => n.startsWith('held:'))).toEqual(
      b.stats.held.map((k) => `held:${k}`),
    );
    expect(names).toContain(`setting:${recipe.setting.kind}`);
    // close framing: the tallest person about 64% of the frame (Edith sitting dizzy is the one exception)
    expect(b.stats.tallestShare).toBeGreaterThan(0.55);
    expect(b.stats.tallestShare).toBeLessThanOrEqual(0.6401);
    // no broken geometry
    b.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const position = (o.geometry as THREE.BufferGeometry).attributes['position'];
      expect(Array.from(position?.array ?? []).some(Number.isNaN)).toBe(false);
      expect(o.castShadow || o.material instanceof THREE.ShadowMaterial).toBe(true);
    });
    b.dispose();
  });

  it('picks the camera framing for each output', () => {
    expect(cameraFraming('thumb', undefined)).toBe('thumb');
    expect(cameraFraming('thumb', 'diorama')).toBe('thumb');
    expect(cameraFraming('frame', undefined)).toBe('close');
    expect(cameraFraming('frame', 'close')).toBe('close');
    expect(cameraFraming('frame', 'diorama')).toBe('diorama');
  });

  it('frames the thumbnail square and tight, and the diorama on the whole room', () => {
    const thumb = build(DEMO_RECIPES['visit'] as SceneRecipe, 'thumb');
    expect(thumb.camera.right - thumb.camera.left).toBeCloseTo(
      thumb.camera.top - thumb.camera.bottom,
      6,
    );
    expect(thumb.stats.tallestShare).toBeCloseTo(0.8, 3);
    const diorama = build(DEMO_RECIPES['visit'] as SceneRecipe, 'diorama');
    expect(diorama.stats.tallestShare).toBeLessThan(0.4);
    expect(diorama.stats.framing).toBe('diorama');
  });

  it('builds the same scene however often, and whatever was built before', async () => {
    const plan = DEMO_RECIPES['plan'] as SceneRecipe;
    const ward = EDITH_RECIPES['ward'] as SceneRecipe;
    const first = build(plan);
    const a = { print: await scenePrint(first), order: materialOrder(first) };
    first.dispose();
    build(ward).dispose();
    const again = build(plan);
    expect(await scenePrint(again)).toEqual(a.print);
    // the draw order three sorts by follows material ids; it is the same after another scene
    expect(materialOrder(again)).toEqual(a.order);
    again.dispose();
  });

  // The demo's scenes that drew a few pixels differently after another one (M8-12b): the same
  // geometry, to the bit, whichever was built first, as in a page that builds nothing else. A
  // module of its own (vi.resetModules) stands in for a fresh page.
  it.each([
    ['settle-home', 'visit'],
    ['routines', 'ask-for-help'],
    ['ask-for-help', 'plan'],
  ] as const)('builds %s and %s one after the other as each is built first', async (a, b) => {
    const freshBuild = async () => {
      vi.resetModules();
      const fresh = await import('./scene.js');
      return (key: string) =>
        fresh.buildScene(DEMO_RECIPES[key] as SceneRecipe, DEMO_CAST, {
          width: 832,
          height: 480,
          framing: 'close',
        });
    };
    const firstPrint = async (key: string) => {
      const built = (await freshBuild())(key);
      const print = await scenePrint(built);
      built.dispose();
      return print;
    };
    const expected: Record<string, Awaited<ReturnType<typeof scenePrint>>> = {
      [a]: await firstPrint(a),
      [b]: await firstPrint(b),
    };
    for (const order of [
      [a, b, a],
      [b, a, b],
    ]) {
      const inOnePage = await freshBuild();
      for (const [i, key] of order.entries()) {
        const built = inOnePage(key);
        expect(await scenePrint(built), `${key}, drawing ${i + 1} of ${order.join(', ')}`).toEqual(
          expected[key],
        );
        built.dispose();
      }
    }
  });
});

describe('buildScene: feeling and expression', () => {
  const withoutExpressions = (recipe: SceneRecipe): SceneRecipe => ({
    ...recipe,
    people: recipe.people.map((p) => ({ ...p, expression: undefined })),
  });

  it.each(EDITH_MOMENTS)(
    "gives Edith's moment $key the face of its feeling ($feeling)",
    ({ key, feeling }) => {
      const recipe = withoutExpressions(EDITH_RECIPES[key] as SceneRecipe);
      const expression = expressionFor(feeling);
      const b = buildScene({ ...recipe, subject: 'edith' }, EDITH_CAST, {
        width: 832,
        height: 480,
        framing: 'close',
        expression,
      });
      const edith = b.stats.people.find((p) => p.who === 'edith');
      if (key === 'son') {
        // Michael fills moment 3: the feeling is Edith's, and she isn't in the picture
        expect(edith).toBeUndefined();
        expect(b.stats.people).toEqual([{ who: 'michael', expression: 'neutral' }]);
      } else {
        expect(edith?.expression).toBe(expression);
        for (const p of b.stats.people) if (p.who !== 'edith') expect(p.expression).toBe('neutral');
      }
      b.dispose();
    },
  );

  it('gives the first person the expression when there is no subject', () => {
    const recipe = withoutExpressions(DEMO_RECIPES['what-matters'] as SceneRecipe);
    const b = buildScene(recipe, DEMO_CAST, {
      width: 832,
      height: 480,
      framing: 'close',
      expression: 'upset',
    });
    expect(b.stats.people).toEqual([
      { who: 'grace', expression: 'upset' },
      { who: 'nurse', expression: 'neutral' },
    ]);
  });

  it('keeps an expression the recipe sets, and draws the reference scene unchanged', async () => {
    const recipe = DEMO_RECIPES['plan'] as SceneRecipe;
    const b = buildScene(recipe, DEMO_CAST, {
      width: 832,
      height: 480,
      framing: 'close',
      expression: 'upset',
    });
    expect(b.stats.people.map((p) => p.expression)).toEqual(['content', 'content']);
    expect(await fingerprint(b)).toEqual(REFERENCE['demo/plan']);
  });

  it('changes the face when the feeling changes', async () => {
    const recipe = withoutExpressions(DEMO_RECIPES['routines'] as SceneRecipe);
    const prints = new Set<string>();
    for (const expression of ['upset', 'worried', 'neutral', 'content', 'happy'] as const) {
      const b = buildScene(recipe, DEMO_CAST, {
        width: 832,
        height: 480,
        framing: 'close',
        expression,
      });
      prints.add((await fingerprint(b)).hash);
    }
    expect(prints.size).toBe(5);
  });

  it('resolves smile to happy', () => {
    const recipe = DEMO_RECIPES['checkin'] as SceneRecipe;
    const b = build({
      ...recipe,
      people: recipe.people.map((p) => ({ ...p, expression: 'smile' })),
    });
    expect(b.stats.people[0]?.expression).toBe('happy');
  });
});

describe('buildScene: setting.time', () => {
  const gp = EDITH_RECIPES['gp'] as SceneRecipe;
  const setting = { ...gp.setting, light: undefined };
  const clockless = gp.props?.filter((p) => p.kind !== 'wall-clock') ?? [];

  it('sets the light from the time', () => {
    for (const [time, light] of [
      ['07:30', 'morning'],
      ['12:00', 'afternoon'],
      ['17:59', 'afternoon'],
      ['18:40', 'evening'],
      ['02:00', 'evening'],
    ] as const) {
      expect(build({ ...gp, setting: { ...setting, time } }).stats.light).toBe(light);
    }
    // a light given wins over the time's
    expect(
      build({ ...gp, setting: { ...setting, light: 'afternoon', time: '18:40' } }).stats.light,
    ).toBe('afternoon');
  });

  it('sets a clock without its own time, as the clock prop would', async () => {
    const byProp = build(gp);
    const bySetting = build({
      ...gp,
      setting: { ...setting, time: '18:40' },
      props: [{ kind: 'wall-clock', on: 'wall' }, ...clockless],
    });
    expect(await fingerprint(bySetting)).toEqual(await fingerprint(byProp));
    // a clock's own time wins over the setting's
    const own = build({
      ...gp,
      setting: { ...setting, light: 'evening', time: '09:15' },
      props: [{ kind: 'wall-clock', on: 'wall', time: '18:40' }, ...clockless],
    });
    expect(await fingerprint(own)).toEqual(await fingerprint(byProp));
    // and a clock without one shows the setting's
    const other = build({
      ...gp,
      setting: { ...setting, light: 'evening', time: '09:15' },
      props: [{ kind: 'wall-clock', on: 'wall' }, ...clockless],
    });
    expect((await fingerprint(other)).hash).not.toBe((await fingerprint(byProp)).hash);
  });
});

describe('buildScene: refusing what it cannot draw', () => {
  it('throws a RecipeError with every issue', () => {
    const bad = { ...(DEMO_RECIPES['plan'] as SceneRecipe), setting: { kind: 'garden' } };
    expect(() => build(bad)).toThrow(RecipeError);
    try {
      build(bad);
    } catch (e) {
      expect(e).toBeInstanceOf(RecipeError);
      expect((e as RecipeError).issues[0]?.path).toBe('setting.kind');
      expect((e as RecipeError).message).toContain('Unknown setting "garden"');
    }
  });

  it('draws a picture with no people', () => {
    const b = build({
      v: 1,
      setting: { kind: 'doorstep', door: 'open' },
      people: [],
      props: [{ kind: 'house-number', on: 'wall', text: '1234567890'.slice(0, 4) }],
    });
    expect(b.stats.people).toEqual([]);
    expect(b.stats.framing).toBe('close');
  });

  it('draws a look with nothing in it from the defaults', () => {
    const cast = [{ id: 'x', name: 'X', role: 'Someone', look: {} }];
    const b = buildScene(
      { v: 1, setting: { kind: 'stage' }, people: [{ who: 'x', at: 'centre' }] },
      cast,
      { width: 832, height: 480, framing: 'close' },
    );
    expect(b.stats.tallestShare).toBeCloseTo(0.64, 3);
  });
});

// B106: the baby, the cot and night light. Everything above (the reference scenes, their
// fingerprints and the pairs) stays as it was: the additions draw nothing in a recipe without them.
describe('buildScene: the baby, the cot and night', () => {
  const night = (key: string, framing: BuildFraming = 'close'): BuiltScene => {
    const scene = NIGHT_SCENES[key];
    if (!scene) throw new Error(key);
    const size = framing === 'thumb' ? 192 : framing === 'close' ? 832 : 832;
    return buildScene(scene.recipe, NIGHT_CAST, {
      width: size,
      height: framing === 'thumb' ? 192 : 480,
      framing,
      ...(scene.expression ? { expression: scene.expression } : {}),
    });
  };
  const maja = (recipe: Partial<SceneRecipe> & Pick<SceneRecipe, 'people'>): BuiltScene =>
    buildScene({ v: 1, setting: { kind: 'bedroom', light: 'night' }, ...recipe }, NIGHT_CAST, {
      width: 832,
      height: 480,
      framing: 'close',
    });
  const box = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o, true);
  const axis = (o: THREE.Object3D, x: number, y: number, z: number) =>
    new THREE.Vector3(x, y, z).applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion()));
  const pointLights = (b: BuiltScene) => {
    const names: string[] = [];
    b.scene.traverse((o) => {
      if (o instanceof THREE.PointLight) names.push(o.name);
    });
    return names.sort();
  };

  it.each(Object.keys(NIGHT_SCENES))(
    'builds the night call scene %s, with its people, props and held things',
    (key) => {
      const recipe = NIGHT_SCENES[key]?.recipe as SceneRecipe;
      for (const framing of ['close', 'thumb'] as const) {
        const b = night(key, framing);
        expect(b.stats.people.map((p) => p.who)).toEqual(recipe.people.map((p) => p.who));
        expect(b.stats.props).toEqual((recipe.props ?? []).map((p) => p.kind));
        expect(b.stats.held).toEqual(recipe.people.flatMap((p) => p.holds ?? []));
        expect(b.stats.light).toBe(recipe.setting.light);
        for (const kind of b.stats.held)
          expect(b.scene.getObjectByName(`held:${kind}`)).toBeDefined();
        if (framing === 'close') expect(b.stats.tallestShare).toBeLessThanOrEqual(0.6401);
        b.scene.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          const position = (o.geometry as THREE.BufferGeometry).attributes['position'];
          expect(Array.from(position?.array ?? []).some(Number.isNaN)).toBe(false);
        });
        b.dispose();
      }
    },
  );

  // A baby lies across the front of the chest in the arm away from the camera, its head toward
  // that elbow, so the camera-side hand is free (for the phone).
  it.each([
    ['standing, a phone to the ear', { at: 'floor.by-bed', action: 'phone', holds: ['baby'] }],
    [
      'standing, with a headset',
      { at: 'floor.by-bed', action: 'phone', device: 'headset', holds: ['baby'] },
    ],
    ['standing, nothing else in hand', { at: 'floor.by-bed', holds: ['baby'] }],
    ['sitting on the bed', { at: 'bed.edge', holds: ['baby'] }],
    ['with a bag held first', { at: 'floor.by-bed', holds: ['overnight-bag', 'baby'] }],
    ['feeling upset', { at: 'floor.by-bed', holds: ['baby'], expression: 'upset' }],
  ] as const)('cradles a baby %s', (_name, person) => {
    const b = maja({ people: [{ who: 'maja', ...person }] });
    const baby = b.scene.getObjectByName('held:baby');
    const body = b.scene.getObjectByName('maja');
    if (!baby || !body) throw new Error('no baby or no Maja');
    const camFlat = b.rig.camFlat;
    const head = axis(baby, 1, 0, 0);
    // its head points to the side away from the camera (the far elbow), across the chest
    const left = axis(body, 1, 0, 0);
    const far = left.dot(camFlat) >= 0 ? left.clone().negate() : left;
    expect(head.dot(far)).toBeGreaterThan(0.6);
    expect(Math.abs(head.y)).toBeLessThan(0.6);
    // its face is up and turned to the camera
    const face = axis(baby, 0, 1, 0);
    expect(face.y).toBeGreaterThan(0.4);
    expect(face.dot(camFlat)).toBeGreaterThan(0.2);
    // at chest height, in front of the body
    const where = box(baby).getCenter(new THREE.Vector3());
    const tall = box(body);
    const share = (where.y - tall.min.y) / (tall.max.y - tall.min.y);
    expect(share).toBeGreaterThan(0.33);
    expect(share).toBeLessThan(0.7);
    const forward = axis(body, 0, 0, 1).setY(0).normalize();
    expect(where.clone().sub(body.position).setY(0).dot(forward)).toBeGreaterThan(0.12);
    b.dispose();
  });

  it('lays a baby on the bed, on the ward bed and in a cot, face up and turned to the camera', () => {
    const cases = [
      ['bedroom', [{ kind: 'baby', on: 'bed.top' }], 0.305],
      ['ward', [{ kind: 'baby', on: 'bed.top' }], 0.59],
      [
        'bedroom',
        [
          { kind: 'cot', at: 'cot' },
          { kind: 'baby', on: 'cot.top' },
        ],
        COT.mattress,
      ],
      [
        'living-room',
        [
          { kind: 'cot', at: 'corner' },
          { kind: 'baby', on: 'cot.top' },
        ],
        COT.mattress,
      ],
    ] as const;
    for (const [kind, props, top] of cases) {
      const b = maja({ setting: { kind, light: 'night' }, people: [], props: [...props] });
      const baby = b.scene.getObjectByName('prop:baby');
      if (!baby) throw new Error(`no baby in the ${kind}`);
      const lies = box(baby);
      // resting on the surface, settled into it by under 2 cm (a roll about its back sinks it 2.5)
      expect(lies.min.y, kind).toBeGreaterThan(top - 0.02);
      expect(lies.min.y, kind).toBeLessThan(top + 0.02);
      // longer than it is tall: lying down
      expect(lies.max.y - lies.min.y).toBeLessThan(0.2);
      const face = axis(baby, 0, 1, 0);
      expect(face.y).toBeGreaterThan(0.7);
      expect(face.dot(b.rig.camFlat)).toBeGreaterThan(0.2);
      const cot = b.scene.getObjectByName('prop:cot');
      if (cot) {
        // inside the cot's bars
        const bars = box(cot);
        expect(bars.containsPoint(lies.getCenter(new THREE.Vector3()))).toBe(true);
        expect(lies.max.y).toBeLessThan(bars.max.y);
      }
      b.dispose();
    }
  });

  it('lights the lamps, a laptop, the bed-head and the porch at night, and only at night', () => {
    const lit = {
      notice: ['light:table-lamp'],
      answer: ['light:lamp'],
      assess: ['light:screen'],
      examine: ['light:bed-head'],
      clinic: ['light:hall', 'light:porch'],
    };
    for (const [key, lights] of Object.entries(lit)) {
      const b = night(key);
      expect(pointLights(b), key).toEqual(lights);
      for (const name of lights) {
        const light = b.scene.getObjectByName(name);
        expect(light, name).toBeInstanceOf(THREE.PointLight);
        expect((light as THREE.PointLight).intensity, name).toBeGreaterThan(0.3);
        expect((light as THREE.PointLight).castShadow).toBe(false);
      }
      b.dispose();
      // the same scene in the evening has no lamps lit
      const recipe = NIGHT_SCENES[key]?.recipe as SceneRecipe;
      const evening = buildScene(
        { ...recipe, setting: { ...recipe.setting, light: 'evening' } },
        NIGHT_CAST,
        { width: 832, height: 480, framing: 'close' },
      );
      expect(pointLights(evening), key).toEqual([]);
      evening.dispose();
    }
    // no reference scene has a lamp lit
    for (const recipe of [...Object.values(DEMO_RECIPES), ...Object.values(EDITH_RECIPES)]) {
      const b = build(recipe);
      expect(pointLights(b)).toEqual([]);
      b.dispose();
    }
  });

  it('keeps the night darker than the day, and lifts the people and the baby, not the room', () => {
    const day = LIGHT_RIGS['afternoon'];
    const dark = LIGHT_RIGS['night'];
    if (!day || !dark) throw new Error('no rig');
    expect(dark.keyI).toBeLessThan(day.keyI * 0.7);
    expect(dark.skyI).toBeLessThan(day.skyI * 0.75);
    expect(dark.ambient).toBeLessThan(day.ambient * 0.7);
    expect(dark.people).toBeGreaterThan(0.5);
    for (const rig of ['morning', 'afternoon', 'evening']) {
      expect(LIGHT_RIGS[rig]).not.toHaveProperty('people');
    }
    const glowing = (o: THREE.Object3D) => {
      const glows: number[] = [];
      o.traverse((m) => {
        if (!(m instanceof THREE.Mesh)) return;
        const material = m.material as THREE.MeshPhysicalMaterial;
        glows.push(
          material.emissive.equals(new THREE.Color(0, 0, 0)) ? 0 : material.emissiveIntensity,
        );
      });
      return glows;
    };
    for (const light of ['night', 'afternoon'] as const) {
      const recipe = NIGHT_SCENES['examine']?.recipe as SceneRecipe;
      const b = buildScene({ ...recipe, setting: { ...recipe.setting, light } }, NIGHT_CAST, {
        width: 832,
        height: 480,
        framing: 'close',
      });
      for (const who of ['omar', 'maja', 'prop:baby']) {
        const person = b.scene.getObjectByName(who);
        if (!person) throw new Error(who);
        const glows = glowing(person);
        if (light === 'night')
          expect(Math.min(...glows), who).toBeGreaterThanOrEqual(dark.people ?? 1);
        else expect(Math.max(...glows), who).toBeLessThan(0.81); // only eye glints and tears glow
      }
      // the room keeps its own glow: no wall glows as the people do
      const room = b.scene.getObjectByName('setting:ward');
      if (!room) throw new Error('no ward');
      const walls = glowing(room).filter((g) => g > 0 && g < 0.5);
      expect(Math.max(...walls)).toBeLessThan(light === 'night' ? 0.1 : 0.31);
      b.dispose();
    }
  });

  it('brings cot.top only with a cot, wherever the cot stands', async () => {
    const { withOfferedSpots } = await import('./props.js');
    const { setting } = await import('./settings.js');
    const bedroom = setting('bedroom', {});
    expect(withOfferedSpots(bedroom.spots, [])).toBe(bedroom.spots);
    expect(withOfferedSpots(bedroom.spots, [{ kind: 'mug', on: 'bed.top' }])).toBe(bedroom.spots);
    for (const at of ['cot', 'corner', 'floor.centre']) {
      const spots = withOfferedSpots(bedroom.spots, [{ kind: 'cot', at }]);
      const top = spots['cot.top'];
      const floor = bedroom.spots[at];
      expect(top?.type).toBe('surface');
      if (top?.type !== 'surface' || floor?.type !== 'floor') throw new Error(at);
      expect(top.pos.toArray()).toEqual(floor.pos.toArray());
      expect(top.y).toBeCloseTo(COT.mattress, 6);
      expect(Object.keys(spots).filter((k) => !(k in bedroom.spots))).toEqual(['cot.top']);
    }
  });

  // A night scene leaves nothing behind (its lamps, its lifted materials), and takes nothing from
  // the scene before it: built in either order in one module, each is as it is built first.
  it.each([
    ['call', 'plan'],
    ['examine', 'ask-for-help'],
  ] as const)(
    'builds the night scene %s and %s one after the other as each is built first',
    async (n, d) => {
      const fresh = async () => {
        vi.resetModules();
        const kit = await import('./scene.js');
        return (key: string) => {
          const scene = NIGHT_SCENES[key];
          return scene
            ? kit.buildScene(scene.recipe, NIGHT_CAST, {
                width: 832,
                height: 480,
                framing: 'close',
                ...(scene.expression ? { expression: scene.expression } : {}),
              })
            : kit.buildScene(DEMO_RECIPES[key] as SceneRecipe, DEMO_CAST, {
                width: 832,
                height: 480,
                framing: 'close',
              });
        };
      };
      const first = async (key: string) => {
        const built = (await fresh())(key);
        const print = await scenePrint(built);
        built.dispose();
        return print;
      };
      const expected = { [n]: await first(n), [d]: await first(d) };
      for (const order of [
        [n, d, n],
        [d, n, d],
      ]) {
        const inOnePage = await fresh();
        for (const [i, key] of order.entries()) {
          const built = inOnePage(key);
          expect(await scenePrint(built), `${key}, ${i + 1} of ${order.join(', ')}`).toEqual(
            expected[key],
          );
          built.dispose();
        }
      }
    },
  );
});

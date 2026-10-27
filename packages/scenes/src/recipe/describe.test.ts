import { describe, expect, it } from 'vitest';
import { NIGHT_CAST, NIGHT_SCENES } from '../fixtures/night.js';
import { DEMO_CAST, DEMO_RECIPES, EDITH_CAST, EDITH_RECIPES } from '../fixtures/reference.js';
import { describeKit } from './describe.js';
import { KIT_VERSION } from './types.js';
import { validateRecipe } from './validate.js';

type Schema = true | Record<string, unknown>;

/**
 * A small JSON Schema subset (type, const, enum, required, properties, additionalProperties,
 * items, maxItems, pattern, oneOf, allOf with if/then): enough for the recipe schema, without a
 * dependency.
 */
function check(s: Schema, x: unknown, path = '$'): string[] {
  if (s === true) return [];
  const errs: string[] = [];
  const isObject = typeof x === 'object' && x !== null && !Array.isArray(x);
  if ('const' in s && x !== s['const']) errs.push(`${path}: must be ${JSON.stringify(s['const'])}`);
  const values = s['enum'] as unknown[] | undefined;
  if (values && !values.includes(x))
    errs.push(`${path}: ${JSON.stringify(x)} is not one of the enum`);
  if (s['type'] === 'object' && !isObject) return [...errs, `${path}: must be an object`];
  if (s['type'] === 'array' && !Array.isArray(x)) return [...errs, `${path}: must be an array`];
  if (s['type'] === 'string' && typeof x !== 'string') errs.push(`${path}: must be a string`);
  const pattern = s['pattern'] as string | undefined;
  if (pattern && typeof x === 'string' && !new RegExp(pattern).test(x))
    errs.push(`${path}: does not match ${pattern}`);
  if (isObject) {
    const record = x as Record<string, unknown>;
    for (const r of (s['required'] as string[] | undefined) ?? [])
      if (!(r in record)) errs.push(`${path}: missing ${r}`);
    const properties = (s['properties'] as Record<string, Schema> | undefined) ?? {};
    for (const [k, v] of Object.entries(record)) {
      const sub = properties[k];
      if (sub !== undefined) errs.push(...check(sub, v, `${path}.${k}`));
      else if (s['additionalProperties'] === false) errs.push(`${path}: unexpected ${k}`);
    }
  }
  if (Array.isArray(x)) {
    const max = s['maxItems'] as number | undefined;
    if (max !== undefined && x.length > max) errs.push(`${path}: more than ${max} items`);
    const items = s['items'] as Schema | undefined;
    if (items !== undefined)
      (x as unknown[]).forEach((it, i) => errs.push(...check(items, it, `${path}[${i}]`)));
  }
  const oneOf = s['oneOf'] as Schema[] | undefined;
  if (oneOf) {
    const n = oneOf.filter((o) => check(o, x, path).length === 0).length;
    if (n !== 1) errs.push(`${path}: must match exactly one of oneOf (matched ${n})`);
  }
  for (const a of (s['allOf'] as Record<string, Schema>[] | undefined) ?? []) {
    const cond = a['if'];
    const then = a['then'];
    if (cond !== undefined && then !== undefined && check(cond, x, path).length === 0)
      errs.push(...check(then, x, path));
  }
  return errs;
}

const kit = describeKit();

describe('describeKit: the vocabulary', () => {
  it('names the kit version', () => {
    expect(kit.kit).toBe(KIT_VERSION);
    expect(KIT_VERSION).toBe('1.2.0');
  });

  it('lists the settings with their spots, options and the relations each spot allows', () => {
    expect(Object.keys(kit.settings)).toEqual([
      'kitchen',
      'living-room',
      'doorstep',
      'office',
      'bedroom',
      'bathroom',
      'ward',
      'discharge-lounge',
      'stage',
    ]);
    const spots = Object.values(kit.settings).reduce((n, s) => n + Object.keys(s.spots).length, 0);
    // 59, and B106's bed.top and cot in the bedroom and bed.top on the ward
    expect(spots).toBe(62);
    const kitchen = kit.settings['kitchen'];
    expect(kitchen?.options).toEqual({
      light: ['morning', 'afternoon', 'evening', 'night'],
      walls: ['cream', 'pink', 'blue', 'green', 'lavender', 'white'],
      door: ['none', 'closed'],
    });
    expect(kitchen?.spots['table.chair-left']).toEqual({
      type: 'seat',
      about: "chair on the table's left, facing the table",
      people: ['sit'],
      props: ['against'],
    });
    expect(kitchen?.spots['window']?.people).toEqual(['stand', 'sit-floor']);
    expect(kitchen?.spots['window']?.props).toEqual(['on', 'at']);
    expect(kitchen?.spots['wall']).toMatchObject({ people: false, props: ['on', 'against'] });
    expect(kitchen?.spots['side-table.top']?.appears).toBe('only when used');
    expect(kit.settings['doorstep']?.spots['doorway']?.when).toEqual({ door: 'open' });
    expect(kit.settings['doorstep']?.spots['door']).toMatchObject({
      type: 'target',
      people: false,
      props: [],
    });
    expect(kit.settings['ward']?.spots['bed']?.people).toEqual(['sit-up']);
    expect(kit.settings['bathroom']?.spots['floor.by-bath']?.people).toEqual([
      'sit-floor',
      'stand',
    ]);
  });

  it('lists the poses, actions and what each brings, props, bubbles and lights', () => {
    expect(Object.keys(kit.poses)).toEqual(['stand', 'sit', 'sit-up', 'sit-floor']);
    expect(Object.keys(kit.actions)).toEqual([
      'none',
      'phone',
      'talk',
      'write',
      'water',
      'ring-bell',
      'reach-out',
      'point',
      'hold-head',
      'welcome',
    ]);
    expect(kit.actions['write']?.brings).toEqual(['clipboard', 'pen']);
    expect(kit.actions['phone']?.options).toEqual({
      device: ['handset', 'headset'],
      bubble: ['none', 'dots', 'heart', 'question', 'worry'],
    });
    expect(Object.keys(kit.props)).toHaveLength(20);
    expect(kit.props['walking-stick']).toEqual({
      about: 'A navy walking stick with a crook handle. On a floor it lies down (dropped).',
      on: ['floor'],
      against: ['seat', 'wall'],
      at: [],
      held: { grip: 'stick', hand: 'the hand nearer the camera' },
    });
    expect(kit.props['overnight-bag']?.held).toEqual({
      grip: 'carry',
      hand: 'the hand further from the camera',
    });
    expect(kit.props['wall-clock']?.options).toEqual({ time: 'HH:MM, e.g. "18:40"' });
    expect(Object.keys(kit.bubbles)).toEqual(['dots', 'heart', 'question', 'worry']);
    expect(Object.keys(kit.lights)).toEqual(['morning', 'afternoon', 'evening', 'night']);
    expect(Object.keys(kit.facing.show)).toEqual(['face', 'profile', 'back']);
  });

  it('lists the expressions on the five-point scale, the framings and the two outputs', () => {
    expect(kit.expressions).toMatchObject({
      upset: { score: -2 },
      worried: { score: -1 },
      neutral: { score: 0 },
      content: { score: 1 },
      happy: { score: 2 },
      smile: { alias: 'happy' },
    });
    expect(Object.keys(kit.framings)).toEqual(['close', 'diorama']);
    expect(kit.outputs.frame).toMatchObject({ width: 832, height: 480 });
    expect(kit.outputs.thumb).toMatchObject({ width: 192, height: 192 });
    expect(kit.recipe.feeling).toContain('subject');
    expect(kit.recipe.fields).toHaveProperty('subject');
    expect(kit.recipe.setting).toHaveProperty('time');
  });

  it("lists the cast's look fields", () => {
    expect(Object.keys(kit.cast.fields)).toEqual([
      'about',
      'height',
      'build',
      'stoop',
      'skin',
      'hair',
      'beard',
      'glasses',
      'top',
      'bottom',
      'shoes',
      'coat',
      'accessories',
    ]);
    expect(Object.keys(kit.cast.hair)).toEqual([
      'short-curly',
      'long-tied',
      'bun',
      'short',
      'bald',
      'bob',
    ]);
    expect(Object.keys(kit.cast.builds)).toEqual(['slight', 'medium', 'broad']);
    expect(Object.keys(kit.cast.wearables)).toEqual(['coat', 'pendant-alarm']);
  });

  it('is a fresh copy on each call', () => {
    const a = describeKit();
    a.settings['kitchen']?.options['walls']?.push('tartan');
    a.schema['title'] = 'changed';
    const b = describeKit();
    expect(b.settings['kitchen']?.options['walls']).not.toContain('tartan');
    expect(b.schema['title']).toBe('Scene recipe v1');
  });

  it('is JSON', () => {
    expect(JSON.parse(JSON.stringify(kit))).toEqual(kit);
  });
});

describe('describeKit: the baby, the cot and night (B106)', () => {
  it('offers night on every setting, and says what it looks like', () => {
    for (const s of Object.values(kit.settings)) expect(s.options['light']).toContain('night');
    expect(kit.lights['night']).toBe(
      'dark, cool blue-grey light and a dark window; the lamps (lamp, table-lamp) are on and light the room warmly, and so does a laptop screen. Faces read as well as by day',
    );
    expect(kit.recipe.setting['light']).toBe(
      'morning, afternoon, evening or night; default afternoon, or the light of the time',
    );
    expect(kit.recipe.setting['time']).toContain('A time never gives night');
  });

  it('describes the baby: held in the cradle, or lying on a surface', () => {
    expect(kit.props['baby']).toEqual({
      about:
        "A newborn baby, swaddled in a pale pink blanket, with a knitted hat and a sleeping face. Held, it is cradled in one arm against the chest, leaving the other hand free (for a phone). On a surface, such as bed.top or a cot's cot.top, it lies asleep.",
      on: ['surface'],
      against: [],
      at: [],
      held: {
        grip: 'cradle',
        hand: 'cradled in the arm further from the camera, against the chest, head toward the elbow; the other hand stays free (for a phone)',
      },
    });
    expect(kit.recipe.person['holds']).toContain(
      'a baby is cradled in the arm further from the camera',
    );
  });

  it('describes the cot and the surface it brings', () => {
    expect(kit.props['cot']).toEqual({
      about:
        'A white wooden baby cot with bars. It stands at a floor place (in the bedroom, cot) and brings its mattress, the surface cot.top, so a baby can sleep in it: { kind: "baby", on: "cot.top" }.',
      on: [],
      against: [],
      at: ['floor'],
      held: false,
      offers: {
        spot: 'cot.top',
        type: 'surface',
        about: "the cot's mattress (there when the recipe has a cot)",
        props: ['on'],
      },
    });
  });

  it('lists the new spots: a bed to lie on, and room for a cot', () => {
    expect(kit.settings['bedroom']?.spots['bed.top']).toEqual({
      type: 'surface',
      about: 'on top of the bed, toward its foot (a baby lies here)',
      people: false,
      props: ['on'],
    });
    expect(kit.settings['bedroom']?.spots['cot']).toEqual({
      type: 'floor',
      about: 'the floor past the foot of the bed, under the window: room for a cot',
      people: ['stand', 'sit-floor'],
      props: ['on', 'at'],
    });
    expect(kit.settings['ward']?.spots['bed.top']).toMatchObject({
      type: 'surface',
      props: ['on'],
    });
  });

  it('keeps every existing entry as it was, adding only', () => {
    // the vocabulary before B106, spot for spot and prop for prop
    expect(kit.props['walking-stick']?.held).toEqual({
      grip: 'stick',
      hand: 'the hand nearer the camera',
    });
    expect(kit.props['lamp']).not.toHaveProperty('offers');
    expect(kit.settings['bedroom']?.spots['bed.edge']).toEqual({
      type: 'seat',
      about: 'sitting on the edge of the bed, feet on the floor',
      people: ['sit'],
      props: ['against'],
    });
  });
});

describe('describeKit: the JSON Schema', () => {
  const recipes = [
    ...Object.entries(DEMO_RECIPES).map(([k, r]) => [`demo ${k}`, r] as const),
    ...Object.entries(EDITH_RECIPES).map(([k, r]) => [`edith ${k}`, r] as const),
    ...Object.entries(NIGHT_SCENES).map(([k, s]) => [`night ${k}`, s.recipe] as const),
  ];

  it('is a draft 2020-12 schema for a v1 recipe', () => {
    expect(kit.schema['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(kit.schema['required']).toEqual(['v', 'setting', 'people']);
    expect(kit.schema['allOf']).toHaveLength(9);
  });

  it.each(recipes)('accepts the reference recipe %s', (_name, recipe) => {
    expect(check(kit.schema, recipe)).toEqual([]);
  });

  it('accepts a subject and a setting time', () => {
    expect(
      check(kit.schema, {
        ...EDITH_RECIPES['son'],
        subject: 'edith',
        setting: { kind: 'office', time: '19:10' },
      }),
    ).toEqual([]);
  });

  it.each([
    [
      'a spot from another setting',
      { v: 1, setting: { kind: 'office' }, people: [{ who: 'sam', at: 'armchair' }] },
    ],
    [
      'a door on the living room',
      { v: 1, setting: { kind: 'living-room', door: 'open' }, people: [] },
    ],
    [
      'a prop with two relations',
      {
        v: 1,
        setting: { kind: 'kitchen' },
        people: [],
        props: [{ kind: 'mug', on: 'table.top', at: 'corner' }],
      },
    ],
    [
      'a held rug',
      {
        v: 1,
        setting: { kind: 'kitchen' },
        people: [{ who: 'grace', at: 'window', holds: ['rug'] }],
      },
    ],
    ['a bad time', { v: 1, setting: { kind: 'kitchen', time: '25:00' }, people: [] }],
    [
      'four people',
      {
        v: 1,
        setting: { kind: 'stage' },
        people: ['a', 'b', 'c', 'd'].map((who) => ({ who, at: 'centre' })),
      },
    ],
    ['an unknown field', { v: 1, setting: { kind: 'stage' }, people: [], scene: 'x' }],
    [
      'a cot on a surface',
      {
        v: 1,
        setting: { kind: 'bedroom' },
        people: [],
        props: [{ kind: 'cot', on: 'bed.top' }],
      },
    ],
    [
      'a baby on a spot the setting lacks',
      { v: 1, setting: { kind: 'stage' }, people: [], props: [{ kind: 'baby', on: 'bed.top' }] },
    ],
  ])('refuses %s, as validateRecipe does', (name, recipe) => {
    expect(validateRecipe(recipe, [...DEMO_CAST, ...EDITH_CAST]).length).toBeGreaterThan(0);
    // the schema checks names and shapes; that a cot goes at a floor place is the kit's own check
    if (name !== 'a cot on a surface') expect(check(kit.schema, recipe).length).toBeGreaterThan(0);
  });

  it('lets a prop go on cot.top in every setting where a cot can stand', () => {
    for (const [kind, s] of Object.entries(kit.settings)) {
      const onEnum = (
        (kit.schema['allOf'] as Record<string, Record<string, unknown>>[]).find(
          (a) =>
            (a['if'] as { properties: { setting: { properties: { kind: { const: string } } } } })
              .properties.setting.properties.kind.const === kind,
        )?.['then'] as {
          properties: { props: { items: { properties: { on: { enum: string[] } } } } };
        }
      ).properties.props.items.properties.on.enum;
      const hasFloor = Object.values(s.spots).some((sp) => sp.type === 'floor');
      expect(onEnum.includes('cot.top'), kind).toBe(hasFloor);
    }
    expect(
      validateRecipe(
        {
          v: 1,
          setting: { kind: 'stage' },
          people: [],
          props: [
            { kind: 'cot', at: 'centre' },
            { kind: 'baby', on: 'cot.top' },
          ],
        },
        NIGHT_CAST,
      ),
    ).toEqual([]);
  });

  it('enumerates exactly the vocabulary', () => {
    const props = kit.schema['properties'] as Record<string, Record<string, unknown>>;
    const person = (
      props['people']?.['items'] as Record<string, Record<string, Record<string, unknown>>>
    )['properties'];
    expect(person?.['pose']?.['enum']).toEqual(Object.keys(kit.poses));
    expect(person?.['action']?.['enum']).toEqual(Object.keys(kit.actions));
    expect(person?.['expression']?.['enum']).toEqual(Object.keys(kit.expressions));
    expect(person?.['holds']?.['items']).toEqual({
      enum: Object.keys(kit.props).filter((k) => kit.props[k]?.held),
    });
    const setting = (props['setting']?.['properties'] ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    expect(setting['kind']?.['enum']).toEqual(Object.keys(kit.settings));
    expect(setting['door']?.['enum']).toEqual(['none', 'closed', 'open']);
  });
});

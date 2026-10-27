import { describe, expect, it } from 'vitest';
import { NIGHT_CAST, NIGHT_SCENES } from '../fixtures/night.js';
import { DEMO_CAST, DEMO_RECIPES, EDITH_CAST, EDITH_RECIPES } from '../fixtures/reference.js';
import type { CastMember, RecipeIssue, SceneRecipe } from './types.js';
import { validateRecipe } from './validate.js';
import { SETTINGS } from './vocabulary.js';

// Everyone the picture tests drew: the demo cast with Edith's own merged over it.
const CAST: CastMember[] = [...DEMO_CAST, ...EDITH_CAST.filter((m) => m.id !== 'nurse')];

type Json = Record<string, unknown>;
const base = (): Json => structuredClone(DEMO_RECIPES['what-matters']) as unknown as Json;
const person = (r: Json, i: number): Json => (r['people'] as Json[])[i] as Json;
const props = (r: Json): Json[] => r['props'] as Json[];

function issuesFor(change: (r: Json) => void, cast: readonly CastMember[] = CAST): RecipeIssue[] {
  const r = base();
  change(r);
  return validateRecipe(r, cast);
}

/** The first issue, which must sit at `path` and say every one of `parts`. */
function expectIssue(issues: RecipeIssue[], path: string, ...parts: string[]): void {
  expect(issues.length, 'the recipe should be refused').toBeGreaterThan(0);
  const first = issues[0];
  expect(first?.path).toBe(path);
  for (const part of parts) expect(first?.message).toContain(part);
  // a plain sentence
  expect(first?.message).toMatch(/[.)]$/);
}

describe('validateRecipe: the reference recipes', () => {
  it.each(Object.entries(DEMO_RECIPES))('accepts the demo recipe %s', (_name, recipe) => {
    expect(validateRecipe(recipe, DEMO_CAST)).toEqual([]);
  });

  it.each(Object.entries(EDITH_RECIPES))("accepts Edith's recipe %s", (_name, recipe) => {
    expect(validateRecipe(recipe, EDITH_CAST)).toEqual([]);
  });

  it('works by cast id, whatever the ids look like', () => {
    const ulid = '01JAXQ5Z7B9K3M4N5P6Q7R8S9T';
    const cast = DEMO_CAST.map((m) => (m.id === 'grace' ? { ...m, id: ulid } : m));
    const recipe = structuredClone(DEMO_RECIPES['harder']) as unknown as Json;
    person(recipe, 0)['who'] = ulid;
    person(recipe, 1)['toward'] = ulid;
    expect(validateRecipe(recipe, cast)).toEqual([]);
    // the old id is no longer in the cast
    expect(validateRecipe(DEMO_RECIPES['harder'], cast)[0]?.message).toContain(
      `"grace" is not in the cast. The cast: Grace (${ulid})`,
    );
  });
});

// The 34 bad recipes the picture tests collected (errtest.mjs), each refused with a sentence that
// names the bad value and says what the kit knows.
describe('validateRecipe: the bad recipes the picture tests collected', () => {
  it('an old v0 recipe', () => {
    expectIssue(
      issuesFor((r) => (r['v'] = 0)),
      'v',
      'This kit reads recipe v1 (got v 0).',
    );
  });
  it('an unknown setting', () => {
    expectIssue(
      issuesFor((r) => ((r['setting'] as Json)['kind'] = 'garden')),
      'setting.kind',
      'Unknown setting "garden"',
      'The kit knows: bathroom, bedroom, discharge-lounge, doorstep, kitchen, living-room, office, stage, ward.',
    );
  });
  it('an option the setting lacks', () => {
    expectIssue(
      issuesFor((r) => ((r['setting'] as Json)['door'] = 'open')),
      'setting.door',
      'Setting "living-room" has no option "door". Options: light, walls, armchair, time.',
    );
  });
  it('an unknown light', () => {
    expectIssue(
      issuesFor((r) => ((r['setting'] as Json)['light'] = 'midnight')),
      'setting.light',
      'must be one of: morning, afternoon, evening, night (not "midnight")',
    );
  });
  it('an unknown prop', () => {
    expectIssue(
      issuesFor((r) => props(r).push({ kind: 'teapot-cosy', on: 'coffee-table.top' })),
      'props[5].kind',
      'Unknown prop "teapot-cosy"',
      'baby, care-plan, cot, house-number, lamp',
    );
  });
  it('a prop with two relations', () => {
    expectIssue(
      issuesFor((r) => props(r).push({ kind: 'mug', on: 'coffee-table.top', at: 'corner' })),
      'props[5]',
      'Prop "mug" needs exactly one of on, against or at (it has on and at).',
    );
  });
  it('a prop with no relation', () => {
    expectIssue(
      issuesFor((r) => props(r).push({ kind: 'mug' })),
      'props[5]',
      'Prop "mug" needs exactly one of on, against or at (it has none).',
    );
  });
  it('a prop on the wrong kind of spot', () => {
    expectIssue(
      issuesFor((r) => props(r).push({ kind: 'rug', on: 'sideboard.top' })),
      'props[5].on',
      `Prop "rug" can't be on "sideboard.top" (a surface spot). It can be: on a floor.`,
    );
  });
  it('a v0 spot field on a prop', () => {
    expectIssue(
      issuesFor((r) => props(r).push({ kind: 'mug', spot: 'coffee-table.top' })),
      'props[5].spot',
      'Prop "mug" has an unknown field "spot". Fields: kind, on, against, at, text, time.',
    );
  });
  it('an unknown pose', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['pose'] = 'kneel')),
      'people[0].pose',
      'Unknown pose "kneel". The kit knows: stand, sit, sit-up, sit-floor.',
    );
  });
  it('an unknown action', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['action'] = 'knit')),
      'people[0].action',
      'Unknown action "knit". The kit knows: hold-head, none, phone, point, reach-out, ring-bell, talk, water, welcome, write.',
    );
  });
  it('a bubble on an action without one', () => {
    expectIssue(
      issuesFor((r) => (person(r, 1)['bubble'] = 'heart')),
      'people[1].bubble',
      `Action "write" doesn't take "bubble".`,
    );
  });
  it('an unknown bubble', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['bubble'] = 'star')),
      'people[0].bubble',
      '"bubble" for "talk" must be one of: dots, heart, question, worry (not "star").',
    );
  });
  it('an unknown place', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['at'] = 'sofa')),
      'people[0].at',
      `Grace is at "sofa", which the living-room setting doesn't have.`,
      'Places for people: armchair, chair, corner, floor.centre, pouffe.',
    );
  });
  it('a person on a surface', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['at'] = 'coffee-table.top')),
      'people[0].at',
      `Grace can't be at "coffee-table.top" (a surface); people go on seats or floor places.`,
    );
  });
  it('standing on a seat', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['pose'] = 'stand')),
      'people[0].pose',
      `Grace can't stand at "armchair". Poses there: sit.`,
    );
  });
  it('a person not in the cast', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['who'] = 'bob')),
      'people[0].who',
      '"bob" is not in the cast.',
      'The cast: Grace (grace), Amara (amara), The community nurse (nurse)',
    );
  });
  it('facing something that is neither a person here nor a spot', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['toward'] = 'moon')),
      'people[0].toward',
      'Grace is toward "moon", which is neither a person here nor a spot.',
      'People here: The community nurse (nurse).',
      'Spots: armchair, chair, coffee-table.top, corner, floor.centre, pouffe, sideboard.top, wall.',
    );
  });
  it('an unknown show', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['show'] = 'side')),
      'people[0].show',
      'Unknown show "side". The kit knows: face, profile, back.',
    );
  });
  it('an unknown expression', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['expression'] = 'grumpy')),
      'people[0].expression',
      'Unknown expression "grumpy". The kit knows: upset, worried, neutral, content, happy (and smile = happy).',
    );
  });
  it('a pose the spot does not take', () => {
    expectIssue(
      issuesFor((r) => {
        r['setting'] = { kind: 'ward' };
        r['people'] = [{ who: 'edith', at: 'bed', pose: 'sit' }];
        r['props'] = [];
      }),
      'people[0].pose',
      `Edith can't sit at "bed". Poses there: sit-up.`,
    );
  });
  it('sitting up on a chair', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['pose'] = 'sit-up')),
      'people[0].pose',
      `Grace can't sit-up at "armchair". Poses there: sit.`,
    );
  });
  it('an unknown wearable', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['wears'] = ['hat'])),
      'people[0].wears[0]',
      `Grace wears "hat", which the kit doesn't know. Wearables: coat, pendant-alarm.`,
    );
  });
  it('without something the look does not give', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['without'] = ['pendant-alarm'])),
      'people[0].without[0]',
      `Grace is without "pendant-alarm", but their look doesn't give them one. Their accessories: none.`,
    );
  });
  it('a clock with a bad time', () => {
    expectIssue(
      issuesFor((r) => {
        r['setting'] = { kind: 'kitchen' };
        r['people'] = [];
        r['props'] = [{ kind: 'wall-clock', on: 'wall', time: '25:00' }];
      }),
      'props[0].time',
      `A wall clock's time must be "HH:MM", such as "18:40" (not "25:00").`,
    );
  });
  it('a time on a prop that is not a clock', () => {
    expectIssue(
      issuesFor((r) => props(r).push({ kind: 'mug', on: 'coffee-table.top', time: '10:00' })),
      'props[5].time',
      `Prop "mug" doesn't take "time".`,
    );
  });
  it('a bad setting option value', () => {
    expectIssue(
      issuesFor((r) => ((r['setting'] as Json)['walls'] = 'tartan')),
      'setting.walls',
      'Setting "living-room" option walls must be one of: cream, pink, blue, green, lavender, white (not "tartan").',
    );
  });
  it('an unknown target', () => {
    expectIssue(
      issuesFor((r) => (person(r, 1)['target'] = 'moon')),
      'people[1].target',
      'The community nurse has target "moon", which is neither a person here nor a spot.',
    );
  });
  it('holding something that cannot be held', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['holds'] = ['rug'])),
      'people[0].holds[0]',
      `"rug" can't be held. Things that can: walking-stick, mug, overnight-bag, nurse-bag, watering-can, care-plan, baby.`,
    );
  });
  it('three things held', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['holds'] = ['mug', 'walking-stick', 'care-plan'])),
      'people[0].holds',
      'Grace holds 3 things; people have two hands.',
    );
  });
  it('no free hand', () => {
    expectIssue(
      issuesFor((r) => (person(r, 1)['holds'] = ['mug'])),
      'people[1].holds',
      'The community nurse has no free hand for "mug" (the action "write" and other held things use both).',
    );
  });
  it('a v0 facing field', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['facing'] = 'nurse')),
      'people[0].facing',
      'Grace has an unknown field "facing". Fields: who, at, pose, action, bubble, device, toward, target, show, holds, expression, wears, without.',
    );
  });
  it('the doorway with the door closed', () => {
    expectIssue(
      issuesFor((r) => {
        r['setting'] = { kind: 'doorstep', door: 'closed' };
        r['people'] = [{ who: 'amara', at: 'doorway' }];
        r['props'] = [];
      }),
      'people[0].at',
      `Amara is at "doorway", which the doorstep setting doesn't have with the door closed. Places for people: path, step, step.left, step.right.`,
    );
  });
  it('a house number with a letter', () => {
    expectIssue(
      issuesFor((r) => {
        r['setting'] = { kind: 'doorstep' };
        r['people'] = [];
        r['props'] = [{ kind: 'house-number', on: 'wall', text: '12B' }];
      }),
      'props[0].text',
      `A house number's text must be 1 to 4 digits, such as "12" (not "12B").`,
    );
  });
});

describe('validateRecipe: the contract additions and the shape of a recipe', () => {
  it('refuses anything but an object', () => {
    for (const bad of [null, 'recipe', 3, [], undefined]) {
      expect(validateRecipe(bad, CAST)).toEqual([
        { path: '', message: 'A recipe must be a JSON object.' },
      ]);
    }
  });

  it('needs a setting, a list of people and a list of props', () => {
    const issues = validateRecipe({ v: 1, people: 'grace', props: {} }, CAST);
    expect(issues.map((i) => i.path)).toEqual(['setting', 'people', 'props']);
    expect(validateRecipe({ v: 1, setting: { kind: 'kitchen' } }, CAST)[0]?.message).toBe(
      'people must be a list (it may be empty).',
    );
    expect(validateRecipe({ v: 1, setting: {}, people: [] }, CAST)[0]?.path).toBe('setting.kind');
  });

  it('accepts three people and six props', () => {
    const three = issuesFor((r) => {
      r['setting'] = { kind: 'discharge-lounge' };
      r['people'] = ['grace', 'amara', 'sam'].map((who, i) => ({ who, at: `chair.${i + 1}` }));
      r['props'] = [];
    });
    expect(three).toEqual([]);
    expect(issuesFor((r) => props(r).push({ kind: 'mug', on: 'coffee-table.top' }))).toEqual([]);
  });

  it('knows the doorstep door is closed unless the recipe opens it', () => {
    const recipe = {
      v: 1,
      setting: { kind: 'doorstep' },
      people: [{ who: 'amara', at: 'doorway' }],
    };
    expect(validateRecipe(recipe, CAST)[0]?.message).toContain(
      `Amara is at "doorway", which the doorstep setting doesn't have.`,
    );
    expect(
      validateRecipe({ ...recipe, setting: { kind: 'doorstep', door: 'open' } }, CAST),
    ).toEqual([]);
  });

  it('allows up to three people and six props', () => {
    const four = issuesFor((r) => {
      r['setting'] = { kind: 'discharge-lounge' };
      r['people'] = ['grace', 'amara', 'sam', 'tom'].map((who, i) => ({
        who,
        at: i < 3 ? `chair.${i + 1}` : 'corner',
      }));
      r['props'] = [];
    });
    expectIssue(four, 'people', 'A recipe has at most 3 people; this one has 4.');
    const seven = issuesFor((r) => {
      for (let i = 0; i < 2; i++) props(r).push({ kind: 'mug', on: 'coffee-table.top' });
    });
    expectIssue(seven, 'props', 'A recipe has at most 6 props; this one has 7.');
  });

  it('refuses unknown top-level fields and free text that is not text', () => {
    expectIssue(
      issuesFor((r) => (r['spot'] = 'x')),
      'spot',
      'The recipe has an unknown field "spot".',
    );
    expectIssue(
      issuesFor((r) => (r['description'] = 3)),
      'description',
      "The recipe's description must be text, not 3.",
    );
  });

  it('checks the subject is in the cast, but not that it is in the picture', () => {
    expect(issuesFor((r) => (r['subject'] = 'grace'))).toEqual([]);
    // Michael fills Edith's moment 3: the subject is Edith, who isn't drawn
    expect(validateRecipe({ ...EDITH_RECIPES['son'], subject: 'edith' }, EDITH_CAST)).toEqual([]);
    expectIssue(
      issuesFor((r) => (r['subject'] = 'bob')),
      'subject',
      'The subject "bob" is not in the cast.',
    );
    expectIssue(
      issuesFor((r) => (r['subject'] = 7)),
      'subject',
      'The subject must be a cast id.',
    );
  });

  it('takes setting.time as "HH:MM" on any setting', () => {
    expect(issuesFor((r) => ((r['setting'] as Json)['time'] = '18:40'))).toEqual([]);
    expect(issuesFor((r) => ((r['setting'] as Json)['time'] = '7:05'))).toEqual([]);
    expectIssue(
      issuesFor((r) => ((r['setting'] as Json)['time'] = '24:00')),
      'setting.time',
      'setting.time must be "HH:MM", such as "18:40" (not "24:00").',
    );
    expectIssue(
      issuesFor((r) => ((r['setting'] as Json)['time'] = 1840)),
      'setting.time',
      '(not 1840)',
    );
  });

  it('accepts wears and without that the look allows', () => {
    expect(validateRecipe(EDITH_RECIPES['wait'], EDITH_CAST)).toEqual([]);
    expect(validateRecipe(EDITH_RECIPES['fall'], EDITH_CAST)).toEqual([]);
    expectIssue(
      issuesFor((r) => (person(r, 0)['wears'] = 'coat')),
      'people[0].wears',
      'Grace\'s wears must be a list of names, not "coat".',
    );
  });

  it('puts one person in one place', () => {
    expectIssue(
      issuesFor((r) => (person(r, 1)['at'] = 'armchair')),
      'people[1].at',
      'The community nurse and Grace are both at "armchair"; one place holds one person.',
    );
  });

  it('refuses the same person twice', () => {
    expectIssue(
      issuesFor((r) => (person(r, 1)['who'] = 'grace')),
      'people[1].who',
      'Grace appears twice.',
    );
  });

  it('refuses a face toward oneself and a target that is oneself', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['toward'] = 'grace')),
      'people[0].toward',
      "Grace can't face themself.",
    );
    expectIssue(
      issuesFor((r) => (person(r, 0)['target'] = 'grace')),
      'people[0].target',
      "Grace can't target themself.",
    );
  });

  it('refuses facing a cast member who is not in the picture', () => {
    expectIssue(
      issuesFor((r) => (person(r, 0)['toward'] = 'amara')),
      'people[0].toward',
      'Grace is toward "amara", which is neither a person here nor a spot.',
    );
  });

  it('counts the hands a headset leaves free', () => {
    const recipe = structuredClone(DEMO_RECIPES['checkin']) as unknown as Json;
    person(recipe, 0)['holds'] = ['mug', 'care-plan'];
    expect(validateRecipe(recipe, DEMO_CAST)).toEqual([]);
    delete person(recipe, 0)['device'];
    delete person(recipe, 0)['bubble'];
    expect(validateRecipe(recipe, DEMO_CAST)[0]?.message).toBe(
      'Sam has no free hand for "care-plan" (the action "phone" and other held things use both).',
    );
  });

  it('needs a bell for ringing one', () => {
    expectIssue(
      issuesFor((r) => (person(r, 1)['action'] = 'ring-bell')),
      'people[1].action',
      'Action "ring-bell" needs a setting with a bell: doorstep.',
    );
  });

  it('never mistakes an Object.prototype name for something the kit knows', () => {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(issuesFor((r) => ((r['setting'] as Json)['kind'] = name))[0]?.path).toBe(
        'setting.kind',
      );
      expect(issuesFor((r) => (person(r, 0)['action'] = name))[0]?.path).toBe('people[0].action');
      expect(issuesFor((r) => (person(r, 0)['expression'] = name))[0]?.path).toBe(
        'people[0].expression',
      );
      expect(issuesFor((r) => (person(r, 0)['at'] = name))[0]?.path).toBe('people[0].at');
      expect(issuesFor((r) => props(r).push({ kind: name, on: 'wall' }))[0]?.path).toBe(
        'props[5].kind',
      );
    }
  });

  it('collects every issue, in recipe order', () => {
    const issues = issuesFor((r) => {
      person(r, 0)['pose'] = 'kneel';
      person(r, 1)['show'] = 'side';
      props(r).push({ kind: 'mug' });
    });
    expect(issues.map((i) => i.path)).toEqual(['people[0].pose', 'people[1].show', 'props[5]']);
  });
});

describe('validateRecipe: the looks of the people drawn', () => {
  const withLook = (look: Record<string, unknown>): CastMember[] =>
    CAST.map((m) => (m.id === 'grace' ? { ...m, look: { ...m.look, ...look } } : m));
  const lookIssues = (look: Record<string, unknown>) =>
    validateRecipe(DEMO_RECIPES['what-matters'], withLook(look));

  it('checks every field of the look, with what the kit knows', () => {
    const cases: [Record<string, unknown>, string, string][] = [
      [
        { height: 1.5 },
        'cast.grace.look.height',
        "Grace's height must be a number from 0.8 to 1.2 (1 is an average adult), not 1.5.",
      ],
      [{ stoop: -1 }, 'cast.grace.look.stoop', "Grace's stoop must be a number from 0 to 1"],
      [
        { build: 'tall' },
        'cast.grace.look.build',
        `Grace's build "tall" isn't one the kit knows: slight, medium, broad.`,
      ],
      [
        { skin: 'brown' },
        'cast.grace.look.skin',
        `Grace's skin must be a colour as "#RRGGBB", not "brown".`,
      ],
      [
        { hair: { style: 'mohawk', colour: '#000000' } },
        'cast.grace.look.hair.style',
        `Grace's hair style "mohawk" isn't one the kit knows: short-curly, long-tied, bun, short, bald, bob.`,
      ],
      [
        { hair: { style: 'bun', color: '#000000' } },
        'cast.grace.look.hair.color',
        `Grace's hair has an unknown field "color". Fields: style, colour.`,
      ],
      [
        { glasses: true },
        'cast.grace.look.glasses',
        "Grace's glasses must be { colour } or false, not true.",
      ],
      [
        { top: { kind: 'coat', colour: '#A2A2FA' } },
        'cast.grace.look.top.kind',
        `Grace's top "coat" isn't one the kit knows: cardigan, tunic, jumper.`,
      ],
      [
        { bottom: 'skirt' },
        'cast.grace.look.bottom',
        "Grace's bottom must be { kind: skirt | trousers, colour }",
      ],
      [
        { accessories: ['hat'] },
        'cast.grace.look.accessories[0]',
        `Grace has the accessory "hat", which the kit doesn't know. Accessories: pendant-alarm.`,
      ],
      [{ eyes: 'blue' }, 'cast.grace.look.eyes', `Grace's look has an unknown field "eyes".`],
    ];
    for (const [look, path, message] of cases) {
      const issues = lookIssues(look);
      expect(issues[0]?.path, JSON.stringify(look)).toBe(path);
      expect(issues[0]?.message).toContain(message);
    }
  });

  it('checks only the looks of the people drawn', () => {
    const cast = CAST.map((m) => (m.id === 'tom' ? { ...m, look: { build: 'tall' } } : m));
    expect(validateRecipe(DEMO_RECIPES['what-matters'], cast)).toEqual([]);
  });

  it('accepts the ends of each range', () => {
    for (const look of [
      { height: 0.8, stoop: 0 },
      { height: 1.2, stoop: 1 },
    ])
      expect(lookIssues(look)).toEqual([]);
    expect(lookIssues({ height: 0.79 })[0]?.path).toBe('cast.grace.look.height');
    expect(lookIssues({ stoop: 1.01 })[0]?.path).toBe('cast.grace.look.stoop');
  });

  it('accepts an empty look: the kit has a default for everything', () => {
    expect(lookIssues({})).toEqual([]);
    const cast = CAST.map((m) => (m.id === 'grace' ? { ...m, look: {} } : m));
    expect(validateRecipe(DEMO_RECIPES['what-matters'], cast)).toEqual([]);
  });

  it('refuses a look that is not an object', () => {
    const cast = CAST.map((m) =>
      m.id === 'grace' ? { ...m, look: [] as unknown as Record<string, unknown> } : m,
    );
    expect(validateRecipe(DEMO_RECIPES['what-matters'], cast)[0]).toEqual({
      path: 'cast.grace.look',
      message: "Grace's look must be a JSON object.",
    });
  });
});

describe('validateRecipe: undefined is absent, as in JSON', () => {
  it('treats a field set to undefined as not there', () => {
    const recipe = {
      ...(DEMO_RECIPES['what-matters'] as unknown as Record<string, unknown>),
      subject: undefined,
      setting: { kind: 'living-room', light: undefined, walls: undefined },
      people: [{ who: 'grace', at: 'armchair', pose: undefined, spot: undefined }],
      props: [{ kind: 'rug', on: 'floor.centre', at: undefined }],
    };
    expect(validateRecipe(recipe, CAST)).toEqual([]);
  });
});

// B106: a baby held in one arm or lying on a surface, a cot that brings its mattress, and night.
describe('validateRecipe: the baby, the cot and night', () => {
  const maja = (person: Json, props: Json[] = [], setting: Json = { kind: 'bedroom' }) =>
    validateRecipe({ v: 1, setting, people: [{ who: 'maja', ...person }], props }, NIGHT_CAST);

  it.each(Object.entries(NIGHT_SCENES))('accepts the night call scene %s', (_name, scene) => {
    expect(validateRecipe(scene.recipe, NIGHT_CAST)).toEqual([]);
  });

  it('holds a baby in one arm and a phone in the other hand', () => {
    const at = { at: 'floor.by-bed', holds: ['baby'] };
    expect(maja({ ...at, action: 'phone', device: 'handset' })).toEqual([]);
    expect(maja({ ...at, action: 'phone', device: 'headset' })).toEqual([]);
    expect(maja({ ...at, action: 'talk', bubble: 'worry' })).toEqual([]);
    expect(maja({ at: 'bed.edge', holds: ['baby'] })).toEqual([]);
    // a baby and a bag, with nothing else in hand
    expect(maja({ at: 'floor.by-bed', holds: ['overnight-bag', 'baby'] })).toEqual([]);
  });

  it('refuses a baby with no free arm for it', () => {
    expectIssue(
      maja({ at: 'floor.by-bed', action: 'phone', holds: ['baby', 'mug'] }),
      'people[0].holds',
      'Maja has no free hand for "mug" (the action "phone" and other held things use both).',
    );
    expectIssue(
      maja({ at: 'floor.by-bed', action: 'write', holds: ['baby'] }),
      'people[0].holds',
      'Maja has no free hand for "baby"',
    );
    expectIssue(
      maja({ at: 'floor.by-bed', holds: ['baby', 'baby', 'mug'] }),
      'people[0].holds',
      'Maja holds 3 things; people have two hands.',
    );
  });

  it('lays a baby on a surface: a bed, a cot, a table', () => {
    const baby = (on: string) => ({ kind: 'baby', on });
    expect(maja({ at: 'bed.edge' }, [baby('bed.top')])).toEqual([]);
    expect(maja({ at: 'bed.edge' }, [{ kind: 'cot', at: 'cot' }, baby('cot.top')])).toEqual([]);
    expect(
      maja({ at: 'bedside.chair' }, [baby('bed.top')], { kind: 'ward', light: 'night' }),
    ).toEqual([]);
    // a cot stands at any floor place, and brings cot.top with it
    expect(
      maja(
        { at: 'armchair', toward: 'cot.top' },
        [{ kind: 'cot', at: 'corner' }, baby('cot.top')],
        {
          kind: 'living-room',
        },
      ),
    ).toEqual([]);
    expect(maja({ at: 'table.chair-left' }, [baby('table.top')], { kind: 'kitchen' })).toEqual([]);
  });

  it('refuses a baby anywhere but on a surface', () => {
    expectIssue(
      maja({ at: 'bed.edge' }, [{ kind: 'baby', at: 'corner' }]),
      'props[0].at',
      `Prop "baby" can't be at "corner" (a floor spot). It can be: on a surface.`,
    );
    expectIssue(
      maja({ at: 'bed.edge' }, [{ kind: 'baby', against: 'wall' }]),
      'props[0].against',
      `Prop "baby" can't be against "wall" (a wall spot). It can be: on a surface.`,
    );
  });

  it('says a cot brings cot.top, when a recipe uses it without one', () => {
    expectIssue(
      maja({ at: 'bed.edge' }, [{ kind: 'baby', on: 'cot.top' }]),
      'props[0].on',
      'Prop "baby" is on "cot.top", which comes with a cot: add { kind: "cot", at: a floor place } to the props. Floor places here: corner, cot, floor.by-bed, floor.centre.',
    );
    expectIssue(
      maja({ at: 'bed.edge', toward: 'cot.top' }),
      'people[0].toward',
      'Maja is toward "cot.top", which comes with a cot',
    );
  });

  it('refuses a cot anywhere but at a floor place, a second cot, and a person on the mattress', () => {
    expectIssue(
      maja({ at: 'bed.edge' }, [{ kind: 'cot', on: 'bed.top' }]),
      'props[0].on',
      `Prop "cot" can't be on "bed.top" (a surface spot). It can be: at a floor.`,
    );
    expectIssue(
      maja({ at: 'bed.edge' }, [
        { kind: 'cot', at: 'cot' },
        { kind: 'cot', at: 'corner' },
      ]),
      'props[1].kind',
      'A recipe has one cot at most, so that "cot.top" names one place; this is the second.',
    );
    expectIssue(
      maja({ at: 'cot.top' }, [{ kind: 'cot', at: 'cot' }]),
      'people[0].at',
      `Maja can't be at "cot.top" (a surface); people go on seats or floor places.`,
    );
    // the mattress is a surface, not a place for a cot of its own
    expectIssue(
      maja({ at: 'bed.edge' }, [
        { kind: 'cot', at: 'cot' },
        { kind: 'baby', at: 'cot.top' },
      ]),
      'props[1].at',
      `Prop "baby" can't be at "cot.top" (a surface spot). It can be: on a surface.`,
    );
  });

  it.each(Object.keys(SETTINGS))('takes night light in the %s', (kind) => {
    const recipe: SceneRecipe = { v: 1, setting: { kind, light: 'night' }, people: [] };
    expect(validateRecipe(recipe, NIGHT_CAST)).toEqual([]);
    // and a clock's time with it, which never gives night by itself
    expect(
      validateRecipe({ ...recipe, setting: { kind, light: 'night', time: '02:14' } }, []),
    ).toEqual([]);
  });
});

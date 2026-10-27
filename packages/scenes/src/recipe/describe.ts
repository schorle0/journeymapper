// describeKit(): the whole recipe vocabulary, read from the kit's own registries so it can't drift
// from what the kit draws, plus a JSON Schema (draft 2020-12) for a v1 recipe, ready to be an MCP
// tool's input schema. The schema checks names and shapes; `validateRecipe` also checks what
// depends on the cast and on the other people (who, toward, target, free hands).
import { KIT_VERSION } from './types.js';
import {
  ACTIONS,
  BUBBLES,
  BUILDS,
  EXPRESSION_ALIASES,
  EXPRESSIONS,
  FRAMINGS,
  GRIPS,
  HAIR,
  HOLDABLE,
  HOUSE_NUMBER_PATTERN,
  LIGHTS,
  LOOK_FIELDS,
  MAX_HELD,
  MAX_PEOPLE,
  MAX_PROPS,
  OUTPUTS,
  POSES,
  PROPS,
  RELATIONS,
  SETTINGS,
  SHOWS,
  TIME_PATTERN,
  WEARABLES,
  posesAt,
} from './vocabulary.js';
import type { Relation, SpotType } from './vocabulary.js';

export interface KitSpot {
  type: SpotType;
  about: string;
  /** The poses a person can take here (the first is the default), or false: not a place for people. */
  people: string[] | false;
  /** The relations props can have to this spot. */
  props: Relation[];
  appears?: 'only when used';
  when?: { door: 'open' };
}

export interface KitVocabulary {
  kit: string;
  recipe: {
    v: 1;
    about: string;
    fields: Record<string, string>;
    setting: Record<string, string>;
    person: Record<string, string>;
    feeling: string;
  };
  settings: Record<
    string,
    { about: string; options: Record<string, string[]>; spots: Record<string, KitSpot> }
  >;
  poses: Record<string, string>;
  actions: Record<string, { about: string; brings: string[]; options: Record<string, string[]> }>;
  props: Record<
    string,
    {
      about: string;
      on: SpotType[];
      against: SpotType[];
      at: SpotType[];
      held: false | { grip: string; hand: string };
      options?: Record<string, string>;
      /** A spot the prop brings with it wherever it stands (a cot's mattress, `cot.top`). */
      offers?: { spot: string; type: SpotType; about: string; props: Relation[] };
    }
  >;
  relations: Record<Relation, string>;
  facing: { toward: string; show: Record<string, string> };
  framings: Record<string, string>;
  outputs: Record<'frame' | 'thumb', { width: number; height: number; about: string }>;
  lights: Record<string, string>;
  bubbles: Record<string, string>;
  expressions: Record<string, { score: number; about: string } | { alias: string }>;
  cast: {
    about: string;
    fields: Record<string, string>;
    hair: Record<string, string>;
    builds: Record<string, string>;
    wearables: Record<string, string>;
  };
  /** A JSON Schema (draft 2020-12) for a v1 recipe. */
  schema: Record<string, unknown>;
}

const RELATION_NAMES = Object.keys(RELATIONS) as Relation[];
const PERSON_PLACES: readonly SpotType[] = ['seat', 'floor'];

/** The relations props can have to a spot of this type. */
const relationsTo = (type: SpotType): Relation[] =>
  RELATION_NAMES.filter((r) => Object.values(PROPS).some((p) => p[r].includes(type)));

function settingSpots(kind: string): Record<string, KitSpot> {
  const def = SETTINGS[kind];
  const out: Record<string, KitSpot> = {};
  for (const [name, s] of Object.entries(def?.spots ?? {})) {
    out[name] = {
      type: s.type,
      about: s.about,
      people: PERSON_PLACES.includes(s.type) ? [...posesAt(s)] : false,
      props: relationsTo(s.type),
      ...(s.optional ? { appears: 'only when used' as const } : {}),
      ...(s.when ? { when: { door: s.when.door } } : {}),
    };
  }
  return out;
}

const DESCRIPTIONS = {
  fields: {
    v: 'always 1',
    frame: 'a short id for the picture, e.g. "ask-for-help"; it also seeds small variations',
    step: 'the blueprint step this picture belongs to (free text)',
    description: 'one sentence of what happens (free text; not drawn)',
    subject:
      "the cast id whose step this is: they take the expression the step's feeling gives, unless the recipe sets their expression (default: the first person)",
    setting: "{ kind, light?, time?, ...the setting's options }",
    framing: 'close (default) or diorama',
    people:
      '[{ who, at, pose?, action?, bubble?, device?, toward?, target?, show?, holds?, expression?, wears?, without? }], up to three',
    props: '[{ kind, on | against | at, text?, time? }], up to six',
  },
  setting: {
    kind: 'one of the settings',
    light: 'morning, afternoon, evening or night; default afternoon, or the light of the time',
    time: '"HH:MM": sets the light (05:00 to 11:59 morning, 12:00 to 17:59 afternoon, otherwise evening) unless light is given, and any wall clock without its own time. A time never gives night: for a night scene set light to night, and the time for a clock',
  },
  person: {
    who: "a cast member's id",
    at: 'a seat or floor spot of the setting',
    pose: 'sit or stand; defaults from the spot (seat → sit, floor → stand)',
    action: 'what they are doing; default none',
    bubble: 'speech bubble content, for actions that take one',
    device: 'for phone: handset (default) or headset',
    toward: 'a person in the frame or a spot to face; the head looks at it',
    target:
      'what the action is aimed at (pointing, watering, reaching), when that differs from toward: a person or a spot',
    wears: `things worn on top of the cast outfit for this picture: ${Object.keys(WEARABLES).join(', ')}`,
    without:
      'cast accessories left off in this picture (e.g. a pendant alarm that is out of reach)',
    pose_note:
      'each spot lists the poses it takes (settings[].spots[].people); the first is the default',
    show: "how the body turns to the camera: face (default), profile or back. With an expression other than neutral, face wins over an action's own facing",
    holds:
      'up to two holdable props; the kit picks the hands (a baby is cradled in the arm further from the camera)',
    expression:
      'how the person feels, on the five-point scale: upset (-2), worried (-1), neutral (0, default), content (+1), happy (+2). smile is an alias of happy',
  },
};

/** The kit's vocabulary and a JSON Schema for a recipe. A fresh copy on each call. */
export function describeKit(): KitVocabulary {
  const settings: KitVocabulary['settings'] = {};
  for (const [kind, def] of Object.entries(SETTINGS)) {
    const options = Object.fromEntries(
      Object.entries(def.options).map(([k, values]) => [k, [...values]]),
    );
    settings[kind] = { about: def.about, options, spots: settingSpots(kind) };
  }
  const actions: KitVocabulary['actions'] = {};
  for (const [k, a] of Object.entries(ACTIONS)) {
    const options: Record<string, string[]> = {};
    for (const [o, values] of Object.entries(a.options ?? {})) options[o] = [...values];
    actions[k] = { about: a.about, brings: [...a.brings], options };
  }
  const props: KitVocabulary['props'] = {};
  for (const [k, p] of Object.entries(PROPS)) {
    props[k] = {
      about: p.about,
      on: [...p.on],
      against: [...p.against],
      at: [...p.at],
      held: p.grip
        ? {
            grip: p.grip,
            hand:
              GRIPS[p.grip].about ??
              (GRIPS[p.grip].prefers === 'near'
                ? 'the hand nearer the camera'
                : 'the hand further from the camera'),
          }
        : false,
      ...(p.options ? { options: { ...p.options } } : {}),
      ...(p.offers ? { offers: { ...p.offers, props: relationsTo(p.offers.type) } } : {}),
    };
  }
  const expressions: KitVocabulary['expressions'] = {};
  for (const [k, e] of Object.entries(EXPRESSIONS)) expressions[k] = { ...e };
  for (const [k, alias] of Object.entries(EXPRESSION_ALIASES)) expressions[k] = { alias };

  const vocab: Omit<KitVocabulary, 'schema'> = {
    kit: KIT_VERSION,
    recipe: {
      v: 1,
      about:
        'A scene recipe: one setting, up to three people and up to six props. Places are named spots the setting provides.',
      fields: { ...DESCRIPTIONS.fields },
      setting: { ...DESCRIPTIONS.setting },
      person: { ...DESCRIPTIONS.person },
      feeling:
        "When a step has a feeling, the recipe's subject (or, when it has none, its first person) takes the expression its score gives: -2 upset, -1 worried, 0 neutral, +1 content, +2 happy. A person whose expression the recipe sets keeps it.",
    },
    settings,
    poses: { ...POSES },
    actions,
    props,
    relations: { ...RELATIONS },
    facing: { toward: 'a person id or a spot name', show: { ...SHOWS } },
    framings: { ...FRAMINGS },
    outputs: {
      frame: { ...OUTPUTS.frame },
      thumb: { ...OUTPUTS.thumb },
    },
    lights: { ...LIGHTS },
    bubbles: { ...BUBBLES },
    expressions,
    cast: {
      about:
        'A cast member: { id, name, role, look }. Recipes name people by id. The look holds the fields below. Colours are sRGB hex ("#RRGGBB"); anything about as dark as navy is drawn as navy.',
      fields: { ...LOOK_FIELDS },
      hair: { ...HAIR },
      builds: { ...BUILDS },
      wearables: { ...WEARABLES },
    },
  };
  return { ...vocab, schema: schema(vocab) };
}

function schema(v: Omit<KitVocabulary, 'schema'>): Record<string, unknown> {
  const actionsWith = (option: 'bubble' | 'device') =>
    Object.keys(ACTIONS).filter((a) => ACTIONS[a]?.options?.[option]);
  const allBubbles = [...new Set(Object.values(ACTIONS).flatMap((a) => a.options?.bubble ?? []))];
  const person = {
    type: 'object',
    required: ['who', 'at'],
    additionalProperties: false,
    properties: {
      who: { type: 'string', description: v.recipe.person['who'] },
      at: { type: 'string', description: v.recipe.person['at'] },
      pose: { enum: Object.keys(POSES), description: v.recipe.person['pose'] },
      action: { enum: Object.keys(ACTIONS), description: v.recipe.person['action'] },
      bubble: {
        enum: allBubbles,
        description: `${v.recipe.person['bubble'] ?? ''} (${actionsWith('bubble').join(', ')})`,
      },
      device: { enum: ['handset', 'headset'], description: v.recipe.person['device'] },
      toward: { type: 'string', description: v.recipe.person['toward'] },
      show: { enum: Object.keys(SHOWS), description: v.recipe.person['show'] },
      holds: {
        type: 'array',
        maxItems: MAX_HELD,
        items: { enum: [...HOLDABLE] },
        description: v.recipe.person['holds'],
      },
      expression: {
        enum: [...Object.keys(EXPRESSIONS), ...Object.keys(EXPRESSION_ALIASES)],
        description: v.recipe.person['expression'],
      },
      wears: {
        type: 'array',
        items: { enum: Object.keys(WEARABLES) },
        description: v.recipe.person['wears'],
      },
      without: {
        type: 'array',
        items: { enum: Object.keys(WEARABLES) },
        description: v.recipe.person['without'],
      },
      target: { type: 'string', description: v.recipe.person['target'] },
    },
  };
  const prop = {
    type: 'object',
    required: ['kind'],
    additionalProperties: false,
    properties: {
      kind: { enum: Object.keys(PROPS) },
      on: { type: 'string' },
      against: { type: 'string' },
      at: { type: 'string' },
      text: { type: 'string', pattern: HOUSE_NUMBER_PATTERN, description: 'house-number only' },
      time: { type: 'string', pattern: TIME_PATTERN, description: 'wall-clock only' },
    },
    oneOf: [{ required: ['on'] }, { required: ['against'] }, { required: ['at'] }],
  };
  const settingKinds = Object.keys(SETTINGS);
  const time = { type: 'string', pattern: TIME_PATTERN, description: v.recipe.setting['time'] };
  const settingProps: Record<string, unknown> = {
    kind: { enum: settingKinds },
    light: { enum: Object.keys(LIGHTS) },
    time,
  };
  const optionValues: Record<string, string[]> = {};
  for (const s of Object.values(SETTINGS)) {
    for (const [k, values] of Object.entries(s.options)) {
      if (k === 'light') continue;
      optionValues[k] = [...new Set([...(optionValues[k] ?? []), ...values])];
    }
  }
  for (const [k, values] of Object.entries(optionValues)) settingProps[k] = { enum: values };
  // per setting: its own options and spot names
  const perSetting = settingKinds.map((kind) => {
    const spots = v.settings[kind]?.spots ?? {};
    const places = Object.keys(spots).filter((n) => spots[n]?.people);
    // and the spots props bring, where the setting has a place for the prop that brings them
    const offered = Object.values(PROPS).flatMap((p) =>
      p.offers &&
      RELATION_NAMES.some((r) => Object.values(spots).some((sp) => p[r].includes(sp.type)))
        ? [p.offers.spot]
        : [],
    );
    const anySpot = [...Object.keys(spots).filter((n) => spots[n]?.props.length), ...offered];
    const options = Object.fromEntries(
      Object.entries(SETTINGS[kind]?.options ?? {}).map(([k, values]) => [
        k,
        { enum: [...values] },
      ]),
    );
    return {
      if: { properties: { setting: { properties: { kind: { const: kind } } } } },
      then: {
        properties: {
          setting: {
            properties: { kind: true, time: true, ...options },
            additionalProperties: false,
          },
          people: { items: { properties: { at: { enum: places } } } },
          props: {
            items: {
              properties: {
                on: { enum: anySpot },
                against: { enum: anySpot },
                at: { enum: anySpot },
              },
            },
          },
        },
      },
    };
  });
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: 'journeymapper/scene-recipe/v1',
    title: 'Scene recipe v1',
    description: v.recipe.about,
    type: 'object',
    required: ['v', 'setting', 'people'],
    additionalProperties: false,
    properties: {
      v: { const: 1 },
      frame: { type: 'string' },
      step: { type: 'string' },
      description: { type: 'string' },
      subject: { type: 'string', description: v.recipe.fields['subject'] },
      setting: { type: 'object', required: ['kind'], properties: settingProps },
      framing: { enum: Object.keys(FRAMINGS) },
      people: { type: 'array', maxItems: MAX_PEOPLE, items: person },
      props: { type: 'array', maxItems: MAX_PROPS, items: prop },
    },
    allOf: perSetting,
  };
}

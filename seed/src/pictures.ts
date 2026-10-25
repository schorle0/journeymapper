import type { CastMember, Id, SceneRecipe } from '@journeymapper/model';

// The demo's cast and the eight scene pictures of the frailty journey (VISUAL-CONTRACT 8). They
// are the picture tests' cast and recipes (M8-S4 and M8-S5, kit 1.2.0), which
// `packages/scenes/src/fixtures/reference.ts` keeps as test data, with the cast's ids swapped for
// the seed's and one change: Grace's own `expression` is left out of the five steps where she
// has a feeling, so the picture follows the feeling (VISUAL-CONTRACT 3.3). Each feeling's score
// gives the expression the picture tests chose for that step, so nothing is drawn differently.
// The three steps with no feeling keep the expression the recipe sets.
//
// Everything here is made up. The model checks a recipe's shape and the people it names; the kit
// checks the rest (`validateRecipe`), which the seed's tests do for every picture.

/** The people of the demo's pictures. A cast member's id is `cast.<key>` in the seed's scheme. */
export const CAST_KEYS = ['grace', 'amara', 'nurse', 'sam', 'tom'] as const;

export type CastKey = (typeof CAST_KEYS)[number];

/** The seed's id for each cast member, by key. */
export type CastIds = Readonly<Record<CastKey, Id>>;

export interface CastSpec {
  key: CastKey;
  name: string;
  role: string;
  look: CastMember['look'];
}

export const FRAILTY_CAST: readonly CastSpec[] = [
  {
    key: 'grace',
    name: 'Grace',
    role: 'Older person',
    look: {
      about: 'Woman in her early 80s, slight, a little stooped, walks with a stick.',
      height: 0.95,
      build: 'slight',
      stoop: 0.3,
      skin: '#8D5524',
      hair: { style: 'short-curly', colour: '#E4E4EC' },
      glasses: { colour: '#0E1233' },
      top: { kind: 'cardigan', colour: '#A2A2FA' },
      bottom: { kind: 'skirt', colour: '#0E1233' },
      shoes: '#5C3A21',
    },
  },
  {
    key: 'amara',
    name: 'Amara',
    role: 'Daughter and carer',
    look: {
      about: "Woman in her 50s, Grace's daughter.",
      height: 1,
      build: 'medium',
      stoop: 0,
      skin: '#8D5524',
      hair: { style: 'long-tied', colour: '#2B1D14' },
      glasses: false,
      top: { kind: 'jumper', colour: '#9BEBA4' },
      bottom: { kind: 'trousers', colour: '#3D4A7A' },
      shoes: '#FFFDFD',
    },
  },
  {
    key: 'nurse',
    name: 'The community nurse',
    role: 'Community nurse',
    look: {
      about: 'Woman in her 30s in a navy-trimmed blue tunic.',
      height: 1,
      build: 'medium',
      stoop: 0,
      skin: '#F1C27D',
      hair: { style: 'bun', colour: '#6B4226' },
      glasses: false,
      top: { kind: 'tunic', colour: '#8AB4FB', trim: '#0E1233' },
      bottom: { kind: 'trousers', colour: '#0E1233' },
      shoes: '#141414',
    },
  },
  {
    key: 'sam',
    name: 'Sam',
    role: 'Community link worker',
    look: {
      about: 'Man in his 40s.',
      height: 1.05,
      build: 'broad',
      stoop: 0,
      skin: '#C68642',
      hair: { style: 'short', colour: '#1F1A1A' },
      glasses: false,
      top: { kind: 'jumper', colour: '#F89482' },
      bottom: { kind: 'trousers', colour: '#3D4A7A' },
      shoes: '#5C3A21',
    },
  },
  {
    key: 'tom',
    name: 'Tom',
    role: 'Frailty nurse',
    look: {
      about: 'Man in his 50s, bald with a short grey beard.',
      height: 1.03,
      build: 'broad',
      stoop: 0.05,
      skin: '#E0AC69',
      hair: { style: 'bald', colour: '#B8B8C4' },
      beard: { colour: '#B8B8C4' },
      glasses: false,
      top: { kind: 'tunic', colour: '#0E1233', trim: '#FFFDFD' },
      bottom: { kind: 'trousers', colour: '#0E1233' },
      shoes: '#0E1233',
    },
  },
];

/** A step's picture: what it shows, in words, and the recipe the kit draws it from. */
export interface SceneSpec {
  /** What the picture shows: its description, read by screen readers and agents. */
  description: string;
  /** The recipe, with the people named by the seed's cast ids. */
  recipe: (cast: CastIds) => SceneRecipe;
}

/** What a scene says about itself; its step, description and `v` come with `scene`. */
interface SceneBody {
  setting: SceneRecipe['setting'];
  people: SceneRecipe['people'];
  props: SceneRecipe['props'];
}

/**
 * A scene for a step. The recipe's `frame` seeds the kit's small random variations, and its `step`
 * and `description` are the free-text fields the kit reads as notes (they aren't drawn).
 */
function scene(
  step: string,
  frame: string,
  description: string,
  body: (cast: CastIds) => SceneBody,
): [step: string, spec: SceneSpec] {
  return [
    step,
    { description, recipe: (cast) => ({ v: 1, frame, step, description, ...body(cast) }) },
  ];
}

/**
 * The pictures, by the title of the step each one belongs to: the five steps in the person lane
 * and three frontstage steps.
 */
export const FRAILTY_SCENES: Readonly<Record<string, SceneSpec>> = Object.fromEntries([
  scene(
    'Keep up daily routines',
    'routines',
    'Grace waters the plant on the stand by her kitchen window, her stick in her other hand, pleased to keep her routine.',
    (cast) => ({
      setting: { kind: 'kitchen', light: 'morning' },
      people: [
        {
          who: cast.grace,
          at: 'side-table.behind',
          action: 'water',
          toward: 'side-table.top',
          holds: ['walking-stick'],
        },
      ],
      props: [
        { kind: 'plant', on: 'side-table.top' },
        { kind: 'plant', on: 'window.sill' },
        { kind: 'mug', on: 'counter.top' },
      ],
    }),
  ),
  scene(
    'Ask for help',
    'ask-for-help',
    'Grace sits at her kitchen table and phones for help, her stick against the chair.',
    (cast) => ({
      setting: { kind: 'kitchen', light: 'morning' },
      people: [
        {
          who: cast.grace,
          at: 'table.chair-left',
          action: 'phone',
          bubble: 'question',
          toward: 'table.top',
        },
      ],
      props: [
        { kind: 'pill-organiser', on: 'table.top' },
        { kind: 'mug', on: 'table.top' },
        { kind: 'walking-stick', against: 'table.chair-left' },
        { kind: 'plant', on: 'window.sill' },
      ],
    }),
  ),
  scene(
    'Tell the team what matters',
    'what-matters',
    'In her living room, Grace tells the nurse what matters to her while the nurse takes notes.',
    (cast) => ({
      setting: { kind: 'living-room', light: 'afternoon' },
      people: [
        { who: cast.grace, at: 'armchair', action: 'talk', bubble: 'heart', toward: cast.nurse },
        {
          who: cast.nurse,
          at: 'chair',
          action: 'write',
          toward: cast.grace,
          expression: 'content',
        },
      ],
      props: [
        { kind: 'walking-stick', against: 'armchair' },
        { kind: 'tea-set', on: 'coffee-table.top' },
        { kind: 'photo-frame', on: 'sideboard.top' },
        { kind: 'lamp', at: 'corner' },
        { kind: 'rug', on: 'floor.centre' },
      ],
    }),
  ),
  scene(
    'Say when things get harder',
    'harder',
    'Grace, in her armchair, tells Amara that things are getting harder; Amara sits close and reaches out a hand.',
    (cast) => ({
      setting: { kind: 'living-room', light: 'evening' },
      people: [
        { who: cast.grace, at: 'armchair', action: 'talk', bubble: 'worry', toward: cast.amara },
        {
          who: cast.amara,
          at: 'pouffe',
          action: 'reach-out',
          toward: cast.grace,
          expression: 'worried',
        },
      ],
      props: [
        { kind: 'walking-stick', against: 'armchair' },
        { kind: 'lamp', at: 'corner' },
        { kind: 'rug', on: 'floor.centre' },
        { kind: 'photo-frame', on: 'sideboard.top' },
      ],
    }),
  ),
  scene(
    'Settle back at home',
    'settle-home',
    'Grace arrives home with her bag and her stick, and Amara opens the front door to welcome her.',
    (cast) => ({
      setting: { kind: 'doorstep', light: 'afternoon', door: 'open' },
      people: [
        {
          who: cast.grace,
          at: 'path',
          toward: cast.amara,
          holds: ['overnight-bag', 'walking-stick'],
        },
        {
          who: cast.amara,
          at: 'doorway',
          action: 'welcome',
          toward: cast.grace,
          expression: 'happy',
        },
      ],
      props: [
        { kind: 'plant-pot', at: 'step.left' },
        { kind: 'house-number', on: 'wall', text: '12' },
      ],
    }),
  ),
  scene(
    'Make a friendly check-in call',
    'checkin',
    'Sam, the community link worker, makes a friendly check-in call from his desk, smiling, with a mug of tea.',
    (cast) => ({
      setting: { kind: 'office', light: 'morning' },
      people: [
        {
          who: cast.sam,
          at: 'desk.chair',
          action: 'phone',
          bubble: 'dots',
          device: 'headset',
          expression: 'happy',
        },
      ],
      props: [
        { kind: 'mug', on: 'desk.top' },
        { kind: 'laptop', on: 'desk.top' },
      ],
    }),
  ),
  scene(
    'Visit at home each week',
    'visit',
    "The community nurse, with her bag, rings the bell at Grace's front door.",
    (cast) => ({
      setting: { kind: 'doorstep', light: 'morning', door: 'closed' },
      people: [
        {
          who: cast.nurse,
          at: 'step',
          action: 'ring-bell',
          toward: 'door',
          holds: ['nurse-bag'],
          expression: 'content',
        },
      ],
      props: [
        { kind: 'plant-pot', at: 'step.right' },
        { kind: 'house-number', on: 'wall', text: '12' },
      ],
    }),
  ),
  scene(
    'Review the plan together',
    'plan',
    'Tom, the frailty nurse, and Grace sit at her kitchen table; he points to her care plan and they talk it through.',
    (cast) => ({
      setting: { kind: 'kitchen', light: 'afternoon' },
      people: [
        { who: cast.grace, at: 'table.chair-left', toward: cast.tom, expression: 'content' },
        {
          who: cast.tom,
          at: 'table.chair-right',
          action: 'point',
          toward: cast.grace,
          target: 'table.top',
          expression: 'content',
        },
      ],
      props: [
        { kind: 'care-plan', on: 'table.top' },
        { kind: 'mug', on: 'table.top' },
        { kind: 'walking-stick', against: 'table.chair-left' },
        { kind: 'plant', on: 'window.sill' },
      ],
    }),
  ),
]);

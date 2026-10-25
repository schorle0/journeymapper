// The picture tests reference recipes and casts (kit 1.2.0, M8-S4 to M8-S6), with each cast
// converted to the model shape { id, name, role, look }. Test data only; not built.
import type { CastMember, SceneRecipe } from '../recipe/types.js';

/** The demo cast: Grace, Amara, the community nurse, Sam and Tom. */
export const DEMO_CAST: CastMember[] = [
  {
    id: 'grace',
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
    id: 'amara',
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
    id: 'nurse',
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
    id: 'sam',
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
    id: 'tom',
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

/** The demo eight frames, in the order of the journey. */
export const DEMO_RECIPES: Record<string, SceneRecipe> = {
  routines: {
    v: 1,
    frame: 'routines',
    step: 'Keep up daily routines',
    description:
      'Grace waters the plant on the stand by her kitchen window, her stick in her other hand, pleased to keep her routine.',
    setting: { kind: 'kitchen', light: 'morning' },
    people: [
      {
        who: 'grace',
        at: 'side-table.behind',
        action: 'water',
        toward: 'side-table.top',
        holds: ['walking-stick'],
        expression: 'content',
      },
    ],
    props: [
      { kind: 'plant', on: 'side-table.top' },
      { kind: 'plant', on: 'window.sill' },
      { kind: 'mug', on: 'counter.top' },
    ],
  },
  'ask-for-help': {
    v: 1,
    frame: 'ask-for-help',
    step: 'Ask for help',
    description:
      'Grace sits at her kitchen table and phones for help, her stick against the chair.',
    setting: { kind: 'kitchen', light: 'morning' },
    people: [
      {
        who: 'grace',
        at: 'table.chair-left',
        action: 'phone',
        bubble: 'question',
        toward: 'table.top',
        expression: 'upset',
      },
    ],
    props: [
      { kind: 'pill-organiser', on: 'table.top' },
      { kind: 'mug', on: 'table.top' },
      { kind: 'walking-stick', against: 'table.chair-left' },
      { kind: 'plant', on: 'window.sill' },
    ],
  },
  'what-matters': {
    v: 1,
    frame: 'what-matters',
    step: 'Tell the team what matters',
    description:
      'In her living room, Grace tells the nurse what matters to her while the nurse takes notes.',
    setting: { kind: 'living-room', light: 'afternoon' },
    people: [
      {
        who: 'grace',
        at: 'armchair',
        action: 'talk',
        bubble: 'heart',
        toward: 'nurse',
        expression: 'content',
      },
      { who: 'nurse', at: 'chair', action: 'write', toward: 'grace', expression: 'content' },
    ],
    props: [
      { kind: 'walking-stick', against: 'armchair' },
      { kind: 'tea-set', on: 'coffee-table.top' },
      { kind: 'photo-frame', on: 'sideboard.top' },
      { kind: 'lamp', at: 'corner' },
      { kind: 'rug', on: 'floor.centre' },
    ],
  },
  harder: {
    v: 1,
    frame: 'harder',
    step: 'Say when things get harder',
    description:
      'Grace, in her armchair, tells Amara that things are getting harder; Amara sits close and reaches out a hand.',
    setting: { kind: 'living-room', light: 'evening' },
    people: [
      {
        who: 'grace',
        at: 'armchair',
        action: 'talk',
        bubble: 'worry',
        toward: 'amara',
        expression: 'worried',
      },
      { who: 'amara', at: 'pouffe', action: 'reach-out', toward: 'grace', expression: 'worried' },
    ],
    props: [
      { kind: 'walking-stick', against: 'armchair' },
      { kind: 'lamp', at: 'corner' },
      { kind: 'rug', on: 'floor.centre' },
      { kind: 'photo-frame', on: 'sideboard.top' },
    ],
  },
  'settle-home': {
    v: 1,
    frame: 'settle-home',
    step: 'Settle back at home',
    description:
      'Grace arrives home with her bag and her stick, and Amara opens the front door to welcome her.',
    setting: { kind: 'doorstep', light: 'afternoon', door: 'open' },
    people: [
      {
        who: 'grace',
        at: 'path',
        toward: 'amara',
        holds: ['overnight-bag', 'walking-stick'],
        expression: 'neutral',
      },
      { who: 'amara', at: 'doorway', action: 'welcome', toward: 'grace', expression: 'happy' },
    ],
    props: [
      { kind: 'plant-pot', at: 'step.left' },
      { kind: 'house-number', on: 'wall', text: '12' },
    ],
  },
  checkin: {
    v: 1,
    frame: 'checkin',
    step: 'Make a friendly check-in call',
    description:
      'Sam, the community link worker, makes a friendly check-in call from his desk, smiling, with a mug of tea.',
    setting: { kind: 'office', light: 'morning' },
    people: [
      {
        who: 'sam',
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
  },
  visit: {
    v: 1,
    frame: 'visit',
    step: 'Visit at home each week',
    description: "The community nurse, with her bag, rings the bell at Grace's front door.",
    setting: { kind: 'doorstep', light: 'morning', door: 'closed' },
    people: [
      {
        who: 'nurse',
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
  },
  plan: {
    v: 1,
    frame: 'plan',
    step: 'Review the plan together',
    description:
      'Tom, the frailty nurse, and Grace sit at her kitchen table; he points to her care plan and they talk it through.',
    setting: { kind: 'kitchen', light: 'afternoon' },
    people: [
      { who: 'grace', at: 'table.chair-left', toward: 'tom', expression: 'content' },
      {
        who: 'tom',
        at: 'table.chair-right',
        action: 'point',
        toward: 'grace',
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
  },
};

/** Edith lived journey cast: her own four, and the community nurse from the demo cast. */
export const EDITH_CAST: CastMember[] = [
  ...DEMO_CAST.filter((m) => m.id === 'nurse'),
  ...[
    {
      id: 'edith',
      name: 'Edith',
      role: 'Person (lived journey)',
      look: {
        about:
          'Woman, 87 (a pseudonym for a participant). Lives alone, walks with a stick, wears a personal alarm.',
        height: 0.95,
        build: 'slight',
        stoop: 0.25,
        skin: '#F1C27D',
        hair: { style: 'bob', colour: '#F4F4F8' },
        glasses: false,
        top: { kind: 'cardigan', colour: '#80C2BE' },
        bottom: { kind: 'trousers', colour: '#9A9DAA' },
        shoes: '#3D4A7A',
        coat: { colour: '#D9B48A' },
        accessories: ['pendant-alarm'],
      },
    },
    {
      id: 'michael',
      name: 'Michael',
      role: 'Son',
      look: {
        about: "Man in his 50s, Edith's son. Works full time.",
        height: 1.05,
        build: 'medium',
        stoop: 0,
        skin: '#F1C27D',
        hair: { style: 'short', colour: '#8B7B6E' },
        glasses: false,
        top: { kind: 'jumper', colour: '#0E1233' },
        bottom: { kind: 'trousers', colour: '#B8A890' },
        shoes: '#5C3A21',
      },
    },
    {
      id: 'ward-nurse',
      name: 'The ward nurse',
      role: 'Ward nurse',
      look: {
        about: 'Woman in her 40s in a lavender ward tunic.',
        height: 1,
        build: 'medium',
        stoop: 0,
        skin: '#7B4A2A',
        hair: { style: 'long-tied', colour: '#1F1A1A' },
        glasses: false,
        top: { kind: 'tunic', colour: '#A2A2FA', trim: '#0E1233' },
        bottom: { kind: 'trousers', colour: '#0E1233' },
        shoes: '#FFFDFD',
      },
    },
    {
      id: 'carer',
      name: 'The home carer',
      role: 'Home carer',
      look: {
        about: "Man in his 20s in a green carer's tunic.",
        height: 1.02,
        build: 'medium',
        stoop: 0,
        skin: '#E0AC69',
        hair: { style: 'short', colour: '#2B1D14' },
        glasses: false,
        top: { kind: 'tunic', colour: '#9BEBA4', trim: '#0E1233' },
        bottom: { kind: 'trousers', colour: '#3D4A7A' },
        shoes: '#0E1233',
      },
    },
  ],
];

/** Edith nine moments, in her order, with the feeling of each. */
export const EDITH_MOMENTS: { key: string; feeling: -2 | -1 | 0 | 1 | 2 }[] = [
  { key: 'dizzy', feeling: -1 },
  { key: 'gp', feeling: -2 },
  { key: 'son', feeling: 0 },
  { key: 'nurse', feeling: 1 },
  { key: 'fall', feeling: -2 },
  { key: 'ward', feeling: 1 },
  { key: 'wait', feeling: -1 },
  { key: 'home', feeling: -1 },
  { key: 'plan', feeling: 1 },
];

export const EDITH_RECIPES: Record<string, SceneRecipe> = {
  dizzy: {
    v: 1,
    frame: 'edith-dizzy',
    step: 'Feels dizzy getting out of bed',
    description:
      'Monday 07:30. Edith feels dizzy getting out of bed and sits back down on the edge of it.',
    setting: { kind: 'bedroom', light: 'morning' },
    people: [{ who: 'edith', at: 'bed.edge', action: 'hold-head', expression: 'worried' }],
    props: [
      { kind: 'walking-stick', against: 'bed.edge' },
      { kind: 'table-lamp', on: 'bedside.top' },
      { kind: 'rug', on: 'floor.centre' },
    ],
  },
  gp: {
    v: 1,
    frame: 'edith-gp',
    step: 'Rings the GP',
    description:
      'Monday 18:40. Edith rings the GP from her kitchen; the surgery has closed and a recorded message plays.',
    setting: { kind: 'kitchen', light: 'evening', walls: 'lavender' },
    people: [
      {
        who: 'edith',
        at: 'table.chair-left',
        action: 'phone',
        toward: 'window.sill',
        expression: 'upset',
      },
    ],
    props: [
      { kind: 'wall-clock', on: 'wall', time: '18:40' },
      { kind: 'mug', on: 'table.top' },
      { kind: 'walking-stick', against: 'table.chair-left' },
      { kind: 'plant', on: 'window.sill' },
    ],
  },
  son: {
    v: 1,
    frame: 'edith-son',
    step: 'Her son rings 111',
    description:
      'Monday 19:10. Michael rings 111 for his mother from his desk at work. Edith is not in this picture.',
    setting: { kind: 'office', light: 'evening', walls: 'pink' },
    people: [
      {
        who: 'michael',
        at: 'desk.chair',
        action: 'phone',
        bubble: 'question',
        expression: 'worried',
      },
    ],
    props: [
      { kind: 'laptop', on: 'desk.top' },
      { kind: 'mug', on: 'desk.top' },
      { kind: 'wall-clock', on: 'wall', time: '19:10' },
    ],
  },
  nurse: {
    v: 1,
    frame: 'edith-nurse',
    step: 'A rapid response nurse visits',
    description:
      'Tuesday 10:00. A rapid response nurse visits, checks Edith over and leaves a number.',
    setting: { kind: 'living-room', light: 'morning', walls: 'blue', armchair: 'yellow' },
    people: [
      { who: 'edith', at: 'armchair', toward: 'nurse', expression: 'content' },
      { who: 'nurse', at: 'pouffe', action: 'reach-out', toward: 'edith', expression: 'content' },
    ],
    props: [
      { kind: 'walking-stick', against: 'armchair' },
      { kind: 'lamp', at: 'corner' },
      { kind: 'rug', on: 'floor.centre' },
      { kind: 'photo-frame', on: 'sideboard.top' },
    ],
  },
  fall: {
    v: 1,
    frame: 'edith-fall',
    step: 'Falls in the bathroom',
    description:
      'Thursday 06:15. Edith falls in the bathroom and waits on the floor until her carer comes. Her alarm pendant is on the basin, out of reach.',
    setting: { kind: 'bathroom', light: 'morning' },
    people: [
      {
        who: 'edith',
        at: 'floor.by-bath',
        pose: 'sit-floor',
        toward: 'sink.top',
        expression: 'upset',
        without: ['pendant-alarm'],
      },
    ],
    props: [
      { kind: 'pendant-alarm', on: 'sink.top' },
      { kind: 'walking-stick', on: 'floor.centre' },
    ],
  },
  ward: {
    v: 1,
    frame: 'edith-ward',
    step: 'Asked what matters on the ward',
    description: '5 to 11 September. On the ward, a nurse asks Edith what matters to her.',
    setting: { kind: 'ward', light: 'afternoon' },
    people: [
      {
        who: 'edith',
        at: 'bed',
        pose: 'sit-up',
        action: 'talk',
        bubble: 'heart',
        toward: 'ward-nurse',
        expression: 'content',
      },
      { who: 'ward-nurse', at: 'bedside', action: 'write', toward: 'edith', expression: 'content' },
    ],
    props: [
      { kind: 'mug', on: 'cabinet.top' },
      { kind: 'plant', on: 'cabinet.top' },
    ],
  },
  wait: {
    v: 1,
    frame: 'edith-wait',
    step: 'Waits for medicines and transport',
    description:
      'Thursday 12 September. In her coat, with her bag, Edith waits six hours in the discharge lounge for medicines and transport.',
    setting: { kind: 'discharge-lounge', light: 'afternoon' },
    people: [
      { who: 'edith', at: 'chair.2', toward: 'wall', expression: 'worried', wears: ['coat'] },
    ],
    props: [
      { kind: 'wall-clock', on: 'wall', time: '17:30' },
      { kind: 'overnight-bag', at: 'floor.by-chairs' },
      { kind: 'walking-stick', against: 'chair.2' },
    ],
  },
  home: {
    v: 1,
    frame: 'edith-home',
    step: 'First morning home',
    description:
      "Friday 08:00. Edith's first morning home; she watches the clock, the door shut, until the carers come at 11.",
    setting: { kind: 'kitchen', light: 'morning', walls: 'lavender', door: 'closed' },
    people: [{ who: 'edith', at: 'table.chair-left', toward: 'wall', expression: 'worried' }],
    props: [
      { kind: 'wall-clock', on: 'wall', time: '08:00' },
      { kind: 'mug', on: 'table.top' },
      { kind: 'pill-organiser', on: 'table.top' },
      { kind: 'walking-stick', against: 'table.chair-left' },
    ],
  },
  plan: {
    v: 1,
    frame: 'edith-plan',
    step: 'Agree a plan with the community nurse',
    description: 'Monday 16 September. The community nurse visits and she and Edith agree a plan.',
    setting: { kind: 'living-room', light: 'afternoon', walls: 'blue', armchair: 'yellow' },
    people: [
      { who: 'edith', at: 'armchair', toward: 'nurse', expression: 'content' },
      {
        who: 'nurse',
        at: 'chair',
        action: 'point',
        toward: 'edith',
        target: 'coffee-table.top',
        expression: 'content',
      },
    ],
    props: [
      { kind: 'care-plan', on: 'coffee-table.top' },
      { kind: 'mug', on: 'coffee-table.top' },
      { kind: 'walking-stick', against: 'armchair' },
      { kind: 'lamp', at: 'corner' },
      { kind: 'rug', on: 'floor.centre' },
    ],
  },
};

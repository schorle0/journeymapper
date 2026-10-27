// The LinkedIn demo's night call (demo/linkedin/STORY.md, B106): its cast and the seven scenes, as
// the kit's builder wrote them for the look check of the baby, the cot and night light. Test data
// only; not built.
import type { CastMember, Expression, SceneRecipe } from '../recipe/types.js';

/** Maja (the parent), Lene (the night call nurse) and Omar (the children's emergency doctor). */
export const NIGHT_CAST: CastMember[] = [
  {
    id: 'maja',
    name: 'Maja',
    role: 'Parent',
    look: {
      about:
        'About 30, dark brown hair in a loose bun, light brown skin, a grey sweatshirt over pyjamas.',
      height: 0.98,
      build: 'medium',
      skin: '#C68642',
      hair: { style: 'bun', colour: '#2B1D14' },
      glasses: false,
      top: { kind: 'jumper', colour: '#9A9DAA' },
      bottom: { kind: 'trousers', colour: '#A2A2FA' },
      shoes: '#FEE7E2',
    },
  },
  {
    id: 'lene',
    name: 'Lene',
    role: 'Call nurse (nights)',
    look: {
      about: 'About 50, short grey-blond hair, light skin, glasses, a navy top.',
      height: 1,
      build: 'medium',
      skin: '#F1C27D',
      hair: { style: 'short', colour: '#B8A890' },
      glasses: { colour: '#0E1233' },
      top: { kind: 'jumper', colour: '#3D4A7A' },
      bottom: { kind: 'trousers', colour: '#3D4A7A' },
      shoes: '#5C3A21',
    },
  },
  {
    id: 'omar',
    name: 'Omar',
    role: "Children's emergency doctor",
    look: {
      about: 'About 40, short black hair and beard, brown skin, light blue scrubs.',
      height: 1.04,
      build: 'medium',
      skin: '#8D5524',
      hair: { style: 'short', colour: '#1F1A1A' },
      beard: { colour: '#1F1A1A' },
      glasses: false,
      top: { kind: 'tunic', colour: '#8AB4FB', trim: '#EAF1FE' },
      bottom: { kind: 'trousers', colour: '#8AB4FB' },
      shoes: '#FFFDFD',
    },
  },
];

/** The seven scenes, in the journey's order, with the expression the parent's feeling gives. */
export const NIGHT_SCENES: Record<string, { recipe: SceneRecipe; expression?: Expression }> = {
  notice: {
    expression: 'upset',
    recipe: {
      v: 1,
      frame: 'notice',
      step: 'Notice the baby is hot and crying',
      subject: 'maja',
      setting: { kind: 'bedroom', light: 'night' },
      people: [{ who: 'maja', at: 'bed.edge', holds: ['baby'] }],
      props: [
        { kind: 'table-lamp', on: 'bedside.top' },
        { kind: 'cot', at: 'cot' },
      ],
    },
  },
  call: {
    expression: 'worried',
    recipe: {
      v: 1,
      frame: 'call',
      step: 'Call the helpline',
      subject: 'maja',
      setting: { kind: 'bedroom', light: 'night' },
      people: [
        { who: 'maja', at: 'floor.by-bed', action: 'phone', device: 'handset', holds: ['baby'] },
      ],
      props: [
        { kind: 'table-lamp', on: 'bedside.top' },
        { kind: 'cot', at: 'cot' },
      ],
    },
  },
  answer: {
    expression: 'neutral',
    recipe: {
      v: 1,
      frame: 'answer',
      step: "Answer the nurse's questions",
      subject: 'maja',
      setting: { kind: 'living-room', light: 'night' },
      people: [
        { who: 'maja', at: 'armchair', action: 'phone', device: 'handset', holds: ['baby'] },
      ],
      props: [
        { kind: 'lamp', at: 'corner' },
        { kind: 'rug', on: 'floor.centre' },
      ],
    },
  },
  clinic: {
    expression: 'worried',
    recipe: {
      v: 1,
      frame: 'clinic',
      step: 'Go to the clinic at the booked time',
      subject: 'maja',
      setting: { kind: 'doorstep', light: 'night', door: 'open' },
      people: [{ who: 'maja', at: 'path', holds: ['baby', 'overnight-bag'], wears: ['coat'] }],
      props: [
        { kind: 'plant-pot', at: 'step.left' },
        { kind: 'house-number', on: 'wall', text: '7' },
      ],
    },
  },
  settle: {
    expression: 'content',
    recipe: {
      v: 1,
      frame: 'settle',
      step: 'Settle back at home',
      subject: 'maja',
      setting: { kind: 'bedroom', light: 'morning' },
      people: [{ who: 'maja', at: 'bed.edge', holds: ['mug'], toward: 'cot.top' }],
      props: [
        { kind: 'cot', at: 'cot' },
        { kind: 'baby', on: 'cot.top' },
      ],
    },
  },
  assess: {
    recipe: {
      v: 1,
      frame: 'assess',
      step: 'Assess the baby by phone',
      setting: { kind: 'office', light: 'night', time: '02:14' },
      people: [
        {
          who: 'lene',
          at: 'desk.chair',
          action: 'phone',
          device: 'headset',
          bubble: 'question',
        },
      ],
      props: [
        { kind: 'laptop', on: 'desk.top' },
        { kind: 'mug', on: 'desk.top' },
        { kind: 'wall-clock', on: 'wall' },
      ],
    },
  },
  examine: {
    recipe: {
      v: 1,
      frame: 'examine',
      step: 'Examine the baby',
      setting: { kind: 'ward', light: 'night' },
      people: [
        { who: 'omar', at: 'bedside', action: 'reach-out', toward: 'maja', target: 'bed.top' },
        { who: 'maja', at: 'bedside.chair', toward: 'bed.top', expression: 'worried' },
      ],
      props: [{ kind: 'baby', on: 'bed.top' }],
    },
  },
};

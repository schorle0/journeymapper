// The kit's vocabulary: every setting with its options and spots, the poses, actions, props, grips,
// expressions, bubbles and the look fields, as plain data. Validation and `describeKit()` read it,
// and so does the render half, which adds only how each thing is drawn (a test keeps the two in
// step). Nothing here imports three.

export type SpotType = 'seat' | 'surface' | 'floor' | 'wall' | 'target';
export type Relation = 'on' | 'against' | 'at';
export type GripKind = 'stick' | 'carry' | 'small' | 'cradle';

export interface SpotMeta {
  readonly type: SpotType;
  readonly about: string;
  /** The poses a person can take here, the first being the default. Only for seats and floors. */
  readonly poses?: readonly string[];
  /** Built only when a person or a prop uses it. */
  readonly optional?: boolean;
  /** Only there with this setting option. */
  readonly when?: { readonly door: 'open' };
}

export interface SettingMeta {
  readonly about: string;
  readonly options: Readonly<Record<string, readonly string[]>>;
  readonly spots: Readonly<Record<string, SpotMeta>>;
}

export interface ActionMeta {
  readonly about: string;
  readonly brings: readonly string[];
  readonly options?: Readonly<Partial<Record<'bubble' | 'device', readonly string[]>>>;
  /** How many hands the action uses (with a headset, the phone uses none). */
  readonly hands: 0 | 1 | 2;
  /** A spot the setting must have. */
  readonly needs?: string;
}

export interface PropMeta {
  readonly about: string;
  readonly on: readonly SpotType[];
  readonly against: readonly SpotType[];
  readonly at: readonly SpotType[];
  readonly grip?: GripKind;
  readonly options?: Readonly<Partial<Record<'text' | 'time', string>>>;
  /**
   * A spot the prop brings into the picture wherever it stands, as an optional seat appears when
   * used: a cot's mattress is the surface `cot.top`. One prop of the kind per recipe.
   */
  readonly offers?: { readonly spot: string; readonly type: 'surface'; readonly about: string };
}

export const RECIPE_FIELDS = [
  'v',
  'frame',
  'step',
  'description',
  'subject',
  'setting',
  'framing',
  'people',
  'props',
] as const;

export const PERSON_FIELDS = [
  'who',
  'at',
  'pose',
  'action',
  'bubble',
  'device',
  'toward',
  'target',
  'show',
  'holds',
  'expression',
  'wears',
  'without',
] as const;

export const PROP_FIELDS = ['kind', 'on', 'against', 'at', 'text', 'time'] as const;

export const MAX_PEOPLE = 3;
export const MAX_PROPS = 6;
export const MAX_HELD = 2;

/** "HH:MM", 00:00 to 23:59 (the hour may have one digit). */
export const TIME_PATTERN = '^([01]?[0-9]|2[0-3]):[0-5][0-9]$';
/** House numbers: one to four digits (the kit's stroke font draws digits). */
export const HOUSE_NUMBER_PATTERN = '^[0-9]{1,4}$';
/** Colours in a look: sRGB hex. */
export const COLOUR_PATTERN = '^#[0-9A-Fa-f]{6}$';

export const LIGHTS: Readonly<Record<string, string>> = {
  morning: 'fresh, slightly cool daylight',
  afternoon: 'warm afternoon light (the reference the colours are calibrated under)',
  evening: 'low, warm evening light',
  night:
    'dark, cool blue-grey light and a dark window; the lamps (lamp, table-lamp) are on and light the room warmly, and so does a laptop screen. Faces read as well as by day',
};

const LIGHT_OPT = Object.keys(LIGHTS);
/** Named wall colours, so one setting kind can be different homes. */
export const WALL_NAMES = ['cream', 'pink', 'blue', 'green', 'lavender', 'white'] as const;
/** Named accent colours for an armchair or a duvet. */
export const ACCENT_NAMES = ['coral', 'yellow', 'blue', 'green', 'lavender'] as const;

export const SETTINGS: Readonly<Record<string, SettingMeta>> = {
  kitchen: {
    about:
      'A kitchen: a round table with two chairs, blue base cabinets with a hob along the left wall, a window with a sill and a clock place on the back wall, and optionally a closed door.',
    options: { light: LIGHT_OPT, walls: WALL_NAMES, door: ['none', 'closed'] },
    spots: {
      'table.top': {
        type: 'surface',
        about: 'the table top; the first thing put on it goes in the middle',
      },
      'table.chair-left': { type: 'seat', about: "chair on the table's left, facing the table" },
      'table.chair-right': { type: 'seat', about: "chair on the table's right, facing the table" },
      'window.sill': { type: 'surface', about: 'the window sill on the back wall' },
      window: {
        type: 'floor',
        about: 'standing beside the window, along the wall, within reach of the sill',
      },
      'side-table.top': {
        type: 'surface',
        about: 'a small round plant stand in front of the window (appears when used)',
        optional: true,
      },
      'side-table.behind': {
        type: 'floor',
        about: 'standing behind the plant stand, facing the room (appears with the stand)',
      },
      'counter.top': { type: 'surface', about: 'the kitchen worktop along the left wall' },
      'floor.centre': { type: 'floor', about: 'open floor in the middle of the room' },
      corner: { type: 'floor', about: 'the back corner' },
      wall: {
        type: 'wall',
        about: 'the back wall between the door and the window (for a clock)',
      },
    },
  },
  'living-room': {
    about:
      'A living room: an armchair and a wooden chair either side of a round coffee table, a sideboard and a picture on the back wall. A pouffe appears beside the armchair when someone sits on it.',
    options: { light: LIGHT_OPT, walls: WALL_NAMES, armchair: ACCENT_NAMES },
    spots: {
      armchair: {
        type: 'seat',
        about: 'the armchair; turns to face whoever its sitter talks to',
      },
      chair: { type: 'seat', about: 'a wooden chair across the coffee table from the armchair' },
      pouffe: {
        type: 'seat',
        about: 'a low pouffe close beside the armchair, for sitting near whoever is in it',
        optional: true,
      },
      'coffee-table.top': { type: 'surface', about: 'the coffee table top' },
      'sideboard.top': { type: 'surface', about: 'the sideboard top on the back wall' },
      corner: { type: 'floor', about: 'the back corner' },
      'floor.centre': { type: 'floor', about: 'the floor under the coffee table (for a rug)' },
      wall: { type: 'wall', about: 'the back wall, right of the sideboard' },
    },
  },
  doorstep: {
    about:
      'Outside a front door: a lawn slab with a paved path, the front wall of the house with a window, a canopy over the door and a bell.',
    options: { light: LIGHT_OPT, door: ['open', 'closed'] },
    spots: {
      path: { type: 'floor', about: 'on the path, about a metre from the door' },
      step: { type: 'floor', about: 'just outside the door, beside the bell (for a visitor)' },
      'step.left': { type: 'floor', about: 'on the ground left of the doorstep' },
      'step.right': { type: 'floor', about: 'on the ground right of the doorstep' },
      wall: { type: 'wall', about: 'the wall right of the door (for a house number)' },
      bell: { type: 'wall', about: 'the doorbell on the left of the door frame' },
      door: { type: 'target', about: 'the front door (something to face, not a place)' },
      doorway: {
        type: 'floor',
        about: 'in the open doorway, on the step (for someone at home)',
        when: { door: 'open' },
      },
    },
  },
  office: {
    about:
      'A small office: a desk facing the room with a chair behind it, a pinboard on the back wall.',
    options: { light: LIGHT_OPT, walls: WALL_NAMES },
    spots: {
      'desk.top': {
        type: 'surface',
        about: "the desk top; slots run from the sitter's right to left",
      },
      'desk.chair': { type: 'seat', about: 'the chair behind the desk, facing the room' },
      corner: { type: 'floor', about: 'the back corner' },
      'floor.centre': { type: 'floor', about: 'open floor in front of the desk' },
      wall: { type: 'wall', about: 'the back wall' },
    },
  },
  bedroom: {
    about:
      'A bedroom: a single bed with its head against the left wall, a bedside table, a window on the back wall.',
    options: { light: LIGHT_OPT, walls: WALL_NAMES, duvet: ACCENT_NAMES },
    spots: {
      'bed.edge': { type: 'seat', about: 'sitting on the edge of the bed, feet on the floor' },
      'bed.top': {
        type: 'surface',
        about: 'on top of the bed, toward its foot (a baby lies here)',
      },
      'bedside.top': { type: 'surface', about: 'the bedside table by the head of the bed' },
      'floor.by-bed': { type: 'floor', about: 'standing at the foot of the bed' },
      cot: {
        type: 'floor',
        about: 'the floor past the foot of the bed, under the window: room for a cot',
      },
      'floor.centre': { type: 'floor', about: 'open floor in front of the bed (for a rug)' },
      corner: { type: 'floor', about: 'the back corner by the window' },
      wall: { type: 'wall', about: 'the back wall above the bed (for a clock)' },
    },
  },
  bathroom: {
    about:
      'A bathroom: a bath along the back wall, a basin with a mirror, a towel rail, white tiles to waist height.',
    options: { light: LIGHT_OPT, walls: WALL_NAMES },
    spots: {
      'floor.by-bath': {
        type: 'floor',
        about: 'on the floor with your back against the bath',
        poses: ['sit-floor', 'stand'],
      },
      'sink.top': { type: 'surface', about: 'the edge of the basin' },
      'floor.centre': { type: 'floor', about: 'open floor' },
      corner: { type: 'floor', about: 'the back corner by the basin' },
      wall: { type: 'wall', about: 'the left wall' },
    },
  },
  ward: {
    about:
      'A hospital ward bay: a hospital bed with its head against the back wall, a bed-head panel, a bedside cabinet, a gathered curtain.',
    options: { light: LIGHT_OPT, walls: WALL_NAMES },
    spots: {
      bed: { type: 'seat', about: 'sitting up in the hospital bed', poses: ['sit-up'] },
      'bed.top': {
        type: 'surface',
        about: 'on the hospital bed, on its blanket (a baby lies here to be examined)',
      },
      bedside: {
        type: 'floor',
        about: "standing at the bedside, by the sitter's shoulder, on the open side of the bed",
      },
      'bedside.chair': {
        type: 'seat',
        about: "a visitor's chair by the bed (appears when used)",
        optional: true,
      },
      'cabinet.top': { type: 'surface', about: 'the bedside cabinet' },
      'floor.centre': { type: 'floor', about: 'open floor' },
      wall: { type: 'wall', about: 'the back wall beside the bed' },
    },
  },
  'discharge-lounge': {
    about:
      'A hospital discharge lounge: a row of three plain chairs along the back wall, a water cooler, a noticeboard.',
    options: { light: LIGHT_OPT, walls: WALL_NAMES },
    spots: {
      'floor.by-chairs': {
        type: 'floor',
        about: 'the floor just in front of the chairs (for a bag)',
      },
      'floor.centre': { type: 'floor', about: 'open floor' },
      corner: { type: 'floor', about: 'the back corner' },
      wall: { type: 'wall', about: 'the back wall above the chairs (for a clock)' },
      'chair.1': { type: 'seat', about: 'the left chair of the row' },
      'chair.2': { type: 'seat', about: 'the middle chair of the row' },
      'chair.3': { type: 'seat', about: 'the right chair of the row' },
    },
  },
  stage: {
    about: 'A plain round floor with nothing else, for portraits and the cast line-up.',
    options: { light: LIGHT_OPT },
    spots: {
      centre: { type: 'floor', about: 'the middle of the stage' },
      left: { type: 'floor', about: 'left of centre' },
      right: { type: 'floor', about: 'right of centre' },
    },
  },
};

/** The poses a person can take at a spot, the first being the default. */
export function posesAt(spot: SpotMeta): readonly string[] {
  if (spot.poses) return spot.poses;
  return spot.type === 'seat' ? ['sit'] : ['stand', 'sit-floor'];
}

/** The spots a setting has with these options (the doorway only with the door open). */
export function spotsFor(
  kind: string,
  options: Readonly<Record<string, unknown>>,
): Readonly<Record<string, SpotMeta>> {
  const def = SETTINGS[kind];
  if (!def) return {};
  const door = options['door'] ?? (kind === 'doorstep' ? 'closed' : undefined);
  const out: Record<string, SpotMeta> = {};
  for (const [name, spot] of Object.entries(def.spots)) {
    if (spot.when && spot.when.door !== door) continue;
    out[name] = spot;
  }
  return out;
}

export const POSES: Readonly<Record<string, string>> = {
  stand: 'Standing on a floor spot.',
  sit: 'Sitting on a seat spot (chair, armchair, pouffe).',
  'sit-up': 'Sitting up in a bed, legs out straight under the covers (a bed spot).',
  'sit-floor': 'Sitting on the floor with knees drawn up, leaning back (a floor spot).',
};

export const ACTIONS: Readonly<Record<string, ActionMeta>> = {
  none: { about: 'No particular action; hands rest.', brings: [], hands: 0 },
  phone: {
    about:
      'On the phone. With device "handset" a coral handset is held to the ear on the camera side; with "headset" a headset is worn and the hands rest.',
    brings: ['phone (handset) or headset'],
    options: {
      device: ['handset', 'headset'],
      bubble: ['none', 'dots', 'heart', 'question', 'worry'],
    },
    hands: 1,
  },
  talk: {
    about: 'Talking: a raised open hand on the camera side, and a speech bubble above.',
    brings: ['speech bubble'],
    options: { bubble: ['dots', 'heart', 'question', 'worry'] },
    hands: 1,
  },
  write: {
    about:
      'Taking notes: a clipboard in the far hand, a pen in the camera-side hand, head bowed a little.',
    brings: ['clipboard', 'pen'],
    hands: 2,
  },
  water: {
    about:
      'Watering a plant: a green watering can, tipped over `toward` (a plant on a sill or table). The body faces the plant more squarely than usual so the can shows.',
    brings: ['watering can'],
    hands: 1,
  },
  'ring-bell': {
    about: 'Pressing the doorbell beside the door (needs a setting with a `bell` spot).',
    brings: [],
    hands: 1,
    needs: 'bell',
  },
  'reach-out': {
    about: 'Reaching a hand out to `toward` (a person), palm up, in comfort.',
    brings: [],
    hands: 1,
  },
  point: {
    about: 'Pointing at `toward` (a person, or a thing on a surface such as a folder).',
    brings: [],
    hands: 1,
  },
  'hold-head': {
    about: 'A hand to the temple: dizzy, a headache, overwhelmed.',
    brings: [],
    hands: 1,
  },
  welcome: { about: 'Arms open in welcome, palms forward.', brings: [], hands: 2 },
};

/** How many hands an action takes with these options. */
export function handsFor(action: ActionMeta, device: unknown): number {
  return action.options?.device && device === 'headset' ? 0 : action.hands;
}

/**
 * Which hand the kit gives a held thing: thin things the camera side, bulky things the far side. A
 * baby is cradled in the far arm, so the camera-side hand stays free (for a phone); `holds` gives
 * it that arm first, whatever the order.
 */
export const GRIPS: Readonly<
  Record<GripKind, { readonly prefers: 'near' | 'far'; readonly about?: string }>
> = {
  stick: { prefers: 'near' },
  carry: { prefers: 'far' },
  small: { prefers: 'near' },
  cradle: {
    prefers: 'far',
    about:
      'cradled in the arm further from the camera, against the chest, head toward the elbow; the other hand stays free (for a phone)',
  },
};

export const RELATIONS: Readonly<Record<Relation, string>> = {
  on: 'resting on a surface, lying on the floor, or mounted on a wall',
  against: 'leaning against a seat or a wall',
  at: 'standing at a floor place',
};

export const PROPS: Readonly<Record<string, PropMeta>> = {
  'walking-stick': {
    about: 'A navy walking stick with a crook handle. On a floor it lies down (dropped).',
    on: ['floor'],
    against: ['seat', 'wall'],
    at: [],
    grip: 'stick',
  },
  mug: { about: 'A yellow mug of tea.', on: ['surface'], against: [], at: [], grip: 'small' },
  'pill-organiser': {
    about: 'A weekly pill organiser with seven coloured lids.',
    on: ['surface'],
    against: [],
    at: [],
  },
  plant: {
    about: 'A small potted plant (for sills, tables, desks).',
    on: ['surface'],
    against: [],
    at: ['floor'],
  },
  'plant-pot': {
    about: 'A large pot plant for a floor or doorstep.',
    on: [],
    against: [],
    at: ['floor'],
  },
  'tea-set': {
    about: 'A teapot and two cups on saucers.',
    on: ['surface'],
    against: [],
    at: [],
  },
  'photo-frame': {
    about: 'A small family photo in a yellow frame.',
    on: ['surface', 'wall'],
    against: [],
    at: [],
  },
  lamp: { about: 'A floor lamp with a yellow shade.', on: [], against: [], at: ['floor'] },
  rug: { about: 'An oval rug, coral with a cream centre.', on: ['floor'], against: [], at: [] },
  'overnight-bag': {
    about: 'A coral holdall.',
    on: ['surface'],
    against: [],
    at: ['floor'],
    grip: 'carry',
  },
  'nurse-bag': {
    about: 'A navy visiting bag with a light band.',
    on: ['surface'],
    against: [],
    at: ['floor'],
    grip: 'carry',
  },
  'watering-can': {
    about: 'A green watering can (the `water` action brings one; hold it to carry it).',
    on: ['surface'],
    against: [],
    at: ['floor'],
    grip: 'carry',
  },
  'care-plan': {
    about: 'An open care-plan folder with a heart on the first page.',
    on: ['surface'],
    against: [],
    at: [],
    grip: 'small',
  },
  laptop: {
    about: 'An open laptop, screen toward whoever uses the surface.',
    on: ['surface'],
    against: [],
    at: [],
  },
  'wall-clock': {
    about:
      'A round wall clock. Option: time, as "HH:MM" (default: the setting\'s time, else "10:10").',
    on: ['wall'],
    against: [],
    at: [],
    options: { time: 'HH:MM, e.g. "18:40"' },
  },
  'pendant-alarm': {
    about:
      'A personal alarm pendant on its cord, lying where it was left (out of reach). People wear one with the cast accessory "pendant-alarm".',
    on: ['surface', 'floor'],
    against: [],
    at: [],
  },
  'table-lamp': {
    about: 'A small table lamp with a yellow shade.',
    on: ['surface'],
    against: [],
    at: [],
  },
  'house-number': {
    about: 'A house number plaque. Option: text (digits).',
    on: ['wall'],
    against: [],
    at: [],
    options: { text: 'digits, e.g. "12"' },
  },
  baby: {
    about:
      "A newborn baby, swaddled in a pale pink blanket, with a knitted hat and a sleeping face. Held, it is cradled in one arm against the chest, leaving the other hand free (for a phone). On a surface, such as bed.top or a cot's cot.top, it lies asleep.",
    on: ['surface'],
    against: [],
    at: [],
    grip: 'cradle',
  },
  cot: {
    about:
      'A white wooden baby cot with bars. It stands at a floor place (in the bedroom, cot) and brings its mattress, the surface cot.top, so a baby can sleep in it: { kind: "baby", on: "cot.top" }.',
    on: [],
    against: [],
    at: ['floor'],
    offers: {
      spot: 'cot.top',
      type: 'surface',
      about: "the cot's mattress (there when the recipe has a cot)",
    },
  },
};

/** The spots props bring with them (`cot.top`), and the prop kind that brings each. */
export const OFFERED_SPOTS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(PROPS).flatMap(([kind, p]) => (p.offers ? [[p.offers.spot, kind]] : [])),
);

/** The props that can be held, in the kit's order. */
export const HOLDABLE: readonly string[] = Object.keys(PROPS).filter((k) => PROPS[k]?.grip);

export const SHOWS: Readonly<Record<string, string>> = {
  face: 'turned about two thirds of the way toward the camera, so the face shows (default)',
  profile: 'side-on to the camera',
  back: 'turned away from the camera',
};

/** The recipe's framings. */
export const FRAMINGS: Readonly<Record<string, string>> = {
  close:
    'people large (the tallest about 64% of the frame height), the room cropped around them. Cards use this. Default.',
  diorama: 'the whole room on its floating slab, people smaller',
};

/** The two outputs and their sizes in pixels. */
export const OUTPUTS = {
  frame: {
    width: 832,
    height: 480,
    about:
      "for cards in people's lanes, the panel and exports: the recipe's framing (close by default), on a white backdrop",
  },
  thumb: {
    width: 192,
    height: 192,
    about:
      'for other lanes: square and tight on the people (heads and actions), on a white backdrop',
  },
} as const;

export const EXPRESSIONS: Readonly<
  Record<'upset' | 'worried' | 'neutral' | 'content' | 'happy', { score: number; about: string }>
> = {
  upset: {
    score: -2,
    about:
      'very bad: brows raised in the middle, eyes cast down, a clear frown and a tear; head bowed, slumped, a free hand to the cheek',
  },
  worried: {
    score: -1,
    about:
      'bad: brows raised in the middle, wide eyes, mouth turned down a little; shoulders up, head tilted, free hands clasped at the chest',
  },
  neutral: {
    score: 0,
    about: 'calm: level brows, glossy eyes, a small straight mouth (the default)',
  },
  content: {
    score: 1,
    about:
      'good: soft eyes, lifted brows, a gentle smile, rosy cheeks; head tilted, standing hands clasped behind the back',
  },
  happy: {
    score: 2,
    about:
      'very good: closed smiling eyes, a big open smile, rosy cheeks; head up, free arms open wide',
  },
};

/** Older names that still work. */
export const EXPRESSION_ALIASES: Readonly<Record<string, string>> = { smile: 'happy' };

export const BUBBLES: Readonly<Record<string, string>> = {
  dots: 'talking (three dots)',
  heart: 'what matters, care, love',
  question: 'asking, unsure',
  worry: 'a rain cloud: things are hard, worry',
};

export const HAIR: Readonly<Record<string, string>> = {
  'short-curly': 'a soft cloud of curls, kept off the face',
  'long-tied': 'hair pulled back into a ponytail',
  bun: 'hair pulled up into a bun',
  short: 'short cropped hair',
  bald: 'bald, with a fringe of hair round the back',
  bob: 'straight hair cut in a chin-length bob, with a side-swept fringe',
};

export const BUILDS: Readonly<Record<string, string>> = {
  slight: 'narrow shoulders and limbs',
  medium: 'average',
  broad: 'broad shoulders, thicker limbs',
};

/** Things a person can wear on top of their outfit, or be shown without. */
export const WEARABLES: Readonly<Record<string, string>> = {
  coat: 'an outdoor coat over the top (look field coat.colour; camel if not given)',
  'pendant-alarm': 'a personal alarm pendant on a cord round the neck',
};

export const TOPS = ['cardigan', 'tunic', 'jumper'] as const;
export const BOTTOMS = ['skirt', 'trousers'] as const;

/** The fields of a cast member's look, and what each holds. */
export const LOOK_FIELDS: Readonly<Record<string, string>> = {
  about: 'free text: who they are and how they look (not drawn)',
  height: 'relative height, 1 is an average adult (0.8 to 1.2)',
  build: Object.keys(BUILDS).join(' | '),
  stoop: '0 (upright) to 1 (bent well forward)',
  skin: 'hex colour',
  hair: `{ style: ${Object.keys(HAIR).join(' | ')}, colour }`,
  beard: '{ colour } (optional)',
  glasses: '{ colour } or false',
  top: `{ kind: ${TOPS.join(' | ')}, colour, trim? }`,
  bottom: `{ kind: ${BOTTOMS.join(' | ')}, colour }`,
  shoes: 'hex colour',
  coat: '{ colour } for when they wear a coat',
  accessories: `things the person always has on: ${Object.keys(WEARABLES)
    .filter((w) => w !== 'coat')
    .join(', ')}`,
};

/**
 * The light a time of day gives: morning from 05:00, afternoon from 12:00, evening from 18:00. A
 * time never gives night, so recipes with a late time draw as they always have; a night scene asks
 * for `light: 'night'`.
 */
export function lightForTime(time: string): 'morning' | 'afternoon' | 'evening' {
  const hour = Number(time.split(':')[0]);
  if (hour >= 5 && hour < 12) return 'morning';
  if (hour >= 12 && hour < 18) return 'afternoon';
  return 'evening';
}

// validateRecipe: everything the kit needs before it can draw a recipe, checked without three.
// Each issue is a plain sentence that names the bad value and says what the kit knows. The render
// half refuses a recipe with any issue, so a recipe that passes here always draws.
import { resolveExpression } from './expression.js';
import type { CastMember, RecipeIssue } from './types.js';
import {
  ACTIONS,
  BOTTOMS,
  BUILDS,
  COLOUR_PATTERN,
  EXPRESSIONS,
  FRAMINGS,
  HAIR,
  HOLDABLE,
  HOUSE_NUMBER_PATTERN,
  LOOK_FIELDS,
  MAX_HELD,
  MAX_PEOPLE,
  MAX_PROPS,
  OFFERED_SPOTS,
  PERSON_FIELDS,
  POSES,
  PROP_FIELDS,
  PROPS,
  RECIPE_FIELDS,
  RELATIONS,
  SETTINGS,
  SHOWS,
  TIME_PATTERN,
  TOPS,
  WEARABLES,
  handsFor,
  posesAt,
  spotsFor,
} from './vocabulary.js';
import type { ActionMeta, PropMeta, Relation, SpotMeta } from './vocabulary.js';

const TIME = new RegExp(TIME_PATTERN);
const HOUSE_NUMBER = new RegExp(HOUSE_NUMBER_PATTERN);
const COLOUR = new RegExp(COLOUR_PATTERN);
const RELATION_NAMES = Object.keys(RELATIONS) as Relation[];

type Add = (path: string, message: string) => void;

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** A record's own entry (never one from Object.prototype, such as "constructor"). */
function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** A value as a recipe author wrote it: strings in quotes, anything else as JSON. */
function q(value: unknown): string {
  if (typeof value === 'string') return `"${value}"`;
  if (value === undefined) return 'nothing';
  return JSON.stringify(value);
}

const sortedKeys = (record: object): string => Object.keys(record).sort().join(', ');

/** A record's entries, leaving out undefined values as JSON does (and as the render key does). */
const definedEntries = (record: Record<string, unknown>): [string, unknown][] =>
  Object.entries(record).filter(([, v]) => v !== undefined);
const definedKeys = (record: Record<string, unknown>): string[] =>
  definedEntries(record).map(([k]) => k);

/**
 * Check a recipe against the kit's vocabulary and the cast it names. Returns no issues when the
 * kit can draw it. `cast` is the journey's cast; people are named by a member's `id`.
 */
export function validateRecipe(recipe: unknown, cast: readonly CastMember[]): RecipeIssue[] {
  if (!isRecord(recipe)) return [{ path: '', message: 'A recipe must be a JSON object.' }];
  const issues: RecipeIssue[] = [];
  const add: Add = (path, message) => {
    issues.push({ path, message });
  };
  const byId = new Map(cast.map((m) => [m.id, m]));
  const castList = cast.length
    ? `The cast: ${cast.map((m) => `${m.name} (${m.id})`).join(', ')}.`
    : 'The cast is empty.';

  // --- the recipe's own fields
  if (recipe['v'] !== 1) {
    const got = recipe['v'] === undefined ? 'no v' : `v ${q(recipe['v'])}`;
    add('v', `This kit reads recipe v1 (got ${got}).`);
  }
  for (const k of definedKeys(recipe)) {
    if (!(RECIPE_FIELDS as readonly string[]).includes(k)) {
      add(k, `The recipe has an unknown field "${k}". Fields: ${RECIPE_FIELDS.join(', ')}.`);
    }
  }
  for (const k of ['frame', 'step', 'description'] as const) {
    if (recipe[k] !== undefined && typeof recipe[k] !== 'string') {
      add(k, `The recipe's ${k} must be text, not ${q(recipe[k])}.`);
    }
  }

  // --- the setting
  let kind: string | null = null;
  let spots: Readonly<Record<string, SpotMeta>> | null = null;
  const setting = recipe['setting'];
  if (!isRecord(setting)) {
    add('setting', 'The recipe needs a setting: { kind, light?, time?, ...its options }.');
  } else {
    const k = setting['kind'];
    if (typeof k !== 'string' || k === '') {
      add('setting.kind', `The recipe needs setting.kind. The kit knows: ${sortedKeys(SETTINGS)}.`);
    } else if (!own(SETTINGS, k)) {
      add('setting.kind', `Unknown setting "${k}". The kit knows: ${sortedKeys(SETTINGS)}.`);
    } else {
      kind = k;
    }
    const def = kind === null ? undefined : SETTINGS[kind];
    for (const [option, value] of definedEntries(setting)) {
      if (option === 'kind') continue;
      if (option === 'time') {
        if (typeof value !== 'string' || !TIME.test(value)) {
          add('setting.time', `setting.time must be "HH:MM", such as "18:40" (not ${q(value)}).`);
        }
        continue;
      }
      if (!def) continue;
      const values = own(def.options, option);
      if (!values) {
        const options = [...Object.keys(def.options), 'time'].join(', ');
        add(
          `setting.${option}`,
          `Setting "${kind ?? ''}" has no option "${option}". Options: ${options}.`,
        );
      } else if (typeof value !== 'string' || !values.includes(value)) {
        add(
          `setting.${option}`,
          `Setting "${kind ?? ''}" option ${option} must be one of: ${values.join(', ')} (not ${q(value)}).`,
        );
      }
    }
    if (kind !== null) spots = spotsFor(kind, setting);
  }
  const framing = recipe['framing'];
  if (framing !== undefined && (typeof framing !== 'string' || !own(FRAMINGS, framing))) {
    add(
      'framing',
      `Unknown framing ${q(framing)}. The kit knows: ${Object.keys(FRAMINGS).join(', ')}.`,
    );
  }
  const subject = recipe['subject'];
  if (subject !== undefined) {
    if (typeof subject !== 'string') add('subject', `The subject must be a cast id. ${castList}`);
    else if (!byId.has(subject))
      add('subject', `The subject "${subject}" is not in the cast. ${castList}`);
  }

  // --- the lists
  const peopleValue = recipe['people'];
  const people: unknown[] = Array.isArray(peopleValue) ? (peopleValue as unknown[]) : [];
  if (!Array.isArray(peopleValue)) add('people', 'people must be a list (it may be empty).');
  else if (people.length > MAX_PEOPLE) {
    add('people', `A recipe has at most ${MAX_PEOPLE} people; this one has ${people.length}.`);
  }
  const propsValue = recipe['props'];
  const props: unknown[] = Array.isArray(propsValue) ? (propsValue as unknown[]) : [];
  if (propsValue !== undefined && !Array.isArray(propsValue)) add('props', 'props must be a list.');
  else if (props.length > MAX_PROPS) {
    add('props', `A recipe has at most ${MAX_PROPS} props; this one has ${props.length}.`);
  }

  const placesFor = (s: Readonly<Record<string, SpotMeta>>) =>
    Object.keys(s)
      .filter((n) => s[n]?.type === 'seat' || s[n]?.type === 'floor')
      .sort()
      .join(', ');

  // spots that props bring with them (a cot brings cot.top), from the first prop of each kind
  const offeredBy = new Map<string, number>();
  props.forEach((pr, i) => {
    const offers =
      isRecord(pr) && typeof pr['kind'] === 'string' ? own(PROPS, pr['kind'])?.offers : undefined;
    if (offers && !offeredBy.has(offers.spot)) offeredBy.set(offers.spot, i);
  });
  if (spots && offeredBy.size) {
    const offered: Record<string, SpotMeta> = {};
    for (const name of offeredBy.keys()) {
      const offers = PROPS[OFFERED_SPOTS[name] ?? '']?.offers;
      if (offers && !own(spots, name)) offered[name] = { type: offers.type, about: offers.about };
    }
    spots = { ...spots, ...offered };
  }
  /** What to say about a spot that only a prop brings, when the recipe lacks that prop. */
  const bringIt = (name: string): string | undefined => {
    const kind = own(OFFERED_SPOTS, name);
    if (kind === undefined || !spots) return undefined;
    const floors = placesFor(
      Object.fromEntries(Object.entries(spots).filter(([, s]) => s.type === 'floor')),
    );
    return `"${name}", which comes with a ${kind}: add { kind: "${kind}", at: a floor place } to the props. Floor places here: ${floors || 'none'}.`;
  };
  const door = isRecord(setting) && typeof setting['door'] === 'string' ? setting['door'] : null;

  // --- people, first pass: who, where, how
  const here = new Map<string, string>(); // who -> label, for the people in this picture
  const atPlace = new Map<string, string>(); // place -> label
  const labels: string[] = [];
  const drawn: CastMember[] = [];
  people.forEach((p, i) => {
    const path = `people[${i}]`;
    if (!isRecord(p)) {
      labels.push(`Person ${i + 1}`);
      add(path, 'Each person must be a JSON object: { who, at, ... }.');
      return;
    }
    const who = p['who'];
    const member = typeof who === 'string' ? byId.get(who) : undefined;
    const label =
      member && member.name.trim() !== ''
        ? member.name
        : typeof who === 'string'
          ? `"${who}"`
          : `Person ${i + 1}`;
    labels.push(label);
    for (const k of definedKeys(p)) {
      if (!(PERSON_FIELDS as readonly string[]).includes(k)) {
        add(
          `${path}.${k}`,
          `${label} has an unknown field "${k}". Fields: ${PERSON_FIELDS.join(', ')}.`,
        );
      }
    }
    if (typeof who !== 'string') add(`${path}.who`, `${label} needs who: a cast id. ${castList}`);
    else if (!member) add(`${path}.who`, `"${who}" is not in the cast. ${castList}`);
    else if (here.has(who)) add(`${path}.who`, `${label} appears twice.`);
    else {
      here.set(who, label);
      drawn.push(member);
    }

    // where they are, and the pose
    const at = p['at'];
    let spot: SpotMeta | undefined;
    if (typeof at !== 'string') {
      const places = spots ? ` Places for people: ${placesFor(spots)}.` : '';
      add(`${path}.at`, `${label} needs at: a seat or floor place.${places}`);
    } else if (spots) {
      spot = own(spots, at);
      if (!spot) {
        const withDoor = door === null ? '' : ` with the door ${door}`;
        add(
          `${path}.at`,
          `${label} is at "${at}", which the ${kind ?? ''} setting doesn't have${withDoor}. Places for people: ${placesFor(spots)}.`,
        );
      } else if (spot.type !== 'seat' && spot.type !== 'floor') {
        add(
          `${path}.at`,
          `${label} can't be at "${at}" (a ${spot.type}); people go on seats or floor places.`,
        );
        spot = undefined;
      } else {
        const other = atPlace.get(at);
        if (other !== undefined) {
          add(
            `${path}.at`,
            `${label} and ${other} are both at "${at}"; one place holds one person.`,
          );
        } else {
          atPlace.set(at, label);
        }
      }
    }
    const pose = p['pose'];
    if (pose !== undefined) {
      if (typeof pose !== 'string' || !own(POSES, pose)) {
        add(
          `${path}.pose`,
          `Unknown pose ${q(pose)}. The kit knows: ${Object.keys(POSES).join(', ')}.`,
        );
      } else if (spot && typeof at === 'string' && !posesAt(spot).includes(pose)) {
        add(
          `${path}.pose`,
          `${label} can't ${pose} at "${at}". Poses there: ${posesAt(spot).join(', ')}.`,
        );
      }
    }

    // what they wear
    const accessories = member ? lookAccessories(member.look) : [];
    eachName(p['wears'], `${path}.wears`, `${label}'s wears`, add, (w, wPath) => {
      if (!own(WEARABLES, w)) {
        add(
          wPath,
          `${label} wears "${w}", which the kit doesn't know. Wearables: ${Object.keys(WEARABLES).join(', ')}.`,
        );
      }
    });
    eachName(p['without'], `${path}.without`, `${label}'s without`, add, (w, wPath) => {
      if (!accessories.includes(w)) {
        add(
          wPath,
          `${label} is without "${w}", but their look doesn't give them one. Their accessories: ${accessories.join(', ') || 'none'}.`,
        );
      }
    });

    // what they do
    const actionValue = p['action'] ?? 'none';
    const action = actionOf(actionValue);
    if (!action) {
      add(
        `${path}.action`,
        `Unknown action ${q(actionValue)}. The kit knows: ${sortedKeys(ACTIONS)}.`,
      );
    }
    for (const option of ['bubble', 'device'] as const) {
      const value = p[option];
      if (value === undefined || !action) continue;
      const values = action.options?.[option];
      if (!values) {
        const takes = Object.keys(action.options ?? {});
        add(
          `${path}.${option}`,
          `Action "${action.name}" doesn't take "${option}".${takes.length ? ` It takes: ${takes.join(', ')}.` : ''}`,
        );
      } else if (typeof value !== 'string' || !values.includes(value)) {
        add(
          `${path}.${option}`,
          `"${option}" for "${action.name}" must be one of: ${values.join(', ')} (not ${q(value)}).`,
        );
      }
    }
    if (action?.needs !== undefined && spots && !own(spots, action.needs)) {
      const needs = action.needs;
      const settingsWith = Object.keys(SETTINGS).filter((s) =>
        own(SETTINGS[s]?.spots ?? {}, needs),
      );
      add(
        `${path}.action`,
        `Action "${action.name}" needs a setting with a ${needs}: ${settingsWith.join(', ')}.`,
      );
    }
    const show = p['show'];
    if (show !== undefined && (typeof show !== 'string' || !own(SHOWS, show))) {
      add(
        `${path}.show`,
        `Unknown show ${q(show)}. The kit knows: ${Object.keys(SHOWS).join(', ')}.`,
      );
    }
    const expression = p['expression'];
    if (
      expression !== undefined &&
      (typeof expression !== 'string' || !own(EXPRESSIONS, resolveExpression(expression)))
    ) {
      add(
        `${path}.expression`,
        `Unknown expression ${q(expression)}. The kit knows: ${Object.keys(EXPRESSIONS).join(', ')} (and smile = happy).`,
      );
    }

    // what they hold
    const holds = p['holds'];
    if (holds !== undefined) {
      if (!Array.isArray(holds)) {
        add(
          `${path}.holds`,
          `${label}'s holds must be a list of props. Things that can be held: ${HOLDABLE.join(', ')}.`,
        );
      } else {
        const held: unknown[] = holds;
        held.forEach((h, j) => {
          const def = typeof h === 'string' ? own(PROPS, h) : undefined;
          if (!def) {
            add(
              `${path}.holds[${j}]`,
              `${label} holds ${q(h)}, which the kit doesn't know. Things that can be held: ${HOLDABLE.join(', ')}.`,
            );
          } else if (!def.grip) {
            add(
              `${path}.holds[${j}]`,
              `${q(h)} can't be held. Things that can: ${HOLDABLE.join(', ')}.`,
            );
          }
        });
        if (held.length > MAX_HELD) {
          add(`${path}.holds`, `${label} holds ${held.length} things; people have two hands.`);
        } else if (action) {
          const used = handsFor(action, p['device']);
          if (used + held.length > MAX_HELD) {
            add(
              `${path}.holds`,
              `${label} has no free hand for ${q(held[MAX_HELD - used])} (the action "${action.name}" and other held things use both).`,
            );
          }
        }
      }
    }
  });

  // --- people, second pass: what they face and act on, now everyone is known
  people.forEach((p, i) => {
    if (!isRecord(p)) return;
    const path = `people[${i}]`;
    const label = labels[i] ?? `Person ${i + 1}`;
    for (const field of ['toward', 'target'] as const) {
      const t = p[field];
      if (t === undefined) continue;
      if (typeof t !== 'string') {
        add(
          `${path}.${field}`,
          `${label}'s ${field} must be a person's id or a spot name, not ${q(t)}.`,
        );
        continue;
      }
      if (t === p['who']) {
        add(
          `${path}.${field}`,
          `${label} can't ${field === 'toward' ? 'face' : 'target'} themself.`,
        );
        continue;
      }
      if (here.has(t) || !spots || own(spots, t)) continue;
      const bring = bringIt(t);
      if (bring !== undefined) {
        add(
          `${path}.${field}`,
          `${label} ${field === 'toward' ? 'is toward' : 'has target'} ${bring}`,
        );
        continue;
      }
      const others = [...here].filter(([w]) => w !== p['who']).map(([w, l]) => `${l} (${w})`);
      add(
        `${path}.${field}`,
        `${label} ${field === 'toward' ? 'is toward' : 'has target'} "${t}", which is neither a person here nor a spot. People here: ${others.join(', ') || 'none'}. Spots: ${sortedKeys(spots)}.`,
      );
    }
  });

  // --- props
  props.forEach((pr, i) => {
    const path = `props[${i}]`;
    if (!isRecord(pr)) {
      add(path, 'Each prop must be a JSON object: { kind, on | against | at }.');
      return;
    }
    const k = pr['kind'];
    const def: PropMeta | undefined = typeof k === 'string' ? own(PROPS, k) : undefined;
    const name = typeof k === 'string' ? `Prop "${k}"` : `Prop ${i + 1}`;
    for (const field of definedKeys(pr)) {
      if (!(PROP_FIELDS as readonly string[]).includes(field)) {
        add(
          `${path}.${field}`,
          `${name} has an unknown field "${field}". Fields: ${PROP_FIELDS.join(', ')}.`,
        );
      }
    }
    if (typeof k !== 'string')
      add(`${path}.kind`, `${name} needs kind. The kit knows: ${sortedKeys(PROPS)}.`);
    else if (!def) add(`${path}.kind`, `Unknown prop "${k}". The kit knows: ${sortedKeys(PROPS)}.`);
    else if (def.offers && offeredBy.get(def.offers.spot) !== i) {
      add(
        `${path}.kind`,
        `A recipe has one ${k} at most, so that "${def.offers.spot}" names one place; this is the second.`,
      );
    }
    const relations = RELATION_NAMES.filter((r) => pr[r] !== undefined);
    const relation = relations[0];
    if (relations.length !== 1 || relation === undefined) {
      add(
        path,
        `${name} needs exactly one of on, against or at (it has ${relations.length ? relations.join(' and ') : 'none'}).`,
      );
    } else {
      const spotName = pr[relation];
      if (typeof spotName !== 'string') {
        add(
          `${path}.${relation}`,
          `${name}'s ${relation} must be a spot name, not ${q(spotName)}.`,
        );
      } else if (spots) {
        const spot = own(spots, spotName);
        const bring = spot ? undefined : bringIt(spotName);
        if (bring !== undefined) {
          add(`${path}.${relation}`, `${name} is ${relation} ${bring}`);
        } else if (!spot) {
          add(
            `${path}.${relation}`,
            `${name} is ${relation} "${spotName}", which this setting doesn't have. Spots here: ${sortedKeys(spots)}.`,
          );
        } else if (def && !def[relation].includes(spot.type)) {
          const ok = RELATION_NAMES.filter((r) => def[r].length).map(
            (r) => `${r} a ${def[r].join(' or ')}`,
          );
          add(
            `${path}.${relation}`,
            `${name} can't be ${relation} "${spotName}" (a ${spot.type} spot). It can be: ${ok.join('; ') || 'held only'}.`,
          );
        }
      }
    }
    for (const option of ['text', 'time'] as const) {
      const value = pr[option];
      if (value === undefined || !def) continue;
      if (!def.options?.[option]) {
        add(`${path}.${option}`, `${name} doesn't take "${option}".`);
      } else if (option === 'text' && (typeof value !== 'string' || !HOUSE_NUMBER.test(value))) {
        add(
          `${path}.text`,
          `A house number's text must be 1 to 4 digits, such as "12" (not ${q(value)}).`,
        );
      } else if (option === 'time' && (typeof value !== 'string' || !TIME.test(value))) {
        add(
          `${path}.time`,
          `A wall clock's time must be "HH:MM", such as "18:40" (not ${q(value)}).`,
        );
      }
    }
  });

  // --- the looks of the people drawn
  for (const member of drawn) checkLook(member, add);
  return issues;
}

/** An action the kit knows, with its name. */
function actionOf(value: unknown): (ActionMeta & { readonly name: string }) | undefined {
  if (typeof value !== 'string') return undefined;
  const meta = own(ACTIONS, value);
  return meta ? { ...meta, name: value } : undefined;
}

/** The accessories a look gives, ignoring anything that isn't a name. */
export function lookAccessories(look: unknown): string[] {
  const value = isRecord(look) ? look['accessories'] : undefined;
  return Array.isArray(value) ? (value as unknown[]).filter((a) => typeof a === 'string') : [];
}

/** A list of names: check it is one, then each name. */
function eachName(
  value: unknown,
  path: string,
  what: string,
  add: Add,
  check: (name: string, path: string) => void,
): void {
  if (value === undefined) return;
  if (!Array.isArray(value)) {
    add(path, `${what} must be a list of names, not ${q(value)}.`);
    return;
  }
  (value as unknown[]).forEach((x, j) => {
    if (typeof x !== 'string')
      add(`${path}[${j}]`, `${what} must be a list of names, not ${q(x)}.`);
    else check(x, `${path}[${j}]`);
  });
}

/** The look of a cast member who is drawn. */
function checkLook(member: CastMember, add: Add): void {
  const base = `cast.${member.id}.look`;
  const who = member.name.trim() !== '' ? member.name : `"${member.id}"`;
  const look: unknown = member.look;
  if (!isRecord(look)) {
    add(base, `${who}'s look must be a JSON object.`);
    return;
  }
  for (const k of definedKeys(look)) {
    if (!own(LOOK_FIELDS, k)) {
      add(
        `${base}.${k}`,
        `${who}'s look has an unknown field "${k}". Fields: ${Object.keys(LOOK_FIELDS).join(', ')}.`,
      );
    }
  }
  const at = (field: string) => `${base}.${field}`;
  const colour = (value: unknown, path: string, what: string) => {
    if (value !== undefined && (typeof value !== 'string' || !COLOUR.test(value))) {
      add(path, `${who}'s ${what} must be a colour as "#RRGGBB", not ${q(value)}.`);
    }
  };
  const range = (field: string, min: number, max: number, about: string) => {
    const value = look[field];
    if (value === undefined) return;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      add(
        at(field),
        `${who}'s ${field} must be a number from ${min} to ${max} (${about}), not ${q(value)}.`,
      );
    }
  };
  const oneOf = (value: unknown, known: readonly string[], path: string, what: string) => {
    if (value !== undefined && (typeof value !== 'string' || !known.includes(value))) {
      add(path, `${who}'s ${what} ${q(value)} isn't one the kit knows: ${known.join(', ')}.`);
    }
  };
  /** A small object field: its own fields, each checked; false or absent passes when allowed. */
  const part = (
    field: string,
    fields: Readonly<Record<string, (value: unknown, path: string) => void>>,
    allowFalse = false,
  ) => {
    const value = look[field];
    if (value === undefined || (allowFalse && value === false)) return;
    if (!isRecord(value)) {
      add(
        at(field),
        `${who}'s ${field} must be ${LOOK_FIELDS[field] ?? 'an object'}, not ${q(value)}.`,
      );
      return;
    }
    for (const [k, v] of definedEntries(value)) {
      const check = own(fields, k);
      if (!check) {
        add(
          `${at(field)}.${k}`,
          `${who}'s ${field} has an unknown field "${k}". Fields: ${Object.keys(fields).join(', ')}.`,
        );
      } else {
        check(v, `${at(field)}.${k}`);
      }
    }
  };

  if (look['about'] !== undefined && typeof look['about'] !== 'string') {
    add(at('about'), `${who}'s about must be text, not ${q(look['about'])}.`);
  }
  range('height', 0.8, 1.2, '1 is an average adult');
  range('stoop', 0, 1, '0 is upright, 1 bent well forward');
  oneOf(look['build'], Object.keys(BUILDS), at('build'), 'build');
  colour(look['skin'], at('skin'), 'skin');
  colour(look['shoes'], at('shoes'), 'shoes');
  part('hair', {
    style: (v, path) => {
      oneOf(v, Object.keys(HAIR), path, 'hair style');
    },
    colour: (v, path) => {
      colour(v, path, 'hair colour');
    },
  });
  part('beard', {
    colour: (v, path) => {
      colour(v, path, 'beard colour');
    },
  });
  part(
    'glasses',
    {
      colour: (v, path) => {
        colour(v, path, 'glasses colour');
      },
    },
    true,
  );
  part('top', {
    kind: (v, path) => {
      oneOf(v, TOPS, path, 'top');
    },
    colour: (v, path) => {
      colour(v, path, 'top colour');
    },
    trim: (v, path) => {
      colour(v, path, 'top trim');
    },
  });
  part('bottom', {
    kind: (v, path) => {
      oneOf(v, BOTTOMS, path, 'bottom');
    },
    colour: (v, path) => {
      colour(v, path, 'bottom colour');
    },
  });
  part('coat', {
    colour: (v, path) => {
      colour(v, path, 'coat colour');
    },
  });
  const accessories = Object.keys(WEARABLES).filter((w) => w !== 'coat');
  eachName(look['accessories'], at('accessories'), `${who}'s accessories`, add, (a, path) => {
    if (!accessories.includes(a)) {
      add(
        path,
        `${who} has the accessory "${a}", which the kit doesn't know. Accessories: ${accessories.join(', ')}.`,
      );
    }
  });
}

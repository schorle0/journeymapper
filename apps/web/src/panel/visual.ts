import {
  CastLookSchema,
  MAX_CAST_NAME_LENGTH,
  MAX_CAST_ROLE_LENGTH,
  MAX_FEELING_QUOTE_LENGTH,
  MAX_FEELING_WORD_LENGTH,
  MAX_LOOK_JSON_LENGTH,
  MAX_PICTURE_DESCRIPTION_LENGTH,
  MAX_PLANNED_FOR_LENGTH,
  MAX_RECIPE_JSON_LENGTH,
  MAX_TOUCHPOINT_DESCRIPTION_LENGTH,
  MAX_TOUCHPOINT_NAME_LENGTH,
  MAX_TOUCHPOINT_OWNER_LENGTH,
  SceneRecipeSchema,
} from '@journeymapper/model';
import type {
  CastMember,
  Command,
  CommandOf,
  Element as BlueprintElement,
  EvidenceStrength,
  Feeling,
  Id,
  JourneySnapshot,
  Picture,
  SceneRecipe,
  StepStatus,
  Touchpoint,
  TouchpointKind,
} from '@journeymapper/model';
import { validateRecipe } from '@journeymapper/scenes/recipe';

// The commands and checks of the element panel's Picture, Feeling, Status and Touchpoints, and the
// journey panel's registry and cast (VISUAL-CONTRACT 2.2, 5.5). Pure: the caller passes ids. Each
// change is one `updateElement` (a new touchpoint is `addTouchpoint` and the placing, sent
// together, so one undo takes back both). Text is trimmed before it is checked or sent, and the
// checks are the model's own limits, so what the panel lets through the model accepts.

/** Line breaks of any kind, the model's one-line rule (`OneLineSchema`). */
const LINE_BREAK = /[\n\r\v\f\u0085\u2028\u2029]/u;

/** "Keep the word to 40 characters or fewer.", with a thousands comma: "8,000". */
export function tooLong(what: string, max: number): string {
  return `Keep ${what} to ${max.toLocaleString('en-GB')} characters or fewer.`;
}

/** The problem with a required one-line text, or undefined: blank, a line break, too long. */
function oneLineProblem(
  text: string,
  { blank, what, max }: { blank: string; what: string; max: number },
): string | undefined {
  const value = text.trim();
  if (value === '') return blank;
  if (LINE_BREAK.test(value)) return `Keep ${what} on one line.`;
  if (value.length > max) return tooLong(what, max);
  return undefined;
}

/** The problem with an optional one-line text, or undefined; empty is no text, never a problem. */
function optionalLineProblem(text: string, what: string, max: number): string | undefined {
  const value = text.trim();
  if (value === '') return undefined;
  if (LINE_BREAK.test(value)) return `Keep ${what} on one line.`;
  if (value.length > max) return tooLong(what, max);
  return undefined;
}

/** `updateElement` with `patch`, for one element. */
function update(elementId: Id, patch: CommandOf<'updateElement'>['patch']): Command {
  return { type: 'updateElement', elementId, patch };
}

/** JSON with every object's keys sorted, so two values that mean the same compare the same. */
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJson(item)).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`);
    return `{${entries.join(',')}}`;
  }
  // `undefined`, a function or a symbol has no JSON of its own.
  if (value === undefined || typeof value === 'function' || typeof value === 'symbol') {
    return 'null';
  }
  return JSON.stringify(value);
}

// --- Picture -----------------------------------------------------------------------------------

export const BLANK_PICTURE_DESCRIPTION = 'Describe what the picture shows.';

/** What is wrong with a picture's description: blank or longer than 300 characters. */
export function pictureDescriptionProblem(text: string): string | undefined {
  const value = text.trim();
  if (value === '') return BLANK_PICTURE_DESCRIPTION;
  if (value.length > MAX_PICTURE_DESCRIPTION_LENGTH) {
    return tooLong('the description', MAX_PICTURE_DESCRIPTION_LENGTH);
  }
  return undefined;
}

/** Sets the step's picture, its description trimmed. */
export function setPictureCommand(elementId: Id, picture: Picture): Command {
  return update(elementId, { picture: { ...picture, description: picture.description.trim() } });
}

/** Takes the step's picture off. */
export function removePictureCommand(elementId: Id): Command {
  return update(elementId, { picture: null });
}

/** A new description for the picture the step has, or null when it says the same. */
export function describePictureCommand(
  element: BlueprintElement,
  description: string,
): Command | null {
  const { picture } = element;
  const text = description.trim();
  if (picture === undefined || text === picture.description.trim()) {
    return null;
  }
  return update(element.id, { picture: { ...picture, description: text } });
}

/** A recipe a person is writing: what it holds once read, and why it can't be saved yet. */
export interface RecipeCheck {
  /** The recipe, when it is JSON the model can store and the kit can draw. */
  recipe: SceneRecipe | null;
  /** Each reason it can't be saved, in plain words; empty when it can. */
  problems: string[];
}

/** The text of a recipe in the editor: its JSON, two spaces in. */
export function recipeText(recipe: SceneRecipe): string {
  return JSON.stringify(recipe, null, 2);
}

/**
 * A recipe for a person to start from: a kitchen with the first cast member at the table, or
 * with nobody when the cast is empty, which the kit then says it needs.
 */
export function starterRecipe(cast: readonly CastMember[]): SceneRecipe {
  const [first] = cast;
  return {
    v: 1,
    setting: { kind: 'kitchen', light: 'morning' },
    ...(first === undefined ? {} : { subject: first.id }),
    people: first === undefined ? [] : [{ who: first.id, at: 'table.chair-left' }],
    props: [],
  };
}

/**
 * Checks the recipe text as the panel saves it: it must be JSON, an object the kit can draw with
 * this cast (`validateRecipe`, which says what is wrong in its own words), and a recipe the model
 * can store: a `props` list, plain JSON, at most 8,000 characters.
 */
export function checkRecipe(text: string, cast: readonly CastMember[]): RecipeCheck {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'it could not be read';
    return { recipe: null, problems: [`This isn't JSON yet: ${reason}.`] };
  }
  const problems = validateRecipe(value, cast).map((issue) => issue.message);
  if (problems.length > 0) {
    return { recipe: null, problems };
  }
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.props)) {
    return {
      recipe: null,
      problems: ['A recipe needs a "props" list, even an empty one: "props": [].'],
    };
  }
  const length = JSON.stringify(value).length;
  if (length > MAX_RECIPE_JSON_LENGTH) {
    return {
      recipe: null,
      problems: [
        `${tooLong('the recipe', MAX_RECIPE_JSON_LENGTH)} As JSON it is ${length.toLocaleString('en-GB')}.`,
      ],
    };
  }
  const stored = SceneRecipeSchema.safeParse(value);
  if (!stored.success) {
    const [issue] = stored.error.issues;
    const where =
      issue === undefined || issue.path.length === 0 ? '' : ` at ${issue.path.join('.')}`;
    return {
      recipe: null,
      problems: [
        `The blueprint can't keep this recipe${where}: ${issue?.message ?? 'it is not valid'}.`,
      ],
    };
  }
  return { recipe: stored.data, problems: [] };
}

/** The image types a person can add (VISUAL-CONTRACT 4.2). */
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

/** The largest image the server takes: 5 MiB. */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/** The file's image type, or why it can't be added. */
export function imageFileCheck(file: {
  type: string;
  size: number;
}): { ok: true; type: ImageType } | { ok: false; message: string } {
  const type = IMAGE_TYPES.find((candidate) => candidate === file.type);
  if (type === undefined) {
    return { ok: false, message: 'Choose a PNG, JPEG or WebP image.' };
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return { ok: false, message: 'Choose an image of 5 MB or less.' };
  }
  if (file.size === 0) {
    return { ok: false, message: 'That file is empty. Choose another image.' };
  }
  return { ok: true, type };
}

// --- Feeling -----------------------------------------------------------------------------------

/** The feeling form's fields as text. `score` is '' until a face is chosen. */
export type FeelingFields = {
  score: string;
  word: string;
  quote: string;
  basis: EvidenceStrength;
};

export type FeelingProblems = Partial<Record<'score' | 'word' | 'quote', string>>;

export const NO_FEELING_SCORE = 'Choose how the person feels.';
export const BLANK_FEELING_WORD = 'Give the feeling a word, such as "Anxious".';

/** The form's fields for a feeling as it is stored, or an empty form with an assumed basis. */
export function feelingFields(feeling: Feeling | undefined): FeelingFields {
  return feeling === undefined
    ? { score: '', word: '', quote: '', basis: 'assumption' }
    : {
        score: String(feeling.score),
        word: feeling.word,
        quote: feeling.quote ?? '',
        basis: feeling.basis,
      };
}

/** The score a field holds, or undefined when no face is chosen. */
export function scoreOf(text: string): Feeling['score'] | undefined {
  switch (text) {
    case '-2':
      return -2;
    case '-1':
      return -1;
    case '0':
      return 0;
    case '1':
      return 1;
    case '2':
      return 2;
    default:
      return undefined;
  }
}

/** What is wrong with the feeling form: no face, no word or one too long, a quote too long. */
export function feelingProblems(fields: FeelingFields): FeelingProblems {
  const problems: FeelingProblems = {};
  if (scoreOf(fields.score) === undefined) problems.score = NO_FEELING_SCORE;
  const word = oneLineProblem(fields.word, {
    blank: BLANK_FEELING_WORD,
    what: 'the word',
    max: MAX_FEELING_WORD_LENGTH,
  });
  if (word !== undefined) problems.word = word;
  if (fields.quote.trim().length > MAX_FEELING_QUOTE_LENGTH) {
    problems.quote = tooLong('their words', MAX_FEELING_QUOTE_LENGTH);
  }
  return problems;
}

/** The feeling the fields make, trimmed; an empty quote is no quote. Undefined without a face. */
export function feelingOf(fields: FeelingFields): Feeling | undefined {
  const score = scoreOf(fields.score);
  if (score === undefined) return undefined;
  const quote = fields.quote.trim();
  return {
    score,
    word: fields.word.trim(),
    ...(quote === '' ? {} : { quote }),
    basis: fields.basis,
  };
}

/** Sets the step's feeling, or null when it is the one the step has. */
export function feelingCommand(element: BlueprintElement, fields: FeelingFields): Command | null {
  const feeling = feelingOf(fields);
  if (feeling === undefined) return null;
  if (element.feeling !== undefined && stableJson(element.feeling) === stableJson(feeling)) {
    return null;
  }
  return update(element.id, { feeling });
}

export function removeFeelingCommand(elementId: Id): Command {
  return update(elementId, { feeling: null });
}

// --- Status ------------------------------------------------------------------------------------

/** What is wrong with `Planned for`: a line break or more than 40 characters. Empty is none. */
export function plannedForProblem(text: string): string | undefined {
  return optionalLineProblem(text, 'when it is planned for', MAX_PLANNED_FOR_LENGTH);
}

/**
 * Sets the step's status (`live` as null, which the model stores as no status) and, when it is
 * planned, `plannedFor` (empty as null). Only what differs is sent; the model takes `plannedFor`
 * off by itself when the status stops being planned. Null when nothing differs.
 */
export function statusCommand(
  element: BlueprintElement,
  status: StepStatus,
  plannedFor: string,
): Command | null {
  const patch: { status?: StepStatus | null; plannedFor?: string | null } = {};
  if (status !== (element.status ?? 'live')) {
    patch.status = status === 'live' ? null : status;
  }
  if (status === 'planned') {
    // Only a planned step has a `plannedFor`, so any other has none to compare with.
    const after = plannedFor.trim();
    if (after !== (element.plannedFor ?? '')) {
      patch.plannedFor = after === '' ? null : after;
    }
  }
  return Object.keys(patch).length === 0 ? null : update(element.id, patch);
}

// --- Touchpoints -------------------------------------------------------------------------------

/** The registry in the order it lists: by name, ignoring case, then by id. */
export function registryOrder(snapshot: JourneySnapshot): Touchpoint[] {
  return Object.values(snapshot.touchpoints ?? {}).toSorted(
    (a, b) =>
      a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'en-GB') ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

/** The steps that place a touchpoint, in the grid's order: stage, then lane, then slot. */
export function stepsPlacing(snapshot: JourneySnapshot, touchpointId: Id): BlueprintElement[] {
  const stageOrder = (id: Id): number => snapshot.stages[id]?.order ?? Number.MAX_SAFE_INTEGER;
  const laneOrder = (id: Id): number => snapshot.lanes[id]?.order ?? Number.MAX_SAFE_INTEGER;
  return Object.values(snapshot.elements)
    .filter((element) => element.touchpointIds?.includes(touchpointId) === true)
    .toSorted(
      (a, b) =>
        stageOrder(a.stageId) - stageOrder(b.stageId) ||
        laneOrder(a.laneId) - laneOrder(b.laneId) ||
        a.slot - b.slot ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
}

/** `"Arrive home"`, `"Arrive home" and "Call 111"`, `"A", "B" and "C"`: steps by title. */
export function stepList(elements: readonly BlueprintElement[]): string {
  const titles = elements.map((element) => `"${element.title}"`);
  const last = titles.at(-1) ?? '';
  return titles.length <= 1 ? last : `${titles.slice(0, -1).join(', ')} and ${last}`;
}

/**
 * What is wrong with a touchpoint's name: blank, a line break, too long, or one the journey
 * already has, ignoring case, other than `exceptId`'s own.
 */
export function touchpointNameProblem(
  snapshot: JourneySnapshot,
  name: string,
  exceptId?: Id,
): string | undefined {
  const problem = oneLineProblem(name, {
    blank: 'Give the touchpoint a name.',
    what: 'the name',
    max: MAX_TOUCHPOINT_NAME_LENGTH,
  });
  if (problem !== undefined) return problem;
  const folded = name.trim().toLowerCase();
  const holder = Object.values(snapshot.touchpoints ?? {}).find(
    (touchpoint) => touchpoint.id !== exceptId && touchpoint.name.toLowerCase() === folded,
  );
  if (holder === undefined) return undefined;
  return exceptId === undefined
    ? `The journey already has the touchpoint "${holder.name}". Choose it from the list instead.`
    : `The journey already has a touchpoint called "${holder.name}". Choose another name.`;
}

/** Places a touchpoint on the step, after those it has. */
export function placeTouchpointCommand(element: BlueprintElement, touchpointId: Id): Command {
  return update(element.id, { touchpointIds: [...(element.touchpointIds ?? []), touchpointId] });
}

/** Takes a touchpoint off the step; the list goes when it empties. */
export function unplaceTouchpointCommand(element: BlueprintElement, touchpointId: Id): Command {
  const rest = (element.touchpointIds ?? []).filter((id) => id !== touchpointId);
  return update(element.id, { touchpointIds: rest.length === 0 ? null : rest });
}

/** A new touchpoint for the registry and its placing on the step, sent together. */
export function newTouchpointCommands(
  element: BlueprintElement,
  input: { id: Id; name: string; kind: TouchpointKind },
): Command[] {
  return [
    {
      type: 'addTouchpoint',
      touchpoint: { id: input.id, name: input.name.trim(), kind: input.kind },
    },
    placeTouchpointCommand(element, input.id),
  ];
}

/** The touchpoint form's fields as text. */
export type TouchpointFields = {
  name: string;
  kind: TouchpointKind;
  description: string;
  ownerRole: string;
};

export type TouchpointProblems = Partial<Record<'name' | 'description' | 'ownerRole', string>>;

export function touchpointFields(touchpoint: Touchpoint): TouchpointFields {
  return {
    name: touchpoint.name,
    kind: touchpoint.kind,
    description: touchpoint.description ?? '',
    ownerRole: touchpoint.ownerRole ?? '',
  };
}

export function touchpointProblems(
  snapshot: JourneySnapshot,
  touchpointId: Id,
  fields: TouchpointFields,
): TouchpointProblems {
  const problems: TouchpointProblems = {};
  const name = touchpointNameProblem(snapshot, fields.name, touchpointId);
  if (name !== undefined) problems.name = name;
  if (fields.description.trim().length > MAX_TOUCHPOINT_DESCRIPTION_LENGTH) {
    problems.description = tooLong('the description', MAX_TOUCHPOINT_DESCRIPTION_LENGTH);
  }
  const owner = optionalLineProblem(fields.ownerRole, 'the owner', MAX_TOUCHPOINT_OWNER_LENGTH);
  if (owner !== undefined) problems.ownerRole = owner;
  return problems;
}

/** `updateTouchpoint` with only what differs, trimmed; an emptied text is null. Null for none. */
export function updateTouchpointCommand(
  touchpoint: Touchpoint,
  fields: TouchpointFields,
): Command | null {
  const before = touchpointFields(touchpoint);
  const patch: {
    name?: string;
    kind?: TouchpointKind;
    description?: string | null;
    ownerRole?: string | null;
  } = {};
  if (fields.name.trim() !== before.name.trim()) patch.name = fields.name.trim();
  if (fields.kind !== before.kind) patch.kind = fields.kind;
  const description = fields.description.trim();
  if (description !== before.description.trim()) {
    patch.description = description === '' ? null : description;
  }
  const ownerRole = fields.ownerRole.trim();
  if (ownerRole !== before.ownerRole.trim()) {
    patch.ownerRole = ownerRole === '' ? null : ownerRole;
  }
  return Object.keys(patch).length === 0
    ? null
    : { type: 'updateTouchpoint', touchpointId: touchpoint.id, patch };
}

export function removeTouchpointCommand(touchpointId: Id): Command {
  return { type: 'removeTouchpoint', touchpointId };
}

// --- Cast --------------------------------------------------------------------------------------

/** The cast form's fields as text; the look as JSON. */
export type CastFields = { name: string; role: string; look: string };

export type CastProblems = Partial<Record<keyof CastFields, string>>;

/** The text of a look in the editor: its JSON, two spaces in. */
export function lookText(look: CastMember['look']): string {
  return JSON.stringify(look, null, 2);
}

export function castFields(member: CastMember): CastFields {
  return { name: member.name, role: member.role, look: lookText(member.look) };
}

/** The look the text holds, or why it can't be one: JSON, an object, at most 2,000 characters. */
export function readLook(
  text: string,
): { ok: true; look: CastMember['look'] } | { ok: false; message: string } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'it could not be read';
    return { ok: false, message: `This isn't JSON yet: ${reason}.` };
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, message: 'A look is a JSON object, between { and }.' };
  }
  const length = JSON.stringify(value).length;
  if (length > MAX_LOOK_JSON_LENGTH) {
    return {
      ok: false,
      message: `${tooLong('the look', MAX_LOOK_JSON_LENGTH)} As JSON it is ${length.toLocaleString('en-GB')}.`,
    };
  }
  const parsed = CastLookSchema.safeParse(value);
  if (!parsed.success) {
    return {
      ok: false,
      message: `The blueprint can't keep this look: ${parsed.error.issues[0]?.message ?? 'it is not valid'}.`,
    };
  }
  return { ok: true, look: parsed.data };
}

export function castProblems(fields: CastFields): CastProblems {
  const problems: CastProblems = {};
  const name = oneLineProblem(fields.name, {
    blank: 'Give them a name.',
    what: 'the name',
    max: MAX_CAST_NAME_LENGTH,
  });
  if (name !== undefined) problems.name = name;
  const role = oneLineProblem(fields.role, {
    blank: 'Say who they are, such as "Older person".',
    what: 'the role',
    max: MAX_CAST_ROLE_LENGTH,
  });
  if (role !== undefined) problems.role = role;
  const look = readLook(fields.look);
  if (!look.ok) problems.look = look.message;
  return problems;
}

/** `updateCastMember` with only what differs; a look is compared by what it holds. Null for none. */
export function updateCastMemberCommand(member: CastMember, fields: CastFields): Command | null {
  const patch: { name?: string; role?: string; look?: CastMember['look'] } = {};
  if (fields.name.trim() !== member.name) patch.name = fields.name.trim();
  if (fields.role.trim() !== member.role) patch.role = fields.role.trim();
  const look = readLook(fields.look);
  if (look.ok && stableJson(look.look) !== stableJson(member.look)) patch.look = look.look;
  return Object.keys(patch).length === 0
    ? null
    : { type: 'updateCastMember', memberId: member.id, patch };
}

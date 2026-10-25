import { applyAll, LOCAL_USER } from '@journeymapper/model';
import type { Command, Element, JourneySnapshot } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { bareSeedWorkspace } from '../test/seed-state';
import { journeyOf } from './test-kit';
import {
  castFields,
  castProblems,
  checkRecipe,
  describePictureCommand,
  feelingCommand,
  feelingFields,
  feelingProblems,
  imageFileCheck,
  MAX_IMAGE_BYTES,
  newTouchpointCommands,
  pictureDescriptionProblem,
  placeTouchpointCommand,
  plannedForProblem,
  readLook,
  recipeText,
  registryOrder,
  removeFeelingCommand,
  removePictureCommand,
  scoreOf,
  setPictureCommand,
  stableJson,
  starterRecipe,
  statusCommand,
  stepList,
  stepsPlacing,
  touchpointNameProblem,
  touchpointProblems,
  unplaceTouchpointCommand,
  updateCastMemberCommand,
  updateTouchpointCommand,
} from './visual';
import {
  GRACE,
  IMAGE_ID,
  ROUTINES_DESCRIPTION,
  routinesRecipe,
  testId,
  withVisual,
} from './visual-test-kit';

// The pure parts of M8's sections (VISUAL-CONTRACT 2.2, 5.5): every command they build, which
// the model must accept, and every check, which must say what the model would refuse.

const FRAILTY = seedId('journey.frailty');
const ROUTINES = seedId('element.keep-up-daily-routines');
const ASK = seedId('element.ask-for-help');
const URGENT = seedId('element.decide-how-urgent-it-is');
const FIRST_CALL = seedId('element.take-the-first-call');

const LINE = testId(20);
const PLAN = testId(21);
const HOME = testId(22);

const state = withVisual(bareSeedWorkspace(), FRAILTY, [
  { type: 'addCastMember', member: GRACE },
  { type: 'addTouchpoint', touchpoint: { id: LINE, name: 'Link worker line', kind: 'channel' } },
  {
    type: 'addTouchpoint',
    touchpoint: {
      id: PLAN,
      name: 'care plan',
      kind: 'document',
      description: 'What matters to Grace.',
      ownerRole: 'Community nurse',
    },
  },
  { type: 'addTouchpoint', touchpoint: { id: HOME, name: 'Home', kind: 'place' } },
  {
    type: 'updateElement',
    elementId: ROUTINES,
    patch: {
      picture: { kind: 'scene', recipe: routinesRecipe(), description: ROUTINES_DESCRIPTION },
      feeling: { score: 1, word: 'Content', quote: 'I like my mornings.', basis: 'qualitative' },
      touchpointIds: [HOME],
    },
  },
  { type: 'updateElement', elementId: ASK, patch: { touchpointIds: [LINE, PLAN] } },
  { type: 'updateElement', elementId: FIRST_CALL, patch: { touchpointIds: [LINE] } },
  { type: 'updateElement', elementId: URGENT, patch: { status: 'planned', plannedFor: 'Q1 2027' } },
]);
const draft = journeyOf(state, FRAILTY).draft;

function element(id: string): Element {
  const found = draft.elements[id];
  if (found === undefined) throw new Error(`Expected the element ${id}.`);
  return found;
}

/** The model's verdict: null when it accepts every command. */
function refusal(snapshot: JourneySnapshot, commands: Command[]): string | null {
  const result = applyAll(snapshot, commands, LOCAL_USER);
  return result.ok ? null : result.error.message;
}

describe('stableJson', () => {
  it('writes the same text whatever the key order, and leaves out undefined', () => {
    expect(stableJson({ b: 1, a: [{ d: 2, c: 3 }], e: undefined })).toBe(
      '{"a":[{"c":3,"d":2}],"b":1}',
    );
    expect(stableJson(undefined)).toBe('null');
    expect(stableJson('a')).toBe('"a"');
  });
});

describe('the picture’s commands', () => {
  it('sets a picture with its description trimmed, and the model takes it', () => {
    const command = setPictureCommand(ASK, {
      kind: 'image',
      imageId: IMAGE_ID,
      description: '  Grace on the phone. ',
    });
    expect(command).toStrictEqual({
      type: 'updateElement',
      elementId: ASK,
      patch: { picture: { kind: 'image', imageId: IMAGE_ID, description: 'Grace on the phone.' } },
    });
    expect(refusal(draft, [command])).toBeNull();
  });

  it('takes the picture off with null', () => {
    expect(removePictureCommand(ROUTINES)).toStrictEqual({
      type: 'updateElement',
      elementId: ROUTINES,
      patch: { picture: null },
    });
  });

  it('changes only the description, and nothing when it says the same', () => {
    const routines = element(ROUTINES);
    expect(describePictureCommand(routines, ` ${ROUTINES_DESCRIPTION}  `)).toBeNull();
    expect(describePictureCommand(element(URGENT), 'A picture.')).toBeNull();
    const command = describePictureCommand(routines, ' Grace by her window. ');
    expect(command).toStrictEqual({
      type: 'updateElement',
      elementId: ROUTINES,
      patch: {
        picture: { kind: 'scene', recipe: routinesRecipe(), description: 'Grace by her window.' },
      },
    });
    expect(refusal(draft, command === null ? [] : [command])).toBeNull();
  });

  it('asks for a description of 1 to 300 characters', () => {
    expect(pictureDescriptionProblem('   ')).toBe('Describe what the picture shows.');
    expect(pictureDescriptionProblem('d'.repeat(301))).toBe(
      'Keep the description to 300 characters or fewer.',
    );
    expect(pictureDescriptionProblem(` ${'d'.repeat(300)} `)).toBeUndefined();
  });
});

describe('checkRecipe', () => {
  const cast = [GRACE];

  it('passes a recipe the kit can draw and the model can keep', () => {
    const check = checkRecipe(recipeText(routinesRecipe()), cast);
    expect(check).toStrictEqual({ recipe: routinesRecipe(), problems: [] });
  });

  it('says when the text isn’t JSON yet', () => {
    const check = checkRecipe('{ "v": 1, ', cast);
    expect(check.recipe).toBeNull();
    expect(check.problems).toHaveLength(1);
    expect(check.problems[0]).toMatch(/^This isn't JSON yet: .+\.$/);
  });

  it('gives the kit’s own words for what it can’t draw', () => {
    const moon = { ...routinesRecipe(), setting: { kind: 'moon' } };
    const check = checkRecipe(JSON.stringify(moon), cast);
    expect(check.recipe).toBeNull();
    expect(check.problems[0]).toMatch(/^Unknown setting "moon"\. The kit knows: /);
  });

  it('checks the people against the journey’s cast', () => {
    const check = checkRecipe(recipeText(routinesRecipe()), []);
    expect(check.recipe).toBeNull();
    expect(check.problems.join(' ')).toMatch(/is not in the cast\. The cast is empty\./);
  });

  it('asks for a props list, which the model needs and the kit doesn’t', () => {
    const noProps: Record<string, unknown> = { ...routinesRecipe() };
    delete noProps.props;
    const check = checkRecipe(JSON.stringify(noProps), cast);
    expect(check).toStrictEqual({
      recipe: null,
      problems: ['A recipe needs a "props" list, even an empty one: "props": [].'],
    });
  });

  it('refuses a recipe of more than 8,000 characters as JSON', () => {
    const long = { ...routinesRecipe(), description: 'd'.repeat(8_000) };
    const check = checkRecipe(JSON.stringify(long), cast);
    expect(check.recipe).toBeNull();
    expect(check.problems[0]).toMatch(
      /^Keep the recipe to 8,000 characters or fewer\. As JSON it is 8,\d{3}\.$/,
    );
  });

  it('starts a new scene with the first cast member at the kitchen table, which the kit can draw', () => {
    expect(starterRecipe([GRACE])).toStrictEqual({
      v: 1,
      setting: { kind: 'kitchen', light: 'morning' },
      subject: GRACE.id,
      people: [{ who: GRACE.id, at: 'table.chair-left' }],
      props: [],
    });
    expect(checkRecipe(recipeText(starterRecipe([GRACE])), [GRACE]).problems).toStrictEqual([]);
    expect(starterRecipe([])).toStrictEqual({
      v: 1,
      setting: { kind: 'kitchen', light: 'morning' },
      people: [],
      props: [],
    });
  });

  it('writes the recipe two spaces in', () => {
    expect(recipeText(routinesRecipe())).toBe(JSON.stringify(routinesRecipe(), null, 2));
  });
});

describe('imageFileCheck', () => {
  it.each(['image/png', 'image/jpeg', 'image/webp'])('takes a %s', (type) => {
    expect(imageFileCheck({ type, size: 10 })).toStrictEqual({ ok: true, type });
  });

  it('refuses another type, an image over 5 MB and an empty file', () => {
    expect(imageFileCheck({ type: 'image/gif', size: 10 })).toStrictEqual({
      ok: false,
      message: 'Choose a PNG, JPEG or WebP image.',
    });
    expect(imageFileCheck({ type: 'image/png', size: MAX_IMAGE_BYTES + 1 })).toStrictEqual({
      ok: false,
      message: 'Choose an image of 5 MB or less.',
    });
    expect(imageFileCheck({ type: 'image/png', size: MAX_IMAGE_BYTES })).toMatchObject({
      ok: true,
    });
    expect(imageFileCheck({ type: 'image/png', size: 0 })).toMatchObject({ ok: false });
    expect(MAX_IMAGE_BYTES).toBe(5 * 1024 * 1024);
  });
});

describe('the feeling’s commands and checks', () => {
  it('reads a stored feeling into the form, and starts an empty one as assumed', () => {
    expect(feelingFields(element(ROUTINES).feeling)).toStrictEqual({
      score: '1',
      word: 'Content',
      quote: 'I like my mornings.',
      basis: 'qualitative',
    });
    expect(feelingFields(undefined)).toStrictEqual({
      score: '',
      word: '',
      quote: '',
      basis: 'assumption',
    });
  });

  it.each([
    ['-2', -2],
    ['-1', -1],
    ['0', 0],
    ['1', 1],
    ['2', 2],
    ['', undefined],
    ['3', undefined],
    ['+1', undefined],
  ] as const)('reads the score "%s" as %s', (text, score) => {
    expect(scoreOf(text)).toBe(score);
  });

  it('sets the whole feeling, trimmed, with no quote when it is blank', () => {
    const command = feelingCommand(element(ASK), {
      score: '-2',
      word: ' Anxious ',
      quote: '   ',
      basis: 'anecdote',
    });
    expect(command).toStrictEqual({
      type: 'updateElement',
      elementId: ASK,
      patch: { feeling: { score: -2, word: 'Anxious', basis: 'anecdote' } },
    });
    expect(refusal(draft, command === null ? [] : [command])).toBeNull();
  });

  it('sends nothing for the feeling the step has, or without a face', () => {
    const routines = element(ROUTINES);
    expect(feelingCommand(routines, feelingFields(routines.feeling))).toBeNull();
    expect(
      feelingCommand(routines, { ...feelingFields(routines.feeling), word: ' Content ' }),
    ).toBeNull();
    expect(feelingCommand(element(ASK), { ...feelingFields(undefined), word: 'Calm' })).toBeNull();
    expect(
      feelingCommand(routines, { ...feelingFields(routines.feeling), basis: 'tested' }),
    ).not.toBeNull();
  });

  it('removes the feeling with null', () => {
    expect(removeFeelingCommand(ROUTINES)).toStrictEqual({
      type: 'updateElement',
      elementId: ROUTINES,
      patch: { feeling: null },
    });
  });

  it('asks for a face and a word of one line and up to 40 characters, and a quote of 280', () => {
    expect(feelingProblems(feelingFields(undefined))).toStrictEqual({
      score: 'Choose how the person feels.',
      word: 'Give the feeling a word, such as "Anxious".',
    });
    expect(
      feelingProblems({
        score: '0',
        word: 'w'.repeat(41),
        quote: 'q'.repeat(281),
        basis: 'assumption',
      }),
    ).toStrictEqual({
      word: 'Keep the word to 40 characters or fewer.',
      quote: 'Keep their words to 280 characters or fewer.',
    });
    expect(
      feelingProblems({ score: '0', word: 'Relieved\nand unsure', quote: '', basis: 'anecdote' }),
    ).toStrictEqual({ word: 'Keep the word on one line.' });
    expect(
      feelingProblems({
        score: '-1',
        word: 'w'.repeat(40),
        quote: 'q'.repeat(280),
        basis: 'tested',
      }),
    ).toStrictEqual({});
  });
});

describe('statusCommand', () => {
  it('sets a status, and live as null', () => {
    expect(statusCommand(element(ASK), 'atRisk', '')).toStrictEqual({
      type: 'updateElement',
      elementId: ASK,
      patch: { status: 'atRisk' },
    });
    expect(statusCommand(element(URGENT), 'live', 'Q1 2027')).toStrictEqual({
      type: 'updateElement',
      elementId: URGENT,
      patch: { status: null },
    });
  });

  it('sends nothing when neither the status nor the date changes', () => {
    expect(statusCommand(element(ASK), 'live', 'Q1 2027')).toBeNull();
    expect(statusCommand(element(URGENT), 'planned', ' Q1 2027 ')).toBeNull();
  });

  it('sends a planned date with planned, trimmed, and only when it differs', () => {
    expect(statusCommand(element(ASK), 'planned', ' Q2 2027 ')).toStrictEqual({
      type: 'updateElement',
      elementId: ASK,
      patch: { status: 'planned', plannedFor: 'Q2 2027' },
    });
    expect(statusCommand(element(ASK), 'planned', '')).toStrictEqual({
      type: 'updateElement',
      elementId: ASK,
      patch: { status: 'planned' },
    });
    expect(statusCommand(element(URGENT), 'planned', 'Q3 2027')).toStrictEqual({
      type: 'updateElement',
      elementId: URGENT,
      patch: { plannedFor: 'Q3 2027' },
    });
    expect(statusCommand(element(URGENT), 'planned', '  ')).toStrictEqual({
      type: 'updateElement',
      elementId: URGENT,
      patch: { plannedFor: null },
    });
  });

  it('leaves the date to the model when the status stops being planned', () => {
    const command = statusCommand(element(URGENT), 'built', 'Q1 2027');
    expect(command).toStrictEqual({
      type: 'updateElement',
      elementId: URGENT,
      patch: { status: 'built' },
    });
    const result = applyAll(draft, command === null ? [] : [command], LOCAL_USER);
    expect(result.ok && result.snapshot.elements[URGENT]?.plannedFor).toBeUndefined();
  });

  it.each([
    ['planned', 'Q2 2027'],
    ['retired', ''],
    ['proposed', ''],
    ['live', ''],
  ] as const)('builds a command the model takes: %s', (status, plannedFor) => {
    for (const id of [ASK, URGENT]) {
      const command = statusCommand(element(id), status, plannedFor);
      expect(refusal(draft, command === null ? [] : [command])).toBeNull();
    }
  });

  it('keeps the planned date to one line and 40 characters', () => {
    expect(plannedForProblem('')).toBeUndefined();
    expect(plannedForProblem('d'.repeat(40))).toBeUndefined();
    expect(plannedForProblem('d'.repeat(41))).toBe(
      'Keep when it is planned for to 40 characters or fewer.',
    );
    expect(plannedForProblem('Q1\n2027')).toBe('Keep when it is planned for on one line.');
  });
});

describe('the touchpoints’ commands and checks', () => {
  it('lists the registry by name, ignoring case', () => {
    expect(registryOrder(draft).map((touchpoint) => touchpoint.name)).toStrictEqual([
      'care plan',
      'Home',
      'Link worker line',
    ]);
  });

  it('finds the steps that place a touchpoint in the grid’s order', () => {
    expect(stepsPlacing(draft, LINE).map((step) => step.title)).toStrictEqual([
      'Ask for help',
      'Take the first call',
    ]);
    expect(stepsPlacing(draft, testId(99))).toStrictEqual([]);
  });

  it('names steps as a list', () => {
    const [ask, first] = stepsPlacing(draft, LINE);
    if (ask === undefined || first === undefined) throw new Error('Expected two steps.');
    expect(stepList([ask])).toBe('"Ask for help"');
    expect(stepList([ask, first])).toBe('"Ask for help" and "Take the first call"');
    expect(stepList([ask, first, ask])).toBe(
      '"Ask for help", "Take the first call" and "Ask for help"',
    );
  });

  it('places one after those the step has, and takes one off, the list going when empty', () => {
    expect(placeTouchpointCommand(element(ASK), HOME)).toStrictEqual({
      type: 'updateElement',
      elementId: ASK,
      patch: { touchpointIds: [LINE, PLAN, HOME] },
    });
    expect(placeTouchpointCommand(element(URGENT), HOME)).toStrictEqual({
      type: 'updateElement',
      elementId: URGENT,
      patch: { touchpointIds: [HOME] },
    });
    expect(unplaceTouchpointCommand(element(ASK), LINE)).toStrictEqual({
      type: 'updateElement',
      elementId: ASK,
      patch: { touchpointIds: [PLAN] },
    });
    expect(unplaceTouchpointCommand(element(ROUTINES), HOME)).toStrictEqual({
      type: 'updateElement',
      elementId: ROUTINES,
      patch: { touchpointIds: null },
    });
    for (const command of [
      placeTouchpointCommand(element(ASK), HOME),
      unplaceTouchpointCommand(element(ASK), LINE),
      unplaceTouchpointCommand(element(ROUTINES), HOME),
    ]) {
      expect(refusal(draft, [command])).toBeNull();
    }
  });

  it('adds a new touchpoint, trimmed, and places it, in one send the model takes', () => {
    const id = testId(30);
    const commands = newTouchpointCommands(element(ASK), { id, name: ' 111 ', kind: 'channel' });
    expect(commands).toStrictEqual([
      { type: 'addTouchpoint', touchpoint: { id, name: '111', kind: 'channel' } },
      { type: 'updateElement', elementId: ASK, patch: { touchpointIds: [LINE, PLAN, id] } },
    ]);
    expect(refusal(draft, commands)).toBeNull();
  });

  it('asks for a name of one line and 80 characters that the journey hasn’t got', () => {
    expect(touchpointNameProblem(draft, '  ')).toBe('Give the touchpoint a name.');
    expect(touchpointNameProblem(draft, 'n'.repeat(81))).toBe(
      'Keep the name to 80 characters or fewer.',
    );
    expect(touchpointNameProblem(draft, 'GP\nline')).toBe('Keep the name on one line.');
    expect(touchpointNameProblem(draft, ' link WORKER line ')).toBe(
      'The journey already has the touchpoint "Link worker line". Choose it from the list instead.',
    );
    expect(touchpointNameProblem(draft, 'Home', LINE)).toBe(
      'The journey already has a touchpoint called "Home". Choose another name.',
    );
    expect(touchpointNameProblem(draft, 'Link worker line', LINE)).toBeUndefined();
    expect(touchpointNameProblem(draft, 'n'.repeat(80))).toBeUndefined();
  });

  it('changes only what differs, an emptied description or owner as null', () => {
    const plan = draft.touchpoints?.[PLAN];
    if (plan === undefined) throw new Error('Expected the care plan.');
    expect(
      updateTouchpointCommand(plan, {
        name: ' care plan ',
        kind: 'document',
        description: 'What matters to Grace.',
        ownerRole: 'Community nurse',
      }),
    ).toBeNull();
    const command = updateTouchpointCommand(plan, {
      name: 'Care plan',
      kind: 'system',
      description: ' ',
      ownerRole: '',
    });
    expect(command).toStrictEqual({
      type: 'updateTouchpoint',
      touchpointId: PLAN,
      patch: { name: 'Care plan', kind: 'system', description: null, ownerRole: null },
    });
    expect(refusal(draft, command === null ? [] : [command])).toBeNull();
    expect(
      updateTouchpointCommand(plan, {
        name: 'care plan',
        kind: 'document',
        description: ' Shared with Grace. ',
        ownerRole: ' Care coordinator ',
      }),
    ).toStrictEqual({
      type: 'updateTouchpoint',
      touchpointId: PLAN,
      patch: { description: 'Shared with Grace.', ownerRole: 'Care coordinator' },
    });
  });

  it('checks an edit’s name, description and owner', () => {
    expect(
      touchpointProblems(draft, PLAN, {
        name: 'Home',
        kind: 'document',
        description: 'd'.repeat(301),
        ownerRole: 'Nurse\nlead',
      }),
    ).toStrictEqual({
      name: 'The journey already has a touchpoint called "Home". Choose another name.',
      description: 'Keep the description to 300 characters or fewer.',
      ownerRole: 'Keep the owner on one line.',
    });
    expect(
      touchpointProblems(draft, PLAN, {
        name: 'Plan',
        kind: 'document',
        description: '',
        ownerRole: 'o'.repeat(101),
      }),
    ).toStrictEqual({ ownerRole: 'Keep the owner to 100 characters or fewer.' });
  });
});

describe('the cast’s commands and checks', () => {
  it('reads a member into the form, the look as JSON two spaces in', () => {
    expect(castFields(GRACE)).toStrictEqual({
      name: 'Grace',
      role: 'Older person',
      look: JSON.stringify(GRACE.look, null, 2),
    });
  });

  it('reads a look as a JSON object of at most 2,000 characters', () => {
    expect(readLook('{"build": "slight"}')).toStrictEqual({ ok: true, look: { build: 'slight' } });
    expect(readLook('[1]')).toStrictEqual({
      ok: false,
      message: 'A look is a JSON object, between { and }.',
    });
    expect(readLook('null')).toMatchObject({ ok: false });
    const broken = readLook('{ "build": ');
    expect(broken.ok).toBe(false);
    if (!broken.ok) expect(broken.message).toMatch(/^This isn't JSON yet: /);
    const long = readLook(JSON.stringify({ about: 'a'.repeat(2_000) }));
    expect(long).toStrictEqual({
      ok: false,
      message: 'Keep the look to 2,000 characters or fewer. As JSON it is 2,012.',
    });
  });

  it('asks for a name and a role on one line, and a look it can read', () => {
    const blank = castProblems({ name: ' ', role: '', look: '{' });
    expect({ name: blank.name, role: blank.role }).toStrictEqual({
      name: 'Give them a name.',
      role: 'Say who they are, such as "Older person".',
    });
    expect(blank.look).toMatch(/^This isn't JSON yet: /);
    expect(castProblems({ name: 'n'.repeat(61), role: 'r'.repeat(101), look: '{}' })).toStrictEqual(
      {
        name: 'Keep the name to 60 characters or fewer.',
        role: 'Keep the role to 100 characters or fewer.',
      },
    );
    expect(castProblems(castFields(GRACE))).toStrictEqual({});
  });

  it('changes only what differs, and a look by what it holds, not how it is written', () => {
    expect(updateCastMemberCommand(GRACE, castFields(GRACE))).toBeNull();
    const reordered = JSON.stringify(Object.fromEntries(Object.entries(GRACE.look).reverse()));
    expect(updateCastMemberCommand(GRACE, { ...castFields(GRACE), look: reordered })).toBeNull();
    const command = updateCastMemberCommand(GRACE, {
      name: ' Grace A. ',
      role: 'Older person',
      look: JSON.stringify({ ...GRACE.look, build: 'medium' }),
    });
    expect(command).toStrictEqual({
      type: 'updateCastMember',
      memberId: GRACE.id,
      patch: { name: 'Grace A.', look: { ...GRACE.look, build: 'medium' } },
    });
    expect(refusal(draft, command === null ? [] : [command])).toBeNull();
    expect(
      updateCastMemberCommand(GRACE, { ...castFields(GRACE), role: 'Grandmother' }),
    ).toStrictEqual({
      type: 'updateCastMember',
      memberId: GRACE.id,
      patch: { role: 'Grandmother' },
    });
  });
});

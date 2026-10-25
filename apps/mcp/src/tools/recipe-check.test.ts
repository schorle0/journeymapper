import { emptyRecords, isId, officialVersion } from '@journeymapper/model';
import type { Branch, Element, Id, JourneySnapshot } from '@journeymapper/model';
import { FIXED_AT, fixtureId, IDS, smallJourneySnapshot } from '@journeymapper/model/testing';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import type { FileSuggestionRequest, LocalApi } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  fakeApi,
  SEED_NOW,
  snapshotBranches,
  snapshotFlow,
  snapshotStore,
  startSeededServer,
} from '../testing.js';
import type { ConnectedClient, SeededServer } from '../testing.js';
import {
  castOf,
  draftCast,
  hasSceneRecipe,
  officialCast,
  problemsHeader,
  recipeProblems,
  refuseUndrawableScenes,
  versionCast,
} from './recipe-check.js';

// The picture kit's check on a draft (VISUAL-CONTRACT 6, B93). Pure first: which recipes it finds
// in a draft, the cast it checks them against (the snapshot's plus the draft's own
// `addCastMember`, placeholders included) and the form of each problem. Then `refuseUndrawableScenes`
// with a stubbed server, and last the three filing tools against a real seeded server: a recipe
// the kit can't draw is refused with the kit's sentences and nothing is filed, and the same call
// with the recipe fixed is filed.

/** A recipe the kit draws: a person phoning at a kitchen table. */
function kitchen(who: string, at = 'table.chair-left'): Record<string, unknown> {
  return {
    v: 1,
    subject: who,
    setting: { kind: 'kitchen', light: 'morning' },
    people: [{ who, at, action: 'phone', toward: 'table.top' }],
    props: [{ kind: 'mug', on: 'table.top' }],
  };
}

const MAYA_LOOK = {
  build: 'medium',
  skin: '#8D5524',
  hair: { style: 'bun', colour: '#2B1D14' },
  top: { kind: 'jumper', colour: '#9BEBA4' },
};

function addMaya(id = '$maya', look: unknown = MAYA_LOOK): Record<string, unknown> {
  return { type: 'addCastMember', member: { id, name: 'Maya', role: 'Patient', look } };
}

function pictureOf(recipe: unknown, description = 'Maya phones the pharmacy.') {
  return { kind: 'scene', recipe, description };
}

function updatePicture(elementId: string, recipe: unknown): Record<string, unknown> {
  return { type: 'updateElement', elementId, patch: { picture: pictureOf(recipe) } };
}

const STEP = '01J00000000000000000000001';

describe('hasSceneRecipe', () => {
  it('finds a scene in an addElement and in an updateElement', () => {
    expect(hasSceneRecipe([updatePicture(STEP, kitchen('$maya'))])).toBe(true);
    expect(
      hasSceneRecipe([
        {
          type: 'addElement',
          element: { title: 'Phone', picture: pictureOf(kitchen('$maya')) },
        },
      ]),
    ).toBe(true);
  });

  it('finds none in a draft without pictures, with an image, with a null picture or with things that are not commands', () => {
    expect(hasSceneRecipe([])).toBe(false);
    expect(hasSceneRecipe([addMaya(), { type: 'addStage', stage: { name: 'Assess' } }])).toBe(
      false,
    );
    expect(
      hasSceneRecipe([
        {
          type: 'updateElement',
          elementId: STEP,
          patch: { picture: { kind: 'image', imageId: 'a'.repeat(64), description: 'x' } },
        },
      ]),
    ).toBe(false);
    expect(
      hasSceneRecipe([{ type: 'updateElement', elementId: STEP, patch: { picture: null } }]),
    ).toBe(false);
    expect(hasSceneRecipe(['updateElement', 7, null, [], { type: 'updateElement' }])).toBe(false);
  });

  it('leaves a recipe that is not an object to the server, whose shape check names it', () => {
    expect(hasSceneRecipe([updatePicture(STEP, 'a scene')])).toBe(false);
    expect(hasSceneRecipe([updatePicture(STEP, null)])).toBe(false);
    expect(hasSceneRecipe([updatePicture(STEP, [])])).toBe(false);
  });

  it('does not look for pictures in other commands', () => {
    expect(
      hasSceneRecipe([
        { type: 'moveElement', elementId: STEP, picture: pictureOf(kitchen('$maya')) },
      ]),
    ).toBe(false);
  });
});

describe('recipeProblems', () => {
  it('finds nothing wrong with a recipe the kit draws, naming a person the same draft adds by placeholder', () => {
    expect(recipeProblems([addMaya(), updatePicture(STEP, kitchen('$maya'))], [])).toStrictEqual(
      [],
    );
  });

  it('finds nothing wrong with a draft that has no recipe, whatever its cast', () => {
    expect(recipeProblems([addMaya('$a', 'not an object')], [])).toStrictEqual([]);
  });

  it("checks against the snapshot's cast", () => {
    const cast = [{ id: 'grace', name: 'Grace', role: 'Older person', look: MAYA_LOOK }];
    expect(recipeProblems([updatePicture(STEP, kitchen('grace'))], cast)).toStrictEqual([]);
    const problems = recipeProblems([updatePicture(STEP, kitchen('nobody'))], cast);
    expect(problems).toHaveLength(2);
    expect(problems.map((problem) => problem.path)).toStrictEqual([
      'patch.picture.recipe.subject',
      'patch.picture.recipe.people[0].who',
    ]);
    expect(problems[1]?.message).toBe(
      'Command 1 (updateElement), patch.picture.recipe.people[0].who: "nobody" is not in the cast. The cast: Grace (grace).',
    );
  });

  it('names a person missing from an empty cast as such', () => {
    const [first] = recipeProblems([updatePicture(STEP, kitchen('$ghost'))], []);
    expect(first).toStrictEqual({
      index: 0,
      path: 'patch.picture.recipe.subject',
      code: 'INVALID_DRAFT',
      message:
        'Command 1 (updateElement), patch.picture.recipe.subject: The subject "$ghost" is not in the cast. The cast is empty.',
    });
  });

  it("writes each problem the way the server writes a problem in a command: the command's number, type and label, the path, then the kit's sentence", () => {
    const commands = [
      addMaya(),
      {
        type: 'addElement',
        element: {
          title: 'Phone the pharmacy',
          picture: pictureOf(kitchen('$maya', 'the-moon')),
        },
      },
    ];

    const problems = recipeProblems(commands, []);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      index: 1,
      path: 'element.picture.recipe.people[0].at',
      code: 'INVALID_DRAFT',
    });
    expect(problems[0]?.message).toBe(
      'Command 2 (addElement "Phone the pharmacy"), element.picture.recipe.people[0].at: ' +
        'Maya is at "the-moon", which the kitchen setting doesn\'t have. Places for people: ' +
        'corner, floor.centre, side-table.behind, table.chair-left, table.chair-right, window.',
    );
  });

  it('puts the recipe as a whole at the path of the recipe', () => {
    const problems = recipeProblems([updatePicture(STEP, { v: 2, setting: {}, people: [] })], []);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.map((problem) => problem.path)).toContain('patch.picture.recipe.v');
    expect(problems.map((problem) => problem.path)).toContain('patch.picture.recipe.setting.kind');
    expect(problems[0]?.message.startsWith('Command 1 (updateElement), ')).toBe(true);
  });

  it('numbers each problem by its own command, counting from 1, and gives every recipe its problems', () => {
    const commands = [
      addMaya(),
      updatePicture(STEP, kitchen('$maya')),
      { type: 'addStage', stage: { name: 'Assess' } },
      updatePicture(STEP, kitchen('$maya', 'chair')),
      updatePicture(STEP, kitchen('$maya', 'sofa')),
    ];

    const problems = recipeProblems(commands, []);

    expect(problems.map((problem) => problem.index)).toStrictEqual([3, 4]);
    expect(problems.map((problem) => problem.message.slice(0, 29))).toStrictEqual([
      'Command 4 (updateElement), pa',
      'Command 5 (updateElement), pa',
    ]);
  });

  it("counts a cast member the draft adds after the recipe, so that the server's own order rule explains it", () => {
    expect(recipeProblems([updatePicture(STEP, kitchen('$maya')), addMaya()], [])).toStrictEqual(
      [],
    );
  });

  it('writes a problem with a cast look as the look, not as a field of the recipe', () => {
    const commands = [
      addMaya('$maya', { ...MAYA_LOOK, skin: 'brown' }),
      updatePicture(STEP, kitchen('$maya')),
    ];

    const problems = recipeProblems(commands, []);

    expect(problems).toHaveLength(1);
    expect(problems[0]?.path).toBe('cast.$maya.look.skin');
    expect(problems[0]?.message).toBe(
      `Command 2 (updateElement), cast.$maya.look.skin: Maya's skin must be a colour as "#RRGGBB", not "brown".`,
    );
  });

  it('gives a member the draft adds a name, a role and a look of nothing when the command leaves them out, for the server to name', () => {
    const commands = [
      { type: 'addCastMember', member: { id: '$x' } },
      updatePicture(STEP, kitchen('$x')),
    ];
    expect(recipeProblems(commands, [])).toStrictEqual([]);
  });

  it('ignores a cast member without an id, which no recipe could name', () => {
    const commands = [
      { type: 'addCastMember', member: { name: 'Maya', role: 'Patient' } },
      { type: 'addCastMember', member: 'Maya' },
      updatePicture(STEP, kitchen('$maya')),
    ];
    expect(recipeProblems(commands, []).length).toBeGreaterThan(0);
  });

  it('lets a person the draft adds replace the snapshot member with the same id', () => {
    const cast = [{ id: '$maya', name: 'Old', role: 'Patient', look: { skin: 'brown' } }];
    expect(recipeProblems([addMaya(), updatePicture(STEP, kitchen('$maya'))], cast)).toStrictEqual(
      [],
    );
  });

  it('labels an updateElement by its new title when the patch has one, and by nothing otherwise', () => {
    const titled = {
      type: 'updateElement',
      elementId: STEP,
      patch: { title: 'Ring the pharmacy', picture: pictureOf(kitchen('$ghost')) },
    };
    expect(
      recipeProblems([titled], [])[0]?.message.startsWith(
        'Command 1 (updateElement "Ring the pharmacy"), ',
      ),
    ).toBe(true);
    expect(
      recipeProblems([updatePicture(STEP, kitchen('$ghost'))], [])[0]?.message.startsWith(
        'Command 1 (updateElement), ',
      ),
    ).toBe(true);
    const blank = { ...titled, patch: { title: '  ', picture: pictureOf(kitchen('$ghost')) } };
    expect(recipeProblems([blank], [])[0]?.message.startsWith('Command 1 (updateElement), ')).toBe(
      true,
    );
  });
});

describe('problemsHeader', () => {
  it.each([
    [
      'suggestion',
      1,
      'The suggestion has 1 problem, so nothing was filed. Fix it and send it again.',
    ],
    [
      'suggestion',
      3,
      'The suggestion has 3 problems, so nothing was filed. Fix them and send it again.',
    ],
    ['branch', 1, 'The branch has 1 problem, so nothing was recorded. Fix it and send it again.'],
    [
      'branch',
      2,
      'The branch has 2 problems, so nothing was recorded. Fix them and send it again.',
    ],
    ['proposal', 1, 'The proposal has 1 problem, so nothing was filed. Fix it and send it again.'],
    [
      'proposal',
      4,
      'The proposal has 4 problems, so nothing was filed. Fix them and send it again.',
    ],
  ] as const)('writes the %s header for %i as the server does', (filing, count, expected) => {
    expect(problemsHeader(filing, count)).toBe(expected);
  });
});

describe('the cast of a snapshot, a draft and a version', () => {
  const snapshot = {
    journey: { id: 'J' },
    cast: { A: { id: 'A', name: 'Ann', role: 'Nurse', look: {} } },
  } as unknown as JourneySnapshot;

  it('reads the cast of a snapshot, empty when it has none, and unknown without one', () => {
    expect(castOf(snapshot)).toStrictEqual({
      kind: 'cast',
      cast: [{ id: 'A', name: 'Ann', role: 'Nurse', look: {} }],
    });
    expect(castOf({ journey: { id: 'J' } } as unknown as JourneySnapshot)).toStrictEqual({
      kind: 'cast',
      cast: [],
    });
    expect(castOf(undefined)).toStrictEqual({ kind: 'unknown' });
  });

  it('reads the draft of a journey, the official version of a journey and a version by id', () => {
    const state = {
      services: {},
      journeys: { J: { draft: snapshot, records: { evidence: {}, metrics: {} } } },
      versions: {
        V1: { id: 'V1', journeyId: 'J', number: 1, snapshot: { journey: { id: 'J' } } },
        V2: { id: 'V2', journeyId: 'J', number: 2, snapshot },
      },
    } as unknown as Parameters<typeof draftCast>[0];

    expect(draftCast(state, 'J')).toStrictEqual(castOf(snapshot));
    expect(draftCast(state, 'other')).toStrictEqual({ kind: 'unknown' });
    expect(officialCast(state, 'J')).toStrictEqual(castOf(snapshot));
    expect(officialCast(state, 'other')).toStrictEqual({ kind: 'unknown' });
    expect(versionCast(state, 'V1')).toStrictEqual({ kind: 'cast', cast: [] });
    expect(versionCast(state, 'V2')).toStrictEqual(castOf(snapshot));
    expect(versionCast(state, 'V3')).toStrictEqual({ kind: 'unknown' });
    // Never one from the prototype chain.
    expect(draftCast(state, 'constructor')).toStrictEqual({ kind: 'unknown' });
    expect(versionCast(state, 'toString')).toStrictEqual({ kind: 'unknown' });
  });
});

describe('refuseUndrawableScenes', () => {
  function ctxWith(api: LocalApi) {
    return { api, now: () => SEED_NOW, client: () => 'claude-code' };
  }

  /** A server whose state answer is counted. */
  function countingApi(): { api: LocalApi; reads: () => number } {
    let reads = 0;
    const api = fakeApi({
      state: () => {
        reads += 1;
        return Promise.resolve({
          ok: true,
          value: { seq: 1, state: { services: {}, journeys: {}, versions: {} } },
        });
      },
    });
    return { api, reads: () => reads };
  }

  it('does not ask the server for anything when no command has a scene', async () => {
    const { api, reads } = countingApi();
    const refused = await refuseUndrawableScenes(ctxWith(api), 'suggestion', [addMaya()], () => ({
      kind: 'cast',
      cast: [],
    }));
    expect(refused).toBeUndefined();
    expect(reads()).toBe(0);
  });

  it("answers the server's own error when the cast can't be read, as the other tools do", async () => {
    const refused = await refuseUndrawableScenes(
      ctxWith(fakeApi()),
      'suggestion',
      [updatePicture(STEP, kitchen('$ghost'))],
      () => ({ kind: 'cast', cast: [] }),
    );
    expect(refused).toStrictEqual({
      isError: true,
      content: [{ type: 'text', text: networkMessage('http://127.0.0.1:4280') }],
    });
  });

  it('lets the call go on when the cast is unknown, because the server will say what is missing', async () => {
    const { api, reads } = countingApi();
    const refused = await refuseUndrawableScenes(
      ctxWith(api),
      'suggestion',
      [updatePicture(STEP, kitchen('$ghost'))],
      () => ({ kind: 'unknown' }),
    );
    expect(refused).toBeUndefined();
    expect(reads()).toBe(1);
  });

  it("answers the locator's own error", async () => {
    const result: CallToolResult = { isError: true, content: [{ type: 'text', text: 'no list' }] };
    const { api } = countingApi();
    const refused = await refuseUndrawableScenes(
      ctxWith(api),
      'branch',
      [updatePicture(STEP, kitchen('$ghost'))],
      () => ({ kind: 'error', result }),
    );
    expect(refused).toBe(result);
  });

  it('lets a draft the kit can draw go on', async () => {
    const { api } = countingApi();
    const refused = await refuseUndrawableScenes(
      ctxWith(api),
      'proposal',
      [addMaya(), updatePicture(STEP, kitchen('$maya'))],
      () => ({ kind: 'cast', cast: [] }),
    );
    expect(refused).toBeUndefined();
  });

  it('refuses a draft the kit can not draw with its header and each problem on its own line, as an error', async () => {
    const { api } = countingApi();
    const refused = await refuseUndrawableScenes(
      ctxWith(api),
      'branch',
      [addMaya(), updatePicture(STEP, kitchen('$maya', 'the-moon'))],
      () => ({ kind: 'cast', cast: [] }),
    );

    expect(refused?.isError).toBe(true);
    expect(refused?.structuredContent).toBeUndefined();
    const text = refused?.content[0]?.type === 'text' ? refused.content[0].text : '';
    const lines = text.split('\n');
    expect(lines[0]).toBe(
      'The branch has 1 problem, so nothing was recorded. Fix it and send it again.',
    );
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(
      'Command 2 (updateElement), patch.picture.recipe.people[0].at: Maya is at "the-moon"',
    );
  });
});

// --- Through the three filing tools, against a real seeded server -------------------------------

let local: SeededServer;
let connected: ConnectedClient;

beforeEach(async () => {
  local = await startSeededServer();
  connected = await connectClient(
    createMcpServer({ api: createLocalApi(local.url), now: () => SEED_NOW }),
  );
});

afterEach(async () => {
  await connected.close();
  await local.close();
});

function frailtyId(): Id {
  const id = local.seed.journeyIds.frailty;
  if (id === undefined) {
    throw new Error('The seed has no frailty journey.');
  }
  return id;
}

function officialSnapshot(): JourneySnapshot {
  const version = officialVersion(local.store.state(), frailtyId());
  if (version === undefined) {
    throw new Error('The frailty journey has no official version.');
  }
  return version.snapshot;
}

/** A step of the frailty journey's official version that is also in its draft, in a person lane. */
function personStep(): Element {
  const official = officialSnapshot();
  const draft = local.store.getJourney(frailtyId())?.draft;
  const step = Object.values(official.elements).find(
    (element) =>
      official.lanes[element.laneId]?.kind === 'person' &&
      draft?.elements[element.id] !== undefined,
  );
  if (step === undefined) {
    throw new Error('The frailty journey has no person step in both versions.');
  }
  return step;
}

function textOf(result: CallToolResult): string {
  const [block] = result.content;
  if (block?.type !== 'text') {
    throw new Error('Expected a text block.');
  }
  return block.text;
}

async function call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  return await connected.client.callTool({ name, arguments: args });
}

describe('suggest_changes and the picture kit', () => {
  it('files a recipe the kit can draw together with the cast member it names', async () => {
    const step = personStep();

    const result = await call('suggest_changes', {
      journeyId: frailtyId(),
      commands: [addMaya(), updatePicture(step.id, kitchen('$maya'))],
    });

    expect(result.isError, textOf(result)).toBeFalsy();
    const filed = local.store.listSuggestions();
    expect(filed).toHaveLength(1);
    expect(filed[0]?.summary).toStrictEqual([
      "Add 'Maya' (Patient) to the cast",
      `Draw a picture for '${step.title}': Maya phones the pharmacy.`,
    ]);
    const structured = result.structuredContent as { ids: Record<string, string> };
    expect(Object.keys(structured.ids)).toStrictEqual(['$maya']);

    // The placeholder is decided in the recipe too: the person and the subject are the cast
    // member's real id, which is what the picture kit and the app name them by.
    const mayaId = structured.ids['$maya'];
    const picture = filed[0]?.commands.flatMap((command) =>
      command.type === 'updateElement' && command.patch.picture?.kind === 'scene'
        ? [command.patch.picture]
        : [],
    )[0];
    expect(isId(mayaId ?? '')).toBe(true);
    expect(picture?.recipe.subject).toBe(mayaId);
    expect(picture?.recipe.people.map((person) => person.who)).toStrictEqual([mayaId]);
  });

  it("refuses a recipe the kit can not draw with the kit's sentence, and files nothing", async () => {
    const step = personStep();
    const before = snapshotStore(local.store);

    const result = await call('suggest_changes', {
      journeyId: frailtyId(),
      commands: [addMaya(), updatePicture(step.id, kitchen('$maya', 'the-moon'))],
    });

    expect(result.isError).toBe(true);
    const lines = textOf(result).split('\n');
    expect(lines[0]).toBe(
      'The suggestion has 1 problem, so nothing was filed. Fix it and send it again.',
    );
    expect(lines[1]).toMatch(
      /^Command 2 \(updateElement\), patch\.picture\.recipe\.people\[0\]\.at: Maya is at "the-moon", which the kitchen setting doesn't have\. Places for people: /u,
    );
    expect(lines).toHaveLength(2);
    expect(local.store.listSuggestions()).toStrictEqual([]);
    expect(snapshotStore(local.store)).toStrictEqual(before);
  });

  it('refuses a recipe whose person is in no cast: the journey has none of that name and the call adds none', async () => {
    const step = personStep();

    const result = await call('suggest_changes', {
      journeyId: frailtyId(),
      commands: [updatePicture(step.id, kitchen('$maya'))],
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(
      'Command 1 (updateElement), patch.picture.recipe.people[0].who: "$maya" is not in the cast.',
    );
    expect(local.store.listSuggestions()).toStrictEqual([]);
  });

  it('gives every problem of every recipe in one answer, counted in its header', async () => {
    const step = personStep();

    const result = await call('suggest_changes', {
      journeyId: frailtyId(),
      commands: [
        addMaya(),
        updatePicture(step.id, kitchen('$maya', 'the-moon')),
        updatePicture(step.id, kitchen('$maya', 'the-sun')),
      ],
    });

    const lines = textOf(result).split('\n');
    expect(lines[0]).toBe(
      'The suggestion has 2 problems, so nothing was filed. Fix them and send it again.',
    );
    expect(lines[1]).toContain('Command 2 (updateElement)');
    expect(lines[2]).toContain('Command 3 (updateElement)');
  });

  it('files the same call once the recipe is fixed', async () => {
    const step = personStep();
    const commands = (at: string) => [addMaya(), updatePicture(step.id, kitchen('$maya', at))];

    const refused = await call('suggest_changes', {
      journeyId: frailtyId(),
      commands: commands('the-moon'),
    });
    const filed = await call('suggest_changes', {
      journeyId: frailtyId(),
      commands: commands('table.chair-right'),
    });

    expect(refused.isError).toBe(true);
    expect(filed.isError).toBeFalsy();
    expect(local.store.listSuggestions()).toHaveLength(1);
  });

  it('checks the recipes of a whole new journey against the cast the call adds', async () => {
    const newJourney = { serviceId: local.seed.serviceId, name: 'Repeat prescription' };
    const stage = { type: 'addStage', stage: { id: '$ask', name: 'Ask' } };
    const lane = { type: 'addLane', lane: { id: '$person', kind: 'person', name: 'Person' } };
    const element = (recipe: unknown) => ({
      type: 'addElement',
      element: {
        stageId: '$ask',
        laneId: '$person',
        type: 'action',
        title: 'Ask for a repeat',
        picture: pictureOf(recipe),
      },
    });

    const refused = await call('suggest_changes', {
      newJourney,
      commands: [stage, lane, element(kitchen('$maya'))],
    });
    const filed = await call('suggest_changes', {
      newJourney,
      commands: [addMaya(), stage, lane, element(kitchen('$maya'))],
    });

    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain(
      'Command 3 (addElement "Ask for a repeat"), element.picture.recipe.people[0].who: "$maya" is not in the cast. The cast is empty.',
    );
    expect(filed.isError, textOf(filed)).toBeFalsy();
    expect(local.store.listSuggestions().map((suggestion) => suggestion.target.kind)).toStrictEqual(
      ['newJourney'],
    );
  });

  it('leaves a journey it does not know to the server, which says so', async () => {
    const unknown = `01J${'Z'.repeat(23)}`;

    const result = await call('suggest_changes', {
      journeyId: unknown,
      commands: [addMaya(), updatePicture(personStep().id, kitchen('$maya', 'the-moon'))],
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(`There is no journey with the id ${unknown}.`);
    expect(textOf(result)).not.toContain('not in the cast');
  });

  it('does not ask the server for the state before filing a draft with no scene', async () => {
    const calls: string[] = [];
    const base = createLocalApi(local.url);
    const watched: LocalApi = {
      ...base,
      state: () => {
        calls.push('state');
        return base.state();
      },
      fileSuggestion: (body: FileSuggestionRequest) => {
        calls.push('fileSuggestion');
        return base.fileSuggestion(body);
      },
    };
    const own = await connectClient(createMcpServer({ api: watched, now: () => SEED_NOW }));
    try {
      await own.client.callTool({
        name: 'suggest_changes',
        arguments: { journeyId: frailtyId(), commands: [addMaya()] },
      });
      // Filing first; the state is read once after it, for the journey's name in the answer.
      expect(calls).toStrictEqual(['fileSuggestion', 'state']);
    } finally {
      await own.close();
    }
  });
});

describe('record_branch and the picture kit', () => {
  const ACCOUNT = {
    authorRole: 'Community nurse',
    account: { text: "I phone the pharmacy from the kitchen table at the person's home." },
  };

  it('checks a branch told in the chat against the official version, and files it when the recipe is fixed', async () => {
    const step = personStep();
    const commands = (at: string) => [addMaya(), updatePicture(step.id, kitchen('$maya', at))];

    const refused = await call('record_branch', {
      journeyId: frailtyId(),
      ...ACCOUNT,
      commands: commands('the-moon'),
    });
    expect(refused.isError).toBe(true);
    const lines = textOf(refused).split('\n');
    expect(lines[0]).toBe(
      'The branch has 1 problem, so nothing was recorded. Fix it and send it again.',
    );
    expect(lines[1]).toContain('Command 2 (updateElement), patch.picture.recipe.people[0].at: ');
    expect(local.store.listBranches().filter((branch) => branch.status === 'draft')).toHaveLength(
      0,
    );

    const recorded = await call('record_branch', {
      journeyId: frailtyId(),
      ...ACCOUNT,
      commands: commands('table.chair-right'),
    });
    expect(recorded.isError, textOf(recorded)).toBeFalsy();
    expect(local.store.listBranches().filter((branch) => branch.status === 'draft')).toHaveLength(
      1,
    );
  });

  it('checks a pending account by its branch id against the version the branch starts from', async () => {
    const branchId = local.seed.branchIds['pending-account'];
    if (branchId === undefined) {
      throw new Error('The seed has no pending account.');
    }
    const branch = local.store.listBranches().find((found) => found.id === branchId);
    const base =
      branch === undefined ? undefined : local.store.state().versions[branch.baseVersionId];
    const step = Object.values(base?.snapshot.elements ?? {})[0];
    if (step === undefined) {
      throw new Error('The pending account has no base step.');
    }

    const refused = await call('record_branch', {
      branchId,
      commands: [updatePicture(step.id, kitchen('$maya'))],
    });
    const recorded = await call('record_branch', {
      branchId,
      commands: [addMaya(), updatePicture(step.id, kitchen('$maya'))],
    });

    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain(
      'Command 1 (updateElement), patch.picture.recipe.people[0].who: "$maya" is not in the cast.',
    );
    expect(recorded.isError, textOf(recorded)).toBeFalsy();
  });

  it('leaves a branch it does not know to the server, which says so', async () => {
    const unknown = `01J${'Z'.repeat(23)}`;

    const result = await call('record_branch', {
      branchId: unknown,
      commands: [updatePicture(personStep().id, kitchen('$ghost'))],
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).not.toContain('not in the cast');
  });
});

describe('propose_change and the picture kit', () => {
  const WORDS = {
    title: 'Give the first step a picture',
    rationale: 'A picture helps people who cannot read the step.',
  };

  it("checks a proposal against the official version's cast and files it when the recipe is fixed", async () => {
    const step = personStep();
    const commands = (at: string) => [addMaya(), updatePicture(step.id, kitchen('$maya', at))];
    const before = snapshotFlow(local.store);
    const branches = snapshotBranches(local.store);

    const refused = await call('propose_change', {
      journeyId: frailtyId(),
      ...WORDS,
      commands: commands('the-moon'),
    });
    expect(refused.isError).toBe(true);
    const lines = textOf(refused).split('\n');
    expect(lines[0]).toBe(
      'The proposal has 1 problem, so nothing was filed. Fix it and send it again.',
    );
    expect(lines[1]).toContain('Command 2 (updateElement), patch.picture.recipe.people[0].at: ');
    expect(snapshotFlow(local.store)).toStrictEqual(before);
    expect(snapshotBranches(local.store)).toStrictEqual(branches);

    const filed = await call('propose_change', {
      journeyId: frailtyId(),
      ...WORDS,
      commands: commands('table.chair-right'),
    });
    expect(filed.isError, textOf(filed)).toBeFalsy();
    expect(snapshotFlow(local.store).proposals).toHaveLength(before.proposals.length + 1);
  });

  it('leaves a journey it does not know to the server, which says so', async () => {
    const unknown = `01J${'Z'.repeat(23)}`;

    const result = await call('propose_change', {
      journeyId: unknown,
      ...WORDS,
      commands: [addMaya(), updatePicture(personStep().id, kitchen('$maya', 'the-moon'))],
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(
      `There is no journey with the id ${unknown}. Check the id and try again.`,
    );
  });
});

// --- Which cast each tool checks against, with a stand-in server -------------------------------
// A suggestion is written against the draft, a proposal against the official version, a branch
// told in the chat against the official version and a pending account against the version it was
// started from. Each journey below has a draft and two versions whose casts differ, so a tool
// that looked in the wrong place would pass or refuse the wrong call.

describe('the cast each filing tool checks a recipe against', () => {
  const JOURNEY = fixtureId(2);
  const MAYA_ID = fixtureId(201);
  const MAYA_MEMBER = { id: MAYA_ID, name: 'Maya', role: 'Patient', look: MAYA_LOOK };
  const STEP_ID = IDS.elements.arriveOnWard;

  const withMaya: JourneySnapshot = {
    ...smallJourneySnapshot,
    cast: { [MAYA_ID]: MAYA_MEMBER },
  };
  const withoutMaya: JourneySnapshot = smallJourneySnapshot;

  /** The commands: a recipe that names Maya, and no `addCastMember` of its own. */
  const commands = [updatePicture(STEP_ID, kitchen(MAYA_ID))];

  const REACHED = 'the stand-in server was reached';
  const reached: LocalApi['fileSuggestion'] = () =>
    Promise.resolve({ ok: false, error: { status: 422, code: 'X', message: REACHED } });

  /** What the three tools answer for `commands`, for a draft and two versions with these casts. */
  async function answers(casts: {
    draft: JourneySnapshot;
    v1: JourneySnapshot;
    v2: JourneySnapshot;
  }): Promise<Record<string, boolean>> {
    const version = (number: number, snapshot: JourneySnapshot, id: string) => ({
      id,
      journeyId: JOURNEY,
      number,
      snapshot,
      note: '',
      releasedAt: FIXED_AT,
    });
    const v1 = version(1, casts.v1, fixtureId(901));
    const v2 = version(2, casts.v2, fixtureId(902));
    const state = {
      services: {},
      journeys: { [JOURNEY]: { draft: casts.draft, records: emptyRecords() } },
      versions: { [v1.id]: v1, [v2.id]: v2 },
    };
    const branch = (id: string, baseVersionId: string) => ({ id, baseVersionId });
    const api = fakeApi({
      state: () => Promise.resolve({ ok: true, value: { seq: 1, state } }),
      listBranches: () =>
        Promise.resolve({
          ok: true,
          value: {
            rev: 1,
            branches: [
              branch(fixtureId(801), v1.id),
              branch(fixtureId(802), v2.id),
            ] as unknown as Branch[],
          },
        }),
      fileSuggestion: reached,
      recordBranch: reached as unknown as LocalApi['recordBranch'],
      fileProposal: reached as unknown as LocalApi['fileProposal'],
    });
    const connected = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
    const passes = async (name: string, args: Record<string, unknown>): Promise<boolean> => {
      const result = await connected.client.callTool({ name, arguments: args });
      const text = result.content[0]?.type === 'text' ? result.content[0].text : '';
      // Past the check, the stand-in server answers; stopped by it, the kit's sentences come back.
      expect(
        text === REACHED ||
          /^The (suggestion|branch|proposal) has \d+ problems?, so nothing was /u.test(text),
      ).toBe(true);
      return text === REACHED;
    };
    try {
      return {
        suggest: await passes('suggest_changes', { journeyId: JOURNEY, commands }),
        proposal: await passes('propose_change', {
          journeyId: JOURNEY,
          title: 'A picture',
          rationale: 'It helps.',
          commands,
        }),
        told: await passes('record_branch', {
          journeyId: JOURNEY,
          authorRole: 'Nurse',
          account: { text: 'We phone.' },
          commands,
        }),
        pendingOnV1: await passes('record_branch', { branchId: fixtureId(801), commands }),
        pendingOnV2: await passes('record_branch', { branchId: fixtureId(802), commands }),
      };
    } finally {
      await connected.close();
    }
  }

  it('reads the draft for a suggestion, the official version for a proposal or a branch told in the chat, and the base version for a pending account', async () => {
    // Maya is in the draft and in version 1; the official version, 2, has no cast.
    expect(await answers({ draft: withMaya, v1: withMaya, v2: withoutMaya })).toStrictEqual({
      suggest: true,
      proposal: false,
      told: false,
      pendingOnV1: true,
      pendingOnV2: false,
    });
    // Maya is only in the official version, 2.
    expect(await answers({ draft: withoutMaya, v1: withoutMaya, v2: withMaya })).toStrictEqual({
      suggest: false,
      proposal: true,
      told: true,
      pendingOnV1: false,
      pendingOnV2: true,
    });
  });
});

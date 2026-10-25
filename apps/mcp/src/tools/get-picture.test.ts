import { emptyRecords } from '@journeymapper/model';
import type {
  CastMember,
  Element,
  Id,
  JourneySnapshot,
  WorkspaceState,
} from '@journeymapper/model';
import { FIXED_AT, fixtureId, IDS, visualJourneySnapshot } from '@journeymapper/model/testing';
import { expressionFor, renderKey } from '@journeymapper/scenes/recipe';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage } from '../api.js';
import type { ApiResult, ImageResponse, LocalApi } from '../api.js';
import { createMcpServer } from '../server.js';
import {
  connectClient,
  fakeApi,
  postAsApp,
  SEED_NOW,
  snapshotBranches,
  snapshotFlow,
  snapshotStore,
  startSeededServer,
} from '../testing.js';
import type { ConnectedClient, SeededServer } from '../testing.js';
import { noVersionMessage } from './get-blueprint-context.js';
import {
  NOT_DRAWN_MESSAGE,
  noPictureMessage,
  thumbnailSentence,
  unknownStepMessage,
} from './get-picture.js';
import type { GetPictureResult } from './get-picture.js';
import { unknownJourneyMessage } from './lint-blueprint.js';

// `get_picture` (VISUAL-CONTRACT 6, B90): a step's picture as an image with its description. An
// image is read from the server by its id; a scene is read by the render key, worked out exactly
// as the app works it out. Against a workspace held in memory with the two reads of pictures
// stubbed, so each branch is exact: a drawn scene, a scene not drawn yet, one the kit can't draw,
// an image, a step without a picture, the draft against the official version, the key following
// the feeling and the cast, and every error. And against a real seeded server, for the plain
// errors and that the call changes nothing.

const MAYA = fixtureId(201);
const OTHER = fixtureId(202);

const MAYA_LOOK = {
  build: 'medium',
  skin: '#8D5524',
  hair: { style: 'bun', colour: '#2B1D14' },
  top: { kind: 'jumper', colour: '#9BEBA4' },
};

const MAYA_MEMBER: CastMember = { id: MAYA, name: 'Maya', role: 'Patient', look: MAYA_LOOK };
const OTHER_MEMBER: CastMember = { id: OTHER, name: 'Sam', role: 'Link worker', look: {} };

/** A recipe the kit draws: a person phoning at a kitchen table. */
function kitchen(who: Id, extra: Record<string, unknown> = {}) {
  return {
    v: 1 as const,
    subject: who,
    setting: { kind: 'kitchen', light: 'morning' },
    people: [{ who, at: 'table.chair-left', action: 'phone', toward: 'table.top', ...extra }],
    props: [{ kind: 'mug', on: 'table.top' }],
  };
}

const DESCRIPTION = 'Maya sits at her kitchen table and phones the pharmacy.';

const SCENE = { kind: 'scene' as const, recipe: kitchen(MAYA), description: DESCRIPTION };

/** The PNG signature, whose base64 everyone knows. */
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_BASE64 = 'iVBORw0KGgo=';
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
const JPEG_BASE64 = '/9j/4AA=';

const IMAGE_ID = 'a3f1c2e4b5d6978812345678901234567890abcdefabcdefabcdefabcdef0123';

const ARRIVE = IDS.elements.arriveOnWard;
const LEAVE = IDS.elements.leaveWard;
const ASSESS = IDS.elements.assessFrailty;
const CHECK = IDS.elements.admissionCheck;
const TRANSPORT = IDS.elements.bookTransport;

/** The visual journey with a cast the kit can draw and the pictures this test needs on its steps. */
function snapshotWith(
  patches: Partial<Record<Id, Partial<Element>>>,
  cast: CastMember[] = [MAYA_MEMBER, OTHER_MEMBER],
): JourneySnapshot {
  return {
    ...visualJourneySnapshot,
    elements: Object.fromEntries(
      Object.entries(visualJourneySnapshot.elements).map(([id, element]) => [
        id,
        { ...element, ...patches[id] },
      ]),
    ),
    cast: Object.fromEntries(cast.map((member) => [member.id, member])),
  };
}

/** A draft in which every step this test reads has the picture and feeling it needs. */
const DRAFT = snapshotWith({
  [ARRIVE]: { picture: SCENE, feeling: { score: 1, word: 'Content', basis: 'qualitative' } },
  [LEAVE]: {
    picture: { kind: 'image', imageId: IMAGE_ID, description: 'A car waits outside.' },
  },
  [ASSESS]: { picture: undefined, feeling: undefined },
  [CHECK]: { picture: undefined },
  [TRANSPORT]: { picture: undefined },
});

function workspace(draft: JourneySnapshot, official?: JourneySnapshot): WorkspaceState {
  return {
    services: {},
    journeys: { [draft.journey.id]: { draft, records: emptyRecords() } },
    versions:
      official === undefined
        ? {}
        : {
            [fixtureId(900)]: {
              id: fixtureId(900),
              journeyId: draft.journey.id,
              number: 1,
              snapshot: official,
              note: 'First release.',
              releasedAt: FIXED_AT,
            },
          },
  };
}

const NOT_FOUND = {
  ok: false,
  error: { status: 404, code: 'NOT_FOUND', message: 'There is no drawing with that key.' },
} as const;

/** What a test sets up and learns: the stubs for the two reads of pictures, and what they were asked. */
interface Run {
  result: CallToolResult;
  pictures: string[];
  renders: string[];
}

/** What `render` gives for a drawing the app hasn't made yet: the server's 204 (B102). */
const NONE: ApiResult<ImageResponse | null> = { ok: true, value: null };

interface Stubs {
  picture?: ApiResult<ImageResponse>;
  /**
   * The answer to every request for a drawing, or a function of the key asked for. Left out, no
   * drawing is made yet.
   */
  render?: ApiResult<ImageResponse | null> | ((key: string) => ApiResult<ImageResponse | null>);
}

const DRAWN: ApiResult<ImageResponse> = {
  ok: true,
  value: { mimeType: 'image/png', bytes: PNG },
};

async function run(
  state: WorkspaceState,
  args: Record<string, unknown>,
  stubs: Stubs = {},
): Promise<Run> {
  const pictures: string[] = [];
  const renders: string[] = [];
  const api: LocalApi = fakeApi({
    state: () => Promise.resolve({ ok: true, value: { seq: 1, state } }),
    picture: (id) => {
      pictures.push(id);
      return Promise.resolve(stubs.picture ?? NOT_FOUND);
    },
    render: (key) => {
      renders.push(key);
      const answer = stubs.render;
      return Promise.resolve(typeof answer === 'function' ? answer(key) : (answer ?? NONE));
    },
  });
  const connected = await connectClient(createMcpServer({ api, now: () => SEED_NOW }));
  try {
    const result = await connected.client.callTool({ name: 'get_picture', arguments: args });
    return { result, pictures, renders };
  } finally {
    await connected.close();
  }
}

function blocks(result: CallToolResult): CallToolResult['content'] {
  return result.content;
}

function textAt(result: CallToolResult, index: number): string {
  const block = blocks(result)[index];
  if (block?.type !== 'text') {
    throw new Error(`Block ${index} is not text.`);
  }
  return block.text;
}

/** The text block's first line, which is its sentence, and what follows the blank line, which is JSON. */
function sentenceAndJson(result: CallToolResult, index: number): [string, string] {
  const [sentence, blank, ...json] = textAt(result, index).split('\n');
  expect(blank).toBe('');
  return [sentence ?? '', json.join('\n')];
}

function structuredOf(result: CallToolResult): GetPictureResult {
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  return result.structuredContent as GetPictureResult;
}

/** The key the app would use to find the drawing of `recipe` for a step with this expression. */
async function keyOf(
  recipe: unknown,
  options: {
    cast?: CastMember[];
    expression?: ReturnType<typeof expressionFor>;
    framing?: 'frame' | 'thumb';
  } = {},
): Promise<string> {
  return await renderKey({
    recipe: recipe as Parameters<typeof renderKey>[0]['recipe'],
    cast: options.cast ?? [MAYA_MEMBER],
    framing: options.framing ?? 'frame',
    ...(options.expression === undefined ? {} : { expression: options.expression }),
  });
}

describe('get_picture for a scene', () => {
  it('returns the drawing as an image, then the description and the recipe as text', async () => {
    const { result, renders, pictures } = await run(
      workspace(DRAFT),
      { elementId: ARRIVE },
      { render: DRAWN },
    );

    expect(blocks(result)).toHaveLength(2);
    expect(blocks(result)[0]).toStrictEqual({
      type: 'image',
      data: PNG_BASE64,
      mimeType: 'image/png',
    });
    // The text is the sentence, a blank line, then the result as JSON, recipe included.
    const [sentence, json] = sentenceAndJson(result, 1);
    expect(sentence).toBe(
      `The picture of '${DRAFT.elements[ARRIVE]?.title}' (a scene the app draws from a recipe): ${DESCRIPTION}`,
    );
    expect(json).toBe(JSON.stringify(structuredOf(result), null, 2));
    expect(json).toContain('"recipe"');
    expect(pictures).toStrictEqual([]);
    expect(renders).toHaveLength(1);
  });

  it('asks for the drawing by the key the app uses: the frame, the face the feeling gives and the people the recipe names', async () => {
    const { result, renders } = await run(
      workspace(DRAFT),
      { elementId: ARRIVE },
      { render: DRAWN },
    );

    const expected = await keyOf(SCENE.recipe, { expression: 'content' });
    expect(renders).toStrictEqual([expected]);
    // The key follows each thing it should, so none of them can be dropped without a failure here.
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
    const thumb = await renderKey({
      recipe: SCENE.recipe,
      cast: [MAYA_MEMBER],
      framing: 'thumb',
      expression: 'content',
    });
    const withoutFace = await keyOf(SCENE.recipe);
    const otherFace = await keyOf(SCENE.recipe, { expression: 'upset' });
    expect(new Set([expected, thumb, withoutFace, otherFace]).size).toBe(4);
    expect(structuredOf(result).renderKey).toBe(expected);
  });

  it("follows the step's feeling: another score asks for another drawing, and no feeling asks for none", async () => {
    const asked = async (feeling: Element['feeling']) => {
      const state = workspace(snapshotWith({ [ARRIVE]: { picture: SCENE, feeling } }));
      return (await run(state, { elementId: ARRIVE }, { render: DRAWN })).renders[0];
    };

    expect(await asked({ score: -2, word: 'Anxious', basis: 'assumption' })).toBe(
      await keyOf(SCENE.recipe, { expression: expressionFor(-2) }),
    );
    expect(await asked({ score: 0, word: 'Unsure', basis: 'anecdote' })).toBe(
      await keyOf(SCENE.recipe, { expression: expressionFor(0) }),
    );
    expect(await asked({ score: 2, word: 'Relieved', basis: 'quantitative' })).toBe(
      await keyOf(SCENE.recipe, { expression: expressionFor(2) }),
    );
    expect(await asked(undefined)).toBe(await keyOf(SCENE.recipe));
  });

  it('asks for one drawing whatever the feeling when the recipe sets the face itself', async () => {
    const own = { ...SCENE, recipe: kitchen(MAYA, { expression: 'worried' }) };
    const asked = async (score: -2 | 2) =>
      (
        await run(
          workspace(
            snapshotWith({
              [ARRIVE]: { picture: own, feeling: { score, word: 'x', basis: 'assumption' } },
            }),
          ),
          { elementId: ARRIVE },
          { render: DRAWN },
        )
      ).renders[0];

    expect(await asked(-2)).toBe(await asked(2));
    expect(await asked(2)).toBe(await keyOf(own.recipe));
  });

  it('uses the look of the people the recipe names, and no one else', async () => {
    const asked = async (cast: CastMember[]) =>
      (
        await run(
          workspace(snapshotWith({ [ARRIVE]: { picture: SCENE, feeling: undefined } }, cast)),
          { elementId: ARRIVE },
          { render: DRAWN },
        )
      ).renders[0];

    const base = await asked([MAYA_MEMBER, OTHER_MEMBER]);
    // Someone the recipe does not name can change, or leave, without the drawing changing.
    expect(await asked([MAYA_MEMBER])).toBe(base);
    expect(await asked([MAYA_MEMBER, { ...OTHER_MEMBER, look: { skin: '#C68642' } }])).toBe(base);
    // Someone it names changes the drawing when their look changes.
    expect(await asked([{ ...MAYA_MEMBER, look: { ...MAYA_LOOK, skin: '#C68642' } }])).not.toBe(
      base,
    );
  });

  it("says it is not drawn yet, in the contract's words, when the server holds no drawing", async () => {
    const { result, renders } = await run(workspace(DRAFT), { elementId: ARRIVE });

    expect(result.isError).toBeFalsy();
    // The frame was asked for first, then the thumbnail, and neither was there.
    expect(renders).toStrictEqual([
      await keyOf(SCENE.recipe, { expression: 'content' }),
      await keyOf(SCENE.recipe, { expression: 'content', framing: 'thumb' }),
    ]);
    expect(blocks(result).map((block) => block.type)).toStrictEqual(['text']);
    expect(NOT_DRAWN_MESSAGE).toBe('Not drawn yet. Open journeymapper and it draws the picture.');
    const [sentence, json] = sentenceAndJson(result, 0);
    expect(sentence).toBe('Not drawn yet. Open journeymapper and it draws the picture.');
    // The description and recipe still come, so Claude can see what the picture will be.
    expect(json).toBe(JSON.stringify(structuredOf(result), null, 2));
    expect(json).toContain(DESCRIPTION);
    expect(structuredOf(result)).toMatchObject({
      hasPicture: true,
      drawn: false,
      kind: 'scene',
      renderKey: renders[0],
    });
    expect(structuredOf(result)).not.toHaveProperty('mimeType');
    expect(structuredOf(result)).not.toHaveProperty('framing');
  });

  it("answers any error, a 404 included, as an error, and only a 204 as 'not drawn yet' (B102)", async () => {
    const down: ApiResult<ImageResponse> = {
      ok: false,
      error: { status: 0, code: 'NETWORK', message: networkMessage('http://127.0.0.1:4280') },
    };
    const broken: ApiResult<ImageResponse> = {
      ok: false,
      error: { status: 500, code: 'INTERNAL', message: 'The server broke.' },
    };

    for (const [render, message] of [
      [down, networkMessage('http://127.0.0.1:4280')],
      [broken, 'The server broke.'],
      // The key is always well formed, so a 404 means something is wrong, not that nothing is drawn.
      [NOT_FOUND, 'There is no drawing with that key.'],
    ] as const) {
      const { result, renders } = await run(workspace(DRAFT), { elementId: ARRIVE }, { render });
      expect(result.isError).toBe(true);
      expect(textAt(result, 0)).toBe(message);
      expect(textAt(result, 0)).not.toBe(NOT_DRAWN_MESSAGE);
      // A failed frame ends the asking.
      expect(renders).toHaveLength(1);
    }
  });

  it('says what is described: a structured result with the recipe, the description and whether it was drawn', async () => {
    const { result } = await run(workspace(DRAFT), { elementId: ARRIVE }, { render: DRAWN });

    expect(structuredOf(result)).toStrictEqual({
      journeyId: IDS.journey,
      version: 'draft',
      elementId: ARRIVE,
      title: DRAFT.elements[ARRIVE]?.title,
      hasPicture: true,
      drawn: true,
      kind: 'scene',
      description: DESCRIPTION,
      recipe: SCENE.recipe,
      renderKey: await keyOf(SCENE.recipe, { expression: 'content' }),
      framing: 'frame',
      mimeType: 'image/png',
    });
  });

  it("says the kit can't draw the scene, with its reasons, and asks the server for no drawing", async () => {
    const wrong = {
      ...SCENE,
      recipe: { ...kitchen(MAYA), setting: { kind: 'moon-base' } },
    };
    const state = workspace(snapshotWith({ [ARRIVE]: { picture: wrong } }));

    const { result, renders } = await run(state, { elementId: ARRIVE }, { render: DRAWN });

    expect(result.isError).toBeFalsy();
    expect(renders).toStrictEqual([]);
    expect(blocks(result)).toHaveLength(1);
    expect(sentenceAndJson(result, 0)[0]).toMatch(
      /^The kit can't draw this scene, so there is no picture: Unknown setting "moon-base"\./u,
    );
    expect(textAt(result, 0)).toContain(DESCRIPTION);
    expect(structuredOf(result)).toMatchObject({ hasPicture: true, drawn: false, kind: 'scene' });
    expect(structuredOf(result)).not.toHaveProperty('renderKey');
  });

  it("says the kit can't draw a scene whose person is not in the cast", async () => {
    const state = workspace(snapshotWith({ [ARRIVE]: { picture: SCENE } }, [OTHER_MEMBER]));

    const { result, renders } = await run(state, { elementId: ARRIVE }, { render: DRAWN });

    expect(renders).toStrictEqual([]);
    expect(sentenceAndJson(result, 0)[0]).toContain('is not in the cast');
  });
});

describe('get_picture and the thumbnail', () => {
  const THUMB_BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const THUMB_BASE64 = 'iVBORw0KGgoBAgM=';
  const THUMBNAIL: ApiResult<ImageResponse> = {
    ok: true,
    value: { mimeType: 'image/png', bytes: THUMB_BYTES },
  };
  const DOWN: ApiResult<ImageResponse> = {
    ok: false,
    error: { status: 500, code: 'INTERNAL', message: 'The server broke.' },
  };

  /** Stubs that hold only the drawings whose keys are given. */
  function holding(held: Map<string, ApiResult<ImageResponse>>): Stubs {
    return { render: (key) => held.get(key) ?? NONE };
  }

  it('asks for the frame first, and a frame that is there ends the asking', async () => {
    const frame = await keyOf(SCENE.recipe, { expression: 'content' });
    const thumb = await keyOf(SCENE.recipe, { expression: 'content', framing: 'thumb' });
    expect(frame).not.toBe(thumb);

    const { result, renders } = await run(
      workspace(DRAFT),
      { elementId: ARRIVE },
      holding(
        new Map([
          [frame, DRAWN],
          [thumb, THUMBNAIL],
        ]),
      ),
    );

    expect(renders).toStrictEqual([frame]);
    expect(blocks(result)[0]).toStrictEqual({
      type: 'image',
      data: PNG_BASE64,
      mimeType: 'image/png',
    });
    expect(structuredOf(result)).toMatchObject({ drawn: true, framing: 'frame', renderKey: frame });
  });

  it('returns the thumbnail, and says so, when the frame is not drawn but the thumbnail is', async () => {
    const frame = await keyOf(SCENE.recipe, { expression: 'content' });
    const thumb = await keyOf(SCENE.recipe, { expression: 'content', framing: 'thumb' });

    const { result, renders } = await run(
      workspace(DRAFT),
      { elementId: ARRIVE },
      holding(new Map([[thumb, THUMBNAIL]])),
    );

    // The frame first, then the thumbnail: the order is the point.
    expect(renders).toStrictEqual([frame, thumb]);
    expect(blocks(result)).toHaveLength(2);
    expect(blocks(result)[0]).toStrictEqual({
      type: 'image',
      data: THUMB_BASE64,
      mimeType: 'image/png',
    });
    const [sentence, json] = sentenceAndJson(result, 1);
    expect(sentence).toBe(
      `The picture of '${DRAFT.elements[ARRIVE]?.title}' (a scene the app draws from a recipe), as its thumbnail because the full-size drawing isn't made yet: ${DESCRIPTION}`,
    );
    expect(thumbnailSentence('A', 'b')).toContain('thumbnail');
    expect(json).toBe(JSON.stringify(structuredOf(result), null, 2));
    expect(structuredOf(result)).toMatchObject({
      hasPicture: true,
      drawn: true,
      kind: 'scene',
      framing: 'thumb',
      renderKey: thumb,
      mimeType: 'image/png',
    });
  });

  it('asks for the thumbnail with the same face and the same people as the frame', async () => {
    const asked = async (feeling: Element['feeling'], cast: CastMember[]) => {
      const state = workspace(snapshotWith({ [ARRIVE]: { picture: SCENE, feeling } }, cast));
      return (await run(state, { elementId: ARRIVE })).renders;
    };

    const upset = await asked({ score: -2, word: 'Anxious', basis: 'assumption' }, [MAYA_MEMBER]);
    expect(upset).toStrictEqual([
      await keyOf(SCENE.recipe, { expression: 'upset' }),
      await keyOf(SCENE.recipe, { expression: 'upset', framing: 'thumb' }),
    ]);
    const plain = await asked(undefined, [MAYA_MEMBER]);
    expect(plain).toStrictEqual([
      await keyOf(SCENE.recipe),
      await keyOf(SCENE.recipe, { framing: 'thumb' }),
    ]);
    const looks = await asked(undefined, [
      { ...MAYA_MEMBER, look: { ...MAYA_LOOK, skin: '#C68642' } },
    ]);
    expect(looks).toStrictEqual([
      await keyOf(SCENE.recipe, {
        cast: [{ ...MAYA_MEMBER, look: { ...MAYA_LOOK, skin: '#C68642' } }],
      }),
      await keyOf(SCENE.recipe, {
        cast: [{ ...MAYA_MEMBER, look: { ...MAYA_LOOK, skin: '#C68642' } }],
        framing: 'thumb',
      }),
    ]);
    expect(new Set([...upset, ...plain, ...looks]).size).toBe(6);
  });

  it("says it is not drawn yet, in the contract's words, only when neither drawing is there", async () => {
    const frame = await keyOf(SCENE.recipe, { expression: 'content' });

    const { result, renders } = await run(workspace(DRAFT), { elementId: ARRIVE });

    expect(renders).toHaveLength(2);
    expect(blocks(result).map((block) => block.type)).toStrictEqual(['text']);
    expect(sentenceAndJson(result, 0)[0]).toBe(
      'Not drawn yet. Open journeymapper and it draws the picture.',
    );
    // The key it names is the frame's, which is the drawing the app makes first.
    expect(structuredOf(result)).toMatchObject({ drawn: false, renderKey: frame });
  });

  it('stops at an error: no second request after a failed frame, and the failed thumbnail is an error', async () => {
    const thumb = await keyOf(SCENE.recipe, { expression: 'content', framing: 'thumb' });

    const failedFrame = await run(workspace(DRAFT), { elementId: ARRIVE }, { render: DOWN });
    const failedThumb = await run(
      workspace(DRAFT),
      { elementId: ARRIVE },
      { render: (key) => (key === thumb ? DOWN : NONE) },
    );

    expect(failedFrame.result.isError).toBe(true);
    expect(textAt(failedFrame.result, 0)).toBe('The server broke.');
    expect(failedFrame.renders).toHaveLength(1);
    expect(failedThumb.result.isError).toBe(true);
    expect(textAt(failedThumb.result, 0)).toBe('The server broke.');
    expect(failedThumb.renders).toHaveLength(2);
  });

  it('answers a 404 on the thumbnail as an error too, though the frame was only not made yet', async () => {
    const thumb = await keyOf(SCENE.recipe, { expression: 'content', framing: 'thumb' });

    const { result, renders } = await run(
      workspace(DRAFT),
      { elementId: ARRIVE },
      { render: (key) => (key === thumb ? NOT_FOUND : NONE) },
    );

    expect(renders).toHaveLength(2);
    expect(result.isError).toBe(true);
    expect(textAt(result, 0)).toBe('There is no drawing with that key.');
  });

  it("asks for no thumbnail for an image, or for a scene the kit can't draw", async () => {
    const image = await run(
      workspace(DRAFT),
      { elementId: LEAVE },
      {
        picture: { ok: true, value: { mimeType: 'image/jpeg', bytes: JPEG } },
      },
    );
    const wrong = {
      ...SCENE,
      recipe: { ...kitchen(MAYA), setting: { kind: 'moon-base' } },
    };
    const undrawable = await run(
      workspace(snapshotWith({ [ARRIVE]: { picture: wrong } })),
      { elementId: ARRIVE },
      { render: DRAWN },
    );

    expect(image.renders).toStrictEqual([]);
    expect(undrawable.renders).toStrictEqual([]);
  });
});

describe('get_picture for an image', () => {
  it('returns the stored image with its type, then the description', async () => {
    const { result, pictures, renders } = await run(
      workspace(DRAFT),
      { elementId: LEAVE },
      { picture: { ok: true, value: { mimeType: 'image/jpeg', bytes: JPEG } } },
    );

    expect(pictures).toStrictEqual([IMAGE_ID]);
    expect(renders).toStrictEqual([]);
    expect(blocks(result)).toHaveLength(2);
    expect(blocks(result)[0]).toStrictEqual({
      type: 'image',
      data: JPEG_BASE64,
      mimeType: 'image/jpeg',
    });
    expect(sentenceAndJson(result, 1)[0]).toBe(
      `The picture of '${DRAFT.elements[LEAVE]?.title}' (an image someone added): A car waits outside.`,
    );
    expect(structuredOf(result)).toStrictEqual({
      journeyId: IDS.journey,
      version: 'draft',
      elementId: LEAVE,
      title: DRAFT.elements[LEAVE]?.title,
      hasPicture: true,
      drawn: true,
      kind: 'image',
      description: 'A car waits outside.',
      imageId: IMAGE_ID,
      mimeType: 'image/jpeg',
    });
  });

  it('answers the same error as the server when the image is missing', async () => {
    const { result } = await run(workspace(DRAFT), { elementId: LEAVE }, { picture: NOT_FOUND });

    expect(result.isError).toBe(true);
    expect(textAt(result, 0)).toBe('There is no drawing with that key.');
  });
});

describe('get_picture for a step without a picture', () => {
  it('says so, in a sentence that points to the way to give it one, and asks for no image', async () => {
    const { result, pictures, renders } = await run(workspace(DRAFT), { elementId: TRANSPORT });

    expect(blocks(result)).toHaveLength(1);
    expect(sentenceAndJson(result, 0)[0]).toBe(
      noPictureMessage(DRAFT.elements[TRANSPORT]?.title ?? ''),
    );
    expect(sentenceAndJson(result, 0)[0]).toBe(
      `'${DRAFT.elements[TRANSPORT]?.title}' has no picture. A picture is a scene the app draws from a recipe, or an image someone adds: read get_picture_kit and suggest a scene with suggest_changes.`,
    );
    expect(structuredOf(result)).toStrictEqual({
      journeyId: IDS.journey,
      version: 'draft',
      elementId: TRANSPORT,
      title: DRAFT.elements[TRANSPORT]?.title,
      hasPicture: false,
      drawn: false,
    });
    expect(pictures).toStrictEqual([]);
    expect(renders).toStrictEqual([]);
  });
});

describe('get_picture and the version', () => {
  const OFFICIAL = snapshotWith({
    [ARRIVE]: {
      picture: {
        kind: 'scene',
        recipe: kitchen(MAYA, { action: 'talk' }),
        description: 'The released picture.',
      },
      feeling: { score: -1, word: 'Worried', basis: 'anecdote' },
    },
  });

  it('reads the draft by default and the official version when asked, each with its own picture and feeling', async () => {
    const state = workspace(DRAFT, OFFICIAL);

    const draft = await run(state, { elementId: ARRIVE }, { render: DRAWN });
    const official = await run(
      state,
      { elementId: ARRIVE, version: 'official' },
      { render: DRAWN },
    );

    expect(structuredOf(draft.result)).toMatchObject({
      version: 'draft',
      description: DESCRIPTION,
    });
    expect(structuredOf(official.result)).toMatchObject({
      version: 'official',
      description: 'The released picture.',
    });
    expect(official.renders).toStrictEqual([
      await keyOf(kitchen(MAYA, { action: 'talk' }), { expression: 'worried' }),
    ]);
    expect(official.renders).not.toStrictEqual(draft.renders);
  });

  it('says a journey has no official version yet, by name', async () => {
    const { result } = await run(workspace(DRAFT), {
      elementId: ARRIVE,
      journeyId: IDS.journey,
      version: 'official',
    });

    expect(result.isError).toBe(true);
    expect(textAt(result, 0)).toBe(noVersionMessage(DRAFT.journey.name));
  });

  it('finds no step in the official version that is only in the draft', async () => {
    const withNewStep = snapshotWith({});
    const state = workspace(
      {
        ...withNewStep,
        elements: {
          ...withNewStep.elements,
          [fixtureId(99)]: { ...DRAFT.elements[ARRIVE], id: fixtureId(99) } as Element,
        },
      },
      OFFICIAL,
    );

    const { result } = await run(state, { elementId: fixtureId(99), version: 'official' });

    expect(result.isError).toBe(true);
    expect(textAt(result, 0)).toBe(unknownStepMessage(fixtureId(99), 'official'));
    expect(textAt(result, 0)).toContain('only in the draft');
  });
});

describe('get_picture errors', () => {
  it('names a step that no journey holds, and the one journey asked about', async () => {
    const unknown = fixtureId(777);

    const any = await run(workspace(DRAFT), { elementId: unknown });
    const named = await run(workspace(DRAFT), { elementId: unknown, journeyId: IDS.journey });

    expect(any.result.isError).toBe(true);
    expect(textAt(any.result, 0)).toBe(
      `There is no step with the id ${unknown} in any journey. Take the id from get_blueprint_context.`,
    );
    expect(textAt(named.result, 0)).toBe(
      `There is no step with the id ${unknown} in "${DRAFT.journey.name}". Take the id from get_blueprint_context.`,
    );
    expect(unknownStepMessage(unknown, 'official', 'Frailty')).toBe(
      `There is no step with the id ${unknown} in the official version of "Frailty". Take the id from get_blueprint_context, and note that a step added since the last release is only in the draft.`,
    );
  });

  it('names a journey that does not exist', async () => {
    const unknown = fixtureId(778);

    const { result } = await run(workspace(DRAFT), { elementId: ARRIVE, journeyId: unknown });

    expect(result.isError).toBe(true);
    expect(textAt(result, 0)).toBe(unknownJourneyMessage(unknown));
  });

  it('does not find a step in another journey than the one named', async () => {
    const other: JourneySnapshot = {
      ...DRAFT,
      journey: { ...DRAFT.journey, id: fixtureId(779), name: 'Another journey' },
      elements: {},
    };
    const state: WorkspaceState = {
      services: {},
      journeys: {
        [DRAFT.journey.id]: { draft: DRAFT, records: emptyRecords() },
        [other.journey.id]: { draft: other, records: emptyRecords() },
      },
      versions: {},
    };

    const found = await run(state, { elementId: ARRIVE }, { render: DRAWN });
    const wrong = await run(state, { elementId: ARRIVE, journeyId: other.journey.id });

    expect(structuredOf(found.result).journeyId).toBe(DRAFT.journey.id);
    expect(wrong.result.isError).toBe(true);
    expect(textAt(wrong.result, 0)).toContain('in "Another journey"');
  });

  it('answers invalid input with every problem, in plain words', async () => {
    const { result } = await run(workspace(DRAFT), {
      elementId: 'arrive',
      journeyId: 'frailty',
      version: 'released',
      extra: true,
    });

    expect(result.isError).toBe(true);
    expect(textAt(result, 0).split('\n')).toStrictEqual([
      "The input for get_picture isn't valid, so nothing was done. Fix it and call get_picture again.",
      'elementId: must be a 26-character ULID',
      'journeyId: must be a 26-character ULID',
      'version: must be draft or official',
      'input: Unrecognized key: "extra"',
    ]);
  });

  it('says so when the server can not be reached', async () => {
    const connected = await connectClient(createMcpServer({ api: fakeApi(), now: () => SEED_NOW }));
    try {
      const result = await connected.client.callTool({
        name: 'get_picture',
        arguments: { elementId: ARRIVE },
      });
      expect(result.isError).toBe(true);
      expect(textAt(result, 0)).toBe(networkMessage('http://127.0.0.1:4280'));
    } finally {
      await connected.close();
    }
  });
});

describe('get_picture against a real seeded server', () => {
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

  it('reads a picture and a drawing the server holds, over HTTP, and changes nothing', async () => {
    // A step of the seed with no picture and no feeling (the seed gives its person steps both),
    // given a scene by the app's route, and the drawing the app makes.
    const journeyId = local.seed.journeyIds.frailty;
    const draft = journeyId === undefined ? undefined : local.store.getJourney(journeyId)?.draft;
    const step = Object.values(draft?.elements ?? {}).find(
      (element) => element.picture === undefined && element.feeling === undefined,
    );
    if (journeyId === undefined || step === undefined) {
      throw new Error('The seed has no step without a picture and a feeling.');
    }
    const recipe = kitchen(MAYA);
    const applied = await postAsApp(local, '/api/commands', {
      journeyId,
      commands: [
        { type: 'addCastMember', member: MAYA_MEMBER },
        {
          type: 'updateElement',
          elementId: step.id,
          patch: { picture: { kind: 'scene', recipe, description: DESCRIPTION } },
        },
      ],
    });
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    const key = await renderKey({
      recipe: recipe,
      cast: [MAYA_MEMBER],
      framing: 'frame',
    });
    const before = snapshotStore(local.store);
    const branches = snapshotBranches(local.store);
    const flow = snapshotFlow(local.store);

    const undrawn = await connected.client.callTool({
      name: 'get_picture',
      arguments: { elementId: step.id },
    });
    // The app draws the picture and keeps it.
    local.store.putRender(key, PNG, '1.2.0', SEED_NOW);
    const drawn = await connected.client.callTool({
      name: 'get_picture',
      arguments: { elementId: step.id },
    });

    expect(undrawn.isError).toBeFalsy();
    expect(sentenceAndJson(undrawn, 0)[0]).toBe(NOT_DRAWN_MESSAGE);
    expect(blocks(drawn)[0]).toStrictEqual({
      type: 'image',
      data: PNG_BASE64,
      mimeType: 'image/png',
    });
    expect(structuredOf(drawn).renderKey).toBe(key);
    // Reading a picture changed neither the blueprint nor the branches nor the decision flow.
    expect(snapshotStore(local.store)).toStrictEqual(before);
    expect(snapshotBranches(local.store)).toStrictEqual(branches);
    expect(snapshotFlow(local.store)).toStrictEqual(flow);
  });

  it('reads an image the server holds, by its id', async () => {
    const journeyId = local.seed.journeyIds.frailty;
    const draft = journeyId === undefined ? undefined : local.store.getJourney(journeyId)?.draft;
    const step = Object.values(draft?.elements ?? {})[0];
    if (journeyId === undefined || step === undefined) {
      throw new Error('The seed has no step.');
    }
    const imageId = local.store.putPicture('image/jpeg', JPEG, SEED_NOW);
    const applied = await postAsApp(local, '/api/commands', {
      journeyId,
      commands: [
        {
          type: 'updateElement',
          elementId: step.id,
          patch: { picture: { kind: 'image', imageId, description: 'A photograph.' } },
        },
      ],
    });
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);

    const result = await connected.client.callTool({
      name: 'get_picture',
      arguments: { elementId: step.id },
    });

    expect(blocks(result)[0]).toStrictEqual({
      type: 'image',
      data: JPEG_BASE64,
      mimeType: 'image/jpeg',
    });
    expect(structuredOf(result)).toMatchObject({ kind: 'image', imageId });
  });

  it('says what it can not read in plain words, and changes nothing', async () => {
    const before = snapshotStore(local.store);
    const unknown = `01J${'Z'.repeat(23)}`;

    const missing = await connected.client.callTool({
      name: 'get_picture',
      arguments: { elementId: unknown },
    });

    expect(missing.isError).toBe(true);
    expect(textAt(missing, 0)).toBe(unknownStepMessage(unknown, 'draft'));
    expect(snapshotStore(local.store)).toStrictEqual(before);
  });
});

describe('get_picture is advertised as a read tool', () => {
  it('has annotations and a strict schema with a description on every field', async () => {
    const connected = await connectClient(createMcpServer({ api: fakeApi(), now: () => SEED_NOW }));
    try {
      const { tools } = await connected.client.listTools();
      const tool = tools.find((candidate) => candidate.name === 'get_picture');
      expect(tool?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
      expect(tool?.inputSchema).toMatchObject({
        type: 'object',
        required: ['elementId'],
        additionalProperties: false,
      });
      const properties = (tool?.inputSchema.properties ?? {}) as Record<
        string,
        { description?: string; enum?: string[]; default?: string }
      >;
      expect(Object.keys(properties)).toStrictEqual(['elementId', 'journeyId', 'version']);
      for (const [name, property] of Object.entries(properties)) {
        expect(property.description, name).toMatch(/\S/u);
      }
      expect(properties.version).toMatchObject({ enum: ['draft', 'official'], default: 'draft' });
    } finally {
      await connected.close();
    }
  });
});

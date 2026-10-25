import { createHash } from 'node:crypto';

import type { Command, Id, Suggestion } from '@journeymapper/model';
import { fixtureId, IDS } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BlueprintStore } from '../store/index.js';
import { requireKnownImages } from './api.js';
import type { BranchResponse, RecordBranchResponse } from './branches.js';
import type { DecideProposalResponse, FileProposalResponse } from './proposals.js';
import { HttpError } from './respond.js';
import type { ErrorBody } from './respond.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import type {
  AcceptSuggestionResponse,
  FileSuggestionResponse,
  SuggestionResponse,
} from './suggestions.js';
import {
  addAction,
  everythingIn,
  insertedBranch,
  pngBytes,
  postJson,
  rawRequest,
  WORLD,
  worldStore,
} from './testing.js';

// `UNKNOWN_IMAGE` (VISUAL-CONTRACT 4.2): a command that names an `imageId` the `pictures` table
// doesn't hold is refused with `400`, wherever commands arrive. First the check by itself, then
// every route that takes commands: the draft (`POST /api/commands`), filing and accepting a
// suggestion, recording and adjusting a branch, and filing a proposal. Each is refused with the
// code, the position and the id, leaves every table as it was, and takes the same command once the
// image has been added. A scene picture and the shapes the schema owns are not this check's.

const CLOCK = '2026-10-25T09:30:00.000Z';
const DEV_ORIGIN = 'http://localhost:5173';
const { arrive } = IDS.stages;
const { ward } = IDS.lanes;
const { admissionCheck } = IDS.elements;
/** The id of a step the tests add. */
const NEW_STEP = fixtureId(700);
/** The suggestion filed straight into the store, and a branch someone else keeps private. */
const SUGGESTION_ID = fixtureId(800);
const HIDDEN_BRANCH = fixtureId(801);
const NO_SUCH_SUGGESTION = fixtureId(899);

function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Images no test adds: the SHA-256 of bytes the server never sees. */
const MISSING = sha256('an image that was never added');
const ALSO_MISSING = sha256('another image that was never added');

/** A picture of an image, the way a command carries it. */
function imagePicture(imageId: string) {
  return {
    kind: 'image',
    imageId,
    description: 'The kitchen table with the letter on it',
  } as const;
}

const SCENE_PICTURE = {
  kind: 'scene',
  recipe: { v: 1, setting: { kind: 'kitchen' }, people: [], props: [] },
  description: 'A kitchen with nobody in it',
} as const;

/** A command that sets a step's picture. */
function setPicture(picture: unknown, elementId: Id = admissionCheck): Command {
  return { type: 'updateElement', elementId, patch: { picture } } as Command;
}

/** A command that adds a step with a picture, in a cell of its own: after `slot` others. */
function addWithPicture(picture: unknown, slot = 0): Command {
  const command = addAction(NEW_STEP, 'Photograph the table', arrive, ward, slot);
  if (command.type !== 'addElement') {
    throw new Error('Expected addAction to make an addElement.');
  }
  return { ...command, element: { ...command.element, picture } } as Command;
}

/** How many steps are in the cell `addWithPicture` adds to, so it can add one at the end. */
function stepsInCell(store: BlueprintStore): number {
  const draft = store.getJourney(WORLD.discharge)?.draft;
  return Object.values(draft?.elements ?? {}).filter(
    (element) => element.stageId === arrive && element.laneId === ward,
  ).length;
}

/** A harmless command that applies, to put before the one that names the image. */
const RENAME_ARRIVE: Command = { type: 'renameStage', stageId: arrive, name: 'Arrival' };

function errorOf(body: unknown): ErrorBody['error'] {
  return (body as ErrorBody).error;
}

function defined<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${what}.`);
  }
  return value;
}

// --- The check by itself -----------------------------------------------------------------------

describe('requireKnownImages', () => {
  let store: BlueprintStore;
  let held: string;

  beforeEach(() => {
    store = BlueprintStore.open(':memory:');
    held = store.putPicture('image/png', pngBytes(300, 1), CLOCK);
  });

  afterEach(() => {
    store.close();
  });

  /** The error the call throws, or undefined when it does not throw. */
  function refusal(commands: readonly unknown[], unit?: 'command' | 'line'): HttpError | undefined {
    try {
      requireKnownImages(store, commands, unit);
    } catch (error) {
      if (error instanceof HttpError) {
        return error;
      }
      throw error;
    }
    return undefined;
  }

  it('lets commands through that name no image, or only images that are stored', () => {
    expect(refusal([])).toBeUndefined();
    expect(refusal([RENAME_ARRIVE])).toBeUndefined();
    expect(refusal([setPicture(imagePicture(held))])).toBeUndefined();
    expect(refusal([addWithPicture(imagePicture(held))])).toBeUndefined();
    expect(refusal([setPicture(null)])).toBeUndefined();
    expect(refusal([setPicture(SCENE_PICTURE)])).toBeUndefined();
  });

  it('refuses an updateElement that sets a picture of an image that is not stored', () => {
    const error = defined(refusal([setPicture(imagePicture(MISSING))]), 'a refusal');

    expect(error.status).toBe(400);
    expect(error.code).toBe('UNKNOWN_IMAGE');
    expect(error.index).toBe(0);
    expect(error.message).toContain(MISSING);
  });

  it('refuses an addElement whose element has a picture of an image that is not stored', () => {
    const error = defined(refusal([addWithPicture(imagePicture(MISSING))]), 'a refusal');

    expect(error).toMatchObject({ status: 400, code: 'UNKNOWN_IMAGE', index: 0 });
    expect(error.message).toContain(MISSING);
  });

  it('names the position of the first command that uses an unknown image, and its id', () => {
    const commands = [
      RENAME_ARRIVE,
      setPicture(imagePicture(held)),
      setPicture(imagePicture(MISSING)),
      setPicture(imagePicture(ALSO_MISSING)),
    ];

    const error = defined(refusal(commands), 'a refusal');

    expect(error.index).toBe(2);
    expect(error.message).toContain('Command 3 ');
    expect(error.message).toContain(MISSING);
    expect(error.message).not.toContain(ALSO_MISSING);
  });

  it('words the refusal for a line of a suggestion as a line, with a way out', () => {
    const error = defined(refusal([null, setPicture(imagePicture(MISSING))], 'line'), 'a refusal');

    expect(error.index).toBe(1);
    expect(error.message).toContain('Line 2 ');
    expect(error.message).toContain(MISSING);
    expect(error.message).toContain('Untick that line, or reject the suggestion.');
  });

  it('words the refusal for a command as a command, with a way out', () => {
    const error = defined(refusal([setPicture(imagePicture(MISSING))]), 'a refusal');

    expect(error.message).toContain('Command 1 ');
    expect(error.message).toContain('POST /api/pictures');
  });

  it('asks the store once for an image that several commands use', () => {
    const asked = vi.spyOn(store, 'hasPicture');

    refusal([
      setPicture(imagePicture(held)),
      setPicture(imagePicture(held), IDS.elements.assessFrailty),
      setPicture(imagePicture(held), IDS.elements.leaveWard),
    ]);
    expect(asked).toHaveBeenCalledTimes(1);

    asked.mockClear();
    refusal([setPicture(imagePicture(held)), RENAME_ARRIVE, setPicture(imagePicture(MISSING))]);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('leaves what is not a picture of an image to the schema, which refuses it in its own words', () => {
    const notImages: unknown[] = [
      null,
      7,
      'updateElement',
      [],
      {},
      // Not commands that carry a picture.
      { type: 'renameStage', stageId: arrive, name: 'x', picture: imagePicture(MISSING) },
      { type: 'moveElement', elementId: admissionCheck, patch: { picture: imagePicture(MISSING) } },
      // Carriers with nothing, or the wrong thing, where the picture goes.
      { type: 'updateElement', elementId: admissionCheck },
      { type: 'updateElement', elementId: admissionCheck, patch: null },
      { type: 'updateElement', elementId: admissionCheck, patch: [imagePicture(MISSING)] },
      { type: 'updateElement', elementId: admissionCheck, patch: { picture: 'image' } },
      { type: 'updateElement', elementId: admissionCheck, patch: { picture: [] } },
      { type: 'addElement' },
      { type: 'addElement', element: 'x' },
      { type: 'addElement', element: { id: 'x', picture: 'image' } },
      // A scene, or a kind that is neither.
      { type: 'updateElement', elementId: admissionCheck, patch: { picture: SCENE_PICTURE } },
      {
        type: 'updateElement',
        elementId: admissionCheck,
        patch: { picture: { kind: 'photo', imageId: MISSING } },
      },
      // An id that is not 64 lower-case hex characters is the schema's to refuse (422).
      setPicture(imagePicture('not-a-hash')),
      setPicture(imagePicture(MISSING.toUpperCase())),
      setPicture(imagePicture(MISSING.slice(1))),
      setPicture(imagePicture(`${MISSING}0`)),
      setPicture({ kind: 'image', imageId: 7, description: 'x' }),
      setPicture({ kind: 'image', description: 'x' }),
    ];

    for (const command of notImages) {
      expect(refusal([command]), JSON.stringify(command)).toBeUndefined();
    }
  });

  it('skips an entry that is null, keeping every other position', () => {
    const error = defined(
      refusal([null, null, null, setPicture(imagePicture(MISSING))], 'line'),
      'a refusal',
    );

    expect(error.index).toBe(3);
  });

  it('reads the pictures table on every call, so an image added in between is found', () => {
    expect(refusal([setPicture(imagePicture(sha256(pngBytes(300, 2))))])?.code).toBe(
      'UNKNOWN_IMAGE',
    );

    store.putPicture('image/png', pngBytes(300, 2), CLOCK);

    expect(refusal([setPicture(imagePicture(sha256(pngBytes(300, 2))))])).toBeUndefined();
  });
});

// --- Every route that takes commands -----------------------------------------------------------

let store: BlueprintStore;
let server: RunningServer;
let origin: string;

beforeEach(async () => {
  store = worldStore({ release: true });
  server = await startServer({
    store,
    port: 0,
    now: () => CLOCK,
    pollMs: 60_000,
    extraOrigins: [DEV_ORIGIN],
  });
  origin = `http://127.0.0.1:${server.port}`;
});

afterEach(async () => {
  await server.close();
  store.close();
});

/** A POST with a JSON body, with the app's Origin unless told otherwise. */
function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = { Origin: origin },
): Promise<{ status: number; body: unknown }> {
  return postJson(`${server.url}${path}`, body, headers);
}

/** Adds an image through the route, as the app does, and returns the id it answers with. */
async function addImage(salt: number): Promise<string> {
  const bytes = pngBytes(300, salt);
  const response = await rawRequest(server.port, {
    method: 'POST',
    path: '/api/pictures',
    headers: { 'Content-Type': 'image/png' },
    body: bytes,
  });
  expect(response.status, response.body).toBe(200);
  const { id } = JSON.parse(response.body) as { id: string };
  expect(id).toBe(sha256(bytes));
  return id;
}

/** The refusal every route gives: `400`, the code, the position and a message naming the id. */
function expectUnknownImage(
  response: { status: number; body: unknown },
  index: number,
  imageId = MISSING,
): ErrorBody['error'] {
  expect(response.status, JSON.stringify(response.body)).toBe(400);
  const error = errorOf(response.body);
  expect(error.code).toBe('UNKNOWN_IMAGE');
  expect(error.index).toBe(index);
  expect(error.message).toContain(imageId);
  expect(error.issues).toBeUndefined();
  return error;
}

/** The step's picture in the journey's draft. */
function draftPicture(elementId: Id = admissionCheck): unknown {
  return store.getJourney(WORLD.discharge)?.draft.elements[elementId]?.picture;
}

describe('POST /api/commands (the draft)', () => {
  it('refuses an updateElement that names an unknown image, and writes nothing', async () => {
    const before = everythingIn(store);

    const response = await post('/api/commands', {
      journeyId: WORLD.discharge,
      commands: [setPicture(imagePicture(MISSING))],
    });

    const error = expectUnknownImage(response, 0);
    expect(error.message).toContain('Command 1 ');
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('refuses an addElement whose element names an unknown image, and writes nothing', async () => {
    const before = everythingIn(store);

    const response = await post('/api/commands', {
      journeyId: WORLD.discharge,
      commands: [addWithPicture(imagePicture(MISSING), stepsInCell(store))],
    });

    expectUnknownImage(response, 0);
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('names the command that uses it, and applies none of the ones before it', async () => {
    const before = everythingIn(store);

    const response = await post('/api/commands', {
      journeyId: WORLD.discharge,
      commands: [RENAME_ARRIVE, setPicture(imagePicture(MISSING))],
    });

    expectUnknownImage(response, 1);
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('accepts the same commands once the image has been added', async () => {
    const imageId = await addImage(1);
    const picture = imagePicture(imageId);

    const response = await post('/api/commands', {
      journeyId: WORLD.discharge,
      commands: [RENAME_ARRIVE, setPicture(picture)],
    });

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(draftPicture()).toStrictEqual(picture);
  });

  it('accepts an addElement with a stored image', async () => {
    const picture = imagePicture(await addImage(2));

    const response = await post('/api/commands', {
      journeyId: WORLD.discharge,
      commands: [addWithPicture(picture, stepsInCell(store))],
    });

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(draftPicture(NEW_STEP)).toStrictEqual(picture);
  });

  it('does not ask for an image behind a scene, or when a picture is removed', async () => {
    const scene = await post('/api/commands', {
      journeyId: WORLD.discharge,
      commands: [setPicture(SCENE_PICTURE)],
    });
    expect(scene.status, JSON.stringify(scene.body)).toBe(200);
    expect(draftPicture()).toStrictEqual(SCENE_PICTURE);

    const removed = await post('/api/commands', {
      journeyId: WORLD.discharge,
      commands: [setPicture(null)],
    });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect(draftPicture()).toBeUndefined();
  });

  it('leaves an id that is not a hash to the schema, which answers 422', async () => {
    const response = await post('/api/commands', {
      journeyId: WORLD.discharge,
      commands: [setPicture(imagePicture('not-a-hash'))],
    });

    expect(response.status).toBe(422);
    expect(errorOf(response.body).code).toBe('INVALID_COMMAND');
  });

  it('refuses a command that names an unknown image from any client, with or without an Origin', async () => {
    const body = { journeyId: WORLD.discharge, commands: [setPicture(imagePicture(MISSING))] };

    expectUnknownImage(await post('/api/commands', body, {}), 0);
    expectUnknownImage(await post('/api/commands', body, { Origin: DEV_ORIGIN }), 0);
  });
});

describe('POST /api/suggestions (filing)', () => {
  /** Claude's body: draft commands for the journey's draft, with no Origin. */
  function filing(commands: unknown[]): Record<string, unknown> {
    return { client: 'claude-code', target: { journeyId: WORLD.discharge }, commands };
  }

  it('refuses a suggestion that sets a picture from an unknown image, and files nothing', async () => {
    const before = everythingIn(store);

    const response = await post(
      '/api/suggestions',
      filing([
        { type: 'renameStage', stageId: arrive, name: 'Arrival' },
        {
          type: 'updateElement',
          elementId: admissionCheck,
          patch: { picture: imagePicture(MISSING) },
        },
      ]),
      {},
    );

    expectUnknownImage(response, 1);
    expect(everythingIn(store)).toStrictEqual(before);
    expect(store.listSuggestions()).toStrictEqual([]);
  });

  it('refuses a suggestion that adds a step with an unknown image', async () => {
    const response = await post(
      '/api/suggestions',
      filing([
        {
          type: 'addElement',
          element: {
            id: '$photo',
            stageId: arrive,
            laneId: ward,
            type: 'action',
            title: 'Photograph the table',
            picture: imagePicture(MISSING),
          },
        },
      ]),
      {},
    );

    expectUnknownImage(response, 0);
    expect(store.listSuggestions()).toStrictEqual([]);
  });

  it('files the same suggestion once the image has been added', async () => {
    const picture = imagePicture(await addImage(3));

    const response = await post(
      '/api/suggestions',
      filing([
        { type: 'updateElement', elementId: admissionCheck, patch: { picture } },
        {
          type: 'addElement',
          element: {
            id: '$photo',
            stageId: arrive,
            laneId: ward,
            type: 'action',
            title: 'Photograph the table',
            picture,
          },
        },
      ]),
      {},
    );

    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const { suggestion } = response.body as FileSuggestionResponse;
    expect(suggestion.status).toBe('pending');
    expect(suggestion.commands).toHaveLength(2);
    expect(store.listSuggestions()).toHaveLength(1);
  });

  it('files a suggestion with a scene without asking for an image', async () => {
    const response = await post(
      '/api/suggestions',
      filing([
        { type: 'updateElement', elementId: admissionCheck, patch: { picture: SCENE_PICTURE } },
      ]),
      {},
    );

    expect(response.status, JSON.stringify(response.body)).toBe(201);
  });
});

describe('POST /api/suggestions/:id/accept', () => {
  /**
   * Files a suggestion straight into the store, past the route, as one filed before the image
   * went missing would be: line 0 renames a stage, line 1 sets a picture from `imageId`.
   */
  function filedWith(imageId: string, status: Suggestion['status'] = 'pending'): Suggestion {
    const filed = store.fileSuggestion({
      id: SUGGESTION_ID,
      journeyId: WORLD.discharge,
      target: { kind: 'draft' },
      commands: [RENAME_ARRIVE, setPicture(imagePicture(imageId))],
      summary: ["Rename the stage 'Arrive' to 'Arrival'", 'Set the picture of the admission check'],
      source: { kind: 'assistant', client: 'claude-code' },
      status: 'pending',
      createdAt: WORLD.at,
    });
    if (!filed.ok) {
      throw new Error(filed.error.message);
    }
    if (status !== 'pending') {
      const rejected = store.rejectSuggestion(SUGGESTION_ID, WORLD.other, CLOCK);
      if (!rejected.ok) {
        throw new Error(rejected.error.message);
      }
    }
    return filed.value;
  }

  const accept = (lines: unknown[], headers?: Record<string, string>) =>
    post(`/api/suggestions/${SUGGESTION_ID}/accept`, { lines }, headers);

  it('refuses a ticked line that uses an unknown image, at the line, and applies none of them', async () => {
    filedWith(MISSING);
    const before = everythingIn(store);

    const response = await accept([0, 1]);

    const error = expectUnknownImage(response, 1);
    expect(error.message).toContain('Line 2 ');
    expect(everythingIn(store)).toStrictEqual(before);
    expect(store.getSuggestion(SUGGESTION_ID)?.status).toBe('pending');
  });

  it('refuses it whichever order the lines are ticked in', async () => {
    filedWith(MISSING);

    expectUnknownImage(await accept([1, 0]), 1);
    expectUnknownImage(await accept([1]), 1);
  });

  it('leaves the person a way out: untick the line, or reject the suggestion', async () => {
    filedWith(MISSING);

    const untick = await accept([0]);
    expect(untick.status, JSON.stringify(untick.body)).toBe(200);
    const accepted = (untick.body as AcceptSuggestionResponse).suggestion;
    expect(accepted.status).toBe('partly');
    expect(store.getJourney(WORLD.discharge)?.draft.stages[arrive]?.name).toBe('Arrival');
    expect(draftPicture()).toBeUndefined();
  });

  it('can still be rejected when its image is unknown', async () => {
    filedWith(MISSING);
    expectUnknownImage(await accept([0, 1]), 1);

    const rejected = await post(`/api/suggestions/${SUGGESTION_ID}/reject`, {});

    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect((rejected.body as SuggestionResponse).suggestion.status).toBe('rejected');
  });

  it('applies every line once the image has been added', async () => {
    const imageId = await addImage(4);
    filedWith(imageId);

    const response = await accept([0, 1]);

    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect((response.body as AcceptSuggestionResponse).suggestion.status).toBe('accepted');
    expect(draftPicture()).toStrictEqual(imagePicture(imageId));
  });

  it('accepts the same suggestion after the refusal once the image is added', async () => {
    const bytes = pngBytes(300, 5);
    filedWith(sha256(bytes));
    expectUnknownImage(await accept([0, 1]), 1, sha256(bytes));

    await addImage(5);
    const response = await accept([0, 1]);

    expect(response.status, JSON.stringify(response.body)).toBe(200);
  });

  it('leaves a suggestion that is already decided to the store, which answers 409', async () => {
    filedWith(MISSING, 'rejected');

    const response = await accept([0, 1]);

    expect(response.status).toBe(409);
    expect(errorOf(response.body).code).toBe('NOT_PENDING');
  });

  it('leaves a suggestion that is not there to the store, which answers 422', async () => {
    const response = await post(`/api/suggestions/${NO_SUCH_SUGGESTION}/accept`, { lines: [0] });

    expect(response.status).toBe(422);
    expect(errorOf(response.body).code).toBe('NOT_FOUND');
  });

  it('leaves lines that are not lines of the suggestion to the store', async () => {
    filedWith(MISSING);

    for (const lines of [[], [5], [-1], ['1'], [0, 0]]) {
      const response = await accept(lines);
      expect(response.status, JSON.stringify(lines)).toBe(422);
      expect(errorOf(response.body).code).toBe('INVALID_COMMAND');
    }
  });

  it('is still the app’s alone: a client with no Origin gets 403 before any image is looked at', async () => {
    filedWith(MISSING);

    const response = await accept([0, 1], {});

    expect(response.status).toBe(403);
    expect(errorOf(response.body).code).toBe('FORBIDDEN');
  });
});

describe('the branch routes', () => {
  /** An account saved in My step: a pending branch on version 1, the app's write. */
  async function pendingBranch(): Promise<string> {
    const response = await post('/api/branches', {
      journeyId: WORLD.discharge,
      authorRole: 'Ward nurse',
      text: 'We photograph the table before the family arrives.',
      stageId: arrive,
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return (response.body as BranchResponse).branch.id;
  }

  describe('POST /api/branches/record', () => {
    const newBranch = (commands: unknown[]) => ({
      client: 'claude-code',
      journeyId: WORLD.discharge,
      authorRole: 'Ward nurse',
      account: { text: 'We photograph the table.', stageId: arrive },
      commands,
    });

    it('refuses a new branch whose commands name an unknown image, and records nothing', async () => {
      const before = everythingIn(store);

      const response = await post(
        '/api/branches/record',
        newBranch([
          { type: 'renameStage', stageId: arrive, name: 'Arrival' },
          {
            type: 'updateElement',
            elementId: admissionCheck,
            patch: { picture: imagePicture(MISSING) },
          },
        ]),
        {},
      );

      expectUnknownImage(response, 1);
      expect(everythingIn(store)).toStrictEqual(before);
      expect(store.listBranches()).toStrictEqual([]);
    });

    it('refuses commands recorded onto a branch that exists, and leaves the branch as it was', async () => {
      const branchId = await pendingBranch();
      const before = everythingIn(store);

      const response = await post(
        '/api/branches/record',
        {
          client: 'claude-code',
          branchId,
          commands: [
            {
              type: 'addElement',
              element: {
                id: '$photo',
                stageId: arrive,
                laneId: ward,
                type: 'action',
                title: 'Photograph the table',
                picture: imagePicture(MISSING),
              },
            },
          ],
        },
        {},
      );

      expectUnknownImage(response, 0);
      expect(everythingIn(store)).toStrictEqual(before);
    });

    it('records the same commands once the image has been added', async () => {
      const picture = imagePicture(await addImage(6));

      const response = await post(
        '/api/branches/record',
        newBranch([{ type: 'updateElement', elementId: admissionCheck, patch: { picture } }]),
        {},
      );

      expect(response.status, JSON.stringify(response.body)).toBe(200);
      const { branch } = response.body as RecordBranchResponse;
      expect(branch.status).toBe('draft');
      expect(branch.commands).toEqual([
        { type: 'updateElement', elementId: admissionCheck, patch: { picture } },
      ]);
    });

    it('records onto a branch that exists once the image has been added', async () => {
      const branchId = await pendingBranch();
      const picture = imagePicture(await addImage(7));

      const response = await post(
        '/api/branches/record',
        {
          client: 'claude-code',
          branchId,
          commands: [{ type: 'updateElement', elementId: admissionCheck, patch: { picture } }],
        },
        {},
      );

      expect(response.status, JSON.stringify(response.body)).toBe(200);
      expect((response.body as RecordBranchResponse).branch.commands).toHaveLength(1);
    });

    it('answers for a branch that is hidden as for one that is missing, before it looks at an image', async () => {
      insertedBranch(store, {
        id: HIDDEN_BRANCH,
        role: 'GP',
        status: 'private',
      });

      const response = await post(
        '/api/branches/record',
        {
          client: 'claude-code',
          branchId: HIDDEN_BRANCH,
          commands: [setPicture(imagePicture(MISSING))],
        },
        {},
      );

      expect(response.status).toBe(422);
      expect(errorOf(response.body).code).toBe('NOT_FOUND');
    });
  });

  describe('POST /api/branches/:id/commands', () => {
    it('refuses commands that name an unknown image, and leaves the branch as it was', async () => {
      const branchId = await pendingBranch();
      const before = everythingIn(store);

      const response = await post(`/api/branches/${branchId}/commands`, {
        commands: [RENAME_ARRIVE, setPicture(imagePicture(MISSING))],
      });

      expectUnknownImage(response, 1);
      expect(everythingIn(store)).toStrictEqual(before);
      expect(store.getBranch(branchId)?.commands).toStrictEqual([]);
    });

    it('refuses an addElement whose element names an unknown image', async () => {
      const branchId = await pendingBranch();

      const response = await post(`/api/branches/${branchId}/commands`, {
        commands: [addWithPicture(imagePicture(MISSING), stepsInCell(store))],
      });

      expectUnknownImage(response, 0);
    });

    it('adds the same commands once the image has been added', async () => {
      const branchId = await pendingBranch();
      const picture = imagePicture(await addImage(8));

      const response = await post(`/api/branches/${branchId}/commands`, {
        commands: [setPicture(picture)],
      });

      expect(response.status, JSON.stringify(response.body)).toBe(200);
      expect((response.body as BranchResponse).branch.commands).toEqual([setPicture(picture)]);
    });

    it('answers for a branch that is hidden as for one that is missing, before it looks at an image', async () => {
      insertedBranch(store, {
        id: HIDDEN_BRANCH,
        role: 'GP',
        status: 'private',
      });

      const response = await post(`/api/branches/${HIDDEN_BRANCH}/commands`, {
        commands: [setPicture(imagePicture(MISSING))],
      });

      expect(response.status).toBe(422);
      expect(errorOf(response.body).code).toBe('NOT_FOUND');
    });
  });

  it('takes no commands to save an account, so an account never meets the check', async () => {
    const response = await post('/api/branches', {
      journeyId: WORLD.discharge,
      authorRole: 'GP',
      text: 'The photo of the table is never in the notes.',
    });

    expect(response.status).toBe(201);
  });
});

describe('POST /api/proposals', () => {
  /** Claude's body for a proposal against the official version. */
  function proposing(commands: unknown[], overrides: Record<string, unknown> = {}) {
    return {
      client: 'claude-code',
      journeyId: WORLD.discharge,
      title: 'Show the table',
      rationale: 'Families say they cannot picture the ward.',
      commands,
      ...overrides,
    };
  }

  it('refuses a proposal whose commands name an unknown image, and files nothing', async () => {
    const before = everythingIn(store);

    const response = await post(
      '/api/proposals',
      proposing([
        { type: 'renameStage', stageId: arrive, name: 'Arrival' },
        {
          type: 'updateElement',
          elementId: admissionCheck,
          patch: { picture: imagePicture(MISSING) },
        },
      ]),
      {},
    );

    expectUnknownImage(response, 1);
    expect(everythingIn(store)).toStrictEqual(before);
    expect(store.listProposals()).toStrictEqual([]);
  });

  it('refuses an addElement that names an unknown image', async () => {
    const response = await post(
      '/api/proposals',
      proposing([
        {
          type: 'addElement',
          element: {
            id: '$photo',
            stageId: arrive,
            laneId: ward,
            type: 'action',
            title: 'Photograph the table',
            picture: imagePicture(MISSING),
          },
        },
      ]),
      {},
    );

    expectUnknownImage(response, 0);
    expect(store.listProposals()).toStrictEqual([]);
  });

  it('files the same proposal once the image has been added, and a merge carries the picture', async () => {
    const picture = imagePicture(await addImage(9));

    const filed = await post(
      '/api/proposals',
      proposing([{ type: 'updateElement', elementId: admissionCheck, patch: { picture } }]),
      {},
    );
    expect(filed.status, JSON.stringify(filed.body)).toBe(201);
    const { proposal } = filed.body as FileProposalResponse;
    expect(proposal.commands).toEqual([setPicture(picture)]);

    const decided = await post(`/api/proposals/${proposal.id}/decide`, {
      outcome: 'merge',
      rationale: 'The picture helps families.',
      loop: 'single',
    });
    expect(decided.status, JSON.stringify(decided.body)).toBe(200);
    const { version } = decided.body as DecideProposalResponse;
    expect(version?.snapshot.elements[admissionCheck]?.picture).toStrictEqual(picture);
  });

  it('does not look at images for a person’s proposal to release the draft, which has no commands', async () => {
    const response = await post('/api/proposals', {
      journeyId: WORLD.discharge,
      title: 'Release the draft',
      rationale: 'The draft has what the ward does now.',
    });

    expect(response.status, JSON.stringify(response.body)).toBe(201);
  });
});

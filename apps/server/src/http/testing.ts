import { request } from 'node:http';
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';

import { newId } from '@journeymapper/model';
import type { Actor, AnyCommand, Branch, Command, Id, Proposal } from '@journeymapper/model';
import { fixedFreshness, fixtureId, IDS, smallJourneyCommands } from '@journeymapper/model/testing';

import { BlueprintStore } from '../store/index.js';

// Helpers for the HTTP tests. Nothing at runtime imports this file. Every request goes to
// 127.0.0.1 only. The last sections build the workspace the M3 route tests share, and what the M4
// decision-flow tests add to it.

export interface RawResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
  /** The body's bytes, for an answer that isn't text. */
  bytes: Buffer;
}

/**
 * Sends one request with `node:http`, which sends the path and the headers exactly as given:
 * `fetch` normalises `..` out of paths and won't set `Host`.
 */
export function rawRequest(
  port: number,
  options: {
    method?: string;
    path: string;
    headers?: OutgoingHttpHeaders;
    body?: string | Uint8Array;
  },
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        method: options.method ?? 'GET',
        path: options.path,
        headers: options.headers,
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on('end', () => {
          const bytes = Buffer.concat(chunks);
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: bytes.toString('utf8'),
            bytes,
          });
        });
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end(options.body);
  });
}

/** Sends JSON with `fetch`, as the web app does, and returns the status and the parsed body. */
export async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: unknown; headers: Headers }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json(), headers: response.headers };
}

/** GETs JSON with `fetch`. */
export async function getJson(url: string): Promise<{ status: number; body: unknown }> {
  const response = await fetch(url);
  return { status: response.status, body: await response.json() };
}

/** One server-sent event or comment, as read from the stream. */
export interface Frame {
  /** The raw text of the frame, without the blank line that ends it. */
  text: string;
  event?: string;
  id?: string;
  data?: unknown;
  /** When it arrived, from `performance.now()`. */
  at: number;
}

function parseFrame(text: string, at: number): Frame {
  const frame: Frame = { text, at };
  for (const line of text.split('\n')) {
    const colon = line.indexOf(': ');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 2);
    if (field === 'event') {
      frame.event = value;
    } else if (field === 'id') {
      frame.id = value;
    } else if (field === 'data') {
      frame.data = JSON.parse(value) as unknown;
    }
  }
  return frame;
}

export interface EventStream {
  status: number;
  headers: Headers;
  /** Every frame so far, in order. */
  frames: Frame[];
  /** Waits for the first frame after those already taken that matches, and takes it. */
  next(match?: (frame: Frame) => boolean, timeoutMs?: number): Promise<Frame>;
  /** Resolves when the server ends the stream. */
  ended: Promise<void>;
  close(): Promise<void>;
}

/** Opens `GET /api/events` with `fetch` and reads it in the background. */
export async function openEvents(url: string): Promise<EventStream> {
  const response = await fetch(`${url}/api/events`);
  const body = response.body;
  if (body === null) {
    throw new Error('The event stream has no body.');
  }
  const reader: ReadableStreamDefaultReader<Uint8Array> = body.getReader();
  const decoder = new TextDecoder();
  const frames: Frame[] = [];
  let taken = 0;
  const waiters = new Set<() => void>();
  const wake = (): void => {
    for (const waiter of waiters) {
      waiter();
    }
  };

  let finished = false;
  const ended = (async () => {
    let buffer = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          return;
        }
        buffer += decoder.decode(value, { stream: true });
        for (let end = buffer.indexOf('\n\n'); end !== -1; end = buffer.indexOf('\n\n')) {
          frames.push(parseFrame(buffer.slice(0, end), performance.now()));
          buffer = buffer.slice(end + 2);
        }
        wake();
      }
    } catch {
      // Cancelled by `close()`, or the connection went away.
    } finally {
      finished = true;
      wake();
    }
  })();

  return {
    status: response.status,
    headers: response.headers,
    frames,
    ended,
    next(match = () => true, timeoutMs = 2000) {
      return new Promise<Frame>((resolve, reject) => {
        const check = (): void => {
          for (let index = taken; index < frames.length; index += 1) {
            const frame = frames[index];
            if (frame !== undefined && match(frame)) {
              taken = index + 1;
              stop();
              resolve(frame);
              return;
            }
          }
          if (finished) {
            stop();
            reject(new Error('The event stream ended before the frame arrived.'));
          }
        };
        const timer = setTimeout(() => {
          stop();
          reject(new Error(`No matching frame arrived within ${timeoutMs} ms.`));
        }, timeoutMs);
        function stop(): void {
          clearTimeout(timer);
          waiters.delete(check);
        }
        waiters.add(check);
        check();
      });
    },
    async close() {
      await reader.cancel().catch(() => undefined);
      await ended;
    },
  };
}

// --- A workspace for the M3 route tests --------------------------------------------------------

/** The people and the ids the M3 route tests share. */
export const WORLD = {
  service: IDS.service,
  /** The small journey "Discharge": 3 stages, 3 lanes, 6 elements and 3 links. */
  discharge: IDS.journey,
  /** A journey with no stages that is never released. */
  medication: fixtureId(3),
  /** Version 1 of "Discharge", when the store is released. */
  version: fixtureId(200),
  /** Someone who isn't the local user. */
  other: { kind: 'person', userId: fixtureId(900) } as Actor,
  /** The workspace was built, and version 1 released, at this time. */
  at: '2026-10-17T12:00:00.000Z',
} as const;

const SETUP: Actor = { kind: 'assistant', client: 'test-setup' };

/**
 * A store with the service, "Discharge" built from the small journey, and "Medication" empty.
 * With `release`, version 1 of "Discharge" is released too; after it the draft is changed (the
 * element "Book transport" is removed), so the draft and the official version differ. The store
 * is in memory unless `path` names a file.
 */
export function worldStore(options: { release: boolean; path?: string }): BlueprintStore {
  const store = BlueprintStore.open(options.path ?? ':memory:');
  const steps: [Id | null, Command[] | AnyCommand[]][] = [
    [
      null,
      [
        {
          type: 'createService',
          service: { id: WORLD.service, name: 'Frailty pathway', audience: 'Older people' },
        },
        {
          type: 'createJourney',
          journey: { id: WORLD.discharge, serviceId: WORLD.service, name: 'Discharge' },
        },
        {
          type: 'createJourney',
          journey: { id: WORLD.medication, serviceId: WORLD.service, name: 'Medication' },
        },
      ],
    ],
    [WORLD.discharge, [...smallJourneyCommands]],
  ];
  if (options.release) {
    steps.push([
      null,
      [
        {
          type: 'releaseVersion',
          version: {
            id: WORLD.version,
            journeyId: WORLD.discharge,
            number: 1,
            note: 'Version 1',
            releasedAt: WORLD.at,
          },
        },
      ],
    ]);
    steps.push([
      WORLD.discharge,
      [{ type: 'removeElement', elementId: IDS.elements.bookTransport }],
    ]);
  }
  for (const [journeyId, commands] of steps) {
    const written = store.execute(journeyId, commands as AnyCommand[], SETUP, WORLD.at);
    if (!written.ok) {
      throw new Error(`The test workspace failed to build: ${written.error.message}`);
    }
  }
  return store;
}

/** Inserts a branch on version 1 of "Discharge" by `author`, for the seed-style tests. */
export function insertedBranch(
  store: BlueprintStore,
  fields: {
    id: Id;
    author?: Actor;
    role: string;
    status: Branch['status'];
    commands?: Command[];
    createdAt?: string;
    stageId?: Id;
  },
): Branch {
  const branch: Branch = {
    id: fields.id,
    journeyId: WORLD.discharge,
    baseVersionId: WORLD.version,
    author: fields.author ?? WORLD.other,
    authorRole: fields.role,
    showName: false,
    account: {
      text: `A first-person account from the ${fields.role}.`,
      ...(fields.stageId === undefined ? {} : { stageId: fields.stageId }),
    },
    commands: fields.commands ?? [],
    status: fields.status,
    createdAt: fields.createdAt ?? WORLD.at,
  };
  const inserted = store.insertBranch(branch);
  if (!inserted.ok) {
    throw new Error(`The test branch failed to insert: ${inserted.error.message}`);
  }
  return inserted.value;
}

/** A command that adds an action to a cell of "Discharge", after the elements already there. */
export function addAction(id: Id, title: string, stageId: Id, laneId: Id, slot: number): Command {
  return {
    type: 'addElement',
    element: { id, stageId, laneId, slot, type: 'action', title, freshness: fixedFreshness },
  };
}

// --- The decision flow for the M4 route tests --------------------------------------------------

/** Every table the store keeps, to check that a request changed none of them, or only some. */
export function everythingIn(store: BlueprintStore): {
  log: ReturnType<BlueprintStore['readLog']>;
  state: ReturnType<BlueprintStore['state']>;
  branches: ReturnType<BlueprintStore['branchesSince']>;
  discards: ReturnType<BlueprintStore['discardedBranchesSince']>;
  branchesRev: number;
  suggestions: ReturnType<BlueprintStore['suggestionsSince']>;
  flow: ReturnType<typeof flowTablesIn>;
} {
  return {
    log: store.readLog(),
    state: store.state(),
    branches: store.branchesSince(0),
    discards: store.discardedBranchesSince(0),
    branchesRev: store.branchesRev(),
    suggestions: store.suggestionsSince(0),
    flow: flowTablesIn(store),
  };
}

/** The five decision-flow tables and their one rev. */
export function flowTablesIn(store: BlueprintStore): {
  rev: number;
  proposals: ReturnType<BlueprintStore['listProposals']>;
  decisions: ReturnType<BlueprintStore['listDecisions']>;
  investigations: ReturnType<BlueprintStore['listInvestigations']>;
  narratives: ReturnType<BlueprintStore['listNarratives']>;
  labels: ReturnType<BlueprintStore['listGapLabels']>;
} {
  return {
    rev: store.flowRev(),
    proposals: store.listProposals(),
    decisions: store.listDecisions(),
    investigations: store.listInvestigations(),
    narratives: store.listNarratives(),
    labels: store.listGapLabels(),
  };
}

/** Draft commands (placeholders, against version 1) that add one action to the ward lane. */
export function callTheFamily(title = 'Call the family'): unknown[] {
  return [
    {
      type: 'addElement',
      element: {
        id: '$call',
        stageId: IDS.stages.arrive,
        laneId: IDS.lanes.ward,
        type: 'action',
        title,
      },
    },
  ];
}

/** Files an assistant's proposal on "Discharge" through the store, or throws why it couldn't. */
export function storedProposal(
  store: BlueprintStore,
  fields: {
    title?: string;
    rationale?: string;
    source?: { kind: 'branches'; branchIds: Id[] } | { kind: 'assistant' };
    commands?: unknown[];
    evidenceIds?: Id[];
    at?: string;
  } = {},
): Proposal {
  const filed = store.fileProposal(
    {
      journeyId: WORLD.discharge,
      title: fields.title ?? 'Call the family first',
      rationale:
        fields.rationale ?? 'Three people say the family is rung before the ride is booked.',
      source: fields.source ?? { kind: 'assistant' },
      commands: fields.commands ?? callTheFamily(),
      evidenceIds: fields.evidenceIds ?? [],
    },
    SETUP,
    fields.at ?? WORLD.at,
    newId,
  );
  if (!filed.ok) {
    throw new Error(`The test proposal failed to file: ${filed.error.message}`);
  }
  return filed.value.proposal;
}

/** What "Medication" has once `releasedMedication` has built it. */
export const MEDICATION = {
  stage: fixtureId(310),
  lane: fixtureId(311),
  element: fixtureId(312),
  version: fixtureId(313),
} as const;

/**
 * Gives "Medication" a stage, a lane and a step, and releases its version 1, so there is a second
 * journey with an official version to file proposals on and to check that nothing crosses over.
 */
export function releasedMedication(store: BlueprintStore): void {
  const steps: [Id | null, AnyCommand[]][] = [
    [
      WORLD.medication,
      [
        {
          type: 'addStage',
          stage: { id: MEDICATION.stage, name: 'Check', intendedOutcome: 'Safe', order: 0 },
        },
        {
          type: 'addLane',
          lane: { id: MEDICATION.lane, kind: 'frontstage', name: 'Pharmacy', order: 0 },
        },
        {
          type: 'addElement',
          element: {
            id: MEDICATION.element,
            stageId: MEDICATION.stage,
            laneId: MEDICATION.lane,
            slot: 0,
            type: 'action',
            title: 'Check the list',
            freshness: fixedFreshness,
          },
        },
      ],
    ],
    [
      null,
      [
        {
          type: 'releaseVersion',
          version: {
            id: MEDICATION.version,
            journeyId: WORLD.medication,
            number: 1,
            note: 'Version 1',
            releasedAt: WORLD.at,
          },
        },
      ],
    ],
  ];
  for (const [journeyId, commands] of steps) {
    const written = store.execute(journeyId, commands, SETUP, WORLD.at);
    if (!written.ok) {
      throw new Error(`"Medication" failed to build: ${written.error.message}`);
    }
  }
}

// --- Pictures (VISUAL-CONTRACT 4) --------------------------------------------------------------

/**
 * Bytes that begin as a PNG file does, then every byte value in turn from `salt`, `length` of them
 * in all. Another `salt` gives other bytes, so other pictures, of the same size.
 */
export function pngBytes(length = 300, salt = 0): Buffer {
  return withMagic([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], length, salt);
}

/** Bytes that begin as a JPEG file does, the rest as `pngBytes` makes it. */
export function jpegBytes(length = 300, salt = 0): Buffer {
  return withMagic([0xff, 0xd8, 0xff, 0xe0], length, salt);
}

/** Bytes that begin as a WebP file does (RIFF, a size, WEBP), the rest as `pngBytes` makes it. */
export function webpBytes(length = 300, salt = 0): Buffer {
  return withMagic(
    [0x52, 0x49, 0x46, 0x46, 0x01, 0x02, 0x03, 0x04, 0x57, 0x45, 0x42, 0x50],
    length,
    salt,
  );
}

/** The magic bytes, then the byte values 0 to 255 over and over, so no value is left untested. */
function withMagic(magic: number[], length: number, salt: number): Buffer {
  const bytes = Buffer.alloc(Math.max(length, magic.length));
  bytes.set(magic);
  for (let index = magic.length; index < bytes.length; index += 1) {
    bytes[index] = (index + salt) % 256;
  }
  return bytes;
}

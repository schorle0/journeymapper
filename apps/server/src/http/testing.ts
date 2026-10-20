import { request } from 'node:http';
import type { IncomingHttpHeaders, OutgoingHttpHeaders } from 'node:http';

import type { Actor, AnyCommand, Branch, Command, Id } from '@journeymapper/model';
import { fixedFreshness, fixtureId, IDS, smallJourneyCommands } from '@journeymapper/model/testing';

import { BlueprintStore } from '../store/index.js';

// Helpers for the HTTP tests. Nothing at runtime imports this file. Every request goes to
// 127.0.0.1 only. The last section builds the workspace the M3 route tests share.

export interface RawResponse {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

/**
 * Sends one request with `node:http`, which sends the path and the headers exactly as given:
 * `fetch` normalises `..` out of paths and won't set `Host`.
 */
export function rawRequest(
  port: number,
  options: { method?: string; path: string; headers?: OutgoingHttpHeaders; body?: string },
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
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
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

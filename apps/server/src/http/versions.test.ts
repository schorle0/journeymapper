import type { Version, WorkspaceState } from '@journeymapper/model';
import { IDS } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { BlueprintStore } from '../store/index.js';
import type { WriteResponse } from './api.js';
import type { ErrorBody } from './respond.js';
import type { StateResponse } from './routes.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import { getJson, openEvents, postJson, rawRequest, WORLD, worldStore } from './testing.js';
import type { EventStream } from './testing.js';
import type { VersionResponse } from './versions.js';
import { DEFAULT_RELEASE_NOTE } from './versions.js';

// The version routes against a real server on a free port (BRANCH-CONTRACT 4, D27, B47):
// releasing version 1 from the draft as the app, reading a version, every error, that a release
// is announced as a `change` event before the response, and that it changes the log and the
// versions and nothing else.

const CLOCK = '2026-10-20T09:30:00.000Z';
const DEV_ORIGIN = 'http://localhost:5173';

let store: BlueprintStore;
let server: RunningServer;
let origin: string;
/** The streams a test opened, closed after it. */
let streams: EventStream[] = [];

beforeEach(async () => {
  store = worldStore({ release: false });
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
  for (const stream of streams) {
    await stream.close();
  }
  streams = [];
  await server.close();
  store.close();
});

function errorOf(body: unknown): ErrorBody['error'] {
  return (body as ErrorBody).error;
}

/** Releases as the app does, with its Origin unless told otherwise. */
function release(
  journeyId: string,
  body: unknown = {},
  headers: Record<string, string> = { Origin: origin },
): Promise<{ status: number; body: unknown }> {
  return postJson(`${server.url}/api/journeys/${journeyId}/versions`, body, headers);
}

async function getState(): Promise<StateResponse> {
  const { status, body } = await getJson(`${server.url}/api/state`);
  expect(status).toBe(200);
  return body as StateResponse;
}

describe('POST /api/journeys/:journeyId/versions releases version 1', () => {
  it('answers the usual WriteResponse for a workspace write, and the version is in the state', async () => {
    const before = await getState();
    expect(before.state.versions).toStrictEqual({});

    const response = await release(WORLD.discharge);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const write = response.body as WriteResponse;
    expect(write.seq).toBe(before.seq + 1);
    expect(write.journeyId).toBeNull();
    expect(write.kind).toBe('do');
    expect(write.undo).toBeNull();
    expect(write.events).toHaveLength(1);
    expect(write.events[0]).toMatchObject({ type: 'added', entity: 'version' });

    const after = await getState();
    expect(after.seq).toBe(write.seq);
    const versions = Object.values(after.state.versions);
    expect(versions).toHaveLength(1);
    const [version] = versions as [Version];
    expect(write.events[0]).toStrictEqual({ type: 'added', entity: 'version', id: version.id });
    expect(version).toMatchObject({
      journeyId: WORLD.discharge,
      number: 1,
      note: DEFAULT_RELEASE_NOTE,
      releasedAt: CLOCK,
    });
    expect(version.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    // The version holds the draft as it was, and releasing leaves the draft alone.
    const draft = after.state.journeys[WORLD.discharge]?.draft;
    expect(version.snapshot).toStrictEqual(draft);
    expect(draft).toStrictEqual(before.state.journeys[WORLD.discharge]?.draft);
    expect(draft?.journey).not.toHaveProperty('officialVersionId');
  });

  it('is written to the log as the local user, by one command', async () => {
    const response = await release(WORLD.discharge);
    expect(response.status).toBe(200);
    const entry = store.readLog().at(-1);
    expect(entry).toMatchObject({
      journeyId: null,
      kind: 'do',
      at: CLOCK,
      actor: { kind: 'person', userId: '00000000000000000000000001' },
    });
    expect(entry?.commands).toHaveLength(1);
    expect(entry?.commands[0]).toMatchObject({
      type: 'releaseVersion',
      version: { journeyId: WORLD.discharge, number: 1, note: 'Version 1', releasedAt: CLOCK },
    });
  });

  it('keeps the note it is given, exactly as sent', async () => {
    const response = await release(WORLD.discharge, { note: '  After the winter review ' });
    expect(response.status).toBe(200);
    const [version] = Object.values((await getState()).state.versions);
    expect(version?.note).toBe('  After the winter review ');
  });

  it('takes no body at all, an empty one, or the dev server origin', async () => {
    const none = await fetch(`${server.url}/api/journeys/${WORLD.discharge}/versions`, {
      method: 'POST',
      headers: { Origin: DEV_ORIGIN },
    });
    expect(none.status).toBe(200);
    const [version] = Object.values((await getState()).state.versions);
    expect(version).toMatchObject({ note: DEFAULT_RELEASE_NOTE, number: 1 });

    // The same journey again is refused, so use the other journey for the empty body.
    const empty = await release(WORLD.medication, {});
    expect(empty.status).toBe(200);
    expect(Object.keys((await getState()).state.versions)).toHaveLength(2);
  });

  it('gives the version a fresh id each time and a note of its own', async () => {
    await release(WORLD.discharge, { note: 'First' });
    await release(WORLD.medication, { note: 'Second' });
    const versions = Object.values((await getState()).state.versions);
    expect(new Set(versions.map((version) => version.id)).size).toBe(2);
    expect(versions.map((version) => version.note).sort()).toStrictEqual(['First', 'Second']);
  });
});

describe('POST /api/journeys/:journeyId/versions refuses', () => {
  it("a second release with the model's message, and writes nothing", async () => {
    expect((await release(WORLD.discharge)).status).toBe(200);
    const before = { state: await getState(), seq: store.readLog().at(-1)?.seq };

    const second = await release(WORLD.discharge, { note: 'Again' });
    expect(second.status).toBe(422);
    expect(errorOf(second.body)).toStrictEqual({
      code: 'INVALID_COMMAND',
      message: '"Discharge" already has version 1. Later versions come from a recorded decision.',
      index: 0,
    });
    expect({ state: await getState(), seq: store.readLog().at(-1)?.seq }).toStrictEqual(before);
  });

  it('a journey that does not exist, well-formed id or not', async () => {
    for (const journeyId of [IDS.stages.arrive, 'nope', '__proto__', 'constructor']) {
      const response = await release(journeyId);
      expect(response.status, journeyId).toBe(422);
      expect(errorOf(response.body), journeyId).toStrictEqual({
        code: 'NOT_FOUND',
        message: `There is no journey with the id ${journeyId}. Check the id and try again.`,
      });
    }
    expect(store.readLog().at(-1)?.seq).toBe(2);
    expect(Object.keys(store.state().versions)).toStrictEqual([]);
  });

  it.each([
    ['an array', [], "The request body isn't an object"],
    ['text', 'Version 1', "The request body isn't an object"],
    ['a key the server does not use', { note: 'x', journeyId: WORLD.discharge }, 'journeyId'],
    ['a note that is blank', { note: '   ' }, "The note must be text that isn't blank"],
    ['a note that is empty', { note: '' }, "The note must be text that isn't blank"],
    ['a note that is a number', { note: 1 }, "The note must be text that isn't blank"],
    ['a note that is null', { note: null }, "The note must be text that isn't blank"],
  ])('400 BAD_REQUEST for a body that is %s', async (_what, body, message) => {
    const response = await release(WORLD.discharge, body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain(message);
    expect(errorOf(response.body).message).toContain('Send no body, or {}, or { "note"');
    expect(Object.keys(store.state().versions)).toStrictEqual([]);
  });

  it('400 for a body that is not JSON, and 415 for one that is not sent as JSON', async () => {
    const broken = await rawRequest(server.port, {
      method: 'POST',
      path: `/api/journeys/${WORLD.discharge}/versions`,
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        Host: `127.0.0.1:${server.port}`,
      },
      body: '{"note":',
    });
    expect(broken.status).toBe(400);
    const text = await rawRequest(server.port, {
      method: 'POST',
      path: `/api/journeys/${WORLD.discharge}/versions`,
      headers: { 'Content-Type': 'text/plain', Origin: origin },
      body: '{}',
    });
    expect(text.status).toBe(415);
    expect(Object.keys(store.state().versions)).toStrictEqual([]);
  });
});

describe('releasing is the app’s', () => {
  it('403 without an Origin header, with its own message, and writes nothing', async () => {
    const before = { state: await getState(), seq: store.readLog().at(-1)?.seq };
    const response = await release(WORLD.discharge, {}, {});
    expect(response.status).toBe(403);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'FORBIDDEN',
      message: `Versions are released in the app. Open http://127.0.0.1:${server.port}/my-step.`,
    });
    expect({ state: await getState(), seq: store.readLog().at(-1)?.seq }).toStrictEqual(before);
  });

  it('403 from a page at another origin, and allows the dev server’s', async () => {
    for (const wrong of ['http://evil.example', 'http://127.0.0.1:1', 'null']) {
      const response = await release(WORLD.discharge, {}, { Origin: wrong });
      expect(response.status, wrong).toBe(403);
      expect(errorOf(response.body).code, wrong).toBe('FORBIDDEN');
    }
    expect(Object.keys(store.state().versions)).toStrictEqual([]);
    const dev = await release(WORLD.discharge, {}, { Origin: DEV_ORIGIN });
    expect(dev.status).toBe(200);
  });
});

describe('a release is announced as a change event', () => {
  it('before the response, with no journey, kind do', async () => {
    const events = await openEvents(server.url);
    streams.push(events);
    const hello = await events.next((frame) => frame.event === 'hello');
    expect(hello.data).toStrictEqual({ seq: 2 });

    const response = await release(WORLD.discharge);
    const respondedAt = performance.now();
    expect(response.status).toBe(200);
    const write = response.body as WriteResponse;

    // The poll is a minute away, so only the write path can have sent this.
    const change = await events.next((frame) => frame.event === 'change', 1000);
    expect(change.data).toStrictEqual({ seq: write.seq, journeyId: null, kind: 'do' });
    expect(change.id).toBe(String(write.seq));
    expect(change.at).toBeLessThanOrEqual(respondedAt + 100);
  });

  it('and a refused release announces nothing', async () => {
    await release(WORLD.discharge);
    const events = await openEvents(server.url);
    streams.push(events);
    await events.next((frame) => frame.event === 'hello');
    const second = await release(WORLD.discharge);
    expect(second.status).toBe(422);
    await expect(events.next((frame) => frame.event !== 'hello', 300)).rejects.toThrow(
      'No matching frame',
    );
  });
});

describe('GET /api/versions/:id', () => {
  it('returns the version as released', async () => {
    const released = await release(WORLD.discharge, { note: 'First' });
    expect(released.status).toBe(200);
    const [version] = Object.values((await getState()).state.versions) as [Version];
    const response = await getJson(`${server.url}/api/versions/${version.id}`);
    expect(response.status).toBe(200);
    expect(response.body as VersionResponse).toStrictEqual({ version });
    expect(version.snapshot.journey.id).toBe(WORLD.discharge);
  });

  it('answers HEAD like GET', async () => {
    await release(WORLD.discharge);
    const [version] = Object.values(store.state().versions) as [Version];
    const head = await fetch(`${server.url}/api/versions/${version.id}`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toContain('application/json');
  });

  it('404 NOT_FOUND for an id no version has, and 404 NO_ROUTE without one', async () => {
    await release(WORLD.discharge);
    for (const id of [WORLD.version, 'nope', '__proto__', 'constructor', 'toString']) {
      const response = await getJson(`${server.url}/api/versions/${id}`);
      expect(response.status, id).toBe(404);
      expect(errorOf(response.body), id).toStrictEqual({
        code: 'NOT_FOUND',
        message: `There is no version with the id ${id}. Check the id and try again.`,
      });
    }
    const bare = await getJson(`${server.url}/api/versions/`);
    expect(bare.status).toBe(404);
    expect(errorOf(bare.body).code).toBe('NO_ROUTE');
  });

  it('405 for a method the route does not take, with Allow', async () => {
    const post = await fetch(`${server.url}/api/versions/${WORLD.version}`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET, HEAD');
    const get = await fetch(`${server.url}/api/journeys/${WORLD.discharge}/versions`);
    expect(get.status).toBe(405);
    expect(get.headers.get('allow')).toBe('POST');
  });
});

describe('releasing and replay', () => {
  it('the released version is what replaying the log builds', async () => {
    await release(WORLD.discharge, { note: 'First' });
    const live: WorkspaceState = store.state();
    const rebuilt = store.rebuild();
    expect(rebuilt.versions).toStrictEqual(live.versions);
    expect(Object.keys(rebuilt.versions)).toHaveLength(1);
  });
});

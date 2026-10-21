import { mkdtempSync, rmSync } from 'node:fs';
import { get } from 'node:http';
import type { IncomingHttpHeaders } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LOCAL_USER } from '@journeymapper/model';
import type { AnyCommand, Id } from '@journeymapper/model';
import { fixtureId } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import { startServer, startServerWithTimings } from './server.js';
import type { RunningServer } from './server.js';
import { LiveUpdates } from './sse.js';
import { openEvents, postJson, rawRequest } from './testing.js';
import type { EventStream, Frame } from './testing.js';

// Live updates (contract 3.5): hello with the current seq, one change per new log entry, sent
// before the write's own response, entries from another connection picked up by the poll,
// pings, and streams that end when the server closes. A sync ends by running the `afterSync`
// hook, where the exports are written.

const NOW = '2026-10-17T12:00:00.000Z';
/** Long enough that a poll never delivers what a test expects from the write path. */
const NO_POLL_MS = 60_000;
/** The poll interval for the tests of entries written elsewhere. */
const POLL_MS = 100;
/** Slack for timers and a busy machine on top of `POLL_MS`. */
const POLL_MARGIN_MS = 400;

const SERVICE = fixtureId(700);
const JOURNEY = fixtureId(701);

const createService: AnyCommand = {
  type: 'createService',
  service: { id: SERVICE, name: 'Frailty pathway', audience: 'Older people' },
};

function createJourney(id: Id, name: string): AnyCommand {
  return { type: 'createJourney', journey: { id, serviceId: SERVICE, name } };
}

const isChange = (frame: Frame): boolean => frame.event === 'change';

/** Only the response headers of a request that may never end, such as the event stream. */
function headersOf(
  port: number,
  path: string,
): Promise<{ status: number; headers: IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = get({ host: '127.0.0.1', port, path, agent: false }, (res) => {
      resolve({ status: res.statusCode ?? 0, headers: res.headers });
      res.destroy();
    });
    req.on('error', reject);
  });
}

describe('GET /api/events on the seeded store', () => {
  let store: BlueprintStore;
  let server: RunningServer;
  let entries: number;
  let frailty: Id;
  let stageId: Id;
  const streams: EventStream[] = [];

  async function stream(): Promise<EventStream> {
    const opened = await openEvents(server.url);
    streams.push(opened);
    return opened;
  }

  beforeEach(async () => {
    store = BlueprintStore.open(':memory:');
    const loaded = loadSeed(store, { now: NOW });
    if (!loaded.ok) {
      throw new Error(loaded.error.message);
    }
    entries = loaded.value.entries;
    frailty = loaded.value.journeyIds.frailty ?? '';
    stageId = store.getJourney(frailty)?.draft.journey.stageIds[0] ?? '';
    server = await startServer({ store, port: 0, pollMs: NO_POLL_MS });
  });

  afterEach(async () => {
    for (const opened of streams.splice(0)) {
      await opened.close();
    }
    await server.close();
    store.close();
  });

  it('sends the event-stream headers, the retry delay, then hello with the current seq', async () => {
    const events = await stream();
    expect(events.status).toBe(200);
    expect(events.headers.get('content-type')).toBe('text/event-stream');
    expect(events.headers.get('cache-control')).toBe('no-cache');
    expect(events.headers.get('x-content-type-options')).toBe('nosniff');
    expect(events.headers.get('content-encoding')).toBeNull();
    expect((await events.next()).text).toBe('retry: 1000');
    const hello = await events.next();
    expect(hello.text).toBe(`event: hello\ndata: {"seq":${entries}}`);
    expect(hello.data).toStrictEqual({ seq: entries });

    const raw = await headersOf(server.port, '/api/events');
    expect(raw.status).toBe(200);
    expect(raw.headers.connection).toBe('keep-alive');
    expect(raw.headers['referrer-policy']).toBe('no-referrer');
  });

  it('announces a POST /api/commands write no later than its response', async () => {
    const events = await stream();
    await events.next((frame) => frame.event === 'hello');

    const response = await fetch(`${server.url}/api/commands`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        journeyId: frailty,
        commands: [{ type: 'renameStage', stageId, name: 'Come in' }],
      }),
    });
    const respondedAt = performance.now();
    expect(response.status).toBe(200);
    const seq = entries + 1;

    // The poll is a minute away, so only the write path can have sent this.
    const change = await events.next(isChange, 1000);
    expect(change.text).toBe(
      `event: change\nid: ${seq}\ndata: {"seq":${seq},"journeyId":"${frailty}","kind":"do"}`,
    );
    expect(change.data).toStrictEqual({ seq, journeyId: frailty, kind: 'do' });
    expect(change.at).toBeLessThanOrEqual(respondedAt + 100);
  });

  it('announces undo, redo and workspace writes, one change per entry in seq order', async () => {
    const events = await stream();
    await postJson(`${server.url}/api/commands`, {
      journeyId: frailty,
      commands: [{ type: 'renameStage', stageId, name: 'Come in' }],
    });
    await fetch(`${server.url}/api/journeys/${frailty}/undo`, { method: 'POST' });
    await fetch(`${server.url}/api/journeys/${frailty}/redo`, { method: 'POST' });
    await postJson(`${server.url}/api/commands`, { journeyId: null, commands: [createService] });

    const changes: unknown[] = [];
    for (let index = 0; index < 4; index += 1) {
      changes.push((await events.next(isChange)).data);
    }
    expect(changes).toStrictEqual([
      { seq: entries + 1, journeyId: frailty, kind: 'do' },
      { seq: entries + 2, journeyId: frailty, kind: 'undo' },
      { seq: entries + 3, journeyId: frailty, kind: 'redo' },
      { seq: entries + 4, journeyId: null, kind: 'do' },
    ]);
  });

  it('sends nothing for a rejected write', async () => {
    const events = await stream();
    const rejected = await postJson(`${server.url}/api/commands`, {
      journeyId: frailty,
      commands: [{ type: 'renameStage', stageId, name: '' }],
    });
    expect(rejected.status).toBe(422);
    await postJson(`${server.url}/api/commands`, {
      journeyId: frailty,
      commands: [{ type: 'renameStage', stageId, name: 'Come in' }],
    });
    expect((await events.next(isChange)).data).toMatchObject({ seq: entries + 1 });
    expect(events.frames.filter(isChange)).toHaveLength(1);
  });

  it('tells every open stream', async () => {
    const first = await stream();
    const second = await stream();
    await postJson(`${server.url}/api/commands`, {
      journeyId: frailty,
      commands: [{ type: 'renameStage', stageId, name: 'Come in' }],
    });
    expect((await first.next(isChange)).id).toBe(String(entries + 1));
    expect((await second.next(isChange)).id).toBe(String(entries + 1));
  });

  it('answers HEAD with the headers only', async () => {
    const response = await rawRequest(server.port, { method: 'HEAD', path: '/api/events' });
    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toBe('text/event-stream');
    expect(response.body).toBe('');
  });

  it('ends every open stream when the server closes', async () => {
    const events = await stream();
    await events.next((frame) => frame.event === 'hello');
    await server.close();
    await events.ended;
    await expect(fetch(`${server.url}/api/health`)).rejects.toThrow();
  });
});

describe('GET /api/events and another connection to the same file', () => {
  let dir: string;
  let store: BlueprintStore;
  let other: BlueprintStore;
  let server: RunningServer;
  let events: EventStream | undefined;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-sse-'));
    const path = join(dir, 'blueprint.sqlite');
    store = BlueprintStore.open(path);
    const created = store.execute(null, [createService], LOCAL_USER, NOW);
    expect(created.ok).toBe(true);
    server = await startServer({ store, port: 0, pollMs: POLL_MS });
    other = BlueprintStore.open(path);
  });

  afterEach(async () => {
    await events?.close();
    events = undefined;
    await server.close();
    other.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('announces an entry written by the other connection within the poll interval', async () => {
    events = await openEvents(server.url);
    expect((await events.next((frame) => frame.event === 'hello')).data).toStrictEqual({ seq: 1 });

    const written = other.execute(null, [createJourney(JOURNEY, 'Discharge')], LOCAL_USER, NOW);
    expect(written.ok).toBe(true);
    const writtenAt = performance.now();

    const change = await events.next(isChange, POLL_MS + POLL_MARGIN_MS + 1000);
    expect(change.data).toStrictEqual({ seq: 2, journeyId: null, kind: 'do' });
    expect(change.at - writtenAt).toBeLessThanOrEqual(POLL_MS + POLL_MARGIN_MS);

    // The server's own reads see it too.
    const state = (await (await fetch(`${server.url}/api/state`)).json()) as {
      seq: number;
      state: { journeys: Record<Id, unknown> };
    };
    expect(state.seq).toBe(2);
    expect(Object.keys(state.state.journeys)).toStrictEqual([JOURNEY]);
  });

  it('announces several entries from elsewhere in seq order', async () => {
    events = await openEvents(server.url);
    const ids = [fixtureId(710), fixtureId(711), fixtureId(712)];
    for (const [index, id] of ids.entries()) {
      const written = other.execute(null, [createJourney(id, `Journey ${index}`)], LOCAL_USER, NOW);
      expect(written.ok).toBe(true);
    }
    const seqs: unknown[] = [];
    for (let index = 0; index < ids.length; index += 1) {
      seqs.push((await events.next(isChange, POLL_MS + POLL_MARGIN_MS + 1000)).id);
    }
    expect(seqs).toStrictEqual(['2', '3', '4']);
  });

  it('says hello with entries written elsewhere since the last poll', async () => {
    await server.close();
    server = await startServer({ store, port: 0, pollMs: NO_POLL_MS });
    const written = other.execute(null, [createJourney(JOURNEY, 'Discharge')], LOCAL_USER, NOW);
    expect(written.ok).toBe(true);
    events = await openEvents(server.url);
    expect((await events.next((frame) => frame.event === 'hello')).data).toStrictEqual({ seq: 2 });
  });
});

describe('pings', () => {
  it('sends a ": ping" comment on every interval', async () => {
    const store = BlueprintStore.open(':memory:');
    const server = await startServerWithTimings({ store, port: 0 }, { pingMs: 50 });
    const events = await openEvents(server.url);
    try {
      await events.next((frame) => frame.event === 'hello');
      const first = await events.next((frame) => frame.text === ': ping', 2000);
      const second = await events.next((frame) => frame.text === ': ping', 2000);
      expect(second.at).toBeGreaterThan(first.at);
    } finally {
      await events.close();
      await server.close();
      store.close();
    }
  });
});

describe('the afterSync hook', () => {
  let store: BlueprintStore;
  let live: LiveUpdates | undefined;

  beforeEach(() => {
    store = BlueprintStore.open(':memory:');
    live = undefined;
  });

  afterEach(() => {
    live?.close();
    store.close();
  });

  function open(afterSync: () => void): LiveUpdates {
    live = new LiveUpdates(store, { pollMs: NO_POLL_MS, pingMs: NO_POLL_MS }, { afterSync });
    return live;
  }

  it('runs at the end of every sync, once, and no longer once the live updates are closed', () => {
    const calls: number[] = [];
    const updates = open(() => {
      calls.push(store.readLog().length);
    });
    expect(calls).toStrictEqual([]);

    updates.sync();
    const written = store.execute(null, [createService], LOCAL_USER, NOW);
    expect(written.ok).toBe(true);
    updates.sync();
    updates.sync();
    // It ran after each sync's reads, so it saw the entry the second sync announced.
    expect(calls).toStrictEqual([0, 1, 1]);
    expect(updates.lastSeq).toBe(1);

    updates.close();
    updates.sync();
    expect(calls).toHaveLength(3);
  });

  it('runs every poll', async () => {
    let calls = 0;
    live = new LiveUpdates(
      store,
      { pollMs: 20, pingMs: NO_POLL_MS },
      {
        afterSync: () => {
          calls += 1;
        },
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(calls).toBeGreaterThanOrEqual(3);
  });

  it('is optional: a sync without one just announces', () => {
    live = new LiveUpdates(store, { pollMs: NO_POLL_MS, pingMs: NO_POLL_MS });
    const written = store.execute(null, [createService], LOCAL_USER, NOW);
    expect(written.ok).toBe(true);
    expect(live.sync()).toBe(1);
  });

  it('that fails is logged once for the same message, and never throws out of the sync', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      let calls = 0;
      const updates = open(() => {
        calls += 1;
        throw new Error('The folder is full.');
      });
      const written = store.execute(null, [createService], LOCAL_USER, NOW);
      expect(written.ok).toBe(true);

      expect(updates.sync()).toBe(1);
      expect(updates.sync()).toBe(1);
      expect(updates.sync()).toBe(1);
      expect(calls).toBe(3);
      expect(logged).toHaveBeenCalledTimes(1);
      expect(String(logged.mock.calls[0]?.[0])).toContain('The folder is full.');
    } finally {
      logged.mockRestore();
    }
  });
});

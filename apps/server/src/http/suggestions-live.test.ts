import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LOCAL_USER } from '@journeymapper/model';
import type { Id, LaneKind, Suggestion } from '@journeymapper/model';
import { fixtureId } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import type { FileSuggestionResponse } from './suggestions.js';
import { openEvents, postJson } from './testing.js';
import type { EventStream, Frame } from './testing.js';

// Live updates for suggestions (MCP contract 5.3): one `suggestion` event per suggestion
// written, in rev order, after the log's `change` events, with no `id:` line; sent before the
// write's own response; and suggestions written through another connection to the same file are
// picked up by the poll.

const NOW = '2026-10-17T12:00:00.000Z';
const CLOCK = '2026-10-18T09:30:00.000Z';
/** Long enough that a poll never delivers what a test expects from the write path. */
const NO_POLL_MS = 60_000;
/** The poll interval for the tests of suggestions written elsewhere. */
const POLL_MS = 100;
/** Slack for timers and a busy machine on top of `POLL_MS`. */
const POLL_MARGIN_MS = 400;

const isLive = (frame: Frame): boolean => frame.event === 'change' || frame.event === 'suggestion';
const isSuggestion = (frame: Frame): boolean => frame.event === 'suggestion';

function defined<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${what}.`);
  }
  return value;
}

/** Loads the seed and returns its ids and the frailty journey's lanes by kind. */
function seed(store: BlueprintStore): {
  serviceId: Id;
  frailty: Id;
  entries: number;
  lanes: Record<LaneKind, Id>;
} {
  const loaded = loadSeed(store, { now: NOW });
  if (!loaded.ok) {
    throw new Error(loaded.error.message);
  }
  const frailty = defined(loaded.value.journeyIds.frailty, 'the frailty journey');
  const draft = defined(store.getJourney(frailty), 'the journey').draft;
  const lanes = Object.fromEntries(
    Object.values(draft.lanes).map((lane) => [lane.kind, lane.id]),
  ) as Record<LaneKind, Id>;
  return { serviceId: loaded.value.serviceId, frailty, entries: loaded.value.entries, lanes };
}

/** Two draft commands for the seed journey: a stage, and an element in it. */
function settleIn(frontstage: Id): unknown[] {
  return [
    { type: 'addStage', stage: { id: '$settle', name: 'Settle in' } },
    {
      type: 'addElement',
      element: {
        id: '$call',
        title: 'Call the family',
        type: 'action',
        stageId: '$settle',
        laneId: frontstage,
      },
    },
  ];
}

describe('suggestion events on the seeded store', () => {
  let store: BlueprintStore;
  let server: RunningServer;
  let seeded: ReturnType<typeof seed>;
  const streams: EventStream[] = [];

  async function stream(): Promise<EventStream> {
    const opened = await openEvents(server.url);
    streams.push(opened);
    await opened.next((frame) => frame.event === 'hello');
    return opened;
  }

  async function file(body: Record<string, unknown> = {}): Promise<Suggestion> {
    const response = await postJson(`${server.url}/api/suggestions`, {
      client: 'claude-code',
      target: { journeyId: seeded.frailty },
      commands: settleIn(seeded.lanes.frontstage),
      ...body,
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return (response.body as FileSuggestionResponse).suggestion;
  }

  function decide(id: Id, action: 'accept' | 'reject', body: unknown = {}) {
    return postJson(`${server.url}/api/suggestions/${id}/${action}`, body, {
      Origin: `http://127.0.0.1:${server.port}`,
    });
  }

  beforeEach(async () => {
    store = BlueprintStore.open(':memory:');
    seeded = seed(store);
    server = await startServer({ store, port: 0, pollMs: NO_POLL_MS, now: () => CLOCK });
  });

  afterEach(async () => {
    for (const opened of streams.splice(0)) {
      await opened.close();
    }
    await server.close();
    store.close();
  });

  it('announces a filing no later than its response, with no id line', async () => {
    const events = await stream();
    const response = await postJson(`${server.url}/api/suggestions`, {
      client: 'claude-code',
      target: { journeyId: seeded.frailty },
      commands: settleIn(seeded.lanes.frontstage),
    });
    const respondedAt = performance.now();
    expect(response.status).toBe(201);
    const { suggestion } = response.body as FileSuggestionResponse;

    // The poll is a minute away, so only the write path can have sent this.
    const event = await events.next(isSuggestion, 1000);
    expect(event.text).toBe(
      `event: suggestion\ndata: {"rev":1,"id":"${suggestion.id}",` +
        `"journeyId":"${seeded.frailty}","status":"pending"}`,
    );
    expect(event.id).toBeUndefined();
    expect(event.at).toBeLessThanOrEqual(respondedAt + 100);
    // Filing writes no log entry, so there is no change event.
    expect(events.frames.filter((frame) => frame.event === 'change')).toStrictEqual([]);
  });

  it('announces filing, accepting and rejecting in rev order, after the changes they wrote', async () => {
    const events = await stream();
    const first = await file();
    const second = await file();
    const newJourney = await file({
      target: { newJourney: { serviceId: seeded.serviceId, name: 'Coming home' } },
      commands: [{ type: 'addStage', stage: { id: '$arrive', name: 'Arrive home' } }],
    });
    expect((await decide(first.id, 'accept', { lines: [0, 1] })).status).toBe(200);
    expect((await decide(second.id, 'reject')).status).toBe(200);
    expect((await decide(newJourney.id, 'accept', { lines: [0] })).status).toBe(200);

    const live: unknown[] = [];
    for (let index = 0; index < 9; index += 1) {
      const frame = await events.next(isLive);
      live.push({ event: frame.event, data: frame.data });
    }
    const { entries, frailty } = seeded;
    expect(live).toStrictEqual([
      {
        event: 'suggestion',
        data: { rev: 1, id: first.id, journeyId: frailty, status: 'pending' },
      },
      {
        event: 'suggestion',
        data: { rev: 2, id: second.id, journeyId: frailty, status: 'pending' },
      },
      {
        event: 'suggestion',
        data: { rev: 3, id: newJourney.id, journeyId: newJourney.journeyId, status: 'pending' },
      },
      // Accepting: the log entry's change first, then the suggestion's new status.
      { event: 'change', data: { seq: entries + 1, journeyId: frailty, kind: 'do' } },
      {
        event: 'suggestion',
        data: { rev: 4, id: first.id, journeyId: frailty, status: 'accepted' },
      },
      {
        event: 'suggestion',
        data: { rev: 5, id: second.id, journeyId: frailty, status: 'rejected' },
      },
      // A new journey: the workspace entry that creates it, its draft's entry, then the status.
      { event: 'change', data: { seq: entries + 2, journeyId: null, kind: 'do' } },
      {
        event: 'change',
        data: { seq: entries + 3, journeyId: newJourney.journeyId, kind: 'do' },
      },
      {
        event: 'suggestion',
        data: { rev: 6, id: newJourney.id, journeyId: newJourney.journeyId, status: 'accepted' },
      },
    ]);
  });

  it('sends nothing for a filing, accept or reject that was turned down', async () => {
    const events = await stream();
    const invalid = await postJson(`${server.url}/api/suggestions`, {
      client: 'claude-code',
      target: { journeyId: seeded.frailty },
      commands: [{ type: 'renameStage', stageId: fixtureId(900), name: 'X' }],
    });
    expect(invalid.status).toBe(422);
    const suggestion = await file();
    const noOrigin = await postJson(`${server.url}/api/suggestions/${suggestion.id}/accept`, {
      lines: [0],
    });
    expect(noOrigin.status).toBe(403);
    expect((await decide(suggestion.id, 'accept', { lines: [1] })).status).toBe(422);
    expect((await decide(suggestion.id, 'reject')).status).toBe(200);
    expect((await decide(suggestion.id, 'reject')).status).toBe(409);

    expect((await events.next(isSuggestion)).data).toMatchObject({ rev: 1, status: 'pending' });
    expect((await events.next(isSuggestion)).data).toMatchObject({ rev: 2, status: 'rejected' });
    // Give a stray event the chance to arrive before counting.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events.frames.filter(isLive)).toHaveLength(2);
  });

  it('starts from the rev the store has, so older suggestions are not announced again', async () => {
    await file();
    await file();
    await server.close();
    server = await startServer({ store, port: 0, pollMs: NO_POLL_MS, now: () => CLOCK });
    const events = await stream();
    await file();
    expect((await events.next(isSuggestion)).data).toMatchObject({ rev: 3 });
    expect(events.frames.filter(isSuggestion)).toHaveLength(1);
  });
});

describe('suggestion events and another connection to the same file', () => {
  let dir: string;
  let store: BlueprintStore;
  let other: BlueprintStore;
  let server: RunningServer;
  let events: EventStream | undefined;
  let seeded: ReturnType<typeof seed>;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-suggestions-'));
    const path = join(dir, 'blueprint.sqlite');
    store = BlueprintStore.open(path);
    seeded = seed(store);
    server = await startServer({ store, port: 0, pollMs: POLL_MS, now: () => CLOCK });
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

  /** A suggestion filed straight into the other connection, as another process would. */
  function fileElsewhere(n: number): Suggestion {
    const stageId = fixtureId(910 + n);
    const suggestion: Suggestion = {
      id: fixtureId(920 + n),
      journeyId: seeded.frailty,
      target: { kind: 'draft' },
      commands: [
        {
          type: 'addStage',
          stage: { id: stageId, name: `Stage ${n}`, intendedOutcome: '', order: 0 },
        },
      ],
      summary: [`Add the stage 'Stage ${n}' before 'Stay well'`],
      source: { kind: 'assistant', client: 'claude-code' },
      status: 'pending',
      createdAt: CLOCK,
    };
    const filed = other.fileSuggestion(suggestion);
    if (!filed.ok) {
      throw new Error(filed.error.message);
    }
    return filed.value;
  }

  it('announces a suggestion filed elsewhere within the poll interval', async () => {
    events = await openEvents(server.url);
    await events.next((frame) => frame.event === 'hello');
    const suggestion = fileElsewhere(1);
    const writtenAt = performance.now();

    const event = await events.next(isSuggestion, POLL_MS + POLL_MARGIN_MS + 1000);
    expect(event.data).toStrictEqual({
      rev: 1,
      id: suggestion.id,
      journeyId: seeded.frailty,
      status: 'pending',
    });
    expect(event.at - writtenAt).toBeLessThanOrEqual(POLL_MS + POLL_MARGIN_MS);

    // The server's own reads see it too.
    const list = (await (await fetch(`${server.url}/api/suggestions`)).json()) as {
      rev: number;
      suggestions: Suggestion[];
    };
    expect(list).toStrictEqual({ rev: 1, suggestions: [suggestion] });
  });

  it('announces an accept elsewhere: its change, then the suggestion, in order', async () => {
    events = await openEvents(server.url);
    await events.next((frame) => frame.event === 'hello');
    const first = fileElsewhere(1);
    const second = fileElsewhere(2);
    const accepted = other.acceptSuggestion(first.id, [0], LOCAL_USER, CLOCK);
    expect(accepted.ok).toBe(true);

    // The three writes ran before any poll could, so one poll announces them all: the log's
    // change first, then each suggestion's latest write in rev order.
    const live: unknown[] = [];
    for (let index = 0; index < 3; index += 1) {
      const frame = await events.next(isLive, POLL_MS + POLL_MARGIN_MS + 1000);
      live.push({ event: frame.event, data: frame.data });
    }
    expect(live).toStrictEqual([
      { event: 'change', data: { seq: seeded.entries + 1, journeyId: seeded.frailty, kind: 'do' } },
      {
        event: 'suggestion',
        data: { rev: 2, id: second.id, journeyId: seeded.frailty, status: 'pending' },
      },
      {
        event: 'suggestion',
        data: { rev: 3, id: first.id, journeyId: seeded.frailty, status: 'accepted' },
      },
    ]);
  });
});

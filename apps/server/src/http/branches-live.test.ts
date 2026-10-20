import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LOCAL_USER } from '@journeymapper/model';
import type { Branch, Id, Suggestion } from '@journeymapper/model';
import { fixtureId, IDS } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BlueprintStore } from '../store/index.js';
import type { StoreResult } from '../store/index.js';
import type { BranchResponse, RecordBranchResponse } from './branches.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import type { FileSuggestionResponse } from './suggestions.js';
import { addAction, insertedBranch, openEvents, postJson, WORLD, worldStore } from './testing.js';
import type { EventStream, Frame } from './testing.js';

// Live updates for branches (BRANCH-CONTRACT 4): one `branch` event per branch written or
// discarded, in rev order, with no `id:` line, merged with the log's `change` events and the
// suggestions' events, sent before the write's own response; private means private (an event goes
// out only for a branch the local user may see, and a discard only for one that was visible); and
// branches written through another connection to the same file are picked up by the poll.

const CLOCK = '2026-10-20T09:30:00.000Z';
/** Long enough that a poll never delivers what a test expects from the write path. */
const NO_POLL_MS = 60_000;
/** The poll interval for the tests of branches written elsewhere. */
const POLL_MS = 100;
/** Slack for timers and a busy machine on top of `POLL_MS`. */
const POLL_MARGIN_MS = 400;
const { goHome } = IDS.stages;
const { patient } = IDS.lanes;

const isLive = (frame: Frame): boolean =>
  frame.event === 'change' || frame.event === 'suggestion' || frame.event === 'branch';
const isBranch = (frame: Frame): boolean => frame.event === 'branch';

/** What a branch event says, written out. */
function branchEvent(rev: number, id: Id, status: string): { event: string; data: unknown } {
  return { event: 'branch', data: { rev, id, journeyId: WORLD.discharge, status } };
}

function summary(frames: Frame[]): { event: string | undefined; data: unknown }[] {
  return frames.map((frame) => ({ event: frame.event, data: frame.data }));
}

describe('branch events through the API', () => {
  let store: BlueprintStore;
  let server: RunningServer;
  let origin: string;
  const streams: EventStream[] = [];

  async function stream(): Promise<EventStream> {
    const opened = await openEvents(server.url);
    streams.push(opened);
    await opened.next((frame) => frame.event === 'hello');
    return opened;
  }

  /** Reads the next `count` live frames (change, suggestion or branch) from the stream. */
  async function live(events: EventStream, count: number): Promise<Frame[]> {
    const frames: Frame[] = [];
    for (let index = 0; index < count; index += 1) {
      frames.push(await events.next(isLive, 2000));
    }
    return frames;
  }

  const app = (): Record<string, string> => ({ Origin: origin });

  async function saveAccount(): Promise<Branch> {
    const response = await postJson(
      `${server.url}/api/branches`,
      {
        journeyId: WORLD.discharge,
        authorRole: 'Ward nurse',
        text: 'We ring the family first.',
      },
      app(),
    );
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return (response.body as BranchResponse).branch;
  }

  function record(overrides: Record<string, unknown> = {}) {
    return postJson(
      `${server.url}/api/branches/record`,
      {
        client: 'claude-code',
        journeyId: WORLD.discharge,
        authorRole: 'Ward nurse',
        account: { text: 'We ring the family first.' },
        commands: [{ type: 'removeElement', elementId: IDS.elements.leaveWard }],
        ...overrides,
      },
      {},
    );
  }

  function act(id: Id, action: string, body?: unknown) {
    return body === undefined
      ? fetch(`${server.url}/api/branches/${id}/${action}`, { method: 'POST', headers: app() })
      : postJson(`${server.url}/api/branches/${id}/${action}`, body, app());
  }

  beforeEach(async () => {
    store = worldStore({ release: true });
    server = await startServer({ store, port: 0, pollMs: NO_POLL_MS, now: () => CLOCK });
    origin = `http://127.0.0.1:${server.port}`;
  });

  afterEach(async () => {
    for (const opened of streams.splice(0)) {
      await opened.close();
    }
    await server.close();
    store.close();
  });

  it('announces a save no later than its response, with no id line, and no change event', async () => {
    const events = await stream();
    const response = await postJson(
      `${server.url}/api/branches`,
      { journeyId: WORLD.discharge, authorRole: 'Ward nurse', text: 'x' },
      app(),
    );
    const respondedAt = performance.now();
    expect(response.status).toBe(201);
    const { branch } = response.body as BranchResponse;

    // The poll is a minute away, so only the write path can have sent this.
    const event = await events.next(isBranch, 1000);
    expect(event.text).toBe(
      `event: branch\ndata: {"rev":1,"id":"${branch.id}","journeyId":"${WORLD.discharge}",` +
        `"status":"pending"}`,
    );
    expect(event.id).toBeUndefined();
    expect(event.at).toBeLessThanOrEqual(respondedAt + 100);
    // Branches don't touch the log.
    expect(events.frames.filter((frame) => frame.event === 'change')).toStrictEqual([]);
  });

  it('says hello with the log’s seq only, as before', async () => {
    const events = await openEvents(server.url);
    streams.push(events);
    const hello = await events.next((frame) => frame.event === 'hello');
    expect(hello.text).toBe(`event: hello\ndata: {"seq":${store.readLog().at(-1)?.seq}}`);
    await saveAccount();
    await events.next(isBranch);
    // A second client that connects later also gets only its hello, not the old branch event.
    const later = await openEvents(server.url);
    streams.push(later);
    await later.next((frame) => frame.event === 'hello');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(later.frames.filter(isBranch)).toStrictEqual([]);
  });

  it('announces save, record, adjust, undo, save privately, share and discard, one each, in rev order', async () => {
    const events = await stream();
    const pending = await saveAccount();
    const recorded = await record({
      branchId: pending.id,
      journeyId: undefined,
      authorRole: undefined,
      account: undefined,
    });
    expect(recorded.status, JSON.stringify(recorded.body)).toBe(200);
    expect(
      (
        await act(pending.id, 'commands', {
          commands: [{ type: 'removeElement', elementId: IDS.elements.arriveOnWard }],
        })
      ).status,
    ).toBe(200);
    expect((await act(pending.id, 'undo')).status).toBe(200);
    expect((await act(pending.id, 'save')).status).toBe(200);
    expect((await act(pending.id, 'share')).status).toBe(200);
    const second = (await record().then((response) => response.body)) as RecordBranchResponse;
    expect((await act(second.branch.id, 'discard')).status).toBe(200);

    const frames = await live(events, 8);
    expect(summary(frames)).toStrictEqual([
      branchEvent(1, pending.id, 'pending'),
      branchEvent(2, pending.id, 'draft'),
      branchEvent(3, pending.id, 'draft'),
      branchEvent(4, pending.id, 'draft'),
      branchEvent(5, pending.id, 'private'),
      branchEvent(6, pending.id, 'shared'),
      branchEvent(7, second.branch.id, 'draft'),
      branchEvent(8, second.branch.id, 'discarded'),
    ]);
    for (const frame of frames) {
      expect(frame.id).toBeUndefined();
    }
    expect(store.branchesRev()).toBe(8);
    expect(events.frames.filter(isBranch)).toHaveLength(8);
  });

  it('merges with the log’s changes and the suggestions’ events, each in its own order', async () => {
    const events = await stream();
    const entries = store.readLog().length;
    const release = await postJson(
      `${server.url}/api/journeys/${WORLD.medication}/versions`,
      {},
      app(),
    );
    expect(release.status).toBe(200);
    const filed = await postJson(`${server.url}/api/suggestions`, {
      client: 'claude-code',
      target: { journeyId: WORLD.discharge },
      commands: [{ type: 'addStage', stage: { id: '$late', name: 'Follow up' } }],
    });
    expect(filed.status).toBe(201);
    const suggestion = (filed.body as FileSuggestionResponse).suggestion;
    const pending = await saveAccount();
    const accepted = await postJson(
      `${server.url}/api/suggestions/${suggestion.id}/accept`,
      { lines: [0] },
      app(),
    );
    expect(accepted.status).toBe(200);
    expect((await act(pending.id, 'discard')).status).toBe(200);

    const frames = await live(events, 6);
    expect(summary(frames)).toStrictEqual([
      { event: 'change', data: { seq: entries + 1, journeyId: null, kind: 'do' } },
      {
        event: 'suggestion',
        data: { rev: 1, id: suggestion.id, journeyId: WORLD.discharge, status: 'pending' },
      },
      branchEvent(1, pending.id, 'pending'),
      // Accepting: the log entry's change first, then the suggestion's new status.
      { event: 'change', data: { seq: entries + 2, journeyId: WORLD.discharge, kind: 'do' } },
      {
        event: 'suggestion',
        data: { rev: 2, id: suggestion.id, journeyId: WORLD.discharge, status: 'accepted' },
      },
      branchEvent(2, pending.id, 'discarded'),
    ]);
  });

  it('sends nothing for a write that was turned down', async () => {
    const events = await stream();
    const mine = (await record().then((response) => response.body)) as RecordBranchResponse;
    await events.next(isBranch);
    const noOrigin = await postJson(`${server.url}/api/branches/${mine.branch.id}/share`, {});
    expect(noOrigin.status).toBe(403);
    const unknown = await act(fixtureId(99), 'share');
    expect(unknown.status).toBe(422);
    const invalid = await record({
      commands: [{ type: 'removeElement', elementId: fixtureId(97) }],
    });
    expect(invalid.status).toBe(422);
    const malformed = await postJson(`${server.url}/api/branches`, { journeyId: 1 }, app());
    expect(malformed.status).toBe(400);
    expect((await act(mine.branch.id, 'share')).status).toBe(200);
    expect((await act(mine.branch.id, 'share')).status).toBe(409);
    expect((await act(mine.branch.id, 'discard')).status).toBe(409);

    expect((await events.next(isBranch)).data).toMatchObject({ rev: 2, status: 'shared' });
    // Give a stray event the chance to arrive before counting.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events.frames.filter(isLive)).toHaveLength(2);
  });

  it('starts from the rev the store has, so older branches are not announced again', async () => {
    await saveAccount();
    await saveAccount();
    await server.close();
    server = await startServer({ store, port: 0, pollMs: NO_POLL_MS, now: () => CLOCK });
    origin = `http://127.0.0.1:${server.port}`;
    const events = await stream();
    await saveAccount();
    expect((await events.next(isBranch)).data).toMatchObject({ rev: 3, status: 'pending' });
    expect(events.frames.filter(isBranch)).toHaveLength(1);
  });
});

describe('branch events keep private work private', () => {
  let store: BlueprintStore;
  let server: RunningServer;
  let events: EventStream | undefined;

  /** Makes the server look for writes made behind its back, as the poll would. */
  async function sync(): Promise<void> {
    expect((await fetch(`${server.url}/api/health`)).status).toBe(200);
  }

  async function open(): Promise<EventStream> {
    events = await openEvents(server.url);
    await events.next((frame) => frame.event === 'hello');
    return events;
  }

  /** Someone else's writes, straight into the store: the HTTP API only writes as the local user. */
  const others = {
    save(id: Id): Branch {
      return ok(
        store.saveAccount(
          { journeyId: WORLD.discharge, authorRole: 'GP', text: `Account ${id}.` },
          WORLD.other,
          CLOCK,
          id,
        ),
      );
    },
    adjust(id: Id): Branch {
      return ok(
        store.appendBranchCommands(
          id,
          [addAction(fixtureId(970), 'Say goodbye', goHome, patient, 1)],
          WORLD.other,
        ),
      );
    },
    status(id: Id, status: 'private' | 'shared'): Branch {
      return ok(store.setBranchStatus(id, status, WORLD.other));
    },
    discard(id: Id): void {
      ok(store.discardBranch(id, WORLD.other));
    },
  };

  function ok<T>(result: StoreResult<T>): T {
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    return result.value;
  }

  /** The local user's own writes, straight into the store. */
  function mine(id: Id): Branch {
    return ok(
      store.saveAccount(
        { journeyId: WORLD.discharge, authorRole: 'Ward nurse', text: 'My account.' },
        LOCAL_USER,
        CLOCK,
        id,
      ),
    );
  }

  async function start(): Promise<void> {
    server = await startServer({ store, port: 0, pollMs: NO_POLL_MS, now: () => CLOCK });
  }

  beforeEach(async () => {
    store = worldStore({ release: true });
    await start();
  });

  afterEach(async () => {
    await events?.close();
    events = undefined;
    await server.close();
    store.close();
  });

  it('says nothing of another person’s private work, and announces their share at that write', async () => {
    const stream = await open();
    const hidden = fixtureId(1001);
    const local = fixtureId(1002);
    others.save(hidden); // rev 1: pending
    await sync();
    others.adjust(hidden); // rev 2: draft
    await sync();
    others.status(hidden, 'private'); // rev 3
    await sync();
    mine(local); // rev 4: the local user's own, as ever
    await sync();

    // The first branch event is the local user's: nothing came before it for the hidden branch.
    expect((await stream.next(isBranch, 1000)).data).toStrictEqual({
      rev: 4,
      id: local,
      journeyId: WORLD.discharge,
      status: 'pending',
    });

    others.status(hidden, 'shared'); // rev 5: it becomes visible
    await sync();
    expect((await stream.next(isBranch, 1000)).data).toStrictEqual({
      rev: 5,
      id: hidden,
      journeyId: WORLD.discharge,
      status: 'shared',
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stream.frames.filter(isBranch)).toHaveLength(2);
  });

  it('says nothing when another person discards a draft, and announces the local user’s discards', async () => {
    const stream = await open();
    const theirs = fixtureId(1003);
    const local = fixtureId(1004);
    others.save(theirs);
    others.adjust(theirs); // draft
    others.discard(theirs); // rev 3: deleted, never visible
    await sync();
    mine(local); // rev 4
    await sync();
    const discarded = await postJson(
      `${server.url}/api/branches/${local}/discard`,
      {},
      { Origin: `http://127.0.0.1:${server.port}` },
    );
    expect(discarded.status).toBe(200); // rev 5

    expect(
      summary([await stream.next(isBranch, 1000), await stream.next(isBranch, 1000)]),
    ).toStrictEqual([branchEvent(4, local, 'pending'), branchEvent(5, local, 'discarded')]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stream.frames.filter(isBranch)).toHaveLength(2);
  });

  it('keeps rev order when hidden and visible writes land in one sync', async () => {
    const stream = await open();
    const hiddenOne = fixtureId(1005);
    const declined = fixtureId(1006);
    const local = fixtureId(1007);
    const hiddenTwo = fixtureId(1008);
    const shared = fixtureId(1009);
    others.save(hiddenOne); // rev 1: hidden
    insertedBranch(store, { id: declined, role: 'GP', status: 'declined' }); // rev 2
    mine(local); // rev 3
    others.save(hiddenTwo); // rev 4: hidden
    insertedBranch(store, { id: shared, role: 'GP', status: 'shared' }); // rev 5
    others.adjust(hiddenOne); // rev 6: hidden, still
    await sync();

    const frames: Frame[] = [];
    for (let index = 0; index < 3; index += 1) {
      frames.push(await stream.next(isBranch, 1000));
    }
    expect(summary(frames)).toStrictEqual([
      branchEvent(2, declined, 'declined'),
      branchEvent(3, local, 'pending'),
      branchEvent(5, shared, 'shared'),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stream.frames.filter(isBranch)).toHaveLength(3);
  });

  it('knows which branches were visible when the server started', async () => {
    const hidden = fixtureId(1010);
    const local = fixtureId(1011);
    others.save(hidden);
    others.adjust(hidden);
    others.status(hidden, 'private');
    mine(local);
    await server.close();
    await start();
    const stream = await open();

    // Another person discards what was always private to them: nothing to tell.
    others.discard(hidden);
    await sync();
    // The local user's own pending branch was visible from the start, so its discard is told.
    const discarded = await postJson(
      `${server.url}/api/branches/${local}/discard`,
      {},
      { Origin: `http://127.0.0.1:${server.port}` },
    );
    expect(discarded.status).toBe(200);
    expect((await stream.next(isBranch, 1000)).data).toStrictEqual({
      rev: store.branchesRev(),
      id: local,
      journeyId: WORLD.discharge,
      status: 'discarded',
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(stream.frames.filter(isBranch)).toHaveLength(1);
  });
});

describe('branch events and another connection to the same file', () => {
  let dir: string;
  let store: BlueprintStore;
  /** A second connection to the file, as another process would hold. */
  let other: BlueprintStore;
  let server: RunningServer;
  let events: EventStream | undefined;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-branches-'));
    const path = join(dir, 'blueprint.sqlite');
    store = worldStore({ release: true, path });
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

  function saveElsewhere(n: number): Branch {
    const saved = other.saveAccount(
      { journeyId: WORLD.discharge, authorRole: `Role ${n}`, text: `Account ${n}.` },
      LOCAL_USER,
      CLOCK,
      fixtureId(950 + n),
    );
    if (!saved.ok) {
      throw new Error(saved.error.message);
    }
    return saved.value;
  }

  it('announces a branch written elsewhere within the poll interval', async () => {
    events = await openEvents(server.url);
    await events.next((frame) => frame.event === 'hello');
    const branch = saveElsewhere(1);
    const writtenAt = performance.now();

    const event = await events.next(isBranch, POLL_MS + POLL_MARGIN_MS + 1000);
    expect(event.data).toStrictEqual({
      rev: 1,
      id: branch.id,
      journeyId: WORLD.discharge,
      status: 'pending',
    });
    expect(event.at - writtenAt).toBeLessThanOrEqual(POLL_MS + POLL_MARGIN_MS);

    // The server's own reads see it too.
    const list = (await (await fetch(`${server.url}/api/branches`)).json()) as {
      rev: number;
      branches: Branch[];
    };
    expect(list).toStrictEqual({ rev: 1, branches: [branch] });
  });

  it('merges writes and discards by rev in one poll: each branch’s latest write, and the discard of one already announced', async () => {
    events = await openEvents(server.url);
    await events.next((frame) => frame.event === 'hello');
    const first = saveElsewhere(1); // rev 1: announced by the first poll
    await events.next(isBranch, POLL_MS + POLL_MARGIN_MS + 1000);

    const second = saveElsewhere(2); // rev 2
    const ghost = saveElsewhere(5); // rev 3: written and discarded inside one poll, never seen
    expect(other.discardBranch(ghost.id, LOCAL_USER).ok).toBe(true); // rev 4
    expect(other.discardBranch(first.id, LOCAL_USER).ok).toBe(true); // rev 5
    const third = saveElsewhere(3); // rev 6
    const fourth = saveElsewhere(4); // rev 7

    // All the writes ran before any poll could, so one poll announces them in rev order.
    const frames: Frame[] = [];
    for (let index = 0; index < 4; index += 1) {
      frames.push(await events.next(isBranch, POLL_MS + POLL_MARGIN_MS + 1000));
    }
    expect(summary(frames)).toStrictEqual([
      branchEvent(2, second.id, 'pending'),
      branchEvent(5, first.id, 'discarded'),
      branchEvent(6, third.id, 'pending'),
      branchEvent(7, fourth.id, 'pending'),
    ]);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 2));
    expect(events.frames.filter(isBranch)).toHaveLength(5);
  });

  it('announces a log change, a suggestion and a branch written elsewhere: change, suggestion, branch', async () => {
    events = await openEvents(server.url);
    await events.next((frame) => frame.event === 'hello');
    const entries = store.readLog().length;
    const written = other.execute(
      WORLD.discharge,
      [addAction(fixtureId(960), 'Say goodbye', goHome, patient, 1)],
      LOCAL_USER,
      CLOCK,
    );
    expect(written.ok).toBe(true);
    const suggestion: Suggestion = {
      id: fixtureId(961),
      journeyId: WORLD.discharge,
      target: { kind: 'draft' },
      commands: [
        {
          type: 'addStage',
          stage: { id: fixtureId(962), name: 'Follow up', intendedOutcome: '', order: 3 },
        },
      ],
      summary: ["Add the stage 'Follow up' after 'Go home'"],
      source: { kind: 'assistant', client: 'claude-code' },
      status: 'pending',
      createdAt: CLOCK,
    };
    expect(other.fileSuggestion(suggestion).ok).toBe(true);
    const branch = saveElsewhere(1);

    const frames: Frame[] = [];
    for (let index = 0; index < 3; index += 1) {
      frames.push(await events.next(isLive, POLL_MS + POLL_MARGIN_MS + 1000));
    }
    expect(summary(frames)).toStrictEqual([
      { event: 'change', data: { seq: entries + 1, journeyId: WORLD.discharge, kind: 'do' } },
      {
        event: 'suggestion',
        data: { rev: 1, id: suggestion.id, journeyId: WORLD.discharge, status: 'pending' },
      },
      branchEvent(1, branch.id, 'pending'),
    ]);
  });

  it('keeps announcing in order across polls, and never twice', async () => {
    events = await openEvents(server.url);
    await events.next((frame) => frame.event === 'hello');
    const ids: Id[] = [];
    for (let n = 1; n <= 3; n += 1) {
      ids.push(saveElsewhere(n).id);
      await events.next(isBranch, POLL_MS + POLL_MARGIN_MS + 1000);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 3));
    expect(events.frames.filter(isBranch).map((frame) => frame.data)).toStrictEqual(
      ids.map((id, index) => ({
        rev: index + 1,
        id,
        journeyId: WORLD.discharge,
        status: 'pending',
      })),
    );
  });
});

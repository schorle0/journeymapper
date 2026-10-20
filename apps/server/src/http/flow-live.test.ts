import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { LOCAL_USER, newId } from '@journeymapper/model';
import type { Actor, Id } from '@journeymapper/model';
import { fixtureId, IDS } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BlueprintStore } from '../store/index.js';
import type { DecideProposalResponse, FileProposalResponse } from './proposals.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import { LiveUpdates } from './sse.js';
import {
  callTheFamily,
  insertedBranch,
  openEvents,
  postJson,
  storedProposal,
  WORLD,
  worldStore,
} from './testing.js';
import type { EventStream, Frame } from './testing.js';

// Live updates for the decision flow (DECISION-CONTRACT 4.4): one `flow` event with the new rev
// whenever the flow's one counter has moved past the last rev announced, after the log's `change`
// events and the `branch` events in every sync, with no `id:` line; sent before the write's own
// response; and flow writes made through another connection to the same file are picked up by the
// poll.

const CLOCK = '2026-10-20T09:30:00.000Z';
/** Long enough that a poll never delivers what a test expects from the write path. */
const NO_POLL_MS = 60_000;
/** The poll interval for the tests of flow writes made elsewhere. */
const POLL_MS = 100;
/** Slack for timers and a busy machine on top of `POLL_MS`. */
const POLL_MARGIN_MS = 400;
const { admissionCheck } = IDS.elements;
const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };

const isLive = (frame: Frame): boolean =>
  frame.event === 'change' ||
  frame.event === 'suggestion' ||
  frame.event === 'branch' ||
  frame.event === 'flow';
const isFlow = (frame: Frame): boolean => frame.event === 'flow';

/** What a flow event says, written out. */
function flowEvent(rev: number): { event: string; data: unknown } {
  return { event: 'flow', data: { rev } };
}

function summary(frames: Frame[]): { event: string | undefined; data: unknown }[] {
  return frames.map((frame) => ({ event: frame.event, data: frame.data }));
}

/** The branch events' words: the branch, its status, and the rev. */
function branchEvent(rev: number, id: Id, status: string): { event: string; data: unknown } {
  return { event: 'branch', data: { rev, id, journeyId: WORLD.discharge, status } };
}

describe('flow events through the API', () => {
  let store: BlueprintStore;
  let server: RunningServer;
  let origin: string;
  const streams: EventStream[] = [];
  /** A branch someone else shared before the server started, for proposals to name. */
  const SHARED = fixtureId(500);

  async function stream(): Promise<EventStream> {
    const opened = await openEvents(server.url);
    streams.push(opened);
    await opened.next((frame) => frame.event === 'hello');
    return opened;
  }

  /** Reads the next `count` live frames (change, suggestion, branch or flow) from the stream. */
  async function live(events: EventStream, count: number): Promise<Frame[]> {
    const frames: Frame[] = [];
    for (let index = 0; index < count; index += 1) {
      frames.push(await events.next(isLive, 2000));
    }
    return frames;
  }

  const app = (): Record<string, string> => ({ Origin: origin });

  function proposeAsClaude(overrides: Record<string, unknown> = {}) {
    return postJson(
      `${server.url}/api/proposals`,
      {
        client: 'claude-code',
        journeyId: WORLD.discharge,
        title: 'Call the family first',
        rationale: 'Three people say so.',
        commands: callTheFamily(),
        ...overrides,
      },
      {},
    );
  }

  async function filed(overrides: Record<string, unknown> = {}): Promise<FileProposalResponse> {
    const response = await proposeAsClaude(overrides);
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return response.body as FileProposalResponse;
  }

  function decide(id: Id, body: unknown) {
    return postJson(`${server.url}/api/proposals/${id}/decide`, body, app());
  }

  beforeEach(async () => {
    store = worldStore({ release: true });
    // Shared before the server starts, so the server's starting revs already include it.
    insertedBranch(store, {
      id: SHARED,
      role: 'GP',
      status: 'shared',
      commands: [{ type: 'removeElement', elementId: admissionCheck }],
    });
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

  it('announces a filed proposal no later than its response, with no id line, and no change event', async () => {
    const events = await stream();
    const response = await proposeAsClaude();
    const respondedAt = performance.now();
    expect(response.status).toBe(201);

    // The poll is a minute away, so only the write path can have sent this.
    const event = await events.next(isFlow, 1000);
    expect(event.text).toBe('event: flow\ndata: {"rev":1}');
    expect(event.id).toBeUndefined();
    expect(event.at).toBeLessThanOrEqual(respondedAt + 100);
    // Nothing in the flow touches the log.
    expect(events.frames.filter((frame) => frame.event === 'change')).toStrictEqual([]);
  });

  it('says hello with the log’s seq only, as before, and a later client does not get the old flow event', async () => {
    const events = await openEvents(server.url);
    streams.push(events);
    const hello = await events.next((frame) => frame.event === 'hello');
    expect(hello.text).toBe(`event: hello\ndata: {"seq":${store.readLog().at(-1)?.seq}}`);
    await proposeAsClaude();
    await events.next(isFlow);
    const later = await openEvents(server.url);
    streams.push(later);
    await later.next((frame) => frame.event === 'hello');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(later.frames.filter(isFlow)).toStrictEqual([]);
  });

  it('announces a merge as two changes, the branch and one flow event, in that order, before the answer', async () => {
    const events = await stream();
    const entries = store.readLog().length;
    const proposal = (await filed({ source: { kind: 'branches', branchIds: [SHARED] } })).proposal;
    // Filing: the branch is proposed (its second write, after the insert), and the flow is at rev 1.
    expect(summary(await live(events, 2))).toStrictEqual([
      branchEvent(2, SHARED, 'proposed'),
      flowEvent(1),
    ]);

    const response = await decide(proposal.id, {
      outcome: 'merge',
      rationale: 'Yes.',
      loop: 'single',
    });
    const respondedAt = performance.now();
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect((response.body as DecideProposalResponse).writes).toHaveLength(2);

    const frames = await live(events, 4);
    expect(summary(frames)).toStrictEqual([
      { event: 'change', data: { seq: entries + 1, journeyId: WORLD.discharge, kind: 'do' } },
      { event: 'change', data: { seq: entries + 2, journeyId: null, kind: 'do' } },
      branchEvent(3, SHARED, 'merged'),
      // The decision and the closed proposal each take a rev: one event, at the last.
      flowEvent(3),
    ]);
    for (const frame of frames.slice(0, 2)) {
      expect(frame.id).toBe(String((frame.data as { seq: number }).seq));
    }
    expect(frames[3]?.id).toBeUndefined();
    for (const frame of frames) {
      expect(frame.at).toBeLessThanOrEqual(respondedAt + 100);
    }
    expect(store.flowRev()).toBe(3);
    // Exactly one flow event for the merge, and none other came.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events.frames.filter(isFlow)).toHaveLength(2);
  });

  it('announces a decline, an investigation and its moves, each as one flow event, and no change', async () => {
    const events = await stream();
    const first = (await filed()).proposal;
    const second = (await filed({ title: 'Another' })).proposal;
    expect((await events.next(isFlow)).data).toStrictEqual({ rev: 1 });
    expect((await events.next(isFlow)).data).toStrictEqual({ rev: 2 });

    expect(
      (await decide(first.id, { outcome: 'decline', rationale: 'No.', loop: 'single' })).status,
    ).toBe(200);
    expect((await events.next(isFlow)).data).toStrictEqual({ rev: 4 });

    const investigated = await decide(second.id, {
      outcome: 'investigate',
      rationale: 'Look.',
      loop: 'single',
      investigation: { hypothesis: 'h', ownerRole: 'r' },
    });
    expect(investigated.status, JSON.stringify(investigated.body)).toBe(200);
    // The decision and the investigation: two revs, one event.
    expect((await events.next(isFlow)).data).toStrictEqual({ rev: 6 });

    const opened = await postJson(
      `${server.url}/api/investigations`,
      { journeyId: WORLD.discharge, elementId: admissionCheck, hypothesis: 'x', ownerRole: 'y' },
      app(),
    );
    expect(opened.status).toBe(201);
    expect((await events.next(isFlow)).data).toStrictEqual({ rev: 7 });
    const id = (opened.body as { investigation: { id: Id } }).investigation.id;
    const moved = await postJson(
      `${server.url}/api/investigations/${id}/status`,
      { status: 'reporting' },
      app(),
    );
    expect(moved.status).toBe(200);
    expect((await events.next(isFlow)).data).toStrictEqual({ rev: 8 });

    const edited = await filed({ title: 'Third' });
    const edit = await postJson(
      `${server.url}/api/proposals/${edited.proposal.id}/edit`,
      { title: 'Third, changed' },
      app(),
    );
    expect(edit.status).toBe(200);
    expect((await events.next(isFlow)).data).toStrictEqual({ rev: 9 });
    expect((await events.next(isFlow)).data).toStrictEqual({ rev: 10 });
    expect(events.frames.filter((frame) => frame.event === 'change')).toStrictEqual([]);
  });

  it('announces the board summary and the gap labels, and the app’s removal of the summary', async () => {
    const events = await stream();
    const narrative = await postJson(
      `${server.url}/api/journeys/${WORLD.discharge}/narrative`,
      { client: 'claude-code', text: 'Steady.' },
      {},
    );
    expect(narrative.status).toBe(200);
    expect((await events.next(isFlow)).data).toStrictEqual({ rev: 1 });

    const cleared = await postJson(
      `${server.url}/api/journeys/${WORLD.discharge}/narrative/clear`,
      {},
      app(),
    );
    expect(cleared.status).toBe(200);
    // A removal moves the counter on too.
    expect((await events.next(isFlow)).data).toStrictEqual({ rev: 2 });

    const gaps = (await (
      await fetch(`${server.url}/api/journeys/${WORLD.discharge}/gaps`)
    ).json()) as { gaps: { gap: { id: Id } }[] };
    const labels = await postJson(
      `${server.url}/api/journeys/${WORLD.discharge}/gap-labels`,
      {
        client: 'claude-code',
        labels: [{ gapId: gaps.gaps[0]?.gap.id, label: 'Admission' }],
      },
      {},
    );
    expect(labels.status, JSON.stringify(labels.body)).toBe(200);
    expect((await events.next(isFlow)).data).toStrictEqual({ rev: 3 });
  });

  it('announces evidence as a change, and not as a flow event', async () => {
    const events = await stream();
    const entries = store.readLog().length;
    const response = await postJson(
      `${server.url}/api/journeys/${WORLD.discharge}/evidence`,
      {
        client: 'claude-code',
        attachedTo: admissionCheck,
        strength: 'anecdote',
        summary: 'Two nurses said so.',
        source: 'Ward huddle',
      },
      {},
    );
    expect(response.status).toBe(201);
    const change = await events.next(isLive);
    expect(change.data).toStrictEqual({ seq: entries + 1, journeyId: WORLD.discharge, kind: 'do' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events.frames.filter(isFlow)).toStrictEqual([]);
    expect(store.flowRev()).toBe(0);
  });

  it('sends nothing for a write that was turned down', async () => {
    const events = await stream();
    const proposal = (await filed()).proposal;
    await events.next(isFlow);
    const noOrigin = await postJson(
      `${server.url}/api/proposals/${proposal.id}/decide`,
      { outcome: 'decline', rationale: 'No.', loop: 'single' },
      {},
    );
    expect(noOrigin.status).toBe(403);
    const unknown = await decide(fixtureId(99), {
      outcome: 'decline',
      rationale: 'No.',
      loop: 'single',
    });
    expect(unknown.status).toBe(422);
    const blank = await decide(proposal.id, { outcome: 'decline', rationale: ' ', loop: 'single' });
    expect(blank.status).toBe(422);
    const malformed = await decide(proposal.id, { outcome: 'approve' });
    expect(malformed.status).toBe(400);
    const invalid = await proposeAsClaude({ title: '' });
    expect(invalid.status).toBe(422);
    const clear = await postJson(
      `${server.url}/api/journeys/${WORLD.discharge}/narrative/clear`,
      {},
      app(),
    );
    expect(clear.status).toBe(422);
    const tested = await postJson(
      `${server.url}/api/journeys/${WORLD.discharge}/evidence`,
      {
        client: 'claude-code',
        attachedTo: admissionCheck,
        strength: 'tested',
        summary: 'x',
        source: 'y',
      },
      {},
    );
    expect(tested.status).toBe(422);
    // A good write after them is the next thing announced, at the next rev: the decision and the
    // closed proposal each take one.
    expect(
      (await decide(proposal.id, { outcome: 'decline', rationale: 'No.', loop: 'single' })).status,
    ).toBe(200);
    expect(summary([await events.next(isLive)])).toStrictEqual([flowEvent(3)]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events.frames.filter(isLive).map((frame) => frame.data)).toStrictEqual([
      { rev: 1 },
      { rev: 3 },
    ]);
  });

  it('starts from the rev the store has, so older flow writes are not announced again', async () => {
    storedProposal(store);
    storedProposal(store, { title: 'Another' });
    await server.close();
    server = await startServer({ store, port: 0, pollMs: NO_POLL_MS, now: () => CLOCK });
    origin = `http://127.0.0.1:${server.port}`;
    const events = await stream();
    await proposeAsClaude({ title: 'Third' });
    expect((await events.next(isFlow)).data).toStrictEqual({ rev: 3 });
    expect(events.frames.filter(isFlow)).toHaveLength(1);
  });

  it('remembers the last flow rev it announced: the store’s at the start, then each one it sends', () => {
    // A stream that connects syncs before it is added, so only the live object itself shows
    // where it started.
    storedProposal(store);
    storedProposal(store, { title: 'Another' });
    const live = new LiveUpdates(store, { pollMs: NO_POLL_MS, pingMs: NO_POLL_MS });
    try {
      expect(live.lastFlowRev).toBe(2);
      live.sync();
      expect(live.lastFlowRev).toBe(2);
      storedProposal(store, { title: 'Third' });
      expect(live.lastFlowRev).toBe(2);
      live.sync();
      expect(live.lastFlowRev).toBe(3);
    } finally {
      live.close();
    }
  });

  it('sends the same flow event to every open stream', async () => {
    const first = await stream();
    const second = await stream();
    await proposeAsClaude();
    expect((await first.next(isFlow)).data).toStrictEqual({ rev: 1 });
    expect((await second.next(isFlow)).data).toStrictEqual({ rev: 1 });
  });
});

describe('flow events and another connection to the same file', () => {
  let dir: string;
  let store: BlueprintStore;
  /** A second connection to the file, as another process would hold. */
  let other: BlueprintStore;
  let server: RunningServer;
  let events: EventStream | undefined;
  const SHARED = fixtureId(500);

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-flow-'));
    const path = join(dir, 'blueprint.sqlite');
    store = worldStore({ release: true, path });
    insertedBranch(store, { id: SHARED, role: 'GP', status: 'shared' });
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

  async function connect(): Promise<EventStream> {
    events = await openEvents(server.url);
    await events.next((frame) => frame.event === 'hello');
    return events;
  }

  function summariseElsewhere(text: string): void {
    const written = other.setNarrative(WORLD.discharge, text, CLAUDE, CLOCK);
    if (!written.ok) {
      throw new Error(written.error.message);
    }
  }

  it('announces a flow write made elsewhere within the poll interval', async () => {
    const stream = await connect();
    summariseElsewhere('Steady.');
    const writtenAt = performance.now();

    const event = await stream.next(isFlow, POLL_MS + POLL_MARGIN_MS + 1000);
    expect(event.data).toStrictEqual({ rev: 1 });
    expect(event.id).toBeUndefined();
    expect(event.at - writtenAt).toBeLessThanOrEqual(POLL_MS + POLL_MARGIN_MS);
    // The server's own reads see it too.
    const flow = (await (await fetch(`${server.url}/api/flow`)).json()) as { rev: number };
    expect(flow.rev).toBe(1);
  });

  it('announces several writes made within one poll as one event, at the last rev', async () => {
    const stream = await connect();
    summariseElsewhere('One.');
    summariseElsewhere('Two.');
    const filedElsewhere = other.fileProposal(
      {
        journeyId: WORLD.discharge,
        title: 'Call the family first',
        rationale: 'Three people say so.',
        source: { kind: 'assistant' },
        commands: callTheFamily(),
        evidenceIds: [],
      },
      CLAUDE,
      CLOCK,
      newId,
    );
    expect(filedElsewhere.ok).toBe(true);
    expect(other.clearNarrative(WORLD.discharge).ok).toBe(true);
    expect(other.flowRev()).toBe(4);

    // All the writes ran before any poll could, so one poll announces them.
    expect((await stream.next(isFlow, POLL_MS + POLL_MARGIN_MS + 1000)).data).toStrictEqual({
      rev: 4,
    });
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 3));
    expect(stream.frames.filter(isFlow)).toHaveLength(1);
  });

  it('announces a merge made elsewhere as two changes, the branch and the flow, in that order', async () => {
    const stream = await connect();
    const entries = store.readLog().length;
    const proposal = other.fileProposal(
      {
        journeyId: WORLD.discharge,
        title: 'Call the family first',
        rationale: 'Three people say so.',
        source: { kind: 'branches', branchIds: [SHARED] },
        commands: callTheFamily(),
        evidenceIds: [],
      },
      CLAUDE,
      CLOCK,
      newId,
    );
    if (!proposal.ok) {
      throw new Error(proposal.error.message);
    }
    const merged = other.decideProposal(
      proposal.value.proposal.id,
      { outcome: 'merge', rationale: 'Yes.', loop: 'single' },
      LOCAL_USER,
      CLOCK,
      newId,
    );
    expect(merged.ok, JSON.stringify(merged)).toBe(true);

    const frames: Frame[] = [];
    for (let index = 0; index < 4; index += 1) {
      frames.push(await stream.next(isLive, POLL_MS + POLL_MARGIN_MS + 1000));
    }
    expect(summary(frames)).toStrictEqual([
      { event: 'change', data: { seq: entries + 1, journeyId: WORLD.discharge, kind: 'do' } },
      { event: 'change', data: { seq: entries + 2, journeyId: null, kind: 'do' } },
      // The branch was written twice here, proposed then merged: one event, at its latest.
      branchEvent(3, SHARED, 'merged'),
      flowEvent(3),
    ]);
  });

  it('sends no flow event for a log entry or a branch written elsewhere', async () => {
    const stream = await connect();
    const written = other.execute(
      WORLD.discharge,
      [
        {
          type: 'addEvidence',
          evidence: {
            id: fixtureId(950),
            attachedTo: admissionCheck,
            strength: 'anecdote',
            summary: 'Two nurses said so.',
            source: 'Ward huddle',
            addedBy: CLAUDE,
            addedAt: CLOCK,
          },
        },
      ],
      CLAUDE,
      CLOCK,
    );
    expect(written.ok).toBe(true);
    const saved = other.saveAccount(
      { journeyId: WORLD.discharge, authorRole: 'Nurse', text: 'Account.' },
      LOCAL_USER,
      CLOCK,
      fixtureId(951),
    );
    expect(saved.ok).toBe(true);
    await stream.next((frame) => frame.event === 'branch', POLL_MS + POLL_MARGIN_MS + 1000);
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 2));
    expect(stream.frames.filter(isFlow)).toStrictEqual([]);
  });

  it('keeps announcing in order across polls, and never twice', async () => {
    const stream = await connect();
    for (let n = 1; n <= 3; n += 1) {
      summariseElsewhere(`Summary ${n}.`);
      await stream.next(isFlow, POLL_MS + POLL_MARGIN_MS + 1000);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS * 3));
    expect(stream.frames.filter(isFlow).map((frame) => frame.data)).toStrictEqual([
      { rev: 1 },
      { rev: 2 },
      { rev: 3 },
    ]);
  });
});

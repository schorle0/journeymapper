import { boardData, LOCAL_USER, newId } from '@journeymapper/model';
import type { Actor, Id } from '@journeymapper/model';
import { fixtureId, IDS } from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { loadSeed } from '../seed/load.js';
import { BlueprintStore } from '../store/index.js';
import type { GapsResponse } from './gaps.js';
import type {
  AddEvidenceResponse,
  BoardResponse,
  GapLabelsResponse,
  NarrativeResponse,
} from './journey-flow.js';
import type { ErrorBody } from './respond.js';
import { startServer } from './server.js';
import type { RunningServer } from './server.js';
import {
  addAction,
  everythingIn,
  getJson,
  insertedBranch,
  MEDICATION,
  postJson,
  rawRequest,
  releasedMedication,
  storedProposal,
  WORLD,
  worldStore,
} from './testing.js';

// The routes that hang off a journey in the decision flow, against a real server on a free port
// (DECISION-CONTRACT 4.1 and 4.3): Claude's evidence, board summary and gap labels (each open to
// any client and each marked as Claude's), the app's removal of the summary, and the board. Every
// status and code with the store's words, and what each write leaves alone.

const CLOCK = '2026-10-20T09:30:00.000Z';
const DEV_ORIGIN = 'http://localhost:5173';
const { arrive } = IDS.stages;
const { ward } = IDS.lanes;
const { admissionCheck, bookTransport } = IDS.elements;
const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };
const SETUP: Actor = { kind: 'assistant', client: 'test-setup' };

let store: BlueprintStore;
let server: RunningServer;
let origin: string;
let clock = CLOCK;

beforeEach(async () => {
  clock = CLOCK;
  store = worldStore({ release: true });
  server = await startServer({
    store,
    port: 0,
    now: () => clock,
    pollMs: 60_000,
    extraOrigins: [DEV_ORIGIN],
  });
  origin = `http://127.0.0.1:${server.port}`;
});

afterEach(async () => {
  await server.close();
  store.close();
});

function errorOf(body: unknown): ErrorBody['error'] {
  return (body as ErrorBody).error;
}

function defined<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${what}.`);
  }
  return value;
}

/** A POST with a JSON body and no Origin, as the MCP server's client sends it. */
function postClaude(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: unknown }> {
  return postJson(`${server.url}${path}`, body, headers);
}

/** Two shared branches that remove the admission check, and one that renames it: three gaps. */
async function gaps(): Promise<GapsResponse['gaps']> {
  insertedBranch(store, {
    id: fixtureId(500),
    role: 'GP',
    status: 'shared',
    createdAt: '2026-10-18T09:00:00.000Z',
    commands: [{ type: 'removeElement', elementId: admissionCheck }],
  });
  insertedBranch(store, {
    id: fixtureId(501),
    role: 'Carers',
    status: 'shared',
    createdAt: '2026-10-18T10:00:00.000Z',
    commands: [
      { type: 'removeElement', elementId: admissionCheck },
      addAction(fixtureId(701), 'Phone the family', arrive, ward, 0),
    ],
  });
  insertedBranch(store, {
    id: fixtureId(502),
    role: 'Porter',
    status: 'shared',
    createdAt: '2026-10-18T11:00:00.000Z',
    commands: [
      { type: 'updateElement', elementId: bookTransport, patch: { title: 'Book the ride' } },
    ],
  });
  return (await currentGaps()).gaps;
}

async function currentGaps(): Promise<GapsResponse> {
  const response = await getJson(`${server.url}/api/journeys/${WORLD.discharge}/gaps`);
  expect(response.status).toBe(200);
  return response.body as GapsResponse;
}

// --- Evidence ----------------------------------------------------------------------------------

function evidenceBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    client: 'claude-code',
    attachedTo: admissionCheck,
    strength: 'quantitative',
    summary: 'Three audits found the check was skipped on 40% of arrivals.',
    source: 'Ward audit, March',
    ...overrides,
  };
}

const evidencePath = (journeyId: Id = WORLD.discharge): string =>
  `/api/journeys/${journeyId}/evidence`;

describe('POST /api/journeys/:journeyId/evidence', () => {
  it('201 with the evidence as Claude’s, and one log entry that changes no draft and no version', async () => {
    clock = '2026-10-20T10:00:00.000Z';
    const before = everythingIn(store);
    const response = await postClaude(
      evidencePath(),
      evidenceBody({ summary: '  Skipped often. ' }),
    );
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    const { evidence, write } = response.body as AddEvidenceResponse;

    expect(Object.keys(response.body as object).sort()).toStrictEqual(['evidence', 'write']);
    expect(evidence).toStrictEqual({
      id: evidence.id,
      attachedTo: admissionCheck,
      strength: 'quantitative',
      summary: 'Skipped often.',
      source: 'Ward audit, March',
      addedBy: CLAUDE,
      addedAt: '2026-10-20T10:00:00.000Z',
    });
    expect(evidence.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);

    const after = everythingIn(store);
    // Exactly one entry, by the assistant, holding exactly one addEvidence.
    expect(after.log).toHaveLength(before.log.length + 1);
    const entry = defined(after.log.at(-1), 'the new entry');
    expect(entry).toMatchObject({
      seq: before.log.length + 1,
      at: '2026-10-20T10:00:00.000Z',
      actor: CLAUDE,
      journeyId: WORLD.discharge,
      kind: 'do',
      commands: [{ type: 'addEvidence', evidence }],
    });
    expect(entry.commands).toHaveLength(1);
    expect(write).toStrictEqual({
      seq: entry.seq,
      journeyId: WORLD.discharge,
      kind: 'do',
      events: write.events,
      undo: { canUndo: false, canRedo: false },
    });
    expect(write.events.length).toBeGreaterThan(0);

    // The draft and every version are exactly as before; only the evidence record is new.
    const was = defined(before.state.journeys[WORLD.discharge], 'the journey');
    const now = defined(after.state.journeys[WORLD.discharge], 'the journey');
    expect(now.draft).toStrictEqual(was.draft);
    expect(after.state.versions).toStrictEqual(before.state.versions);
    expect(now.records).toStrictEqual({
      ...was.records,
      evidence: { ...was.records.evidence, [evidence.id]: evidence },
    });
    expect({ ...after.state, journeys: undefined }).toStrictEqual({
      ...before.state,
      journeys: undefined,
    });
    // No other table moved.
    expect(after.branches).toStrictEqual(before.branches);
    expect(after.suggestions).toStrictEqual(before.suggestions);
    expect(after.flow).toStrictEqual(before.flow);
  });

  it('gives each piece of evidence an id of its own', async () => {
    const first = (await postClaude(evidencePath(), evidenceBody())).body as AddEvidenceResponse;
    const second = (await postClaude(evidencePath(), evidenceBody())).body as AddEvidenceResponse;
    expect(first.evidence.id).not.toBe(second.evidence.id);
    expect(Object.keys(store.getJourney(WORLD.discharge)?.records.evidence ?? {})).toHaveLength(2);
  });

  it.each(['assumption', 'anecdote', 'qualitative', 'quantitative'])(
    'takes the strength %s',
    async (strength) => {
      const response = await postClaude(evidencePath(), evidenceBody({ strength }));
      expect(response.status).toBe(201);
      expect((response.body as AddEvidenceResponse).evidence.strength).toBe(strength);
    },
  );

  it('422 INVALID_COMMAND for tested evidence, which comes from a person, and writes nothing', async () => {
    const before = everythingIn(store);
    const response = await postClaude(evidencePath(), evidenceBody({ strength: 'tested' }));
    expect(response.status).toBe(422);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'INVALID_COMMAND',
      message: 'Claude can add evidence up to quantitative. Tested evidence comes from a person.',
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('422 INVALID_COMMAND for a strength it does not know', async () => {
    const before = everythingIn(store);
    const response = await postClaude(evidencePath(), evidenceBody({ strength: 'rumour' }));
    expect(response.status).toBe(422);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'INVALID_COMMAND',
      message:
        'The strength "rumour" isn\'t one Claude can give. Choose assumption, anecdote, qualitative or quantitative.',
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('keeps the limits on the summary (2,000) and the source (500), counted after trimming', async () => {
    const longest = await postClaude(
      evidencePath(),
      evidenceBody({ summary: `  ${'s'.repeat(2_000)}  `, source: ` ${'r'.repeat(500)} ` }),
    );
    expect(longest.status, JSON.stringify(longest.body)).toBe(201);
    const { evidence } = longest.body as AddEvidenceResponse;
    expect(evidence.summary).toBe('s'.repeat(2_000));
    expect(evidence.source).toBe('r'.repeat(500));

    const before = everythingIn(store);
    const cases: [string, Record<string, unknown>, string][] = [
      [
        'a summary that is too long',
        evidenceBody({ summary: 's'.repeat(2_001) }),
        'The summary has 2,001 characters, and the most is 2,000. Shorten it, then send it again.',
      ],
      [
        'a source that is too long',
        evidenceBody({ source: 'r'.repeat(501) }),
        'The source has 501 characters, and the most is 500. Shorten it, then send it again.',
      ],
      [
        'a blank summary',
        evidenceBody({ summary: ' \n ' }),
        'The summary is blank. Say what the evidence shows, then send it again.',
      ],
      [
        'a blank source',
        evidenceBody({ source: '' }),
        'The source is blank. Say where the evidence comes from, for example "Ward audit, March".',
      ],
    ];
    for (const [what, body, message] of cases) {
      const response = await postClaude(evidencePath(), body);
      expect(response.status, what).toBe(422);
      expect(errorOf(response.body), what).toStrictEqual({ code: 'INVALID_COMMAND', message });
    }
    expect(everythingIn(store)).toStrictEqual(before);
  });

  describe('what it may attach to', () => {
    async function attach(attachedTo: string, journeyId: Id = WORLD.discharge) {
      return postClaude(evidencePath(journeyId), evidenceBody({ attachedTo }));
    }

    it('201 for an element or a stage of the draft or the official version', async () => {
      store.execute(
        WORLD.discharge,
        [addAction(fixtureId(960), 'Phone', arrive, ward, 1)],
        SETUP,
        CLOCK,
      );
      const targets: [string, Id][] = [
        ['an element of both', admissionCheck],
        // Removed from the draft after the release, so only version 1 has it.
        ['an element only the official version has', bookTransport],
        ['an element only the draft has', fixtureId(960)],
        ['a stage', arrive],
      ];
      for (const [what, id] of targets) {
        const response = await attach(id);
        expect(response.status, `${what}: ${JSON.stringify(response.body)}`).toBe(201);
        expect((response.body as AddEvidenceResponse).evidence.attachedTo).toBe(id);
      }
    });

    it('201 for a gap of the journey now, and 422 once its branches are declined', async () => {
      const [gap] = await gaps();
      const gapId = defined(gap, 'a gap').gap.id;
      expect((await attach(gapId)).status).toBe(201);

      // They are in a proposal first, which keeps the gap (B61); declined, it is gone.
      const proposal = storedProposal(store, {
        source: { kind: 'branches', branchIds: [fixtureId(500), fixtureId(501), fixtureId(502)] },
      });
      expect((await attach(gapId)).status).toBe(201);
      const declined = store.decideProposal(
        proposal.id,
        { outcome: 'decline', rationale: 'No.', loop: 'single' },
        LOCAL_USER,
        CLOCK,
        newId,
      );
      expect(declined.ok, JSON.stringify(declined)).toBe(true);
      const gone = await attach(gapId);
      expect(gone.status).toBe(422);
      expect(errorOf(gone.body)).toStrictEqual({
        code: 'NOT_FOUND',
        message: `There is nothing with the id ${gapId} in "Discharge" that evidence can attach to.`,
      });
    });

    it('201 for a proposal, a decision and an investigation of the journey', async () => {
      const proposal = storedProposal(store);
      const other = storedProposal(store, { title: 'Another' });
      const decided = store.decideProposal(
        other.id,
        { outcome: 'decline', rationale: 'No.', loop: 'single' },
        LOCAL_USER,
        CLOCK,
        newId,
      );
      const opened = store.openInvestigation(
        { journeyId: WORLD.discharge, elementId: admissionCheck, hypothesis: 'h', ownerRole: 'r' },
        CLOCK,
        newId(),
      );
      if (!decided.ok || !opened.ok) {
        throw new Error('The flow failed to build.');
      }
      for (const id of [proposal.id, decided.value.decision.id, opened.value.id]) {
        const response = await attach(id);
        expect(response.status, id).toBe(201);
      }
    });

    it('422 NOT_FOUND for anything else, with the journey’s name', async () => {
      releasedMedication(store);
      await gaps();
      const own = storedProposal(store);
      const there = [
        ['an id that is nothing', fixtureId(99)],
        ['text that is no id', 'nope'],
        ['an id from Object’s prototype', 'constructor'],
        ['a lane', IDS.lanes.ward],
        ['a version', WORLD.version],
        ['the journey itself', WORLD.discharge],
        ['a step of another journey', MEDICATION.element],
        ['a stage of another journey', MEDICATION.stage],
      ] as const;
      const before = everythingIn(store);
      for (const [what, id] of there) {
        const response = await attach(id);
        expect(response.status, what).toBe(422);
        expect(errorOf(response.body), what).toStrictEqual({
          code: 'NOT_FOUND',
          message: `There is nothing with the id ${id} in "Discharge" that evidence can attach to.`,
        });
      }
      // And the other way: this journey's things are nothing in "Medication".
      for (const id of [admissionCheck, arrive, own.id]) {
        const response = await attach(id, WORLD.medication);
        expect(response.status, id).toBe(422);
        expect(errorOf(response.body).message).toBe(
          `There is nothing with the id ${id} in "Medication" that evidence can attach to.`,
        );
      }
      expect(everythingIn(store)).toStrictEqual(before);
    });

    it('does not attach to a proposal, a decision or an investigation of another journey', async () => {
      releasedMedication(store);
      const medicine = store.fileProposal(
        {
          journeyId: WORLD.medication,
          title: 'Rename the check',
          rationale: 'It is a list.',
          source: { kind: 'assistant' },
          commands: [
            {
              type: 'updateElement',
              elementId: MEDICATION.element,
              patch: { title: 'Check the medicines list' },
            },
          ],
          evidenceIds: [],
        },
        SETUP,
        CLOCK,
        newId,
      );
      const second = store.fileProposal(
        {
          journeyId: WORLD.medication,
          title: 'Rename it again',
          rationale: 'Still a list.',
          source: { kind: 'assistant' },
          commands: [
            {
              type: 'updateElement',
              elementId: MEDICATION.element,
              patch: { title: 'Check the full list' },
            },
          ],
          evidenceIds: [],
        },
        SETUP,
        CLOCK,
        newId,
      );
      if (!medicine.ok || !second.ok) {
        throw new Error('The proposals failed to file.');
      }
      const decided = store.decideProposal(
        second.value.proposal.id,
        { outcome: 'decline', rationale: 'No.', loop: 'single' },
        LOCAL_USER,
        CLOCK,
        newId,
      );
      const opened = store.openInvestigation(
        {
          journeyId: WORLD.medication,
          elementId: MEDICATION.element,
          hypothesis: 'h',
          ownerRole: 'r',
        },
        CLOCK,
        newId(),
      );
      if (!decided.ok || !opened.ok) {
        throw new Error('The flow failed to build.');
      }
      const theirs = [medicine.value.proposal.id, decided.value.decision.id, opened.value.id];
      for (const id of theirs) {
        const response = await attach(id);
        expect(response.status, id).toBe(422);
        expect(errorOf(response.body).code).toBe('NOT_FOUND');
        // Their own journey takes them.
        expect((await attach(id, WORLD.medication)).status, id).toBe(201);
      }
    });
  });

  it('422 NOT_FOUND for a journey that does not exist', async () => {
    const before = everythingIn(store);
    const response = await postClaude(evidencePath(fixtureId(99)), evidenceBody());
    expect(response.status).toBe(422);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'NOT_FOUND',
      message: `There is no journey with the id ${fixtureId(99)}. Check the id and try again.`,
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it.each([
    ['an array', []],
    ['text', 'hello'],
    ['null', null],
    ['no client', evidenceBody({ client: undefined })],
    ['a client that is blank', evidenceBody({ client: '' })],
    ['a client of 65 characters', evidenceBody({ client: 'c'.repeat(65) })],
    ['no attachedTo', evidenceBody({ attachedTo: undefined })],
    ['an attachedTo that is a number', evidenceBody({ attachedTo: 7 })],
    ['no strength', evidenceBody({ strength: undefined })],
    ['a strength that is a number', evidenceBody({ strength: 3 })],
    ['no summary', evidenceBody({ summary: undefined })],
    ['a summary that is null', evidenceBody({ summary: null })],
    ['no source', evidenceBody({ source: undefined })],
    ['a source that is a list', evidenceBody({ source: ['a'] })],
    ['a key the server does not use', evidenceBody({ addedBy: { kind: 'person' } })],
    ['an id of its own', evidenceBody({ id: fixtureId(9) })],
  ])('400 BAD_REQUEST for a body with %s', async (_what, body) => {
    const before = everythingIn(store);
    const response = await postClaude(evidencePath(), body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('"attachedTo"');
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('works without an Origin header, with the dev server’s, and with the app’s; 403 from elsewhere', async () => {
    for (const headers of [{}, { Origin: DEV_ORIGIN }, { Origin: origin }] as Record<
      string,
      string
    >[]) {
      const response = await postClaude(evidencePath(), evidenceBody(), headers);
      expect(response.status, JSON.stringify(headers)).toBe(201);
    }
    const before = everythingIn(store);
    const wrong = await postClaude(evidencePath(), evidenceBody(), {
      Origin: 'http://evil.example',
    });
    expect(wrong.status).toBe(403);
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('400 for a body that is not JSON, and 415 for one not sent as JSON', async () => {
    const broken = await rawRequest(server.port, {
      method: 'POST',
      path: evidencePath(),
      headers: { 'Content-Type': 'application/json' },
      body: '{"client":',
    });
    expect(broken.status).toBe(400);
    const plain = await rawRequest(server.port, {
      method: 'POST',
      path: evidencePath(),
      headers: { 'Content-Type': 'text/plain' },
      body: '{}',
    });
    expect(plain.status).toBe(415);
  });
});

// --- The board summary -------------------------------------------------------------------------

const narrativePath = (journeyId: Id = WORLD.discharge): string =>
  `/api/journeys/${journeyId}/narrative`;

describe('POST /api/journeys/:journeyId/narrative', () => {
  it('200 with the summary as Claude’s, in the narratives table only', async () => {
    clock = '2026-10-20T10:00:00.000Z';
    const before = everythingIn(store);
    const response = await postClaude(narrativePath(), {
      client: 'claude-desktop',
      text: '  Discharge is steady. Two gaps are ready for a proposal.  ',
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body).toStrictEqual({
      narrative: {
        journeyId: WORLD.discharge,
        text: 'Discharge is steady. Two gaps are ready for a proposal.',
        author: { kind: 'assistant', client: 'claude-desktop' },
        writtenAt: '2026-10-20T10:00:00.000Z',
      },
    } satisfies NarrativeResponse);
    const after = everythingIn(store);
    expect(store.getNarrative(WORLD.discharge)).toStrictEqual(
      (response.body as NarrativeResponse).narrative,
    );
    expect({ ...after, flow: undefined }).toStrictEqual({ ...before, flow: undefined });
    expect(after.flow).toStrictEqual({
      ...before.flow,
      rev: 1,
      narratives: [(response.body as NarrativeResponse).narrative],
    });
  });

  it('replaces the summary each time, one per journey', async () => {
    await postClaude(narrativePath(), { client: 'claude-code', text: 'First.' });
    clock = '2026-10-20T11:00:00.000Z';
    const second = await postClaude(narrativePath(), { client: 'claude-code', text: 'Second.' });
    expect(second.status).toBe(200);
    expect(store.listNarratives().map((narrative) => narrative.text)).toStrictEqual(['Second.']);
    expect(store.flowRev()).toBe(2);
  });

  it('keeps the limit of 4,000 characters, counted after trimming', async () => {
    const longest = await postClaude(narrativePath(), {
      client: 'claude-code',
      text: ` ${'t'.repeat(4_000)} `,
    });
    expect(longest.status).toBe(200);
    const before = everythingIn(store);
    const tooLong = await postClaude(narrativePath(), {
      client: 'claude-code',
      text: 't'.repeat(4_001),
    });
    expect(tooLong.status).toBe(422);
    expect(errorOf(tooLong.body)).toStrictEqual({
      code: 'INVALID_COMMAND',
      message:
        'The board summary has 4,001 characters, and the most is 4,000. Shorten it, then send it again.',
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it("422 with the store's words for a blank summary and a journey that does not exist", async () => {
    const before = everythingIn(store);
    const blank = await postClaude(narrativePath(), { client: 'claude-code', text: ' \n' });
    expect(blank.status).toBe(422);
    expect(errorOf(blank.body)).toStrictEqual({
      code: 'INVALID_COMMAND',
      message: 'The board summary is blank. Write a short summary for leaders, then send it again.',
    });
    const missing = await postClaude(narrativePath(fixtureId(99)), {
      client: 'claude-code',
      text: 'x',
    });
    expect(missing.status).toBe(422);
    expect(errorOf(missing.body)).toStrictEqual({
      code: 'NOT_FOUND',
      message: `There is no journey with the id ${fixtureId(99)}. Check the id and try again.`,
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it.each([
    ['an array', []],
    ['text', 'hello'],
    ['no client', { text: 'x' }],
    ['a client of 65 characters', { client: 'c'.repeat(65), text: 'x' }],
    ['no text', { client: 'claude-code' }],
    ['text that is a number', { client: 'claude-code', text: 5 }],
    ['a key the server does not use', { client: 'claude-code', text: 'x', author: 'me' }],
  ])('400 BAD_REQUEST for a body with %s', async (_what, body) => {
    const before = everythingIn(store);
    const response = await postClaude(narrativePath(), body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('"text"');
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('works without an Origin header, with the app’s, and 403 from another origin', async () => {
    for (const headers of [{}, { Origin: origin }, { Origin: DEV_ORIGIN }] as Record<
      string,
      string
    >[]) {
      const response = await postClaude(
        narrativePath(),
        { client: 'claude-code', text: 'x' },
        headers,
      );
      expect(response.status, JSON.stringify(headers)).toBe(200);
    }
    const wrong = await postClaude(
      narrativePath(),
      { client: 'claude-code', text: 'x' },
      { Origin: 'http://evil.example' },
    );
    expect(wrong.status).toBe(403);
  });
});

describe('POST /api/journeys/:journeyId/narrative/clear', () => {
  const clearPath = (journeyId: Id = WORLD.discharge): string =>
    `${narrativePath(journeyId)}/clear`;

  async function clear(
    headers: Record<string, string> = { Origin: origin },
    body?: string,
    journeyId: Id = WORLD.discharge,
  ): Promise<{ status: number; body: unknown }> {
    const response = await fetch(`${server.url}${clearPath(journeyId)}`, {
      method: 'POST',
      headers: body === undefined ? headers : { ...headers, 'Content-Type': 'application/json' },
      body,
    });
    return { status: response.status, body: await response.json() };
  }

  function written(): void {
    expect(store.setNarrative(WORLD.discharge, 'A summary.', CLAUDE, CLOCK).ok).toBe(true);
  }

  it('200 {} removes the summary and moves the flow rev on, as the app', async () => {
    written();
    const before = everythingIn(store);
    const response = await clear();
    expect(response).toStrictEqual({ status: 200, body: {} });
    expect(store.getNarrative(WORLD.discharge)).toBeUndefined();
    const after = everythingIn(store);
    expect({ ...after, flow: undefined }).toStrictEqual({ ...before, flow: undefined });
    // A removal still takes a rev, so the counter moves on.
    expect(after.flow).toStrictEqual({ ...before.flow, rev: before.flow.rev + 1, narratives: [] });
  });

  it('takes no body, or an empty one, and nothing else', async () => {
    written();
    expect((await clear({ Origin: origin }, '{}')).status).toBe(200);
    written();
    const stray = await clear({ Origin: origin }, '{"keep":true}');
    expect(stray.status).toBe(400);
    expect(errorOf(stray.body).message).toBe(
      'Removing the board summary takes no request body, or an empty one: {}.',
    );
    expect(store.getNarrative(WORLD.discharge)).toBeDefined();
  });

  it('403 without an Origin header, with the words of the board, and keeps the summary', async () => {
    written();
    const before = everythingIn(store);
    const response = await clear({});
    expect(response.status).toBe(403);
    expect(errorOf(response.body)).toStrictEqual({
      code: 'FORBIDDEN',
      message: 'The board summary is removed in the app.',
    });
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('403 from another origin, and works with the dev server’s', async () => {
    written();
    const before = everythingIn(store);
    for (const wrong of ['http://evil.example', 'http://127.0.0.1:1']) {
      const response = await clear({ Origin: wrong });
      expect(response.status, wrong).toBe(403);
      expect(errorOf(response.body).code, wrong).toBe('FORBIDDEN');
    }
    expect(everythingIn(store)).toStrictEqual(before);
    expect((await clear({ Origin: DEV_ORIGIN })).status).toBe(200);
  });

  it('is checked before the journey is looked up, and before the body is read', async () => {
    expect((await clear({}, undefined, fixtureId(99))).status).toBe(403);
    expect((await clear({}, '{"keep":true}')).status).toBe(403);
  });

  it("422 NOT_FOUND when there is no summary, and for a journey that does not exist, with the store's words", async () => {
    const none = await clear();
    expect(none.status).toBe(422);
    expect(errorOf(none.body)).toStrictEqual({
      code: 'NOT_FOUND',
      message: '"Discharge" has no board summary.',
    });
    const missing = await clear({ Origin: origin }, undefined, fixtureId(99));
    expect(missing.status).toBe(422);
    expect(errorOf(missing.body).message).toBe(
      `There is no journey with the id ${fixtureId(99)}. Check the id and try again.`,
    );
    expect(store.flowRev()).toBe(0);
  });
});

// --- Gap labels --------------------------------------------------------------------------------

const labelsPath = (journeyId: Id = WORLD.discharge): string =>
  `/api/journeys/${journeyId}/gap-labels`;

describe('POST /api/journeys/:journeyId/gap-labels', () => {
  it('200 with the journey’s labels as Claude’s, in the labels table only, and the gaps route shows them', async () => {
    const [first, second, third] = await gaps();
    const ids = [first, second, third].map((view) => defined(view, 'a gap').gap.id);
    clock = '2026-10-20T10:00:00.000Z';
    const before = everythingIn(store);
    const response = await postClaude(labelsPath(), {
      client: 'claude-code',
      labels: [
        { gapId: ids[0], label: ' Admission ' },
        { gapId: ids[1], label: 'Admission' },
      ],
    });
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const { labels } = response.body as GapLabelsResponse;
    expect(Object.keys(response.body as object)).toStrictEqual(['labels']);
    expect(labels).toStrictEqual(
      [ids[0], ids[1]]
        .map((gapId) => ({
          gapId,
          journeyId: WORLD.discharge,
          label: 'Admission',
          author: CLAUDE,
          labelledAt: '2026-10-20T10:00:00.000Z',
        }))
        .sort((a, b) => (String(a.gapId) < String(b.gapId) ? -1 : 1)),
    );
    expect(store.listGapLabels(WORLD.discharge)).toHaveLength(2);

    const after = everythingIn(store);
    expect({ ...after, flow: undefined }).toStrictEqual({ ...before, flow: undefined });
    expect(after.flow.rev).toBe(2);
    expect(after.flow.proposals).toStrictEqual([]);
    expect(after.flow.narratives).toStrictEqual([]);

    const shown = (await currentGaps()).gaps;
    expect(shown.map((view) => view.label)).toStrictEqual([
      ids[0] === shown[0]?.gap.id ? 'Admission' : undefined,
      ids[1] === shown[1]?.gap.id ? 'Admission' : undefined,
      undefined,
    ]);
  });

  it('replaces a gap’s label, and returns every label of the journey', async () => {
    const views = await gaps();
    const [a, b] = views.map((view) => view.gap.id);
    await postClaude(labelsPath(), {
      client: 'claude-code',
      labels: [{ gapId: a, label: 'First' }],
    });
    clock = '2026-10-20T11:00:00.000Z';
    const response = await postClaude(labelsPath(), {
      client: 'claude-desktop',
      labels: [
        { gapId: a, label: 'Renamed' },
        { gapId: b, label: 'Other' },
      ],
    });
    expect(response.status).toBe(200);
    const { labels } = response.body as GapLabelsResponse;
    expect(labels.map((label) => label.label).sort()).toStrictEqual(['Other', 'Renamed']);
    expect(labels.find((label) => label.gapId === a)).toMatchObject({
      label: 'Renamed',
      author: { kind: 'assistant', client: 'claude-desktop' },
      labelledAt: '2026-10-20T11:00:00.000Z',
    });
    expect(store.listGapLabels(WORLD.discharge)).toHaveLength(2);
  });

  it("422 with the store's words, and nothing written", async () => {
    const [first] = await gaps();
    const gapId = defined(first, 'a gap').gap.id;
    const cases: [string, Record<string, unknown>, string, string][] = [
      [
        'a gap that does not exist',
        { client: 'claude-code', labels: [{ gapId: fixtureId(98), label: 'x' }] },
        'NOT_FOUND',
        `There is no gap with the id ${fixtureId(98)} in "Discharge" now.`,
      ],
      [
        'no labels',
        { client: 'claude-code', labels: [] },
        'INVALID_COMMAND',
        'There are no labels. Send at least one: a gap id and a short label for it.',
      ],
      [
        'a blank label',
        { client: 'claude-code', labels: [{ gapId, label: '  ' }] },
        'INVALID_COMMAND',
        'labels[0] is blank. Give each gap a short label, for example "Medicines at home".',
      ],
      [
        'a label that is too long',
        { client: 'claude-code', labels: [{ gapId, label: 'x'.repeat(61) }] },
        'INVALID_COMMAND',
        'labels[0] has 61 characters, and the most is 60. Shorten it, then send it again.',
      ],
      [
        'a gap labelled twice',
        {
          client: 'claude-code',
          labels: [
            { gapId, label: 'a' },
            { gapId, label: 'b' },
          ],
        },
        'INVALID_COMMAND',
        `labels[1] repeats the gap ${gapId}. Give each gap one label.`,
      ],
      [
        'more than 100 labels',
        {
          client: 'claude-code',
          labels: Array.from({ length: 101 }, () => ({ gapId, label: 'x' })),
        },
        'INVALID_COMMAND',
        'There are 101 labels, and the most in one call is 100. Send them in several calls.',
      ],
    ];
    for (const [what, body, code, message] of cases) {
      const before = everythingIn(store);
      const response = await postClaude(labelsPath(), body);
      expect(response.status, what).toBe(422);
      expect(errorOf(response.body), what).toStrictEqual({ code, message });
      expect(everythingIn(store), what).toStrictEqual(before);
    }
    const missing = await postClaude(labelsPath(fixtureId(99)), {
      client: 'claude-code',
      labels: [{ gapId, label: 'x' }],
    });
    expect(missing.status).toBe(422);
    expect(errorOf(missing.body).message).toBe(
      `There is no journey with the id ${fixtureId(99)}. Check the id and try again.`,
    );
  });

  it('labels a gap whose branches are in a proposal, and not one that is gone', async () => {
    const [first] = await gaps();
    const gapId = defined(first, 'a gap').gap.id;
    const proposal = storedProposal(store, {
      source: { kind: 'branches', branchIds: [fixtureId(500), fixtureId(501)] },
    });
    const kept = await postClaude(labelsPath(), {
      client: 'claude-code',
      labels: [{ gapId, label: 'Admission' }],
    });
    expect(kept.status).toBe(200);
    store.decideProposal(
      proposal.id,
      { outcome: 'decline', rationale: 'No.', loop: 'single' },
      LOCAL_USER,
      CLOCK,
      newId,
    );
    const gone = await postClaude(labelsPath(), {
      client: 'claude-code',
      labels: [{ gapId, label: 'Admission' }],
    });
    expect(gone.status).toBe(422);
    expect(errorOf(gone.body).code).toBe('NOT_FOUND');
  });

  it.each([
    ['an array', []],
    ['text', 'hello'],
    ['no client', { labels: [] }],
    ['no labels key', { client: 'claude-code' }],
    ['labels that are not a list', { client: 'claude-code', labels: 'x' }],
    ['a label that is not an object', { client: 'claude-code', labels: ['x'] }],
    ['a label with no gapId', { client: 'claude-code', labels: [{ label: 'x' }] }],
    ['a gapId that is a number', { client: 'claude-code', labels: [{ gapId: 1, label: 'x' }] }],
    ['a label that is null', { client: 'claude-code', labels: [{ gapId: 'g', label: null }] }],
    [
      'a label with a key the server does not use',
      { client: 'claude-code', labels: [{ gapId: 'g', label: 'x', colour: 'red' }] },
    ],
    ['a key the server does not use', { client: 'claude-code', labels: [], group: 'a' }],
  ])('400 BAD_REQUEST for a body with %s', async (_what, body) => {
    const before = everythingIn(store);
    const response = await postClaude(labelsPath(), body);
    expect(response.status).toBe(400);
    expect(errorOf(response.body).code).toBe('BAD_REQUEST');
    expect(errorOf(response.body).message).toContain('"labels"');
    expect(everythingIn(store)).toStrictEqual(before);
  });

  it('works without an Origin header, with the app’s, and 403 from another origin', async () => {
    const [first] = await gaps();
    const body = {
      client: 'claude-code',
      labels: [{ gapId: defined(first, 'a gap').gap.id, label: 'Admission' }],
    };
    for (const headers of [{}, { Origin: origin }, { Origin: DEV_ORIGIN }] as Record<
      string,
      string
    >[]) {
      const response = await postClaude(labelsPath(), body, headers);
      expect(response.status, JSON.stringify(headers)).toBe(200);
    }
    const wrong = await postClaude(labelsPath(), body, { Origin: 'http://evil.example' });
    expect(wrong.status).toBe(403);
  });
});

// --- The board ---------------------------------------------------------------------------------

const boardPath = (journeyId: Id = WORLD.discharge): string => `/api/journeys/${journeyId}/board`;

/** What the model's `boardData` gives for the journey from the store, as the route should say. */
function expectedBoard(journeyId: Id, target: BlueprintStore = store): unknown {
  const built = boardData({
    state: target.state(),
    journeyId,
    branches: target.listBranches(),
    proposals: target.listProposals(),
    decisions: target.listDecisions(),
    investigations: target.listInvestigations(),
    narrative: target.getNarrative(journeyId) ?? null,
    labels: target.listGapLabels(journeyId),
  });
  if (!built.ok) {
    throw new Error(built.error.message);
  }
  return JSON.parse(JSON.stringify(built.board));
}

describe('GET /api/journeys/:journeyId/board', () => {
  it('200 with the board of a journey with no flow yet: its gaps, and no summary', async () => {
    await gaps();
    const response = await getJson(`${server.url}${boardPath()}`);
    expect(response.status).toBe(200);
    const { board } = response.body as BoardResponse;
    expect(Object.keys(response.body as object)).toStrictEqual(['board']);
    expect(board).toStrictEqual(expectedBoard(WORLD.discharge));
    expect(board.journey).toStrictEqual({
      id: WORLD.discharge,
      name: 'Discharge',
      serviceName: 'Frailty pathway',
    });
    expect(board.official).toStrictEqual({
      id: WORLD.version,
      number: 1,
      releasedAt: WORLD.at,
    });
    expect(board.narrative).toBeNull();
    expect(board.gapCount).toBe(3);
    expect(board.gaps).toHaveLength(3);
    expect(board.investigations).toStrictEqual([]);
    expect(board.waiting).toStrictEqual([]);
    expect(board.lastDecisions).toStrictEqual([]);
  });

  it('shows the summary, labels, proposals, investigations and decisions as they are written', async () => {
    const views = await gaps();
    const gapId = defined(views[0], 'a gap').gap.id;
    // Claude writes the summary, labels the first gap and files a proposal from two branches.
    await postClaude(narrativePath(), { client: 'claude-code', text: 'Steady, with gaps.' });
    await postClaude(labelsPath(), {
      client: 'claude-code',
      labels: [{ gapId, label: 'Admission' }],
    });
    const filed = await postClaude('/api/proposals', {
      client: 'claude-code',
      journeyId: WORLD.discharge,
      title: 'Drop the check',
      rationale: 'Two roles say it is skipped.',
      source: { kind: 'branches', branchIds: [fixtureId(500), fixtureId(501)] },
      commands: [{ type: 'removeElement', elementId: admissionCheck }],
    });
    expect(filed.status, JSON.stringify(filed.body)).toBe(201);
    // A person declines another, and opens an investigation.
    const other = storedProposal(store, { title: 'Ring the family' });
    const declined = await postClaude(
      `/api/proposals/${other.id}/decide`,
      { outcome: 'decline', rationale: 'Not now.', loop: 'single' },
      { Origin: origin },
    );
    expect(declined.status, JSON.stringify(declined.body)).toBe(200);
    const investigation = await postClaude(
      '/api/investigations',
      {
        journeyId: WORLD.discharge,
        gapId,
        hypothesis: 'The check is skipped on busy shifts.',
        ownerRole: 'Ward manager',
      },
      { Origin: origin },
    );
    expect(investigation.status, JSON.stringify(investigation.body)).toBe(201);

    const response = await getJson(`${server.url}${boardPath()}`);
    expect(response.status).toBe(200);
    const { board } = response.body as BoardResponse;
    expect(board).toStrictEqual(expectedBoard(WORLD.discharge));
    expect(board.narrative).toMatchObject({ text: 'Steady, with gaps.', author: CLAUDE });
    const labelled = board.gaps.find((view) => view.gap.id === gapId);
    expect(labelled?.label).toBe('Admission');
    expect(labelled?.proposalIds).toStrictEqual([
      (filed.body as { proposal: { id: Id } }).proposal.id,
    ]);
    expect(board.waiting.map((item) => [item.proposal.title, item.state])).toStrictEqual([
      ['Drop the check', 'waiting'],
    ]);
    expect(board.investigations.map((item) => item.hypothesis)).toStrictEqual([
      'The check is skipped on busy shifts.',
    ]);
    expect(
      board.lastDecisions.map((item) => [item.proposalTitle, item.decision.outcome]),
    ).toStrictEqual([['Ring the family', 'decline']]);
  });

  it('shows no summary once the app has removed it, and a version number for a merge', async () => {
    await postClaude(narrativePath(), { client: 'claude-code', text: 'Steady.' });
    const proposal = storedProposal(store);
    const merged = await postClaude(
      `/api/proposals/${proposal.id}/decide`,
      { outcome: 'merge', rationale: 'Yes.', loop: 'single' },
      { Origin: origin },
    );
    expect(merged.status).toBe(200);
    const removed = await postClaude(`${narrativePath()}/clear`, {}, { Origin: origin });
    expect(removed.status).toBe(200);
    const { board } = (await getJson(`${server.url}${boardPath()}`)).body as BoardResponse;
    expect(board.narrative).toBeNull();
    expect(board.official?.number).toBe(2);
    expect(board.lastDecisions).toHaveLength(1);
    expect(board.lastDecisions[0]).toMatchObject({
      proposalTitle: 'Call the family first',
      versionNumber: 2,
    });
  });

  it('only shows the journey’s own flow', async () => {
    releasedMedication(store);
    storedProposal(store, { title: 'Discharge proposal' });
    store.setNarrative(WORLD.medication, 'Medicines.', CLAUDE, CLOCK);
    const { board } = (await getJson(`${server.url}${boardPath(WORLD.medication)}`))
      .body as BoardResponse;
    expect(board.journey.name).toBe('Medication');
    expect(board.waiting).toStrictEqual([]);
    expect(board.narrative?.text).toBe('Medicines.');
    const discharge = (await getJson(`${server.url}${boardPath()}`)).body as BoardResponse;
    expect(discharge.board.narrative).toBeNull();
    expect(discharge.board.waiting.map((item) => item.proposal.title)).toStrictEqual([
      'Discharge proposal',
    ]);
  });

  it('has no official version, and so no gaps, for a journey that was never released', async () => {
    const response = await getJson(`${server.url}${boardPath(WORLD.medication)}`);
    expect(response.status).toBe(200);
    const { board } = response.body as BoardResponse;
    expect(board.official).toBeNull();
    expect(board.gaps).toStrictEqual([]);
    expect(board.gapCount).toBe(0);
    expect(board).toStrictEqual(expectedBoard(WORLD.medication));
  });

  it('422 NOT_FOUND for a journey that does not exist, for ids of every shape', async () => {
    for (const id of [fixtureId(99), 'nope', '__proto__', 'constructor']) {
      const response = await getJson(`${server.url}${boardPath(id)}`);
      expect(response.status, id).toBe(422);
      expect(errorOf(response.body), id).toStrictEqual({
        code: 'NOT_FOUND',
        // The model's words for a journey that isn't there, as `boardData` gives them.
        message: `There is no journey with the id ${id}. Check the id and send the command again.`,
      });
    }
  });

  it('answers any client, a HEAD request too, and writes nothing', async () => {
    await gaps();
    const before = everythingIn(store);
    const get = await fetch(`${server.url}${boardPath()}`);
    expect(get.status).toBe(200);
    expect(get.headers.get('cache-control')).toBe('no-store');
    const head = await fetch(`${server.url}${boardPath()}`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(everythingIn(store)).toStrictEqual(before);
  });
});

describe('GET /api/journeys/:journeyId/board on the seeded store', () => {
  let seeded: BlueprintStore;
  let seededServer: RunningServer;
  let frailty: Id;

  beforeEach(async () => {
    seeded = BlueprintStore.open(':memory:');
    const loaded = loadSeed(seeded, { now: '2026-10-17T12:00:00.000Z' });
    if (!loaded.ok) {
      throw new Error(loaded.error.message);
    }
    frailty = defined(loaded.value.journeyIds.frailty, 'the frailty journey');
    seededServer = await startServer({ store: seeded, port: 0, pollMs: 60_000 });
  });

  afterEach(async () => {
    await seededServer.close();
    seeded.close();
  });

  it('gives the board the model gives for the store, with metrics, gaps and its official version', async () => {
    const response = await getJson(`${seededServer.url}/api/journeys/${frailty}/board`);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    const { board } = response.body as BoardResponse;
    expect(board).toStrictEqual(expectedBoard(frailty, seeded));
    expect(board.journey.id).toBe(frailty);
    expect(board.official).not.toBeNull();
    // The seed has people's and the business's metrics, and branches shared by three people.
    expect(board.metrics.person.length).toBeGreaterThan(0);
    expect(board.metrics.business.length).toBeGreaterThan(0);
    expect(board.gapCount).toBeGreaterThan(0);
    expect(board.gaps.length).toBeLessThanOrEqual(5);
  });

  it('says the same for every journey in the seed', async () => {
    for (const journey of Object.values(seeded.state().journeys)) {
      const id = journey.draft.journey.id;
      const response = await getJson(`${seededServer.url}/api/journeys/${id}/board`);
      expect(response.status, journey.draft.journey.name).toBe(200);
      expect((response.body as BoardResponse).board).toStrictEqual(expectedBoard(id, seeded));
    }
  });
});

describe('the route table', () => {
  it('405 for a method a route does not take, with Allow', async () => {
    const cases: [string, string, string][] = [
      ['GET', evidencePath(), 'POST'],
      ['GET', narrativePath(), 'POST'],
      ['GET', `${narrativePath()}/clear`, 'POST'],
      ['GET', labelsPath(), 'POST'],
      ['POST', boardPath(), 'GET, HEAD'],
      ['PUT', boardPath(), 'GET, HEAD'],
    ];
    for (const [method, path, allow] of cases) {
      const response = await fetch(`${server.url}${path}`, {
        method,
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : '{}',
      });
      expect(response.status, `${method} ${path}`).toBe(405);
      expect(response.headers.get('allow'), `${method} ${path}`).toBe(allow);
    }
  });

  it('404 NO_ROUTE for a journey path with no id, or a verb it does not have', async () => {
    for (const path of [
      '/api/journeys//evidence',
      '/api/journeys//board',
      `/api/journeys/${WORLD.discharge}/summary`,
      `${narrativePath()}/remove`,
    ]) {
      const response = await postClaude(path, {});
      expect(response.status, path).toBe(404);
      expect(errorOf(response.body).code, path).toBe('NO_ROUTE');
    }
  });

  it('keeps the draft and the official version out of every Claude write but the evidence log entry', async () => {
    const views = await gaps();
    const before = everythingIn(store);
    await postClaude(narrativePath(), { client: 'claude-code', text: 'x' });
    await postClaude(labelsPath(), {
      client: 'claude-code',
      labels: [{ gapId: defined(views[0], 'a gap').gap.id, label: 'x' }],
    });
    const after = everythingIn(store);
    expect(after.log).toStrictEqual(before.log);
    expect(after.state).toStrictEqual(before.state);
    const response = (await postClaude(evidencePath(), evidenceBody())).body as AddEvidenceResponse;
    expect(response.write.seq).toBe(before.log.length + 1);
  });
});

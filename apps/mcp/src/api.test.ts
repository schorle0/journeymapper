import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingHttpHeaders, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage, REQUEST_TIMEOUT_MS } from './api.js';
import type {
  AddEvidenceRequest,
  FileProposalRequest,
  FileSuggestionRequest,
  LabelGapsRequest,
  LocalApi,
  RecordBranchRequest,
  SetNarrativeRequest,
} from './api.js';

// The API client (MCP-CONTRACT 7.3 and section 6, part 1; BRANCH-CONTRACT 5; DECISION-CONTRACT
// 5.1; VISUAL-CONTRACT 6): exactly seventeen requests, JSON (and, for the two reads of pictures,
// image bytes), no Origin, a timeout, and plain errors instead of throws.

const BASE = 'http://127.0.0.1:4280';
const JOURNEY = '01JABCDEFGHJKMNPQRSTVWXYZ0';

type FetchInput = Parameters<typeof fetch>[0];

interface SentRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

/** A fake `fetch` that records each request and answers with `answer`. */
function recordingFetch(answer: () => Response | Promise<Response> = () => json(200, {})): {
  fetch: typeof fetch;
  sent: SentRequest[];
} {
  const sent: SentRequest[] = [];
  const fake = (input: FetchInput, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers);
    sent.push({
      url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      method: init?.method ?? 'GET',
      headers: Object.fromEntries(headers.entries()),
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    return Promise.resolve(answer());
  };
  return { fetch: fake, sent };
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

const FILE_BODY: FileSuggestionRequest = {
  client: 'claude-code',
  target: { journeyId: JOURNEY },
  commands: [{ type: 'addStage', stage: { id: '$assess', name: 'Assess' } }],
  sourceText: 'A short account.',
};

const RECORD_BODY: RecordBranchRequest = {
  client: 'claude-code',
  branchId: '01JABCDEFGHJKMNPQRSTVWXYZ2',
  commands: [{ type: 'addStage', stage: { id: '$assess', name: 'Assess' } }],
};

const PROPOSAL = '01JABCDEFGHJKMNPQRSTVWXYZ3';

/** The id of a stored image and the key of a stored drawing: 64 hex characters each. */
const IMAGE = 'a3f1c2e4b5d6978812345678901234567890abcdefabcdefabcdefabcdef0123';
const KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const PROPOSAL_BODY: FileProposalRequest = {
  client: 'claude-code',
  journeyId: JOURNEY,
  title: 'Call the pharmacy',
  rationale: 'Three branches say so.',
  source: {
    kind: 'branches',
    branchIds: ['01JABCDEFGHJKMNPQRSTVWXYZ2', '01JABCDEFGHJKMNPQRSTVWXYZ6'],
  },
  commands: [{ type: 'addStage', stage: { id: '$assess', name: 'Assess' } }],
  evidenceIds: ['01JABCDEFGHJKMNPQRSTVWXYZ4'],
};

const EVIDENCE_BODY: AddEvidenceRequest = {
  client: 'claude-code',
  attachedTo: '01JABCDEFGHJKMNPQRSTVWXYZ5',
  strength: 'quantitative',
  summary: 'Four in five calls were answered.',
  source: 'Ward audit, March',
};

const NARRATIVE_BODY: SetNarrativeRequest = { client: 'claude-code', text: 'A short summary.' };

const LABELS_BODY: LabelGapsRequest = {
  client: 'claude-desktop',
  labels: [{ gapId: '0000000000T9A1QXYW5CQ90113', label: 'Medicines checks' }],
};

/** Calls every request the client knows, once. */
async function callEverything(api: LocalApi): Promise<void> {
  await api.health();
  await api.state();
  await api.listSuggestions();
  await api.fileSuggestion(FILE_BODY);
  await api.listBranches();
  await api.recordBranch(RECORD_BODY);
  await api.gaps(JOURNEY);
  await api.flow();
  await api.fileProposal(PROPOSAL_BODY);
  await api.getProposal(PROPOSAL);
  await api.getDecision(PROPOSAL);
  await api.addEvidence(JOURNEY, EVIDENCE_BODY);
  await api.setNarrative(JOURNEY, NARRATIVE_BODY);
  await api.labelGaps(JOURNEY, LABELS_BODY);
  await api.board(JOURNEY);
  await api.picture(IMAGE);
  await api.render(KEY);
}

describe('createLocalApi requests', () => {
  it('knows exactly seventeen requests, and nothing else', async () => {
    const { fetch, sent } = recordingFetch();
    const api = createLocalApi(BASE, fetch);

    expect(Object.keys(api).toSorted()).toStrictEqual(
      [
        'baseUrl',
        'fileSuggestion',
        'gaps',
        'health',
        'listBranches',
        'listSuggestions',
        'recordBranch',
        'state',
        'flow',
        'fileProposal',
        'getProposal',
        'getDecision',
        'addEvidence',
        'setNarrative',
        'labelGaps',
        'board',
        'picture',
        'render',
      ].toSorted(),
    );
    await callEverything(api);

    expect(sent.map(({ method, url }) => `${method} ${url}`)).toStrictEqual([
      `GET ${BASE}/api/health`,
      `GET ${BASE}/api/state`,
      `GET ${BASE}/api/suggestions`,
      `POST ${BASE}/api/suggestions`,
      `GET ${BASE}/api/branches`,
      `POST ${BASE}/api/branches/record`,
      `GET ${BASE}/api/journeys/${JOURNEY}/gaps`,
      `GET ${BASE}/api/flow`,
      `POST ${BASE}/api/proposals`,
      `GET ${BASE}/api/proposals/${PROPOSAL}`,
      `GET ${BASE}/api/decisions/${PROPOSAL}`,
      `POST ${BASE}/api/journeys/${JOURNEY}/evidence`,
      `POST ${BASE}/api/journeys/${JOURNEY}/narrative`,
      `POST ${BASE}/api/journeys/${JOURNEY}/gap-labels`,
      `GET ${BASE}/api/journeys/${JOURNEY}/board`,
      `GET ${BASE}/api/pictures/${IMAGE}`,
      `GET ${BASE}/api/renders/${KEY}`,
    ]);
    expect(api.baseUrl).toBe(BASE);
  });

  it('sends GET requests with no body, asking for JSON', async () => {
    const { fetch, sent } = recordingFetch();
    const api = createLocalApi(BASE, fetch);
    await api.health();
    await api.state();
    await api.listSuggestions();
    await api.listBranches();
    await api.gaps(JOURNEY);
    await api.flow();
    await api.flow({ journeyId: JOURNEY });
    await api.getProposal(PROPOSAL);
    await api.getDecision(PROPOSAL);
    await api.board(JOURNEY);
    for (const request of sent) {
      expect(request.method).toBe('GET');
      expect(request.body).toBeUndefined();
      expect(request.headers).toStrictEqual({ accept: 'application/json' });
    }
  });

  it('puts the suggestion filters in the query', async () => {
    const { fetch, sent } = recordingFetch();
    const api = createLocalApi(BASE, fetch);
    await api.listSuggestions({ status: 'pending' });
    await api.listSuggestions({ journeyId: JOURNEY });
    await api.listSuggestions({ status: 'accepted', journeyId: JOURNEY });
    await api.listSuggestions({});
    expect(sent.map((request) => request.url)).toStrictEqual([
      `${BASE}/api/suggestions?status=pending`,
      `${BASE}/api/suggestions?journeyId=${JOURNEY}`,
      `${BASE}/api/suggestions?status=accepted&journeyId=${JOURNEY}`,
      `${BASE}/api/suggestions`,
    ]);
  });

  it('puts the branch filters in the query', async () => {
    const { fetch, sent } = recordingFetch();
    const api = createLocalApi(BASE, fetch);
    await api.listBranches({ status: 'pending' });
    await api.listBranches({ journeyId: JOURNEY });
    await api.listBranches({ status: 'shared', journeyId: JOURNEY });
    await api.listBranches({});
    expect(sent.map((request) => request.url)).toStrictEqual([
      `${BASE}/api/branches?status=pending`,
      `${BASE}/api/branches?journeyId=${JOURNEY}`,
      `${BASE}/api/branches?status=shared&journeyId=${JOURNEY}`,
      `${BASE}/api/branches`,
    ]);
  });

  it('records a branch as a JSON POST with exactly the body given, for either form', async () => {
    const answer = {
      branch: { id: 'B' },
      ids: { $assess: '01JABCDEFGHJKMNPQRSTVWXYZ1' },
      lines: ["Add the stage 'Assess'"],
      reviewUrl: `${BASE}/my-step?branch=B`,
    };
    const { fetch, sent } = recordingFetch(() => json(200, answer));
    const api = createLocalApi(BASE, fetch);
    const told: RecordBranchRequest = {
      client: 'claude-desktop',
      journeyId: JOURNEY,
      authorRole: 'Ward nurse',
      account: { text: 'We phone the family the day before.', stageId: JOURNEY },
      commands: RECORD_BODY.commands,
    };

    const first = await api.recordBranch(RECORD_BODY);
    const second = await api.recordBranch(told);

    expect(first).toStrictEqual({ ok: true, value: answer });
    expect(second).toStrictEqual({ ok: true, value: answer });
    expect(sent.map(({ method, url }) => `${method} ${url}`)).toStrictEqual([
      `POST ${BASE}/api/branches/record`,
      `POST ${BASE}/api/branches/record`,
    ]);
    for (const request of sent) {
      expect(request.headers).toStrictEqual({
        accept: 'application/json',
        'content-type': 'application/json',
      });
    }
    expect(JSON.parse(sent[0]?.body ?? '')).toStrictEqual(RECORD_BODY);
    expect(JSON.parse(sent[1]?.body ?? '')).toStrictEqual(told);
  });

  it('puts the flow filter in the query', async () => {
    const { fetch, sent } = recordingFetch();
    const api = createLocalApi(BASE, fetch);
    await api.flow();
    await api.flow({});
    await api.flow({ journeyId: JOURNEY });
    expect(sent.map((request) => request.url)).toStrictEqual([
      `${BASE}/api/flow`,
      `${BASE}/api/flow`,
      `${BASE}/api/flow?journeyId=${JOURNEY}`,
    ]);
  });

  it('files a proposal as a JSON POST with exactly the body given, and returns the 201 answer', async () => {
    const answer = {
      proposal: { id: PROPOSAL },
      ids: { $assess: '01JABCDEFGHJKMNPQRSTVWXYZ1' },
      lines: ["Add the stage 'Assess'"],
      reviewUrl: `${BASE}/?proposal=${PROPOSAL}`,
    };
    const { fetch, sent } = recordingFetch(() => json(201, answer));
    const api = createLocalApi(BASE, fetch);

    const result = await api.fileProposal(PROPOSAL_BODY);
    await api.fileProposal({
      client: 'claude-desktop',
      journeyId: JOURNEY,
      title: 'T',
      rationale: 'R',
      commands: [],
    });

    expect(result).toStrictEqual({ ok: true, value: answer });
    expect(sent.map(({ method, url }) => `${method} ${url}`)).toStrictEqual([
      `POST ${BASE}/api/proposals`,
      `POST ${BASE}/api/proposals`,
    ]);
    for (const request of sent) {
      expect(request.headers).toStrictEqual({
        accept: 'application/json',
        'content-type': 'application/json',
      });
    }
    expect(JSON.parse(sent[0]?.body ?? '')).toStrictEqual(PROPOSAL_BODY);
    // A body without a source or evidence ids is sent without them.
    expect(JSON.parse(sent[1]?.body ?? '')).toStrictEqual({
      client: 'claude-desktop',
      journeyId: JOURNEY,
      title: 'T',
      rationale: 'R',
      commands: [],
    });
  });

  it('writes evidence, the summary and the labels as JSON POSTs to the journey it is given, escaping the id', async () => {
    const { fetch, sent } = recordingFetch(() => json(200, {}));
    const api = createLocalApi(BASE, fetch);

    await api.addEvidence(JOURNEY, EVIDENCE_BODY);
    await api.setNarrative(JOURNEY, NARRATIVE_BODY);
    await api.labelGaps(JOURNEY, LABELS_BODY);
    await api.addEvidence('a/b?c', EVIDENCE_BODY);
    await api.setNarrative('a/b?c', NARRATIVE_BODY);
    await api.labelGaps('a/b?c', LABELS_BODY);

    expect(sent.map(({ method, url }) => `${method} ${url}`)).toStrictEqual([
      `POST ${BASE}/api/journeys/${JOURNEY}/evidence`,
      `POST ${BASE}/api/journeys/${JOURNEY}/narrative`,
      `POST ${BASE}/api/journeys/${JOURNEY}/gap-labels`,
      `POST ${BASE}/api/journeys/a%2Fb%3Fc/evidence`,
      `POST ${BASE}/api/journeys/a%2Fb%3Fc/narrative`,
      `POST ${BASE}/api/journeys/a%2Fb%3Fc/gap-labels`,
    ]);
    expect(
      sent.slice(0, 3).map((request) => JSON.parse(request.body ?? '') as unknown),
    ).toStrictEqual([EVIDENCE_BODY, NARRATIVE_BODY, LABELS_BODY]);
    for (const request of sent) {
      expect(request.headers).toStrictEqual({
        accept: 'application/json',
        'content-type': 'application/json',
      });
    }
  });

  it('asks for a proposal, a decision and a board by id, escaping it, with no body', async () => {
    const { fetch, sent } = recordingFetch(() => json(200, { board: {} }));
    const api = createLocalApi(BASE, fetch);

    const board = await api.board(JOURNEY);
    await api.getProposal('a/b?c');
    await api.getDecision('a/b?c');
    await api.board('a/b?c');

    expect(board).toStrictEqual({ ok: true, value: { board: {} } });
    expect(sent.map((request) => request.url)).toStrictEqual([
      `${BASE}/api/journeys/${JOURNEY}/board`,
      `${BASE}/api/proposals/a%2Fb%3Fc`,
      `${BASE}/api/decisions/a%2Fb%3Fc`,
      `${BASE}/api/journeys/a%2Fb%3Fc/board`,
    ]);
    for (const request of sent) {
      expect(request.method).toBe('GET');
      expect(request.body).toBeUndefined();
    }
  });

  it('asks for the gaps of the journey it is given, escaping the id', async () => {
    const { fetch, sent } = recordingFetch(() => json(200, { versionId: null, gaps: [] }));
    const api = createLocalApi(BASE, fetch);

    const result = await api.gaps(JOURNEY);
    await api.gaps('a/b?c');

    expect(result).toStrictEqual({ ok: true, value: { versionId: null, gaps: [] } });
    expect(sent.map((request) => request.url)).toStrictEqual([
      `${BASE}/api/journeys/${JOURNEY}/gaps`,
      `${BASE}/api/journeys/a%2Fb%3Fc/gaps`,
    ]);
  });

  it('files a suggestion as a JSON POST with exactly the body given', async () => {
    const answer = {
      suggestion: { id: 'S' },
      ids: { $assess: '01JABCDEFGHJKMNPQRSTVWXYZ1' },
      lintAfter: [],
    };
    const { fetch, sent } = recordingFetch(() => json(201, answer));
    const api = createLocalApi(BASE, fetch);

    const result = await api.fileSuggestion(FILE_BODY);

    expect(result).toStrictEqual({ ok: true, value: answer });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.headers).toStrictEqual({
      accept: 'application/json',
      'content-type': 'application/json',
    });
    expect(JSON.parse(sent[0]?.body ?? '')).toStrictEqual(FILE_BODY);
  });

  it('returns what the server answered', async () => {
    const { fetch } = recordingFetch(() => json(200, { ok: true, seq: 125 }));
    expect(await createLocalApi(BASE, fetch).health()).toStrictEqual({
      ok: true,
      value: { ok: true, seq: 125 },
    });
  });

  it('never sends an Origin header', async () => {
    const { fetch, sent } = recordingFetch();
    const api = createLocalApi(BASE, fetch);
    await callEverything(api);
    await api.listSuggestions({ status: 'pending', journeyId: JOURNEY });
    await api.listBranches({ status: 'pending', journeyId: JOURNEY });
    await api.flow({ journeyId: JOURNEY });
    expect(sent).toHaveLength(20);
    for (const request of sent) {
      expect(Object.keys(request.headers)).not.toContain('origin');
    }
  });

  it('times out after 10 seconds by default', () => {
    expect(REQUEST_TIMEOUT_MS).toBe(10_000);
  });
});

describe('createLocalApi against a real loopback server', () => {
  let server: Server | undefined;

  afterEach(async () => {
    await new Promise<void>((resolve) => {
      if (server === undefined) {
        resolve();
        return;
      }
      server.close(() => {
        resolve();
      });
      server.closeAllConnections();
    });
    server = undefined;
  });

  it("sends no Origin header through Node's own fetch, on GET or POST", async () => {
    const seen: { method: string; url: string; headers: IncomingHttpHeaders }[] = [];
    server = createServer((req, res) => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers });
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true,"seq":0}');
      });
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const api = createLocalApi(`http://127.0.0.1:${port}`);

    await callEverything(api);

    expect(seen.map(({ method, url }) => `${method} ${url}`)).toStrictEqual([
      'GET /api/health',
      'GET /api/state',
      'GET /api/suggestions',
      'POST /api/suggestions',
      'GET /api/branches',
      'POST /api/branches/record',
      `GET /api/journeys/${JOURNEY}/gaps`,
      'GET /api/flow',
      'POST /api/proposals',
      `GET /api/proposals/${PROPOSAL}`,
      `GET /api/decisions/${PROPOSAL}`,
      `POST /api/journeys/${JOURNEY}/evidence`,
      `POST /api/journeys/${JOURNEY}/narrative`,
      `POST /api/journeys/${JOURNEY}/gap-labels`,
      `GET /api/journeys/${JOURNEY}/board`,
      `GET /api/pictures/${IMAGE}`,
      `GET /api/renders/${KEY}`,
    ]);
    for (const { headers } of seen) {
      expect(headers.origin).toBeUndefined();
    }
    for (const index of [3, 5, 8, 11, 12, 13]) {
      expect(seen[index]?.method, `request ${index}`).toBe('POST');
      expect(seen[index]?.headers['content-type'], `request ${index}`).toBe('application/json');
    }
  });
});

describe('createLocalApi images', () => {
  /** A few bytes with the PNG signature, and every byte value, so base64 loses nothing. */
  const BYTES = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 254, 255]);

  function image(type: string | undefined, bytes: Uint8Array = BYTES, status = 200): Response {
    return new Response(bytes, {
      status,
      headers: type === undefined ? {} : { 'Content-Type': type },
    });
  }

  it('asks for a picture and a drawing by id and key, escaping them, with no body and no JSON accept', async () => {
    const { fetch, sent } = recordingFetch(() => image('image/png'));
    const api = createLocalApi(BASE, fetch);

    await api.picture(IMAGE);
    await api.render(KEY);
    await api.picture('a/b?c');
    await api.render('a/b?c');

    expect(sent.map(({ method, url }) => `${method} ${url}`)).toStrictEqual([
      `GET ${BASE}/api/pictures/${IMAGE}`,
      `GET ${BASE}/api/renders/${KEY}`,
      `GET ${BASE}/api/pictures/a%2Fb%3Fc`,
      `GET ${BASE}/api/renders/a%2Fb%3Fc`,
    ]);
    for (const request of sent) {
      expect(request.body).toBeUndefined();
      expect(request.headers).toStrictEqual({
        accept: 'image/png, image/jpeg, image/webp, application/json',
      });
    }
  });

  it('returns the bytes exactly and the media type, for each type the server stores', async () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
      const { fetch } = recordingFetch(() => image(type));
      const picture = await createLocalApi(BASE, fetch).picture(IMAGE);
      expect(picture, type).toStrictEqual({ ok: true, value: { mimeType: type, bytes: BYTES } });
    }
  });

  it('gives null from render for a 204, a drawing not made yet, and does not count it as an error (B102)', async () => {
    const { fetch, sent } = recordingFetch(
      () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } }),
    );

    expect(await createLocalApi(BASE, fetch).render(KEY)).toStrictEqual({ ok: true, value: null });
    expect(sent.map(({ method, url }) => `${method} ${url}`)).toStrictEqual([
      `GET ${BASE}/api/renders/${KEY}`,
    ]);
  });

  it('gives null for a 204 whatever type it carries, but never from picture, whose image must be there', async () => {
    const answers = () => [
      new Response(null, { status: 204 }),
      new Response(null, { status: 204, headers: { 'Content-Type': 'text/html' } }),
      new Response(null, { status: 204, headers: { 'Content-Type': 'image/png' } }),
    ];
    for (const [index, answer] of answers().entries()) {
      const { fetch } = recordingFetch(() => answer);
      expect(await createLocalApi(BASE, fetch).render(KEY), `answer ${index}`).toStrictEqual({
        ok: true,
        value: null,
      });
    }
    for (const [index, answer] of answers().entries()) {
      const { fetch } = recordingFetch(() => answer);
      expect(await createLocalApi(BASE, fetch).picture(IMAGE), `answer ${index}`).toMatchObject({
        ok: false,
        error: { status: 204, code: 'BAD_RESPONSE' },
      });
    }
  });

  it('gives BAD_RESPONSE, not null, for any other good answer from render that holds no image', async () => {
    const answers = [json(200, {}), image('image/png', new Uint8Array()), image('text/html')];
    const { fetch } = recordingFetch(() => answers.shift() ?? json(500, {}));
    const api = createLocalApi(BASE, fetch);

    for (let call = 0; call < 3; call += 1) {
      expect(await api.render(KEY), `answer ${call}`).toMatchObject({
        ok: false,
        error: { status: 200, code: 'BAD_RESPONSE' },
      });
    }
  });

  it('reads the media type without its parameters and in lower case', async () => {
    const { fetch } = recordingFetch(() => image('Image/PNG; charset=binary'));
    expect(await createLocalApi(BASE, fetch).render(KEY)).toStrictEqual({
      ok: true,
      value: { mimeType: 'image/png', bytes: BYTES },
    });
  });

  it("passes the server's own error through with its status, a 404 for a drawing included (B102)", async () => {
    const { fetch } = recordingFetch(() =>
      json(404, { error: { code: 'NOT_FOUND', message: 'There is no drawing with the key K.' } }),
    );
    const api = createLocalApi(BASE, fetch);
    const expected = {
      ok: false,
      error: { status: 404, code: 'NOT_FOUND', message: 'There is no drawing with the key K.' },
    };
    expect(await api.render(KEY)).toStrictEqual(expected);
    expect(await api.picture(IMAGE)).toStrictEqual(expected);
  });

  it('gives BAD_RESPONSE for an error that is not JSON or that it cannot read', async () => {
    const answers = [
      new Response('Bad gateway', { status: 502 }),
      json(404, { message: 'no error key' }),
    ];
    const { fetch } = recordingFetch(() => answers.shift() ?? json(500, {}));
    const api = createLocalApi(BASE, fetch);

    expect(await api.render(KEY)).toStrictEqual({
      ok: false,
      error: {
        status: 502,
        code: 'BAD_RESPONSE',
        message:
          "journeymapper at http://127.0.0.1:4280 sent an answer that isn't JSON (HTTP 502). Check that the address is a journeymapper server, then try again.",
      },
    });
    expect(await api.render(KEY)).toMatchObject({
      ok: false,
      error: { status: 404, code: 'BAD_RESPONSE' },
    });
  });

  it('gives BAD_RESPONSE for a good answer that is not a PNG, JPEG or WebP image, or has no bytes', async () => {
    const answers = [
      json(200, {}),
      image('text/html'),
      image('image/gif'),
      image(undefined),
      image('image/png', new Uint8Array()),
    ];
    const { fetch } = recordingFetch(() => answers.shift() ?? json(500, {}));
    const api = createLocalApi(BASE, fetch);
    for (let call = 0; call < 5; call += 1) {
      const result = await api.picture(IMAGE);
      expect(result, `answer ${call}`).toStrictEqual({
        ok: false,
        error: {
          status: 200,
          code: 'BAD_RESPONSE',
          message:
            "journeymapper at http://127.0.0.1:4280 sent an answer that isn't a PNG, JPEG or WebP image (HTTP 200). Check that the address is a journeymapper server, then try again.",
        },
      });
    }
  });

  it('gives NETWORK when fetch rejects, or the server or its body never finishes', async () => {
    const network = {
      ok: false,
      error: { status: 0, code: 'NETWORK', message: networkMessage(BASE) },
    };
    const rejecting = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
    expect(await createLocalApi(BASE, rejecting).picture(IMAGE)).toStrictEqual(network);

    const silent = (() => new Promise<Response>(() => undefined)) as typeof fetch;
    expect(await createLocalApi(BASE, silent, { timeoutMs: 20 }).render(KEY)).toStrictEqual(
      network,
    );

    const stalled = new Response(new ReadableStream({ start: () => undefined }), {
      status: 200,
      headers: { 'Content-Type': 'image/png' },
    });
    const { fetch: stalling } = recordingFetch(() => stalled);
    expect(await createLocalApi(BASE, stalling, { timeoutMs: 20 }).render(KEY)).toStrictEqual(
      network,
    );
  });

  it('refuses a redirect, as it does for JSON', async () => {
    const { fetch, sent } = recordingFetch(() => image('image/png'));
    let redirect: string | undefined;
    const watching = ((input: FetchInput, init?: RequestInit) => {
      redirect = init?.redirect;
      return fetch(input, init);
    }) as typeof fetch;
    await createLocalApi(BASE, watching).picture(IMAGE);
    expect(sent).toHaveLength(1);
    expect(redirect).toBe('error');
  });
});

describe('createLocalApi errors', () => {
  const network = {
    ok: false,
    error: { status: 0, code: 'NETWORK', message: networkMessage(BASE) },
  };

  it('says plainly when nothing answers', () => {
    expect(networkMessage(BASE)).toBe(
      "Can't reach journeymapper at http://127.0.0.1:4280. Start it in the journeymapper folder with pnpm dev or pnpm start, then try again.",
    );
  });

  it('gives NETWORK when fetch rejects', async () => {
    const fake = (() => Promise.reject(new TypeError('fetch failed'))) as typeof fetch;
    const api = createLocalApi(BASE, fake);
    expect(await api.health()).toStrictEqual(network);
    expect(await api.state()).toStrictEqual(network);
    expect(await api.listSuggestions()).toStrictEqual(network);
    expect(await api.fileSuggestion(FILE_BODY)).toStrictEqual(network);
    expect(await api.listBranches()).toStrictEqual(network);
    expect(await api.recordBranch(RECORD_BODY)).toStrictEqual(network);
    expect(await api.gaps(JOURNEY)).toStrictEqual(network);
    expect(await api.flow()).toStrictEqual(network);
    expect(await api.fileProposal(PROPOSAL_BODY)).toStrictEqual(network);
    expect(await api.getProposal(PROPOSAL)).toStrictEqual(network);
    expect(await api.getDecision(PROPOSAL)).toStrictEqual(network);
    expect(await api.addEvidence(JOURNEY, EVIDENCE_BODY)).toStrictEqual(network);
    expect(await api.setNarrative(JOURNEY, NARRATIVE_BODY)).toStrictEqual(network);
    expect(await api.labelGaps(JOURNEY, LABELS_BODY)).toStrictEqual(network);
    expect(await api.board(JOURNEY)).toStrictEqual(network);
    expect(await api.picture(IMAGE)).toStrictEqual(network);
    expect(await api.render(KEY)).toStrictEqual(network);
  });

  it('gives NETWORK when fetch throws instead of rejecting', async () => {
    const fake = (() => {
      throw new Error('Not even a promise.');
    }) as typeof fetch;
    expect(await createLocalApi(BASE, fake).state()).toStrictEqual(network);
  });

  it('gives NETWORK when the server never answers, after the timeout', async () => {
    let signal: AbortSignal | null | undefined;
    const fake = ((_input: FetchInput, init?: RequestInit) => {
      signal = init?.signal;
      return new Promise<Response>(() => undefined);
    }) as typeof fetch;
    const api = createLocalApi(BASE, fake, { timeoutMs: 20 });

    const started = performance.now();
    expect(await api.state()).toStrictEqual(network);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(signal?.aborted).toBe(true);
  });

  it('gives NETWORK when the body never finishes, after the timeout', async () => {
    const stalled = new Response(new ReadableStream({ start: () => undefined }), { status: 200 });
    const { fetch } = recordingFetch(() => stalled);
    expect(await createLocalApi(BASE, fetch, { timeoutMs: 20 }).state()).toStrictEqual(network);
  });

  it('gives BAD_RESPONSE for a body that is not JSON', async () => {
    const { fetch } = recordingFetch(
      () => new Response('<html>Not journeymapper</html>', { status: 200 }),
    );
    expect(await createLocalApi(BASE, fetch).state()).toStrictEqual({
      ok: false,
      error: {
        status: 200,
        code: 'BAD_RESPONSE',
        message:
          "journeymapper at http://127.0.0.1:4280 sent an answer that isn't JSON (HTTP 200). Check that the address is a journeymapper server, then try again.",
      },
    });
  });

  it('gives BAD_RESPONSE for an error page that is not JSON', async () => {
    const { fetch } = recordingFetch(() => new Response('Bad gateway', { status: 502 }));
    const result = await createLocalApi(BASE, fetch).health();
    expect(result).toMatchObject({ ok: false, error: { status: 502, code: 'BAD_RESPONSE' } });
  });

  it('gives BAD_RESPONSE for JSON that is not an object, or an error it cannot read', async () => {
    const answers = [
      json(200, [1, 2]),
      json(200, null),
      json(404, { message: 'no error key' }),
      json(422, { error: { code: 7, message: 'code is not a string' } }),
      json(422, { error: { code: 'X', message: 'm', index: 'two' } }),
      json(422, { error: { code: 'X', message: 'm', issues: [{ message: 'no path' }] } }),
    ];
    const { fetch } = recordingFetch(() => answers.shift() ?? json(500, {}));
    const api = createLocalApi(BASE, fetch);
    for (let call = 0; call < 6; call += 1) {
      const result = await api.state();
      expect(result.ok, `answer ${call}`).toBe(false);
      if (!result.ok) {
        expect(result.error.code, `answer ${call}`).toBe('BAD_RESPONSE');
      }
    }
  });

  it("passes the server's own errors through as they are, with index", async () => {
    const { fetch } = recordingFetch(() =>
      json(422, {
        error: { code: 'NOT_FOUND', message: 'There is no journey with the id X.', index: 2 },
      }),
    );
    expect(await createLocalApi(BASE, fetch).fileSuggestion(FILE_BODY)).toStrictEqual({
      ok: false,
      error: {
        status: 422,
        code: 'NOT_FOUND',
        message: 'There is no journey with the id X.',
        index: 2,
      },
    });
  });

  it("passes the server's suggestion issues through as they are", async () => {
    const issues = [
      { index: null, path: '', code: 'TOO_MANY', message: 'Too many commands.' },
      {
        index: 3,
        path: 'element.stageId',
        code: 'UNKNOWN_PLACEHOLDER',
        message:
          'Command 4 (addElement "Call the family"), element.stageId: "$return" isn\'t defined.',
      },
    ];
    const { fetch } = recordingFetch(() =>
      json(422, {
        error: {
          code: 'INVALID_SUGGESTION',
          message:
            'The suggestion has 2 problems, so nothing was filed. Fix them and send it again.',
          issues,
        },
      }),
    );
    expect(await createLocalApi(BASE, fetch).fileSuggestion(FILE_BODY)).toStrictEqual({
      ok: false,
      error: {
        status: 422,
        code: 'INVALID_SUGGESTION',
        message: 'The suggestion has 2 problems, so nothing was filed. Fix them and send it again.',
        issues,
      },
    });
  });

  it("passes the server's branch issues through as they are", async () => {
    const issues = [
      {
        index: 0,
        path: 'element.stageId',
        code: 'UNKNOWN_PLACEHOLDER',
        message: 'Command 1 (addElement "Check"), element.stageId: "$return" isn\'t defined.',
      },
    ];
    const { fetch } = recordingFetch(() =>
      json(422, {
        error: {
          code: 'INVALID_BRANCH',
          message: 'The branch has 1 problem, so nothing was recorded. Fix it and send it again.',
          issues,
        },
      }),
    );
    expect(await createLocalApi(BASE, fetch).recordBranch(RECORD_BODY)).toStrictEqual({
      ok: false,
      error: {
        status: 422,
        code: 'INVALID_BRANCH',
        message: 'The branch has 1 problem, so nothing was recorded. Fix it and send it again.',
        issues,
      },
    });
  });

  it("passes the server's proposal issues through as they are", async () => {
    const issues = [
      {
        index: 0,
        path: 'element.stageId',
        code: 'UNKNOWN_PLACEHOLDER',
        message: 'Command 1 (addElement "Check"), element.stageId: "$return" isn\'t defined.',
      },
    ];
    const { fetch } = recordingFetch(() =>
      json(422, {
        error: {
          code: 'INVALID_PROPOSAL',
          message: 'The proposal has 1 problem, so nothing was filed. Fix it and send it again.',
          issues,
        },
      }),
    );
    expect(await createLocalApi(BASE, fetch).fileProposal(PROPOSAL_BODY)).toStrictEqual({
      ok: false,
      error: {
        status: 422,
        code: 'INVALID_PROPOSAL',
        message: 'The proposal has 1 problem, so nothing was filed. Fix it and send it again.',
        issues,
      },
    });
  });

  it("passes the decision flow's 404, 409 and 422 errors through with their status, for each new request", async () => {
    const answers = [
      [404, 'NOT_FOUND', 'There is no proposal with the id X. Check the id and try again.'],
      [404, 'NOT_FOUND', 'There is no decision with the id X. Check the id and try again.'],
      [
        422,
        'INVALID_COMMAND',
        'Claude can add evidence up to quantitative. Tested evidence comes from a person.',
      ],
      [422, 'NOT_FOUND', 'There is no journey with the id X. Check the id and try again.'],
      [422, 'NOT_FOUND', 'There is no gap with the id X in "Frailty" now.'],
      [409, 'WRONG_STATUS', "The GP's branch is already in a proposal."],
    ] as const;
    const queue = [...answers];
    const { fetch } = recordingFetch(() => {
      const [status, code, message] = queue.shift() ?? [500, 'X', 'Y'];
      return json(status, { error: { code, message } });
    });
    const api = createLocalApi(BASE, fetch);

    const results = [
      await api.getProposal(PROPOSAL),
      await api.getDecision(PROPOSAL),
      await api.addEvidence(JOURNEY, EVIDENCE_BODY),
      await api.board(JOURNEY),
      await api.labelGaps(JOURNEY, LABELS_BODY),
      await api.fileProposal(PROPOSAL_BODY),
    ];

    expect(results).toStrictEqual(
      answers.map(([status, code, message]) => ({ ok: false, error: { status, code, message } })),
    );
  });

  it('passes a 403 or a 400 through with its status', async () => {
    const { fetch } = recordingFetch(() =>
      json(400, { error: { code: 'BAD_REQUEST', message: 'The request body is not an object.' } }),
    );
    expect(await createLocalApi(BASE, fetch).listSuggestions()).toStrictEqual({
      ok: false,
      error: { status: 400, code: 'BAD_REQUEST', message: 'The request body is not an object.' },
    });
  });
});

describe('the MCP rule, part 1', () => {
  const SOURCE_DIR = dirname(fileURLToPath(import.meta.url));

  /** Every TypeScript file under `src`, as paths relative to it with forward slashes. */
  function sourceFiles(dir = SOURCE_DIR): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        return sourceFiles(path);
      }
      return entry.name.endsWith('.ts') ? [relative(SOURCE_DIR, path).replaceAll('\\', '/')] : [];
    });
  }

  const files = sourceFiles();
  const notTests = files.filter((file) => !file.endsWith('.test.ts'));

  it('finds the source files', () => {
    expect(notTests).toContain('api.ts');
    expect(notTests).toContain('server.ts');
    expect(notTests).toContain('tools/lint-blueprint.ts');
  });

  it('has no fetch( anywhere in apps/mcp/src outside api.ts and the tests', () => {
    const callers = notTests
      .filter((file) => file !== 'api.ts')
      .filter((file) => /\bfetch\s*\(/.test(readFileSync(join(SOURCE_DIR, file), 'utf8')));
    expect(callers).toStrictEqual([]);
  });

  it('has no other way to reach the network in the runtime code', () => {
    const network =
      /from ['"](node:)?(http|https|http2|net|tls|dgram|dns)['"]|['"]undici['"]|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b/;
    const runtime = notTests.filter((file) => file !== 'testing.ts');
    const offenders = runtime.filter((file) =>
      network.test(readFileSync(join(SOURCE_DIR, file), 'utf8')),
    );
    expect(offenders).toStrictEqual([]);
  });
});

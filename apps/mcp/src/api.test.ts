import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingHttpHeaders, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { createLocalApi, networkMessage, REQUEST_TIMEOUT_MS } from './api.js';
import type { FileSuggestionRequest, LocalApi, RecordBranchRequest } from './api.js';

// The API client (MCP-CONTRACT 7.3 and section 6, part 1; BRANCH-CONTRACT 5): exactly seven
// requests, JSON, no Origin, a timeout, and plain errors instead of throws.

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

/** Calls every request the client knows, once. */
async function callEverything(api: LocalApi): Promise<void> {
  await api.health();
  await api.state();
  await api.listSuggestions();
  await api.fileSuggestion(FILE_BODY);
  await api.listBranches();
  await api.recordBranch(RECORD_BODY);
  await api.gaps(JOURNEY);
}

describe('createLocalApi requests', () => {
  it('knows exactly seven requests, and nothing else', async () => {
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
    expect(sent).toHaveLength(9);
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
    ]);
    for (const { headers } of seen) {
      expect(headers.origin).toBeUndefined();
    }
    expect(seen[3]?.headers['content-type']).toBe('application/json');
    expect(seen[5]?.headers['content-type']).toBe('application/json');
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

import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type {
  AnyCommand,
  Id,
  JourneySnapshot,
  Suggestion,
  WorkspaceState,
} from '@journeymapper/model';
import type * as ServerModule from '@journeymapper/server';
import type { LoadedSeed } from '@journeymapper/server';
import { test as base, expect } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

import { startMcp } from './mcp.js';
import type { McpSession } from './mcp.js';

// The fixtures every end-to-end test uses (docs/APP-CONTRACT.md 11, B29):
//
// - `server`: a fresh local server per test, on a free port, with an in-memory store loaded with
//   the seed and the built web app. Tests never share state, so they run in parallel. With the
//   `exportsDir` option on, the server also writes each released version's exports
//   (DEPTH-CONTRACT 4.1) to a temporary folder of the test's own, removed after the test.
// - `guards`: what the browser did that a test must not allow. Every test fails on a console
//   error, a page error, a Content Security Policy violation, or a request to any origin but the
//   test's own server; such a request is also stopped before it is sent.
// - `page` and `baseURL`: Playwright's own, pointed at the test's server and watched by the guards.
// - `mcp`: the built MCP server, started over stdio and pointed at the test's server, with a real
//   MCP client connected (docs/MCP-CONTRACT.md 9). Each process is closed after the test.

/** The seed's clock, as the web app's tests use it (`SEED_NOW` in src/test/seed-state.ts). */
export const SEED_NOW = '2026-10-17T12:00:00.000Z';

/** The built web app the server serves. `pnpm test:e2e` builds it first. */
const WEB_DIST = fileURLToPath(new URL('../dist', import.meta.url));

/** `GET /api/state` (contract 3.4). */
export interface StateResponse {
  seq: number;
  state: WorkspaceState;
}

/** The test's own server, and ways to talk to it from the test process. */
export interface TestServer {
  /** `http://127.0.0.1:<port>`, which is also its origin. */
  readonly url: string;
  readonly seed: LoadedSeed;
  readonly serviceId: Id;
  /** The frailty pathway, the seed journey most tests work in. */
  readonly journeyId: Id;
  /**
   * The folder the server writes each released version's exports to, with the `exportsDir` option
   * on; `null` when it writes none, the default.
   */
  readonly exportsDir: string | null;
  /** `GET /api/state`, from the test process. */
  state(): Promise<StateResponse>;
  /** A journey's draft from `GET /api/state`; the frailty pathway by default. */
  draft(journeyId?: Id): Promise<JourneySnapshot>;
  /** The last log seq, from `GET /api/health`. */
  seq(): Promise<number>;
  /** Waits until the log's last seq is at least `seq`. */
  waitForSeq(seq: number, timeoutMs?: number): Promise<void>;
  /** `POST /api/commands` with Node's `fetch`, as a script outside the app would send it. */
  post(journeyId: Id | null, commands: AnyCommand[]): Promise<{ status: number; body: unknown }>;
  /** `GET /api/suggestions/:id` (MCP contract 5.1), from the test process. */
  suggestion(id: Id): Promise<Suggestion>;
  /** `GET /api/suggestions`, every status, newest first, with the table's rev. */
  suggestions(): Promise<{ rev: number; suggestions: Suggestion[] }>;
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GET ${url} answered ${response.status}: ${await response.text()}`);
  }
  return (await response.json()) as T;
}

/**
 * The test's view of a server at `url`: the seed's ids and the routes it reads from the test
 * process. The `server` fixture makes one for its in-process server; the tests that start the
 * built server as a child process (processes.ts) make one for it the same way.
 */
export function testServer(url: string, seed: LoadedSeed, exportsDir: string | null): TestServer {
  const journeyId = seed.journeyIds['frailty'];
  if (journeyId === undefined) {
    throw new Error('The seed has no frailty journey.');
  }
  const seq = async () => (await getJson<{ seq: number }>(`${url}/api/health`)).seq;
  const state = () => getJson<StateResponse>(`${url}/api/state`);
  return {
    url,
    seed,
    serviceId: seed.serviceId,
    journeyId,
    exportsDir,
    state,
    async draft(id = journeyId) {
      const journey = (await state()).state.journeys[id];
      if (journey === undefined) {
        throw new Error(`The server has no journey ${id}.`);
      }
      return journey.draft;
    },
    seq,
    async waitForSeq(target, timeoutMs = 5000) {
      await expect
        .poll(seq, { timeout: timeoutMs, message: `the log to reach seq ${target}` })
        .toBeGreaterThanOrEqual(target);
    },
    async post(id, commands) {
      const response = await fetch(`${url}/api/commands`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ journeyId: id, commands }),
      });
      return { status: response.status, body: await response.json() };
    },
    async suggestion(id) {
      return (await getJson<{ suggestion: Suggestion }>(`${url}/api/suggestions/${id}`)).suggestion;
    },
    suggestions() {
      return getJson<{ rev: number; suggestions: Suggestion[] }>(`${url}/api/suggestions`);
    },
  };
}

// --- Guards ------------------------------------------------------------------------------------

/** What a guard caught. */
export type GuardKind = 'console' | 'pageerror' | 'csp' | 'request';

export interface GuardIssue {
  kind: GuardKind;
  text: string;
}

/** A request the browser made, as the guards saw it. */
export interface SeenRequest {
  method: string;
  url: string;
}

/**
 * App bugs the guards let through for now, so the other tests can still say something. Each is
 * shown by its own failing test in guards.spec.ts ("Known app bugs"). Everything else the guards
 * catch fails the test. Remove an entry when its bug is fixed.
 */
export const KNOWN_APP_ISSUES: readonly { kind: GuardKind; text: RegExp; why: string }[] = [];

/** The page function the browser calls with each CSP violation. */
const CSP_BINDING = '__jmGuardCspViolation';

/** What Chromium writes to the console when the Content Security Policy blocks something. */
const CSP_MESSAGE = /Content Security Policy/i;

/**
 * Runs in the page before any of its own scripts: reports every `securitypolicyviolation` to the
 * guards through the exposed binding. Self-contained, because Playwright sends it as source.
 */
function listenForCspViolations(binding: string): void {
  document.addEventListener(
    'securitypolicyviolation',
    (event) => {
      const report = (window as unknown as Record<string, ((text: string) => unknown) | undefined>)[
        binding
      ];
      void report?.(
        `${event.effectiveDirective} blocked ${event.blockedURI} in ${event.sourceFile}`,
      );
    },
    true,
  );
}

/**
 * Watches a browser context for what no test may allow, and keeps a list of what it saw. Tests
 * that check the guards themselves read the list and `take` what they caused.
 */
export class Guards {
  readonly issues: GuardIssue[] = [];
  /** What matched `KNOWN_APP_ISSUES`, kept apart so it doesn't fail the test. */
  readonly tolerated: GuardIssue[] = [];
  /** Every request the browser made, in order. */
  readonly requests: SeenRequest[] = [];
  readonly #watched = new WeakSet<Page>();

  constructor(readonly origin: string) {}

  /** Whether the browser may load a URL: the test server's origin, or data that is already here. */
  allows(url: string): boolean {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    if (parsed.protocol === 'data:' || parsed.protocol === 'about:') {
      return true;
    }
    // A blob URL's origin is the page's that made it, so `origin` covers blob: as well.
    return parsed.origin === this.origin;
  }

  /** Watches every page the context has or opens, and stops requests to other origins. */
  async watchContext(context: BrowserContext): Promise<void> {
    context.on('request', (request) => {
      const url = request.url();
      this.requests.push({ method: request.method(), url });
      if (!this.allows(url)) {
        this.#add('request', `${request.method()} ${url}`);
      }
    });
    context.on('page', (page) => {
      this.watchPage(page);
    });
    for (const page of context.pages()) {
      this.watchPage(page);
    }
    // Reported above, and also stopped here, so nothing a test does can leave the machine.
    await context.route(
      (url) => !this.allows(url.href),
      (route) => route.abort('blockedbyclient'),
    );
    await context.exposeBinding(CSP_BINDING, (_source, text: unknown) => {
      this.#add('csp', typeof text === 'string' ? text : JSON.stringify(text));
    });
    await context.addInitScript(listenForCspViolations, CSP_BINDING);
  }

  /** Listens to one page's console, errors and sockets. A page is watched once. */
  watchPage(page: Page): void {
    if (this.#watched.has(page)) {
      return;
    }
    this.#watched.add(page);
    page.on('console', (message) => {
      const text = message.text();
      if (CSP_MESSAGE.test(text)) {
        this.#add('csp', text);
      } else if (message.type() === 'error') {
        const { url, lineNumber } = message.location();
        this.#add('console', `${text} (${url}:${lineNumber})`);
      }
    });
    page.on('pageerror', (error) => {
      this.#add('pageerror', error.stack ?? error.message);
    });
    page.on('websocket', (socket) => {
      if (!this.allows(socket.url())) {
        this.#add('request', `WebSocket ${socket.url()}`);
      }
    });
  }

  /** Removes and returns the issues of one kind, for the tests that cause them on purpose. */
  take(kind: GuardKind): GuardIssue[] {
    const taken = this.issues.filter((issue) => issue.kind === kind);
    const kept = this.issues.filter((issue) => issue.kind !== kind);
    this.issues.splice(0, this.issues.length, ...kept);
    return taken;
  }

  /** Throws with everything the guards caught, if anything. */
  assertClean(): void {
    if (this.issues.length === 0) {
      return;
    }
    const lines = this.issues.map((issue) => `- ${issue.kind}: ${issue.text}`);
    throw new Error(`The page did something no test allows:\n${lines.join('\n')}`);
  }

  #add(kind: GuardKind, text: string): void {
    const known = KNOWN_APP_ISSUES.some((issue) => issue.kind === kind && issue.text.test(text));
    (known ? this.tolerated : this.issues).push({ kind, text });
  }
}

// --- The fixtures ------------------------------------------------------------------------------

interface Options {
  /** The clock the seed is loaded at. */
  seedNow: string;
  /**
   * Whether the server writes each released version's exports to a temporary folder of the test's
   * own (`server.exportsDir`), removed after the test. Off by default: no files.
   */
  exportsDir: boolean;
}

/** MCP sessions for one test, each its own MCP server process talking to the test's server. */
export interface McpClients {
  /**
   * Starts the built MCP server over stdio with `--server` set to the test's server, and connects
   * a client whose `clientInfo.name` is `clientName` (`claude-code` by default; Claude Desktop
   * calls itself `claude-ai`). Resolves once the process has said which server it uses.
   */
  connect(clientName?: string): Promise<McpSession>;
}

interface Fixtures {
  server: TestServer;
  guards: Guards;
  mcp: McpClients;
}

export const test = base.extend<Options & Fixtures>({
  seedNow: [SEED_NOW, { option: true }],
  exportsDir: [false, { option: true }],

  server: async ({ seedNow, exportsDir }, provide) => {
    if (!existsSync(join(WEB_DIST, 'index.html'))) {
      throw new Error(`The web app isn't built in ${WEB_DIST}. Run pnpm test:e2e, or pnpm build.`);
    }
    // Loaded here rather than at the top, so listing the tests in the runner doesn't load
    // node:sqlite; the workers that run them start without its experimental warning.
    const { BlueprintStore, loadSeed, startServer }: typeof ServerModule =
      await import('@journeymapper/server');
    const store = BlueprintStore.open(':memory:');
    try {
      const seeded = loadSeed(store, { now: seedNow });
      if (!seeded.ok) {
        throw new Error(`The seed failed to load: ${seeded.error.message}`);
      }
      const exports = exportsDir ? mkdtempSync(join(tmpdir(), 'journeymapper-e2e-exports-')) : null;
      try {
        const running = await startServer({
          store,
          port: 0,
          webDir: WEB_DIST,
          exportsDir: exports,
        });
        try {
          await provide(testServer(running.url, seeded.value, exports));
        } finally {
          await running.close();
        }
      } finally {
        if (exports !== null) {
          rmSync(exports, { recursive: true, force: true });
        }
      }
    } finally {
      store.close();
    }
  },

  baseURL: async ({ server }, provide) => {
    await provide(server.url);
  },

  mcp: async ({ server }, provide) => {
    const sessions: McpSession[] = [];
    await provide({
      async connect(clientName = 'claude-code') {
        const session = await startMcp(server.url, clientName);
        sessions.push(session);
        // Its one start line names the server it talks to: the test's own, on loopback.
        await expect
          .poll(() => session.stderr(), { message: 'the MCP server to say which server it uses' })
          .toContain(`journeymapper MCP server, using ${server.url}\n`);
        return session;
      },
    });
    await Promise.all(sessions.map((session) => session.close()));
  },

  guards: async ({ context, server }, provide) => {
    const guards = new Guards(new URL(server.url).origin);
    await guards.watchContext(context);
    await provide(guards);
  },

  page: async ({ page, guards }, provide) => {
    guards.watchPage(page);
    await provide(page);
    // One round trip, so whatever the page logged before now has arrived. A closed page has
    // nothing more to say.
    await page.evaluate(() => 0).catch(() => 0);
    guards.assertClean();
  },
});

export { expect };

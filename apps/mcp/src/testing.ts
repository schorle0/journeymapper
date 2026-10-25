import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';

import { LOCAL_USER, newId } from '@journeymapper/model';
import type {
  BoardNarrative,
  Branch,
  Decision,
  GapLabel,
  Id,
  Investigation,
  Proposal,
  WorkspaceState,
} from '@journeymapper/model';
import { BlueprintStore, loadSeed, startServer } from '@journeymapper/server';
import type { LoadedSeed } from '@journeymapper/server';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import type { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';

import { networkMessage } from './api.js';
import type { ApiResult, LocalApi } from './api.js';

// Helpers for the MCP contract tests (MCP-CONTRACT 9). Nothing at runtime imports this file, and
// the build leaves it out, so `dist` never loads `@journeymapper/server` or `node:sqlite`.
// Servers listen on 127.0.0.1 port 0 only.

/** The clock the seeded server and the tests share, so lint's freshness rule is stable. */
export const SEED_NOW = '2026-10-17T12:00:00.000Z';

export interface SeededServer {
  /** The local server's address, such as `http://127.0.0.1:53124`, without a trailing slash. */
  url: string;
  store: BlueprintStore;
  seed: LoadedSeed;
  /** Stops the server and closes the store. Closing twice does nothing. */
  close(): Promise<void>;
}

/**
 * Starts a real local server on a free loopback port with an in-memory store holding the
 * frailty demo, loaded at `now` (default `SEED_NOW`).
 */
export async function startSeededServer(options: { now?: string } = {}): Promise<SeededServer> {
  const now = options.now ?? SEED_NOW;
  const store = BlueprintStore.open(':memory:');
  const loaded = loadSeed(store, { now });
  if (!loaded.ok) {
    store.close();
    throw new Error(`The seed didn't load: ${loaded.error.message}`);
  }
  const server = await startServer({ store, port: 0, webDir: null, now: () => now });
  let closed: Promise<void> | undefined;
  return {
    url: server.url,
    store,
    seed: loaded.value,
    close() {
      closed ??= server.close().finally(() => {
        store.close();
      });
      return closed;
    },
  };
}

export interface ConnectedClient {
  client: Client;
  /** Closes the client and the server. */
  close(): Promise<void>;
}

/**
 * Connects a real MCP client, calling itself `clientName` in its `clientInfo`, to `server`
 * over the SDK's in-memory transport. The client's default negotiation runs the 2025-era
 * `initialize` handshake.
 */
export async function connectClient(
  server: McpServer,
  clientName = 'claude-code',
): Promise<ConnectedClient> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: clientName, version: '1.0.0' });
  await client.connect(clientTransport);
  return {
    client,
    async close() {
      await client.close();
      await server.close();
    },
  };
}

/**
 * Connects a real MCP client to servers from `factory` the way the stdio entry serves them
 * (`serveStdio`, over the in-memory transport), with the client pinned to the 2026-07-28
 * protocol, so every request carries its `clientInfo` in the `_meta` envelope.
 */
export async function connectModernClient(
  factory: () => McpServer,
  clientName = 'claude-code',
): Promise<ConnectedClient> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const connection = serveStdio(factory, { transport: serverTransport });
  const client = new Client(
    { name: clientName, version: '1.0.0' },
    { versionNegotiation: { mode: { pin: '2026-07-28' } } },
  );
  await client.connect(clientTransport);
  return {
    client,
    async close() {
      await client.close();
      await connection.close();
    },
  };
}

/** A `LocalApi` for tests that never touches the network: each request answers `NETWORK` unless overridden. */
export function fakeApi(overrides: Partial<LocalApi> = {}): LocalApi {
  const baseUrl = overrides.baseUrl ?? 'http://127.0.0.1:4280';
  const unreachable = <T>(): Promise<ApiResult<T>> =>
    Promise.resolve({
      ok: false,
      error: { status: 0, code: 'NETWORK', message: networkMessage(baseUrl) },
    });
  return {
    baseUrl,
    health: overrides.health ?? unreachable,
    state: overrides.state ?? unreachable,
    listSuggestions: overrides.listSuggestions ?? unreachable,
    fileSuggestion: overrides.fileSuggestion ?? unreachable,
    listBranches: overrides.listBranches ?? unreachable,
    recordBranch: overrides.recordBranch ?? unreachable,
    gaps: overrides.gaps ?? unreachable,
    flow: overrides.flow ?? unreachable,
    fileProposal: overrides.fileProposal ?? unreachable,
    getProposal: overrides.getProposal ?? unreachable,
    getDecision: overrides.getDecision ?? unreachable,
    addEvidence: overrides.addEvidence ?? unreachable,
    setNarrative: overrides.setNarrative ?? unreachable,
    labelGaps: overrides.labelGaps ?? unreachable,
    board: overrides.board ?? unreachable,
    picture: overrides.picture ?? unreachable,
    render: overrides.render ?? unreachable,
  };
}

/** The store's last log seq and its state, to show that a tool call changed nothing. */
export interface StoreSnapshot {
  lastSeq: number;
  state: WorkspaceState;
}

/** Takes a deep copy of the store's last seq and state (MCP-CONTRACT section 6, part 4). */
export function snapshotStore(store: BlueprintStore): StoreSnapshot {
  return {
    lastSeq: store.readLog().at(-1)?.seq ?? 0,
    state: structuredClone(store.state()),
  };
}

/** An answer from the local server, read as JSON. */
export interface PostedAnswer {
  status: number;
  body: unknown;
}

/**
 * POSTs `body` as JSON to `path` on the seeded server with `headers`. It uses `node:http`
 * rather than `fetch`, because `api.ts` is the only file in `apps/mcp/src` that calls `fetch`
 * (MCP-CONTRACT section 6, part 1), and this helper stands in for the app, not for the MCP server.
 */
function postJson(
  local: SeededServer,
  path: string,
  body: unknown,
  headers: Record<string, string>,
): Promise<PostedAnswer> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const request = httpRequest(
      new URL(path, local.url),
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          ...headers,
        },
      },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          text += chunk;
        });
        response.on('end', () => {
          try {
            resolve({ status: response.statusCode ?? 0, body: JSON.parse(text) as unknown });
          } catch (error) {
            reject(error instanceof Error ? error : new Error(String(error)));
          }
        });
      },
    );
    request.on('error', reject);
    request.end(payload);
  });
}

/**
 * POSTs `body` to `path` on the seeded server the way the app does, with the server's own
 * `Origin`: the one thing the MCP server's client never sends. Tests use it to do what a person
 * does in the app (save an account, create a journey) and to show what Claude can't do.
 */
export function postAsApp(local: SeededServer, path: string, body: unknown): Promise<PostedAnswer> {
  return postJson(local, path, body, { Origin: local.url });
}

/**
 * POSTs to `path` with no `Origin` at all, as the MCP server's client would if it could ask: the
 * branch routes that save, share, adjust and discard refuse it.
 */
export function postWithoutOrigin(
  local: SeededServer,
  path: string,
  body: unknown = {},
): Promise<PostedAnswer> {
  return postJson(local, path, body, {});
}

/**
 * Creates an empty journey, without a version, in the seed's service, the way the app does: a
 * `createJourney` command posted to `POST /api/commands`. Returns the journey's id. It changes
 * the blueprint, so call it before taking a snapshot.
 */
export async function createJourneyThroughApi(local: SeededServer, name: string): Promise<Id> {
  const id = newId();
  const answer = await postAsApp(local, '/api/commands', {
    journeyId: null,
    commands: [{ type: 'createJourney', journey: { id, serviceId: local.seed.serviceId, name } }],
  });
  if (answer.status !== 200) {
    throw new Error(
      `Creating the journey failed (HTTP ${answer.status}): ${JSON.stringify(answer.body)}`,
    );
  }
  return id;
}

/** The branches table: its rev and every row, to show what a call changed in it. */
export interface BranchesSnapshot {
  rev: number;
  branches: Branch[];
}

/**
 * Takes a deep copy of the branches table (BRANCH-CONTRACT 5): `record_branch` moves only this,
 * and every other tool leaves it as it was.
 */
export function snapshotBranches(store: BlueprintStore): BranchesSnapshot {
  return {
    rev: store.branchesRev(),
    branches: structuredClone(store.listBranches()),
  };
}

/** The decision flow's tables: its rev and every row, to show what a call changed in them. */
export interface FlowSnapshot {
  rev: number;
  proposals: Proposal[];
  decisions: Decision[];
  investigations: Investigation[];
  narratives: BoardNarrative[];
  gapLabels: GapLabel[];
}

/**
 * Takes a deep copy of the decision flow (DECISION-CONTRACT 5.1): `propose_change` moves only the
 * proposals, `label_gaps` only the labels and `set_board_narrative` only the summaries, and every
 * other tool leaves it as it was.
 */
export function snapshotFlow(store: BlueprintStore): FlowSnapshot {
  return structuredClone({
    rev: store.flowRev(),
    proposals: store.listProposals(),
    decisions: store.listDecisions(),
    investigations: store.listInvestigations(),
    narratives: store.listNarratives(),
    gapLabels: store.listGapLabels(),
  });
}

/** A file from `apps/mcp/fixtures` (MCP-CONTRACT 7.8), as text. */
export function readFixture(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
}

/**
 * A fixture of draft commands as Claude would pass it to `suggest_changes`: `journeyId` or
 * `newJourney`, and `commands`. Only the shape is read here; the tool checks the rest.
 */
export function readCommandsFixture(name: string): Record<string, unknown> & {
  commands: unknown[];
} {
  const parsed: unknown = JSON.parse(readFixture(name));
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !('commands' in parsed) ||
    !Array.isArray(parsed.commands)
  ) {
    throw new Error(`The fixture ${name} isn't a suggest_changes call with commands.`);
  }
  return parsed as Record<string, unknown> & { commands: unknown[] };
}

/** The step the frailty journey's sources are on, and the ids of its two sources. */
export interface FrailtySources {
  stepId: Id;
  policyId: Id;
  guidanceId: Id;
}

/**
 * Gives the seed's frailty step "Draft the call summary" two sources, the way a person does in the
 * app, then merges the seed's open proposal as the app does, which releases the draft as version 2.
 * So the official version has sources that a proposal written against it can change. It changes
 * the blueprint, so call it before taking a snapshot, or take one again after.
 */
export async function releaseFrailtyWithSources(local: SeededServer): Promise<FrailtySources> {
  const journeyId = local.seed.journeyIds.frailty;
  const draft = journeyId === undefined ? undefined : local.store.getJourney(journeyId)?.draft;
  const step = Object.values(draft?.elements ?? {}).find(
    (element) => element.title === 'Draft the call summary',
  );
  if (journeyId === undefined || step === undefined) {
    throw new Error('The seed has no frailty step "Draft the call summary".');
  }
  const policyId = newId();
  const guidanceId = newId();
  const freshness = { verifiedAt: '2026-10-03T12:00:00.000Z', verifiedBy: LOCAL_USER };
  const added = await postAsApp(local, '/api/commands', {
    journeyId,
    commands: [
      {
        type: 'addSource',
        elementId: step.id,
        source: { id: policyId, label: 'Local discharge policy', system: 'SharePoint', freshness },
      },
      {
        type: 'addSource',
        elementId: step.id,
        source: { id: guidanceId, label: 'Frailty register guidance', freshness },
      },
    ],
  });
  if (added.status !== 200) {
    throw new Error(
      `Adding the sources failed (HTTP ${added.status}): ${JSON.stringify(added.body)}`,
    );
  }
  const merged = await postAsApp(
    local,
    `/api/proposals/${local.seed.flow.proposalIds.open}/decide`,
    { outcome: 'merge', rationale: 'Release the sources.', loop: 'single', note: 'With sources' },
  );
  if (merged.status !== 200) {
    throw new Error(`Merging failed (HTTP ${merged.status}): ${JSON.stringify(merged.body)}`);
  }
  return { stepId: step.id, policyId, guidanceId };
}

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { lint } from '@journeymapper/model';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { LOOPBACK_ONLY_MESSAGE } from './config.js';
import { MCP_SERVER_VERSION } from './server.js';
import {
  readCommandsFixture,
  readFixture,
  snapshotBranches,
  snapshotFlow,
  snapshotStore,
  startSeededServer,
} from './testing.js';
import type { SeededServer } from './testing.js';
import { TOOLS } from './tools/index.js';

/** The tools M4 adds (DECISION-CONTRACT 5.2), which every listing must show. */
const M4_TOOLS = [
  'list_branches',
  'propose_change',
  'list_open_decisions',
  'get_decision',
  'label_gaps',
  'add_evidence',
  'get_board_data',
  'set_board_narrative',
];

// The stdio entry (MCP-CONTRACT 7.1, 7.2), run as its own process the way Claude Code starts
// it. Vitest can't build first, so most tests run the TypeScript source: Node 22 strips the
// types, the `@journeymapper/source` condition loads the model's source, and a small resolve
// hook maps the source's `.js` imports to their `.ts` files, as TypeScript does. The last test
// runs the built `dist/index.js` with plain Node, exactly as Claude Desktop does (MCP-CONTRACT 9),
// building the model, the picture kit and the MCP package first when their `dist` is missing or
// out of date.

const ENTRY = fileURLToPath(new URL('./index.ts', import.meta.url));

/** A resolve hook: a relative `.js` import that doesn't exist loads the `.ts` beside it. */
const RESOLVE_HOOK = `export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (error) {
    const relative = specifier.startsWith('./') || specifier.startsWith('../');
    if (error?.code === 'ERR_MODULE_NOT_FOUND' && relative && specifier.endsWith('.js')) {
      return nextResolve(specifier.slice(0, -3) + '.ts', context);
    }
    throw error;
  }
}`;

function dataUrl(code: string): string {
  return `data:text/javascript,${encodeURIComponent(code)}`;
}

/** The Node flags that run `src/index.ts` as it is. */
const NODE_ARGS = [
  '--experimental-strip-types',
  '--disable-warning=ExperimentalWarning',
  '--conditions=@journeymapper/source',
  '--import',
  dataUrl(
    `import { register } from 'node:module'; register(${JSON.stringify(dataUrl(RESOLVE_HOOK))});`,
  ),
];

const NEWLINE = '\n';

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

interface Message {
  jsonrpc: '2.0';
  id?: number;
  method: string;
  params?: object;
}

/** Whether `stdout` holds a JSON line answering the request `id`. */
function hasAnswer(stdout: string, id: number): boolean {
  return stdout.split(NEWLINE).some((line) => {
    try {
      return (JSON.parse(line) as { id?: unknown }).id === id;
    } catch {
      return false;
    }
  });
}

/**
 * Runs the entry with `args` as a raw stdio session: writes each message as one line, waits for
 * the answer to each request before writing the next, then closes stdin and resolves with the
 * exit code and everything the process wrote. With no messages, stdin closes at once.
 */
function runEntry(args: readonly string[], messages: readonly Message[] = []): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...NODE_ARGS, ENTRY, ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let next = 0;
    let waitingFor: number | undefined;
    const pump = (): void => {
      while (waitingFor === undefined || hasAnswer(stdout, waitingFor)) {
        const message = messages[next];
        if (message === undefined) {
          child.stdin.end();
          return;
        }
        next += 1;
        child.stdin.write(JSON.stringify(message) + NEWLINE);
        waitingFor = message.id;
      }
    };
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
      pump();
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
    pump();
  });
}

const INITIALIZE: Message = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'claude-code', version: '1.0.0' },
  },
};

describe('the stdio entry', () => {
  let local: SeededServer;
  const now = new Date().toISOString();

  beforeAll(async () => {
    // Seeded now, because the child lints with its own clock.
    local = await startSeededServer({ now });
  });

  afterAll(async () => {
    await local.close();
  });

  function frailtyId(): string {
    const journeyId = local.seed.journeyIds.frailty;
    if (journeyId === undefined) {
      throw new Error('The seed has no frailty journey.');
    }
    return journeyId;
  }

  it('serves the tools to a real MCP client over stdio, with the start line on stderr', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [...NODE_ARGS, ENTRY, '--server', local.url],
      stderr: 'pipe',
    });
    let stderr = '';
    transport.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    const client = new Client({ name: 'claude-code', version: '1.0.0' });
    // A stdout line that parses but isn't a protocol message reaches the client as an error.
    // The next test reads stdout line by line, which catches plain text too.
    const errors: Error[] = [];
    client.onerror = (error) => {
      errors.push(error);
    };

    try {
      await client.connect(transport);
      expect(client.getServerVersion()).toMatchObject({
        name: 'journeymapper',
        version: MCP_SERVER_VERSION,
      });

      // The listing follows the registry, and shows every tool M4 adds.
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toStrictEqual(TOOLS.map((tool) => tool.name));
      expect(tools.map((tool) => tool.name)).toStrictEqual(expect.arrayContaining(M4_TOOLS));

      const journeyId = frailtyId();
      const result = await client.callTool({ name: 'lint_blueprint', arguments: { journeyId } });
      const journey = local.store.getJourney(journeyId);
      if (journey === undefined) {
        throw new Error('The store has no frailty journey.');
      }
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toStrictEqual({
        journeyId,
        journeyName: journey.draft.journey.name,
        issues: lint(journey.draft, { evidence: journey.records.evidence, now }),
      });

      // The audit of M7 (CONTEXT-CONTRACT 3.3) ranks the same warnings.
      const audited = await client.callTool({ name: 'audit_blueprint', arguments: { journeyId } });
      expect(audited.isError).toBeFalsy();
      const ranked = audited.structuredContent as { findings: { rule: string }[] };
      expect(ranked.findings.map((finding) => finding.rule).toSorted()).toStrictEqual(
        lint(journey.draft, { evidence: journey.records.evidence, now })
          .map((issue) => issue.rule)
          .toSorted(),
      );

      await vi.waitFor(() => {
        expect(stderr).toContain(`journeymapper MCP server, using ${local.url}${NEWLINE}`);
      });
      expect(errors).toStrictEqual([]);
    } finally {
      await client.close();
    }
  }, 30_000);

  it('writes nothing but protocol messages to stdout, and exits cleanly when stdin closes', async () => {
    const journeyId = frailtyId();
    const { code, stdout, stderr } = await runEntry(
      ['--server', local.url],
      [
        INITIALIZE,
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'lint_blueprint', arguments: { journeyId } },
        },
      ],
    );

    expect(code).toBe(0);
    expect(stderr).toBe(`journeymapper MCP server, using ${local.url}${NEWLINE}`);
    // Every byte on stdout is part of a JSON-RPC message, one per line.
    expect(stdout.endsWith(NEWLINE)).toBe(true);
    const messages = stdout
      .slice(0, -NEWLINE.length)
      .split(NEWLINE)
      .map((line) => JSON.parse(line) as { jsonrpc: string; id: number; result: unknown });
    expect(messages.map((message) => [message.jsonrpc, message.id])).toStrictEqual([
      ['2.0', 1],
      ['2.0', 2],
      ['2.0', 3],
    ]);
    expect(messages[0]?.result).toMatchObject({
      serverInfo: { name: 'journeymapper', version: MCP_SERVER_VERSION },
    });
    expect(messages[1]?.result).toMatchObject({
      tools: expect.arrayContaining([
        expect.objectContaining({ name: 'lint_blueprint' }),
      ]) as unknown,
    });
    const listed = (messages[1]?.result as { tools: { name: string }[] }).tools;
    expect(listed.map((tool) => tool.name)).toStrictEqual(TOOLS.map((tool) => tool.name));
    expect(listed.map((tool) => tool.name)).toStrictEqual(expect.arrayContaining(M4_TOOLS));
    expect(messages[2]?.result).toMatchObject({ structuredContent: { journeyId } });
  }, 30_000);

  it.each([
    ['https://example.com', ['--server', 'https://example.com']],
    ['http://192.168.1.10:4280', ['--server=http://192.168.1.10:4280']],
  ])(
    'refuses %s with exit code 2 and the contract message on stderr',
    async (_what, args) => {
      const { code, stdout, stderr } = await runEntry(args);

      expect(code).toBe(2);
      expect(stderr).toBe(LOOPBACK_ONLY_MESSAGE + NEWLINE);
      expect(stderr).toBe(
        "journeymapper's MCP server only talks to a journeymapper server on this computer. Use an address like http://127.0.0.1:4280." +
          NEWLINE,
      );
      expect(stdout).toBe('');
    },
    30_000,
  );
});

// --- The built entry ---------------------------------------------------------------------------

const MCP_DIR = fileURLToPath(new URL('..', import.meta.url));
const MODEL_DIR = fileURLToPath(new URL('../../../packages/model', import.meta.url));
const SCENES_DIR = fileURLToPath(new URL('../../../packages/scenes', import.meta.url));
const BUILT_ENTRY = join(MCP_DIR, 'dist', 'index.js');
const TSC = createRequire(import.meta.url).resolve('typescript/bin/tsc');

/**
 * The newest modification time of the TypeScript a package builds from: everything under `src`
 * but the tests and the MCP package's own `testing.ts`, which its build leaves out too.
 */
function newestSource(packageDir: string): number {
  const walk = (dir: string): number =>
    readdirSync(dir, { withFileTypes: true }).reduce((newest, entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        return Math.max(newest, walk(path));
      }
      const built =
        entry.name.endsWith('.ts') &&
        !entry.name.endsWith('.test.ts') &&
        path !== join(MCP_DIR, 'src', 'testing.ts');
      return built ? Math.max(newest, statSync(path).mtimeMs) : newest;
    }, 0);
  return walk(join(packageDir, 'src'));
}

/**
 * Whether a package's built entry (`dist/index.js` unless `entry` says otherwise) is missing or
 * older than any of its sources.
 */
function isStale(packageDir: string, entry = 'index.js'): boolean {
  const built = join(packageDir, 'dist', entry);
  return !existsSync(built) || statSync(built).mtimeMs < newestSource(packageDir);
}

/**
 * The picture kit's pure half, which the MCP package imports (`@journeymapper/scenes/recipe`) and
 * plain Node loads from `dist`. The package has no `dist/index.js`: its entries are the two halves.
 */
const SCENES_ENTRY = join('recipe', 'index.js');

/** Builds a package the way `pnpm build` does: `tsc -p tsconfig.build.json` in its folder. */
function build(packageDir: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [TSC, '-p', 'tsconfig.build.json'], {
      cwd: packageDir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      output += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(
          new Error(`Building ${packageDir} failed with exit code ${String(code)}:\n${output}`),
        );
      }
    });
  });
}

const BUILD_LOCK = join(MCP_DIR, '..', '..', 'node_modules', '.cache', 'journeymapper-build-lock');

// --- One build at a time -----------------------------------------------------------------------
// The tests that build `dist` before they run built code (`apps/mcp/src/stdio.test.ts` and the
// server's `restore/cli.test.ts`) can start in the same run, and each may build `packages/model`:
// two `tsc` runs writing the same `dist` can leave a half-written file for the other's built code
// to load. So the "build what is stale" step takes this lock first: a folder made with `mkdirSync`,
// which is atomic and fails when it exists, kept under the repo's `node_modules/.cache` and removed
// when the step ends, however it ends. A lock older than `staleMs` was left by a run that was
// killed, and is taken over. (Two waiters taking over the same stale lock at the same instant could
// still collide; that needs a run killed mid-build and two more starting in the same few
// milliseconds.) This block is the same in both files, so neither needs a shared package.

interface BuildLockOptions {
  /** The lock folder; default `node_modules/.cache/journeymapper-build-lock` at the repo root. */
  dir?: string;
  /** How old a lock is before it counts as left behind; default 5 minutes. */
  staleMs?: number;
  /** How long to wait for the lock before giving up; default 8 minutes. */
  timeoutMs?: number;
  /** How long to wait between looks; default 100 milliseconds. */
  pollMs?: number;
}

/** Runs `work` once it holds the build lock, and lets the lock go afterwards. */
async function withBuildLock<T>(
  work: () => Promise<T>,
  options: BuildLockOptions = {},
): Promise<T> {
  const { dir = BUILD_LOCK, staleMs = 300_000, timeoutMs = 480_000, pollMs = 100 } = options;
  mkdirSync(dirname(dir), { recursive: true });
  const waitingSince = Date.now();
  for (;;) {
    try {
      mkdirSync(dir);
      break;
    } catch (error) {
      if (
        typeof error !== 'object' ||
        error === null ||
        !('code' in error) ||
        error.code !== 'EEXIST'
      ) {
        throw error;
      }
    }
    const held = statSync(dir, { throwIfNoEntry: false });
    if (held !== undefined && Date.now() - held.mtimeMs > staleMs) {
      rmSync(dir, { recursive: true, force: true });
      continue;
    }
    if (Date.now() - waitingSince > timeoutMs) {
      throw new Error(
        `Waited ${Math.round(timeoutMs / 1000)} seconds for the build lock ${dir}. ` +
          'Another run may be stuck; delete that folder and run the tests again.',
      );
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  try {
    return await work();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// --- end of the build lock ---------------------------------------------------------------------

describe('the built entry', () => {
  let local: SeededServer;

  beforeAll(async () => {
    // Plain Node loads the model's and the picture kit's `dist`, so they are built first, then the
    // MCP package, which reads their types. A build that is up to date is left alone.
    // Under the build lock, so staleness is read after any other run's build has finished.
    await withBuildLock(async () => {
      const modelStale = isStale(MODEL_DIR);
      if (modelStale) {
        await build(MODEL_DIR);
      }
      const scenesStale = isStale(SCENES_DIR, SCENES_ENTRY);
      if (scenesStale) {
        await build(SCENES_DIR);
      }
      if (modelStale || scenesStale || isStale(MCP_DIR)) {
        await build(MCP_DIR);
      }
    });
    expect(isStale(MODEL_DIR)).toBe(false);
    expect(isStale(SCENES_DIR, SCENES_ENTRY)).toBe(false);
    expect(isStale(MCP_DIR)).toBe(false);
    local = await startSeededServer({ now: new Date().toISOString() });
  }, 600_000);

  afterAll(async () => {
    await local.close();
  });

  it('files the discharge fixture from Claude Desktop over stdio, recorded as claude-desktop', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [BUILT_ENTRY, '--server', local.url],
      stderr: 'pipe',
    });
    let stderr = '';
    transport.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    // Claude Desktop calls itself claude-ai.
    const client = new Client({ name: 'claude-ai', version: '1.0.0' });
    const before = snapshotStore(local.store);

    try {
      await client.connect(transport);
      expect(client.getServerVersion()).toMatchObject({
        name: 'journeymapper',
        version: MCP_SERVER_VERSION,
      });

      const result = await client.callTool({
        name: 'suggest_changes',
        arguments: {
          ...readCommandsFixture('discharge-commands.json'),
          sourceText: readFixture('discharge-document.md'),
        },
      });

      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      const structured = result.structuredContent as { suggestionId?: unknown } | undefined;
      const pending = local.store.listSuggestions({ status: 'pending' });
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({
        id: structured?.suggestionId,
        status: 'pending',
        target: { kind: 'newJourney', serviceId: local.seed.serviceId, name: 'Leaving hospital' },
        source: { kind: 'assistant', client: 'claude-desktop' },
      });
      expect(result.structuredContent).toMatchObject({
        status: 'pending',
        journeyName: 'Leaving hospital',
        reviewUrl: `${local.url}/?suggestion=${pending[0]?.id ?? ''}`,
      });
      // Filing wrote the suggestions table only.
      expect(snapshotStore(local.store)).toStrictEqual(before);
      await vi.waitFor(() => {
        expect(stderr).toContain(`journeymapper MCP server, using ${local.url}${NEWLINE}`);
      });
    } finally {
      await client.close();
    }
  }, 60_000);

  it("records the nurse account's branch against the seed's pending account over stdio, as claude-code", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [BUILT_ENTRY, '--server', local.url],
      stderr: 'pipe',
    });
    const client = new Client({ name: 'claude-code', version: '1.0.0' });
    const pendingId = local.seed.branchIds['pending-account'];
    const frailtyId = local.seed.journeyIds.frailty;
    const fixture = readCommandsFixture('account-branch-commands.json');
    const before = snapshotStore(local.store);
    const branchesBefore = snapshotBranches(local.store);

    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toStrictEqual(
        expect.arrayContaining(['list_pending_accounts', 'record_branch', 'list_gaps']),
      );
      // The built entry lists the same tools as the source, M4's among them.
      expect(tools.map((tool) => tool.name)).toStrictEqual(TOOLS.map((tool) => tool.name));
      expect(tools.map((tool) => tool.name)).toStrictEqual(expect.arrayContaining(M4_TOOLS));

      // Claude's part, as the structure_account prompt asks: list the accounts, read the
      // journey's official version, then record one branch for the account.
      const listed = await client.callTool({ name: 'list_pending_accounts', arguments: {} });
      expect(listed.isError, JSON.stringify(listed.content)).toBeFalsy();
      expect(listed.structuredContent).toMatchObject({
        accounts: [
          { branchId: pendingId, journeyId: frailtyId, authorRole: 'Carer support worker' },
        ],
      });
      const official = await client.callTool({
        name: 'get_blueprint_context',
        arguments: { depth: 2, journeyId: frailtyId, version: 'official' },
      });
      expect(official.isError, JSON.stringify(official.content)).toBeFalsy();
      expect(official.structuredContent).toMatchObject({ depth: 2, version: 'official' });
      // The built entry carries the brief too (DEPTH-CONTRACT 5): the journey's, with no focus.
      expect(official.structuredContent).toMatchObject({
        brief: expect.stringMatching(
          /^# Frailty pathway, end to end \(demo\)\n\n## Purpose\n/u,
        ) as unknown,
      });

      const result = await client.callTool({
        name: 'record_branch',
        arguments: { branchId: pendingId, commands: fixture.commands },
      });

      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      expect(result.structuredContent).toMatchObject({
        branchId: pendingId,
        journeyId: frailtyId,
        status: 'draft',
        reviewUrl: `${local.url}/my-step?branch=${pendingId ?? ''}`,
      });
      const lines = (result.structuredContent as { lines: unknown[] }).lines;
      expect(lines).toHaveLength(5);

      const stored = local.store.getBranch(pendingId ?? '');
      expect(stored).toMatchObject({ status: 'draft', authorRole: 'Carer support worker' });
      expect(stored?.commands).toHaveLength(5);
      const added = stored?.commands[0];
      expect(
        added?.type === 'addElement' ? added.element.freshness.verifiedBy : undefined,
      ).toStrictEqual({
        kind: 'assistant',
        client: 'claude-code',
      });
      // Recording wrote the branches table only: the log and the state, with every version,
      // are as they were, and so is every other branch.
      expect(snapshotStore(local.store)).toStrictEqual(before);
      const after = snapshotBranches(local.store);
      expect(after.rev).toBe(branchesBefore.rev + 1);
      expect(after.branches.filter((branch) => branch.id !== pendingId)).toStrictEqual(
        branchesBefore.branches.filter((branch) => branch.id !== pendingId),
      );
    } finally {
      await client.close();
    }
  }, 60_000);

  it('files the pharmacy proposal from the three shared branches over stdio, as claude-code, and reads it back', async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [BUILT_ENTRY, '--server', local.url],
      stderr: 'pipe',
    });
    const client = new Client({ name: 'claude-code', version: '1.0.0' });
    const frailtyId = local.seed.journeyIds.frailty;
    const fixture = readCommandsFixture('proposal-pharmacy-commands.json');
    const before = snapshotStore(local.store);
    const flowBefore = snapshotFlow(local.store);

    try {
      await client.connect(transport);

      // Claude's part, as the draft_proposal prompt asks: the gap, the branches behind it, the
      // official version, then one propose_change call.
      const gaps = await client.callTool({
        name: 'list_gaps',
        arguments: { journeyId: frailtyId },
      });
      const gap = (
        gaps.structuredContent as { gaps: { title: string; gap: { branchIds: string[] } }[] }
      ).gaps.find((view) => view.title === 'Call the pharmacy about medicines');
      expect(gap?.gap.branchIds).toHaveLength(3);
      const branches = await client.callTool({
        name: 'list_branches',
        arguments: { journeyId: frailtyId, branchIds: gap?.gap.branchIds },
      });
      expect(branches.isError, JSON.stringify(branches.content)).toBeFalsy();
      expect(
        (branches.structuredContent as { branches: { authorRole: string }[] }).branches
          .map((branch) => branch.authorRole)
          .toSorted(),
      ).toStrictEqual(['Community nurse', 'GP', 'Home care worker']);
      const official = await client.callTool({
        name: 'get_blueprint_context',
        arguments: { depth: 2, journeyId: frailtyId, version: 'official' },
      });
      expect(official.isError, JSON.stringify(official.content)).toBeFalsy();

      const result = await client.callTool({
        name: 'propose_change',
        arguments: {
          journeyId: frailtyId,
          title: 'Call the pharmacy when the medicines at home do not match the list',
          rationale: 'The three roles each say they ring the pharmacy before the visits start.',
          source: { kind: 'branches', branchIds: gap?.gap.branchIds },
          commands: fixture.commands,
        },
      });

      expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
      const filed = result.structuredContent as {
        proposalId: string;
        reviewUrl: string;
        lines: unknown[];
      };
      expect(filed.reviewUrl).toBe(`${local.url}/?proposal=${filed.proposalId}`);
      expect(filed.lines).toHaveLength(2);
      const stored = local.store.getProposal(filed.proposalId);
      expect(stored).toMatchObject({
        journeyId: frailtyId,
        status: 'open',
        source: { kind: 'branches', branchIds: gap?.gap.branchIds },
      });
      const added = stored?.commands[0];
      expect(
        added?.type === 'addElement' ? added.element.freshness.verifiedBy : undefined,
      ).toStrictEqual({ kind: 'assistant', client: 'claude-code' });
      // Filing wrote the proposals table and the three branches' status only.
      expect(snapshotStore(local.store)).toStrictEqual(before);
      const flowAfter = snapshotFlow(local.store);
      expect(flowAfter.proposals).toHaveLength(flowBefore.proposals.length + 1);
      expect(flowAfter.decisions).toStrictEqual(flowBefore.decisions);
      expect(
        local.store
          .listBranches({ status: 'proposed' })
          .map((branch) => branch.id)
          .toSorted(),
      ).toStrictEqual([...(gap?.gap.branchIds ?? [])].toSorted());

      // And a person's inbox, read back through the same process, has it first.
      const decision = await client.callTool({
        name: 'get_decision',
        arguments: { id: filed.proposalId },
      });
      expect(decision.structuredContent).toMatchObject({
        proposal: { id: filed.proposalId, status: 'open' },
        review: { nextVersion: 2, conflicts: [], blocked: null },
      });
      const open = await client.callTool({ name: 'list_open_decisions', arguments: {} });
      expect((open.structuredContent as { proposals: { id: string }[] }).proposals[0]?.id).toBe(
        filed.proposalId,
      );
    } finally {
      await client.close();
    }
  }, 60_000);
});

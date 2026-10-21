import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { BlueprintStore } from './store/index.js';

// main.ts itself, started the way `pnpm start` starts it: what it prints, in order, and what it
// leaves in the database (PACKAGING-CONTRACT 2, B81). Importing it runs it, so each start is a
// fresh import with its own arguments; its own signal listeners stop it again.

const ORIGINAL_ARGV = process.argv;

let folder: string;
let db: string;
let logged: string[];
let errors: string[];
let errorSpy: MockInstance<typeof console.error>;
const running: (() => Promise<void>)[] = [];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'journeymapper-main-'));
  db = join(folder, 'blueprint.sqlite');
  logged = [];
  errors = [];
  vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logged.push(args.map(String).join(' '));
  });
  errorSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args.map(String).join(' '));
  });
});

afterEach(async () => {
  for (const stop of running.splice(0)) {
    await stop();
  }
  process.argv = ORIGINAL_ARGV;
  process.exitCode = undefined;
  vi.restoreAllMocks();
  rmSync(folder, { recursive: true, force: true });
});

/** Starts main.ts with these arguments. Returns a function that stops it, as Ctrl+C does. */
async function startMain(...args: string[]): Promise<() => Promise<void>> {
  const before = new Set<unknown>(process.listeners('SIGTERM'));
  process.argv = [process.execPath, 'main.js', '--db', db, '--web', folder, ...args];
  vi.resetModules();
  await import('./main.js');
  const added = process.listeners('SIGTERM').filter((listener) => !before.has(listener));
  if (added.length === 0) {
    return () => Promise.resolve();
  }
  let stopped = false;
  const stop = async (): Promise<void> => {
    if (stopped) {
      return;
    }
    stopped = true;
    const mark = logged.length;
    for (const listener of added) {
      listener('SIGTERM');
    }
    await vi.waitFor(() => {
      expect(logged.slice(mark)).toContain('journeymapper stopped.');
    });
  };
  running.push(stop);
  return stop;
}

/** The port in the first start line. */
function portOf(line: string | undefined): number {
  const port = /^journeymapper is running at http:\/\/127\.0\.0\.1:(\d+)$/.exec(line ?? '')?.[1];
  if (port === undefined) {
    throw new Error(`Not the "running at" line: ${String(line)}`);
  }
  return Number(port);
}

function demoSeedLoaded(): boolean {
  const store = BlueprintStore.open(db);
  try {
    return store.listServices().length > 0;
  } finally {
    store.close();
  }
}

describe('main.ts', () => {
  it('with --seed on an empty database: the seed line, then the three start lines', async () => {
    const stop = await startMain('--port', '0', '--seed');

    expect(logged).toHaveLength(4);
    expect(logged[0]).toBe(`Loaded the demo journey into ${resolve(db)}.`);
    const port = portOf(logged[1]);
    expect(port).toBeGreaterThan(0);
    expect(logged.slice(2)).toStrictEqual([
      'Open that address in your browser. Press Ctrl+C to stop.',
      `Your data is in ${resolve(db)}.`,
    ]);
    expect(errors).toStrictEqual([]);
    expect((await fetch(`http://127.0.0.1:${port}/api/health`)).status).toBe(200);

    await stop();
    expect(demoSeedLoaded()).toBe(true);
  });

  it('with --seed on a database that holds a service: only the three start lines', async () => {
    const first = await startMain('--port', '0', '--seed');
    await first();
    const before = BlueprintStore.open(db);
    const logLength = before.readLog().length;
    before.close();
    logged.length = 0;

    const second = await startMain('--port', '0', '--seed');

    expect(logged).toHaveLength(3);
    portOf(logged[0]);
    expect(logged[1]).toBe('Open that address in your browser. Press Ctrl+C to stop.');
    expect(logged[2]).toBe(`Your data is in ${resolve(db)}.`);
    expect(errors).toStrictEqual([]);
    await second();

    const after = BlueprintStore.open(db);
    expect(after.readLog()).toHaveLength(logLength);
    after.close();
  });

  it('without --seed: the three start lines, and an empty database stays empty', async () => {
    const stop = await startMain('--port', '0');

    expect(logged).toHaveLength(3);
    portOf(logged[0]);
    await stop();
    expect(demoSeedLoaded()).toBe(false);
  });

  it('keeps its errors as they were: a busy port gives the plain message and no start lines', async () => {
    await startMain('--port', '0');
    const busy = portOf(logged[0]);
    logged.length = 0;

    await startMain('--port', String(busy));

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errors).toStrictEqual([
      `Port ${busy} is already in use. Stop whatever is using it, or pick another with --port <n>.`,
    ]);
    expect(logged).toStrictEqual([]);
    expect(process.exitCode).toBe(1);
  });
});

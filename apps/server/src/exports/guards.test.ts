import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import { worldStore } from '../http/testing.js';
import { ExportsWriter } from './writer.js';

// What the writer does with an export it can't trust: a file whose path would leave its folder,
// and a version `exportVersion` turns down. Neither can happen with the package as it is, so the
// package is replaced here.

const { exportVersion } = vi.hoisted(() => ({ exportVersion: vi.fn() }));

vi.mock('@journeymapper/exports', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@journeymapper/exports')>()),
  exportVersion,
}));

let root: string;
let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'journeymapper-exports-guards-'));
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  logged.mockRestore();
  exportVersion.mockReset();
  rmSync(root, { recursive: true, force: true });
});

describe('an export the writer does not trust', () => {
  it.each([
    ['climbs out of the folder', '../escaped.txt'],
    ['climbs out from inside a folder', 'skills/../../escaped.txt'],
  ])('refuses a file that %s, writes nothing of the version, and logs it once', (_what, path) => {
    exportVersion.mockReturnValue({
      ok: true,
      files: [
        { path: 'README.md', kind: 'index', title: 'Index', text: 'fine' },
        { path, kind: 'skill', title: 'Bad', text: 'bad' },
      ],
    });
    const store = worldStore({ release: true });
    const dir = join(root, 'exports');
    const writer = new ExportsWriter(store, dir);
    writer.sync();
    writer.sync();

    expect(existsSync(join(dir, 'discharge', 'version-1'))).toBe(false);
    expect(existsSync(join(root, 'escaped.txt'))).toBe(false);
    expect(existsSync(join(dir, 'escaped.txt'))).toBe(false);
    expect(existsSync(join(dir, 'discharge', 'escaped.txt'))).toBe(false);
    expect(readdirSync(join(dir, 'discharge'))).toStrictEqual([`version-1.partial-${process.pid}`]);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain('is outside its folder');
    store.close();
  });

  it('logs a version that exportVersion turns down, once, and writes nothing', () => {
    exportVersion.mockReturnValue({
      ok: false,
      error: { code: 'NOT_FOUND', message: 'There is no such version.' },
    });
    const store = worldStore({ release: true });
    const dir = join(root, 'exports');
    const writer = new ExportsWriter(store, dir);
    writer.sync();
    writer.sync();

    expect(existsSync(dir)).toBe(false);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain('There is no such version.');
    store.close();
  });
});

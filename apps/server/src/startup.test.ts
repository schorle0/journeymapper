import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadSeed } from './seed/load.js';
import { seedIfEmpty, startLines } from './startup.js';
import { BlueprintStore } from './store/index.js';

// What main.ts says when it starts (PACKAGING-CONTRACT 2, B81): the demo loads quietly into an
// empty database and never touches one that holds a service, and the three start lines follow.

vi.mock('./seed/load.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./seed/load.js')>();
  return { ...actual, loadSeed: vi.fn(actual.loadSeed) };
});

const DB = '/home/someone/journeymapper/data/blueprint.sqlite';

let store: BlueprintStore;
let said: string[];

const say = (line: string): void => {
  said.push(line);
};

beforeEach(() => {
  store = BlueprintStore.open(':memory:');
  said = [];
});

afterEach(() => {
  store.close();
});

describe('seedIfEmpty', () => {
  it('loads the demo into an empty database and says so in one line', () => {
    expect(store.listServices()).toHaveLength(0);

    expect(seedIfEmpty(store, DB, say)).toBeNull();

    expect(said).toStrictEqual([`Loaded the demo journey into ${DB}.`]);
    expect(store.listServices()).toHaveLength(1);
    expect(store.readLog().length).toBeGreaterThan(0);
  });

  it('leaves a database that holds a service as it is, and says nothing', () => {
    expect(seedIfEmpty(store, DB, say)).toBeNull();
    said = [];
    const stateBefore = store.state();
    const logBefore = store.readLog();
    vi.mocked(loadSeed).mockClear();

    expect(seedIfEmpty(store, DB, say)).toBeNull();

    expect(said).toStrictEqual([]);
    expect(loadSeed).not.toHaveBeenCalled();
    expect(store.state()).toStrictEqual(stateBefore);
    expect(store.readLog()).toStrictEqual(logBefore);
  });

  it("hands back the reason when the seed can't load, and says nothing", () => {
    vi.mocked(loadSeed).mockReturnValueOnce({
      ok: false,
      error: { code: 'INVALID_COMMAND', message: 'The seed would not load.' },
    });

    expect(seedIfEmpty(store, DB, say)).toBe('The seed would not load.');

    expect(said).toStrictEqual([]);
    expect(store.listServices()).toHaveLength(0);
  });
});

describe('startLines', () => {
  it('gives the three lines of the contract, in order, with the address and the database', () => {
    expect(startLines('http://127.0.0.1:4280', DB)).toStrictEqual([
      'journeymapper is running at http://127.0.0.1:4280',
      'Open that address in your browser. Press Ctrl+C to stop.',
      `Your data is in ${DB}.`,
    ]);
  });

  it('shows the address it is given, whatever the port', () => {
    const lines = startLines('http://127.0.0.1:51234', 'C:\\Users\\me\\data\\blueprint.sqlite');

    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('journeymapper is running at http://127.0.0.1:51234');
    expect(lines[2]).toBe('Your data is in C:\\Users\\me\\data\\blueprint.sqlite.');
  });
});

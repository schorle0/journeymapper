import { loadSeed } from './seed/load.js';
import type { BlueprintStore } from './store/index.js';

// What `main.ts` says when it starts (PACKAGING-CONTRACT 2), kept apart from the process so it can
// be tested: loading the demo into an empty database, and the lines that follow the server
// listening. `main.ts` passes `console.log` and the resolved paths.

/**
 * Loads the demo seed into a store that holds no service and says so with `say`. A store that
 * already holds one is used as it is, with nothing said (B81), so starting never touches your
 * data. Returns the reason the seed failed to load, or null.
 */
export function seedIfEmpty(
  store: BlueprintStore,
  db: string,
  say: (line: string) => void,
): string | null {
  if (store.listServices().length > 0) {
    return null;
  }
  const loaded = loadSeed(store, { now: new Date().toISOString() });
  if (!loaded.ok) {
    return loaded.error.message;
  }
  say(`Loaded the demo journey into ${db}.`);
  return null;
}

/** The three lines for after the server listens: where it is, what to do, where the data is. */
export function startLines(url: string, db: string): string[] {
  return [
    `journeymapper is running at ${url}`,
    'Open that address in your browser. Press Ctrl+C to stop.',
    `Your data is in ${db}.`,
  ];
}

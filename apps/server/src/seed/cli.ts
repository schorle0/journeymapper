import { existsSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { lint } from '@journeymapper/model';

import { BlueprintStore } from '../store/index.js';
import { loadSeed } from './load.js';

// `pnpm seed`: loads the frailty pathway demo into data/blueprint.sqlite at the repo root. It
// refuses to touch a database that already holds a service, unless `--reset` deletes the file
// first. It makes no network calls.

const RESET_FLAG = '--reset';

/** This file sits in `apps/server/src/seed` (or `dist/seed`), four folders below the repo root. */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const DATABASE_PATH = resolve(REPO_ROOT, 'data', 'blueprint.sqlite');
/** How the database is named in messages. */
const DATABASE_NAME = 'data/blueprint.sqlite';

/** The files SQLite may keep beside the database. */
const SIBLING_SUFFIXES = ['-wal', '-shm', '-journal'];

function countElements(count: number): string {
  return `${count} ${count === 1 ? 'element' : 'elements'}`;
}

/** Deletes the database file and any SQLite files beside it. True when there was anything to delete. */
function removeDatabase(): boolean {
  let deleted = false;
  for (const path of [DATABASE_PATH, ...SIBLING_SUFFIXES.map((suffix) => DATABASE_PATH + suffix)]) {
    if (existsSync(path)) {
      rmSync(path);
      deleted = true;
    }
  }
  return deleted;
}

/** Loads the seed into an open store, prints what it made, and returns the exit code. */
function seed(store: BlueprintStore): number {
  if (store.listServices().length > 0) {
    console.error(
      `${DATABASE_NAME} already holds a service, so the seed leaves it alone.\n` +
        `To delete it and load the demo again, run: pnpm seed ${RESET_FLAG}`,
    );
    return 1;
  }

  const now = new Date().toISOString();
  const loaded = loadSeed(store, { now });
  if (!loaded.ok) {
    console.error(
      `${loaded.error.message}\n` +
        `The database may hold part of the seed. To start again, run: pnpm seed ${RESET_FLAG}`,
    );
    return 1;
  }

  const journeys = Object.values(loaded.value.journeyIds).map((id) => {
    const state = store.getJourney(id);
    if (state === undefined) {
      throw new Error(`The journey ${id} is missing after the seed loaded.`);
    }
    return state;
  });

  console.log(`Loaded the demo seed into ${DATABASE_NAME} (${loaded.value.entries} log entries).`);
  console.log('');
  console.log('Journeys');
  for (const { draft } of journeys) {
    console.log(`  ${draft.journey.name}: ${countElements(Object.keys(draft.elements).length)}`);
  }
  console.log('');
  console.log('Lint warnings');
  for (const { draft, records } of journeys) {
    console.log(`  ${draft.journey.name}`);
    const issues = lint(draft, { evidence: records.evidence, now });
    if (issues.length === 0) {
      console.log('    none');
    }
    for (const issue of issues) {
      console.log(`    ${issue.rule}: ${issue.message}`);
    }
  }
  return 0;
}

function main(args: readonly string[]): number {
  const unknown = args.filter((arg) => arg !== RESET_FLAG);
  if (unknown.length > 0) {
    console.error(`Unknown option: ${unknown.join(' ')}. The only option is ${RESET_FLAG}.`);
    return 1;
  }
  if (args.includes(RESET_FLAG) && removeDatabase()) {
    console.log(`Deleted the existing database ${DATABASE_NAME}.`);
  }

  const store = BlueprintStore.open(DATABASE_PATH);
  try {
    return seed(store);
  } finally {
    store.close();
  }
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`The seed stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}

import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  branchSnapshot,
  computeGaps,
  describeGaps,
  lint,
  officialVersion,
} from '@journeymapper/model';
import type { Gap, GapInput, GapView, Id } from '@journeymapper/model';

import { clearedLines } from '../exports/clear.js';
import { BlueprintStore } from '../store/index.js';
import { loadSeed } from './load.js';
import { removeDatabase } from './reset.js';

// `pnpm seed`: loads the frailty pathway demo into data/blueprint.sqlite at the repo root. It
// refuses to touch a database that already holds a service, unless `--reset` deletes the file,
// and what the writer made in the exports folder beside it (B77, B83), first. It prints what it
// made: the journeys, their lint warnings, the official version of each, the seed's branches, the
// gaps the shared ones make, the decision flow's history (the proposal waiting, the past decision
// and the open investigation) and the drawings of the demo's pictures it stored. It makes no
// network calls.

const RESET_FLAG = '--reset';

/** This file sits in `apps/server/src/seed` (or `dist/seed`), four folders below the repo root. */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const DATABASE_PATH = resolve(REPO_ROOT, 'data', 'blueprint.sqlite');
/** How the database is named in messages. */
const DATABASE_NAME = 'data/blueprint.sqlite';
/** How the exports folder beside the database is named in messages. */
const EXPORTS_NAME = 'data/exports';

/** A gap's kind in the words the coordinator reads. */
const GAP_KIND_WORDS: Record<Gap['kind'], string> = {
  missing: 'Missing',
  moved: 'Moved',
  differs: 'Done differently',
  extra: 'Extra step',
};

function countElements(count: number): string {
  return `${count} ${count === 1 ? 'element' : 'elements'}`;
}

function countChanges(count: number): string {
  return `${count} ${count === 1 ? 'change' : 'changes'}`;
}

function countDrawings(count: number): string {
  return `${count} ${count === 1 ? 'drawing' : 'drawings'}`;
}

/** The gaps the shared branches on a journey's official version make, with their words. */
function gapsOf(store: BlueprintStore, journeyId: Id): GapView[] {
  const state = store.state();
  const official = officialVersion(state, journeyId);
  if (official === undefined) {
    return [];
  }
  const shared = store.listBranches({ journeyId, status: 'shared' });
  const inputs = shared.map((branch): GapInput => {
    const built = branchSnapshot(state, branch);
    if (!built.ok) {
      throw new Error(`The branch ${branch.id} can't be built after the seed loaded.`);
    }
    return { branch, base: built.base, after: built.snapshot };
  });
  return describeGaps(official, computeGaps(official, inputs), shared, inputs);
}

/** What the decision flow holds, one line each: proposals waiting, decisions made, investigations. */
function decisionLines(store: BlueprintStore): string[] {
  const waiting = store
    .listProposals({ status: 'open' })
    .map((proposal) => `Waiting: ${proposal.title}`);
  const decided = store.listDecisions().map((decision) => {
    const title = store.getProposal(decision.proposalId)?.title ?? decision.proposalId;
    const version =
      decision.versionId === undefined ? undefined : store.getVersion(decision.versionId);
    const made = version === undefined ? '' : `, version ${version.number}`;
    return `Decided: ${title} (${decision.outcome}${made})`;
  });
  const investigating = store.listInvestigations().map((investigation) => {
    const due =
      investigation.dueAt === undefined ? '' : `, due ${investigation.dueAt.slice(0, 10)}`;
    return `Investigation: ${investigation.status}, ${investigation.ownerRole}${due}`;
  });
  return [...waiting, ...decided, ...investigating];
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

  console.log('');
  console.log('Versions');
  for (const { draft } of journeys) {
    const version = officialVersion(store.state(), draft.journey.id);
    console.log(
      `  ${draft.journey.name}: ${version === undefined ? 'none' : `version ${version.number}`}`,
    );
  }

  console.log('');
  console.log('Branches');
  for (const id of Object.values(loaded.value.branchIds)) {
    const branch = store.getBranch(id);
    if (branch === undefined) {
      throw new Error(`The branch ${id} is missing after the seed loaded.`);
    }
    console.log(
      `  ${branch.authorRole}: ${branch.status}, ${countChanges(branch.commands.length)}`,
    );
  }

  console.log('');
  console.log('Gaps');
  for (const { draft } of journeys) {
    console.log(`  ${draft.journey.name}`);
    const views = gapsOf(store, draft.journey.id);
    if (views.length === 0) {
      console.log('    none');
    }
    for (const { gap, title, roles } of views) {
      console.log(`    ${GAP_KIND_WORDS[gap.kind]}: ${title} (${roles.join(', ')})`);
    }
  }

  console.log('');
  console.log('Decisions');
  for (const line of decisionLines(store)) {
    console.log(`  ${line}`);
  }

  console.log('');
  console.log('Pictures');
  console.log(
    loaded.value.renders === 0
      ? '  none stored, so each picture is drawn the first time it is shown'
      : `  ${countDrawings(loaded.value.renders)} stored, so the demo shows its pictures at once`,
  );
  return 0;
}

function main(args: readonly string[]): number {
  const unknown = args.filter((arg) => arg !== RESET_FLAG);
  if (unknown.length > 0) {
    console.error(`Unknown option: ${unknown.join(' ')}. The only option is ${RESET_FLAG}.`);
    return 1;
  }
  if (args.includes(RESET_FLAG)) {
    const removed = removeDatabase(DATABASE_PATH);
    if (removed.database) {
      console.log(`Deleted the existing database ${DATABASE_NAME}.`);
    }
    for (const line of clearedLines(EXPORTS_NAME, removed.exports)) {
      console.log(line);
    }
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

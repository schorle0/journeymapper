import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import fc from 'fast-check';
import { apply } from '@journeymapper/model';
import type { Actor, AnyCommand, Command, Id } from '@journeymapper/model';
import {
  arbIntent,
  fixedActor,
  fixtureId,
  IDS,
  intentToCommand,
  smallJourneyCommands,
} from '@journeymapper/model/testing';
import type { Intent } from '@journeymapper/model/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { pngBytes } from '../http/testing.js';
import { BlueprintStore, restoreBackup } from './index.js';
import type { StoreResult, WriteResult } from './index.js';

// Property test for the JSON backup (PACKAGING-CONTRACT 3 and 7): after a random sequence of
// commands, undos and redos by two actors, and a board summary in any characters at all, the
// backup's file text restores into a new file whose backup is the same document apart from
// `exportedAt`, and whose log, state, undo stacks and flow rev are the original's. And for any
// images (VISUAL-CONTRACT 4.3): after any bytes behind the three magic numbers, the backup
// restores each image byte for byte, and the drawings cached beside them are left out.

const ACTORS: readonly Actor[] = [fixedActor, { kind: 'assistant', client: 'claude-code' }];
type ActorIndex = 0 | 1;
/** Builds the starting journey, so neither actor can undo it away. */
const SETUP: Actor = { kind: 'assistant', client: 'test-setup' };

const SERVICE = IDS.service;
const JOURNEY = IDS.journey;
/** An empty journey that generated child journey links point at, so they can succeed. */
const CHILD = fixtureId(3);

const EXPORTED_AT = '2026-10-21T08:00:00.000Z';
const LATER = '2026-10-22T08:00:00.000Z';

/** Each run writes and reopens a file, so fewer runs than the replay property's. */
const NUM_RUNS = 40;
const PROPERTY_TIMEOUT_MS = 60_000;

/** Any bytes after the magic numbers of a PNG, a JPEG or a WebP file (RIFF, a size, WEBP). */
const arbImage: fc.Arbitrary<{ mime: string; bytes: Buffer }> = fc.oneof(
  fc.uint8Array({ maxLength: 3000 }).map((tail) => ({
    mime: 'image/png',
    bytes: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), tail]),
  })),
  fc.uint8Array({ maxLength: 3000 }).map((tail) => ({
    mime: 'image/jpeg',
    bytes: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), tail]),
  })),
  fc
    .tuple(fc.uint8Array({ minLength: 4, maxLength: 4 }), fc.uint8Array({ maxLength: 3000 }))
    .map(([size, tail]) => ({
      mime: 'image/webp',
      bytes: Buffer.concat([Buffer.from('RIFF'), size, Buffer.from('WEBP'), tail]),
    })),
);

/** A render key: 64 lower-case hex characters. */
const arbRenderKey = fc
  .array(fc.integer({ min: 0, max: 15 }), { minLength: 64, maxLength: 64 })
  .map((digits) => digits.map((digit) => digit.toString(16)).join(''));

type Step =
  | { kind: 'do'; actor: ActorIndex; intents: Intent[] }
  | { kind: 'undo'; actor: ActorIndex }
  | { kind: 'redo'; actor: ActorIndex };

const arbActor = fc.constantFrom<ActorIndex>(0, 1);

const arbStep: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      kind: fc.constant<'do'>('do'),
      actor: arbActor,
      intents: fc.oneof(
        { weight: 3, arbitrary: fc.tuple(arbIntent).map((intents): Intent[] => intents) },
        { weight: 1, arbitrary: fc.array(arbIntent, { minLength: 2, maxLength: 3 }) },
      ),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant<'undo'>('undo'), actor: arbActor }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant<'redo'>('redo'), actor: arbActor }) },
);

/** Gives every intent in the run its own seed, so the ids a run makes never clash by accident. */
function restampSeeds(steps: Step[]): Step[] {
  let seed = 0;
  return steps.map((step) =>
    step.kind === 'do'
      ? { ...step, intents: step.intents.map((intent) => ({ ...intent, seed: seed++ })) }
      : step,
  );
}

const arbSteps = fc.array(arbStep, { maxLength: 40, size: 'max' }).map(restampSeeds);

/** Any code points at all, lone surrogates and NUL included, with something besides spaces. */
const arbSummary = fc
  .string({ unit: 'binary', minLength: 1, maxLength: 24 })
  .filter((text) => text.trim() !== '');

function time(n: number): string {
  return new Date(Date.UTC(2026, 9, 17, 12, 0, 0) + n * 1000).toISOString();
}

function must<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

const structureCommands: Command[] = smallJourneyCommands.filter(
  (cmd) => cmd.type === 'addStage' || cmd.type === 'addLane',
);

/** An in-memory store with one service, the journey the steps change and an empty child. */
function openSeeded(): BlueprintStore {
  const store = BlueprintStore.open(':memory:');
  const setup: AnyCommand[] = [
    {
      type: 'createService',
      service: { id: SERVICE, name: 'Frailty pathway', audience: 'Older people' },
    },
    { type: 'createJourney', journey: { id: JOURNEY, serviceId: SERVICE, name: 'Discharge' } },
    { type: 'createJourney', journey: { id: CHILD, serviceId: SERVICE, name: 'Medication' } },
  ];
  must(store.execute(null, setup, SETUP, time(0)));
  must(store.execute(JOURNEY, structureCommands, SETUP, time(0)));
  return store;
}

/** Points generated links to child journeys that don't exist at the empty child instead. */
function withExistingChild(store: BlueprintStore, cmd: Command): Command {
  const exists = (id: Id): boolean => store.getJourney(id) !== undefined;
  if (cmd.type === 'addElement') {
    const childId = cmd.element.childJourneyId;
    if (childId !== undefined && !exists(childId)) {
      return { ...cmd, element: { ...cmd.element, childJourneyId: CHILD } };
    }
  }
  if (cmd.type === 'attachChildJourney' && !exists(cmd.childJourneyId)) {
    return { ...cmd, childJourneyId: CHILD };
  }
  return cmd;
}

/** Turns a step's intents into commands, each against the draft the ones before it would leave. */
function commandsFor(store: BlueprintStore, intents: readonly Intent[], actor: Actor): Command[] {
  const start = store.getJourney(JOURNEY)?.draft;
  if (start === undefined) {
    throw new Error('The journey is missing.');
  }
  let draft = start;
  return intents.map((intent) => {
    const cmd = withExistingChild(store, intentToCommand(draft, intent));
    const result = apply(draft, cmd, actor);
    if (result.ok) {
      draft = result.snapshot;
    }
    return cmd;
  });
}

function runStep(store: BlueprintStore, step: Step, index: number): StoreResult<WriteResult> {
  const actor = ACTORS[step.actor] ?? fixedActor;
  const at = time(index + 1);
  switch (step.kind) {
    case 'do':
      return store.execute(JOURNEY, commandsFor(store, step.intents, actor), actor, at);
    case 'undo':
      return store.undo(JOURNEY, actor, at);
    case 'redo':
      return store.redo(JOURNEY, actor, at);
  }
}

/** The reads a restore must give back exactly. */
function reads(store: BlueprintStore): unknown {
  return {
    log: store.readLog(),
    state: store.state(),
    narratives: store.listNarratives(),
    flowRev: store.flowRev(),
    stacks: ACTORS.map((actor) => [store.canUndo(JOURNEY, actor), store.canRedo(JOURNEY, actor)]),
  };
}

describe('restoreBackup: round-trip property', () => {
  let dir: string;
  let run = 0;
  let entries = 0;
  let imageRuns = 0;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-backup-property-'));
  });

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it(
    'restores any log and any summary exactly, through the file text',
    () => {
      fc.assert(
        fc.property(arbSteps, arbSummary, (steps, summary) => {
          const store = openSeeded();
          try {
            steps.forEach((step, index) => runStep(store, step, index));
            must(store.setNarrative(JOURNEY, summary, fixedActor, time(steps.length + 1)));
            const first = store.exportBackup(EXPORTED_AT);
            const text = `${JSON.stringify(first, null, 2)}\n`;

            run += 1;
            const path = join(dir, `run-${run}.sqlite`);
            const restored = restoreBackup(JSON.parse(text) as unknown, path);
            expect(restored.ok).toBe(true);
            const reopened = BlueprintStore.open(path);
            try {
              const second = reopened.exportBackup(LATER);
              expect({ ...second, exportedAt: EXPORTED_AT }).toStrictEqual(first);
              expect(reads(reopened)).toStrictEqual(reads(store));
            } finally {
              reopened.close();
            }
            entries += first.tables.command_log.length;
          } finally {
            store.close();
          }
        }),
        { numRuns: NUM_RUNS },
      );
      // Every run left exactly its own file: no temporary file, no journal.
      expect(readdirSync(dir).filter((name) => !name.startsWith('images-'))).toHaveLength(run);
      // The runs wrote real logs, not only the setup entries.
      expect(entries).toBeGreaterThan(NUM_RUNS * 2 + 50);
    },
    PROPERTY_TIMEOUT_MS,
  );

  it(
    'restores any images byte for byte, and leaves the cached drawings out',
    () => {
      fc.assert(
        fc.property(
          fc.array(arbImage, { maxLength: 6 }),
          fc.array(arbRenderKey, { maxLength: 3 }),
          (images, keys) => {
            const store = BlueprintStore.open(':memory:');
            try {
              const ids = images.map((image, index) =>
                store.putPicture(image.mime, image.bytes, time(index)),
              );
              for (const key of keys) {
                store.putRender(key, pngBytes(64), '1', time(100));
              }
              const first = store.exportBackup(EXPORTED_AT);
              const text = `${JSON.stringify(first, null, 2)}\n`;
              expect(first.tables.pictures).toHaveLength(new Set(ids).size);
              expect(Object.keys(first.tables)).not.toContain('renders');

              imageRuns += 1;
              const path = join(dir, `images-${imageRuns}.sqlite`);
              expect(restoreBackup(JSON.parse(text) as unknown, path).ok).toBe(true);
              const reopened = BlueprintStore.open(path);
              try {
                for (const [index, image] of images.entries()) {
                  const got = reopened.getPicture(ids[index] ?? '');
                  expect(got?.id).toBe(createHash('sha256').update(image.bytes).digest('hex'));
                  expect(got?.mime).toBe(image.mime);
                  expect(Buffer.from(got?.bytes ?? []).equals(image.bytes)).toBe(true);
                }
                for (const key of keys) {
                  expect(reopened.getRender(key)).toBeUndefined();
                }
                expect({ ...reopened.exportBackup(LATER), exportedAt: EXPORTED_AT }).toStrictEqual(
                  first,
                );
              } finally {
                reopened.close();
              }
            } finally {
              store.close();
            }
          },
        ),
        { numRuns: NUM_RUNS },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );
});

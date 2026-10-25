import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { checkInvariants } from '../invariants.js';
import { BLUEPRINT_COMMAND_TYPES } from '../schemas/commands.js';
import {
  arbIntents,
  emptyJourneySnapshot,
  fixedActor,
  INTENT_TYPES,
  richJourneySnapshot,
  runIntents,
  smallJourneySnapshot,
  visualJourneySnapshot,
} from '../testing/index.js';
import type { Intent, IntentStep } from '../testing/index.js';
import type { ApplyResult, Command, DomainEvent, JourneySnapshot } from '../types.js';
import { apply, applyAll } from './index.js';

// Property tests over all 39 blueprint commands (contract sections 3.1 to 3.4, the source
// commands of D38, CONTEXT-CONTRACT 2.2, and the touchpoint and cast commands of M8,
// VISUAL-CONTRACT 2.2): no sequence of commands breaks an invariant, every inverse is exact, and
// `apply` is pure. Each of the four starts (empty, small, rich, visual) runs RUNS sequences of up
// to MAX_INTENTS intents.

const RUNS = 300;
const MAX_INTENTS = 60;
/** The whole property suite must finish within 30 seconds (brief M0-05, criterion 9). */
const TIMEOUT_MS = 30_000;

interface Tally {
  ok: number;
  failed: number;
  codes: Record<string, number>;
}

/** Successes and failures per command type, across every run in this file. */
const tallies = new Map<string, Tally>();

function count(step: IntentStep): void {
  const tally = tallies.get(step.command.type) ?? { ok: 0, failed: 0, codes: {} };
  if (step.result.ok) {
    tally.ok += 1;
  } else {
    tally.failed += 1;
    tally.codes[step.result.error.code] = (tally.codes[step.result.error.code] ?? 0) + 1;
  }
  tallies.set(step.command.type, tally);
}

/** Folds commands through `apply`, with no freezing: the reference for replay and `applyAll`. */
function foldApply(start: JourneySnapshot, commands: Command[]): ApplyResult[] {
  let current = start;
  return commands.map((command) => {
    const result = apply(current, command, fixedActor);
    if (result.ok) {
      current = result.snapshot;
    }
    return result;
  });
}

function checkRun(start: JourneySnapshot, intents: Intent[]): void {
  // `runIntents` deep-freezes every input before `apply`, so a mutation would throw here.
  const steps = runIntents(start, intents, fixedActor);

  for (const step of steps) {
    count(step);
    const { result } = step;
    if (result.ok) {
      // Criterion 3: every success passes the invariants.
      expect(checkInvariants(result.snapshot)).toStrictEqual([]);
      // Criterion 4: the inverse gives back the exact input.
      const undone = applyAll(result.snapshot, result.inverse, fixedActor);
      if (!undone.ok) {
        expect.fail(
          `The inverse of ${JSON.stringify(step.command)} failed at ${undone.index}: ${undone.error.message}`,
        );
      }
      expect(undone.snapshot).toStrictEqual(step.before);
    } else {
      // Criterion 3: the safety net never fires, and a failure leaves the (frozen) input as it was.
      expect(result.error.code).not.toBe('INVARIANT_VIOLATION');
      expect(result.error.message).not.toContain('not supported yet');
      expect(Object.keys(result)).toStrictEqual(['ok', 'error']);
      expect(step.after).toBe(step.before);
    }
  }

  // Criterion 5: replaying the same commands gives the same results.
  const commands = steps.map((step) => step.command);
  expect(foldApply(start, commands)).toStrictEqual(steps.map((step) => step.result));

  // Criterion 5: `applyAll` over the successful commands equals folding `apply` over them.
  const okSteps = steps.filter((step) => step.result.ok);
  const all = applyAll(
    start,
    okSteps.map((step) => step.command),
    fixedActor,
  );
  const final = steps.at(-1)?.after ?? start;
  const events: DomainEvent[] = [];
  const inverses: Command[][] = [];
  for (const { result } of okSteps) {
    if (result.ok) {
      events.push(...result.events);
      inverses.push(result.inverse);
    }
  }
  expect(all).toStrictEqual({
    ok: true,
    snapshot: final,
    events,
    inverse: inverses.reverse().flat(),
  });

  // And over every command: it stops at the first failure with the same error.
  const firstFailure = steps.findIndex((step) => !step.result.ok);
  const failed = steps[firstFailure]?.result;
  if (failed !== undefined && !failed.ok) {
    expect(applyAll(start, commands, fixedActor)).toStrictEqual({
      ok: false,
      error: failed.error,
      index: firstFailure,
    });
  }
}

function runProperty(start: JourneySnapshot): void {
  fc.assert(
    fc.property(arbIntents({ maxLength: MAX_INTENTS }), (intents) => {
      checkRun(start, intents);
    }),
    { numRuns: RUNS },
  );
}

describe('apply, as a property over all 39 blueprint commands', () => {
  it(
    'keeps every invariant, inverts exactly and stays pure, from an empty journey',
    { timeout: TIMEOUT_MS },
    () => {
      runProperty(emptyJourneySnapshot);
    },
  );

  it(
    'keeps every invariant, inverts exactly and stays pure, from the small journey',
    { timeout: TIMEOUT_MS },
    () => {
      runProperty(smallJourneySnapshot);
    },
  );

  it(
    'keeps every invariant, inverts exactly and stays pure, from the rich journey',
    { timeout: TIMEOUT_MS },
    () => {
      runProperty(richJourneySnapshot);
    },
  );

  it(
    'keeps every invariant, inverts exactly and stays pure, from the visual journey (M8)',
    { timeout: TIMEOUT_MS },
    () => {
      runProperty(visualJourneySnapshot);
    },
  );

  it('exercises every command type, both succeeding and failing', { timeout: TIMEOUT_MS }, () => {
    if (tallies.size === 0) {
      // Run on its own (for example with -t): gather the counts first.
      runProperty(emptyJourneySnapshot);
      runProperty(smallJourneySnapshot);
      runProperty(richJourneySnapshot);
      runProperty(visualJourneySnapshot);
    }
    const rows = INTENT_TYPES.map((type) => ({
      type,
      ...(tallies.get(type) ?? { ok: 0, failed: 0, codes: {} }),
    }));
    const total = rows.reduce((sum, row) => sum + row.ok + row.failed, 0);
    const succeeded = rows.reduce((sum, row) => sum + row.ok, 0);
    // The model package compiles without Node or DOM types, so reach the console through globalThis.
    (globalThis as unknown as { console: { info: (text: string) => void } }).console.info(
      [
        `Commands generated: ${total}, succeeded: ${succeeded} (${((100 * succeeded) / total).toFixed(1)}%)`,
        ...rows.map(
          (row) =>
            `  ${row.type.padEnd(18)} ok ${String(row.ok).padStart(5)}  failed ${String(row.failed).padStart(5)}  ${JSON.stringify(row.codes)}`,
        ),
      ].join('\n'),
    );

    // One intent type per blueprint command, no more and no fewer.
    expect(INTENT_TYPES).toHaveLength(39);
    expect([...INTENT_TYPES].sort()).toStrictEqual([...BLUEPRINT_COMMAND_TYPES].sort());
    for (const row of rows) {
      expect(row.ok, `${row.type} never succeeded`).toBeGreaterThan(0);
      expect(row.failed, `${row.type} never failed`).toBeGreaterThan(0);
    }
    expect(succeeded / total).toBeGreaterThanOrEqual(0.4);
  });
});

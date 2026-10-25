import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { applyAll } from '../apply/index.js';
import {
  arbIntents,
  emptyJourneySnapshot,
  fixedActor,
  richJourneySnapshot,
  runIntents,
  smallJourneySnapshot,
} from '../testing/index.js';
import type { Intent } from '../testing/index.js';
import type { Command, Id, JourneySnapshot } from '../types.js';
import {
  clampPositions,
  dependencyClosure,
  lineDependencies,
  previewSuggestion,
} from './preview.js';
import type { SuggestionPreview } from './preview.js';

// Property tests for the suggestion preview (MCP contract section 3.5). Suggestions here are the
// successful steps of random command sequences from the small and rich journeys, so every one
// applies cleanly in full. Every input is deep-frozen by `runIntents`, so a function that changed
// one would throw.

const RUNS = 200;
const MAX_INTENTS = 40;
/** The longest a suggestion can be: the selection masks below are this long. */
const MASK_LENGTH = MAX_INTENTS;
/** Each property must finish within a minute, even on a busy machine. */
const TIMEOUT_MS = 60_000;

const STARTS: readonly (readonly [string, JourneySnapshot])[] = [
  ['the small journey', smallJourneySnapshot],
  ['the rich journey', richJourneySnapshot],
];

const arbMask = fc.array(fc.boolean(), { minLength: MASK_LENGTH, maxLength: MASK_LENGTH });

/** The commands of a random run that applied, in order: a suggestion that applies cleanly. */
function cleanCommands(start: JourneySnapshot, intents: readonly Intent[]): Command[] {
  return runIntents(start, intents, fixedActor)
    .filter((step) => step.result.ok)
    .map((step) => step.command);
}

/** The first `length` entries of the mask: one tick per line. */
function ticks(mask: readonly boolean[], length: number): boolean[] {
  return Array.from({ length }, (_, index) => mask[index] === true);
}

/** The ids a command creates, written out here rather than shared with the code under test. */
function createdIds(commands: readonly Command[]): Set<Id> {
  const created = new Set<Id>();
  for (const command of commands) {
    switch (command.type) {
      case 'addStage':
        created.add(command.stage.id);
        break;
      case 'addLane':
        created.add(command.lane.id);
        break;
      case 'addElement':
        created.add(command.element.id);
        break;
      case 'linkElements':
        created.add(command.link.id);
        break;
      case 'addOutcome':
        created.add(command.outcome.id);
        break;
      case 'addDetailPage':
        created.add(command.page.id);
        break;
      case 'addHardLimit':
        created.add(command.hardLimit.id);
        break;
      case 'setPurpose':
        created.add(command.purpose.id);
        break;
      case 'addTouchpoint':
        created.add(command.touchpoint.id);
        break;
      case 'addCastMember':
        created.add(command.member.id);
        break;
      default:
        break;
    }
  }
  return created;
}

/** The id a NOT_FOUND message names, from the model's "There is no X with the id ...". */
function missingIdOf(message: string): Id | undefined {
  return /with the id ([0-9A-Z]{26})\./.exec(message)?.[1];
}

/**
 * Checks every NOT_FOUND in the preview: when it names an id the suggestion creates, the line
 * that creates it must have been ticked (so the dependencies pulled it in), and the id must have
 * been lost some other way. That is the property of contract 3.5, with its two exceptions, which
 * `preview.test.ts` shows by example: the creating line failed for another reason, or a ticked
 * line before this one removed the id as part of a cascade (`removeStage` or `removeLane`
 * sweeping up an element that an unticked move would have taken out of the way).
 */
function expectNoCreatedIdLost(commands: readonly Command[], preview: SuggestionPreview): void {
  for (const index of preview.failed) {
    const error = preview.lines[index]?.error;
    if (error?.code !== 'NOT_FOUND') {
      continue;
    }
    const missing = missingIdOf(error.message);
    if (missing === undefined) {
      expect.fail(`A NOT_FOUND message names no id: ${error.message}`);
    }
    const creators = commands.flatMap((command, line) =>
      line < index && createdIds([command]).has(missing) ? [line] : [],
    );
    if (creators.length === 0) {
      continue; // The base's own id, or one the suggestion never creates.
    }
    const creatorFailed = creators.some((line) => preview.lines[line]?.status === 'failed');
    const removedEarlier = preview.lines.some(
      (line) =>
        line.index < index &&
        line.status === 'applied' &&
        line.events.some((event) => event.type === 'removed' && event.id === missing),
    );
    expect(
      creatorFailed || removedEarlier,
      `Line ${index} (${commands[index]?.type}) lost ${missing}, which line ${creators.join(' and ')} ` +
        `creates, though that line was ${creators.map((line) => preview.lines[line]?.status).join(' and ')}`,
    ).toBe(true);
  }
}

/** Ticks `chosen` plus everything `closure` adds for each ticked line. */
function close(
  deps: readonly number[][],
  chosen: readonly boolean[],
  direction: 'needs' | 'neededBy',
): boolean[] {
  const closed = [...chosen];
  for (const [line, on] of chosen.entries()) {
    if (on) {
      for (const other of dependencyClosure(deps, line, direction)) {
        closed[other] = true;
      }
    }
  }
  return closed;
}

describe.each(STARTS)('previewSuggestion, from %s', (_name, start) => {
  it(
    'applies every line of a clean suggestion when all are selected, the same as applyAll',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbIntents({ maxLength: MAX_INTENTS }), (intents) => {
          const commands = cleanCommands(start, intents);
          const all = applyAll(start, commands, fixedActor);
          if (!all.ok) {
            expect.fail(`The clean run failed at ${all.index}: ${all.error.message}`);
          }
          const preview = previewSuggestion(start, commands, null, fixedActor);
          expect(preview.failed).toStrictEqual([]);
          expect(preview.lines.map((line) => line.status)).toStrictEqual(
            commands.map(() => 'applied'),
          );
          expect(preview.after).toStrictEqual(all.snapshot);
          // The commands are all in range, so none of them was clamped.
          for (const [index, line] of preview.lines.entries()) {
            expect(line.command).toBe(commands[index]);
          }
          expect(preview.lines.flatMap((line) => line.events)).toStrictEqual(all.events);
        }),
        { numRuns: RUNS },
      );
    },
  );

  it(
    'for any selection, replaying the applied lines gives the preview',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbIntents({ maxLength: MAX_INTENTS }), arbMask, (intents, mask) => {
          const commands = cleanCommands(start, intents);
          const selected = ticks(mask, commands.length);
          const preview = previewSuggestion(start, commands, selected, fixedActor);

          expect(preview.lines).toHaveLength(commands.length);
          for (const [index, line] of preview.lines.entries()) {
            expect(line.index).toBe(index);
            expect(line.selected).toBe(selected[index]);
            expect(line.status === 'skipped').toBe(!line.selected);
            if (line.status === 'applied') {
              expect(line.error).toBeUndefined();
              expect(line.touched).toStrictEqual(
                [...new Set(line.events.map((event) => event.id))].sort(),
              );
            } else {
              expect(line.events).toStrictEqual([]);
              expect(line.touched).toStrictEqual([]);
            }
            if (line.status === 'failed') {
              expect(line.error).toBeDefined();
            } else {
              expect(line.error).toBeUndefined();
            }
            if (line.status === 'skipped') {
              expect(line.command).toBe(commands[index]);
            }
          }
          expect(preview.failed).toStrictEqual(
            preview.lines.filter((line) => line.status === 'failed').map((line) => line.index),
          );

          // The commands that applied, as they applied, replay to the same journey.
          const applied = preview.lines.filter((line) => line.status === 'applied');
          const replay = applyAll(
            start,
            applied.map((line) => line.command),
            fixedActor,
          );
          if (!replay.ok) {
            expect.fail(`Replaying the applied lines failed: ${replay.error.message}`);
          }
          expect(replay.snapshot).toStrictEqual(preview.after);
          expect(replay.events).toStrictEqual(applied.flatMap((line) => line.events));
        }),
        { numRuns: RUNS },
      );
    },
  );

  it(
    'a selection closed under needs never loses an id the suggestion creates',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbIntents({ maxLength: MAX_INTENTS }), arbMask, (intents, mask) => {
          const commands = cleanCommands(start, intents);
          const deps = lineDependencies(start, commands);
          const selected = close(deps, ticks(mask, commands.length), 'needs');
          expectNoCreatedIdLost(commands, previewSuggestion(start, commands, selected, fixedActor));
        }),
        { numRuns: RUNS },
      );
    },
  );

  it(
    'unticking a line and everything that needs it never loses an id the suggestion creates',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbIntents({ maxLength: MAX_INTENTS }), arbMask, (intents, mask) => {
          const commands = cleanCommands(start, intents);
          const deps = lineDependencies(start, commands);
          // Untick the lines the mask marks, then every line that needs one of them.
          const unticked = close(deps, ticks(mask, commands.length), 'neededBy');
          const selected = unticked.map((off) => !off);
          expectNoCreatedIdLost(commands, previewSuggestion(start, commands, selected, fixedActor));
        }),
        { numRuns: RUNS },
      );
    },
  );

  it(
    'lineDependencies lists earlier lines only, ascending, and the closures agree',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbIntents({ maxLength: MAX_INTENTS }), (intents) => {
          const commands = cleanCommands(start, intents);
          const deps = lineDependencies(start, commands);
          expect(deps).toHaveLength(commands.length);
          for (const [line, needs] of deps.entries()) {
            expect(needs).toStrictEqual([...new Set(needs)].sort((a, b) => a - b));
            expect(needs.every((needed) => needed >= 0 && needed < line)).toBe(true);
          }
          for (const line of deps.keys()) {
            const needs = dependencyClosure(deps, line, 'needs');
            expect(needs).toStrictEqual([...needs].sort((a, b) => a - b));
            expect(needs).not.toContain(line);
            for (const direct of deps[line] ?? []) {
              expect(needs).toContain(direct);
            }
            // j is in needs(i) exactly when i is in neededBy(j).
            for (const needed of needs) {
              expect(dependencyClosure(deps, needed, 'neededBy')).toContain(line);
            }
          }
        }),
        { numRuns: RUNS },
      );
    },
  );
});

// --- clampPositions ----------------------------------------------------------------------------

interface Limit {
  position: number;
  /** The highest value that is in range. */
  max: number;
}

/**
 * The command's position and the highest in-range value for it on `snapshot`, or `undefined`
 * when it has no position or something it names isn't there. Counts the records directly, apart
 * from the ordered lists the code under test reads.
 */
function limitOf(snapshot: JourneySnapshot, command: Command): Limit | undefined {
  const inCell = (stageId: Id, laneId: Id): Id[] =>
    Object.values(snapshot.elements)
      .filter((element) => element.stageId === stageId && element.laneId === laneId)
      .map((element) => element.id);
  switch (command.type) {
    case 'addStage':
      return { position: command.stage.order, max: Object.keys(snapshot.stages).length };
    case 'addLane':
      return { position: command.lane.order, max: Object.keys(snapshot.lanes).length };
    case 'moveStage':
      return snapshot.stages[command.stageId] === undefined
        ? undefined
        : { position: command.toIndex, max: Object.keys(snapshot.stages).length - 1 };
    case 'moveLane':
      return snapshot.lanes[command.laneId] === undefined
        ? undefined
        : { position: command.toIndex, max: Object.keys(snapshot.lanes).length - 1 };
    case 'addElement': {
      const { stageId, laneId, slot } = command.element;
      return snapshot.stages[stageId] === undefined || snapshot.lanes[laneId] === undefined
        ? undefined
        : { position: slot, max: inCell(stageId, laneId).length };
    }
    case 'moveElement': {
      const { elementId, stageId, laneId, slot } = command;
      return snapshot.elements[elementId] === undefined ||
        snapshot.stages[stageId] === undefined ||
        snapshot.lanes[laneId] === undefined
        ? undefined
        : { position: slot, max: inCell(stageId, laneId).filter((id) => id !== elementId).length };
    }
    case 'attachMetric': {
      const outcome = snapshot.outcomes[command.outcomeId];
      return outcome === undefined || command.index === undefined
        ? undefined
        : { position: command.index, max: outcome.metricIds.length };
    }
    case 'addHardLimit':
      return snapshot.purpose === undefined || command.index === undefined
        ? undefined
        : { position: command.index, max: snapshot.purpose.hardLimits.length };
    case 'addDetailPage': {
      const element = snapshot.elements[command.page.elementId];
      return element === undefined || command.index === undefined
        ? undefined
        : { position: command.index, max: element.detailIds?.length ?? 0 };
    }
    case 'addSource': {
      const element = snapshot.elements[command.elementId];
      return element === undefined || command.index === undefined
        ? undefined
        : { position: command.index, max: element.sources?.length ?? 0 };
    }
    default:
      return undefined;
  }
}

/** The command with its position replaced; a command with no position comes back as it was. */
function withPosition(command: Command, position: number): Command {
  switch (command.type) {
    case 'addStage':
      return { ...command, stage: { ...command.stage, order: position } };
    case 'addLane':
      return { ...command, lane: { ...command.lane, order: position } };
    case 'moveStage':
    case 'moveLane':
      return { ...command, toIndex: position };
    case 'addElement':
      return { ...command, element: { ...command.element, slot: position } };
    case 'moveElement':
      return { ...command, slot: position };
    case 'attachMetric':
    case 'addHardLimit':
    case 'addDetailPage':
    case 'addSource':
      return command.index === undefined ? command : { ...command, index: position };
    default:
      return command;
  }
}

/** Every property of clamping one command against one snapshot. */
function checkClamp(snapshot: JourneySnapshot, command: Command): void {
  const clamped = clampPositions(snapshot, command);
  const before = limitOf(snapshot, command);
  const after = limitOf(snapshot, clamped);

  // Afterwards the position is in range, never negative, wherever there is something to measure.
  // (The generator also makes commands with a negative position to test rejection; those are not
  // clamped upwards, and `apply` rejects them.)
  if (after !== undefined) {
    expect(after.position).toBeGreaterThanOrEqual(Math.min(0, before?.position ?? 0));
    expect(after.position).toBeLessThanOrEqual(after.max);
  }

  if (before === undefined || before.position <= before.max) {
    // In range, no position, or something missing: the very same object.
    expect(clamped).toBe(command);
  } else {
    // Too high: only the position changed, and it went down to the highest allowed.
    expect(clamped).not.toBe(command);
    expect(after?.position).toBe(Math.max(0, before.max));
    expect(withPosition(clamped, 0)).toStrictEqual(withPosition(command, 0));
  }

  // An index that was left out stays out, and none is added.
  expect(Object.hasOwn(clamped, 'index')).toBe(Object.hasOwn(command, 'index'));

  // Clamping again changes nothing.
  expect(clampPositions(snapshot, clamped)).toBe(clamped);
}

describe.each(STARTS)('clampPositions, from %s', (_name, start) => {
  it(
    'keeps positions in range, changes nothing else, and is idempotent',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(arbIntents({ maxLength: MAX_INTENTS }), (intents) => {
          const steps = runIntents(start, intents, fixedActor);
          const last = steps.at(-1)?.after ?? start;
          for (const step of steps) {
            // The snapshot the command was made for, where it is in range unless the step failed
            // for its position; the start; the empty journey; and the end.
            const snapshots: JourneySnapshot[] = [step.before, start, emptyJourneySnapshot, last];
            for (const snapshot of snapshots) {
              checkClamp(snapshot, step.command);
              // A far-too-high position, to make every command with one clamp.
              checkClamp(snapshot, withPosition(step.command, 1000));
            }
            if (step.result.ok) {
              // A command that applied was in range for the snapshot it applied to.
              expect(clampPositions(step.before, step.command)).toBe(step.command);
            }
          }
        }),
        { numRuns: RUNS },
      );
    },
  );
});

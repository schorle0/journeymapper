import { plural } from '../errors.js';
import { dependencyClosure, lineDependencies } from '../suggestions/preview.js';
import type { Command, JourneySnapshot } from '../types.js';

// Removing lines from a proposal (DECISION-CONTRACT 2.4, decision B57). A person edits a
// proposal by removing lines, and a line goes with every line that needs it: one that refers to
// an id it creates, or a hard limit that needs the purpose it sets. The dependencies are the
// suggestion preview's (MCP-CONTRACT 3.5), so a proposal and a suggestion agree on what needs what.
//
// What's left is closed under `needs`. It can still conflict: a removed line can leave a later
// line's position past the end of its list, which the review then shows as a conflict.
//
// Pure: no clock, no I/O, and the inputs are never mutated. The remaining commands are the
// input's own objects, not copies.

/**
 * Removes the lines at the indexes in `remove`, and every line that needs one of them, directly
 * or through others, by `lineDependencies(base, commands)`. `base` is the version the commands
 * were written against. `removed` is every removed index, ascending; `commands` keeps the rest
 * in their order.
 *
 * Throws a `RangeError` when `remove` is empty, or an index in it is repeated or isn't the index
 * of a line. The store checks first, so a person never sees these.
 */
export function removeProposalLines(
  base: JourneySnapshot,
  commands: readonly Command[],
  remove: readonly number[],
): { commands: Command[]; removed: number[] } {
  checkIndexes(commands.length, remove);

  const deps = lineDependencies(base, commands);
  const removed = new Set<number>();
  for (const line of remove) {
    removed.add(line);
    for (const dependant of dependencyClosure(deps, line, 'neededBy')) {
      removed.add(dependant);
    }
  }
  return {
    commands: commands.filter((_command, index) => !removed.has(index)),
    removed: [...removed].sort((a, b) => a - b),
  };
}

/** Throws a `RangeError` unless `remove` names at least one line, each once. */
function checkIndexes(count: number, remove: readonly number[]): void {
  if (remove.length === 0) {
    throw new RangeError('Say which lines to remove: the list of lines is empty.');
  }
  const seen = new Set<number>();
  for (const index of remove) {
    if (!Number.isInteger(index) || index < 0 || index >= count) {
      throw new RangeError(`There is no line ${index} to remove: ${linesThere(count)}.`);
    }
    if (seen.has(index)) {
      throw new RangeError(`Line ${index} is listed twice. List each line to remove once.`);
    }
    seen.add(index);
  }
}

/** `the proposal has 3 lines, numbered 0 to 2`, for a message about a line that isn't there. */
function linesThere(count: number): string {
  if (count === 0) {
    return 'the proposal has no lines';
  }
  const numbered = count === 1 ? 'numbered 0' : `numbered 0 to ${count - 1}`;
  return `the proposal has ${plural(count, 'line')}, ${numbered}`;
}

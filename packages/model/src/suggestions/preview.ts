import { apply } from '../apply/index.js';
import { isId } from '../ids.js';
import { cellElementIds } from '../snapshot.js';
import type { Actor, Command, CommandError, DomainEvent, Id, JourneySnapshot } from '../types.js';

// The suggestion preview (MCP contract section 3.5): apply a chosen subset of a suggestion's
// lines to a journey, with positions clamped, and say per line what applied and what failed. Also
// the dependencies between lines, so the review panel can tick and untick lines together. The
// server's accept uses `previewSuggestion` too, so what the person sees is what they get. Pure:
// no I/O, no clock, and inputs are never mutated.

// --- Types -------------------------------------------------------------------------------------

/** What happened to one line of a suggestion in a preview. */
export interface LinePreview {
  /** The line's 0-based position in the suggestion. */
  index: number;
  selected: boolean;
  /** `skipped` means the line wasn't selected. */
  status: 'applied' | 'failed' | 'skipped';
  /** The command as it applies at this point, with positions clamped. Skipped lines keep the original. */
  command: Command;
  /** Only for `failed`. */
  error?: CommandError;
  /** Only for `applied`; empty otherwise. */
  events: DomainEvent[];
  /** The ids in `events`, sorted, no duplicates; empty unless the line applied. */
  touched: Id[];
}

/** The result of previewing a suggestion with a chosen set of lines. */
export interface SuggestionPreview {
  /** The journey after every line that applied. */
  after: JourneySnapshot;
  /** One entry per line, in order. */
  lines: LinePreview[];
  /** The indexes of the selected lines that failed, ascending. */
  failed: number[];
}

// --- Clamping ----------------------------------------------------------------------------------

/** `value`, or `max` when `value` is higher; `max` is never taken below 0. */
function atMost(value: number, max: number): number {
  return Math.min(value, Math.max(0, max));
}

/**
 * Keeps a command's positions from pointing past the end, measured on `snapshot` (contract 3.5):
 * `addStage.stage.order` and `addLane.lane.order` to at most the count; `addElement.element.slot`
 * to at most the cell's count; `moveElement.slot` to at most the target cell's count without the
 * element; `moveStage.toIndex` and `moveLane.toIndex` to at most count - 1; the optional `index`
 * of `attachMetric`, `addHardLimit`, `addDetailPage` and `addSource` (D38) to at most the list's
 * length.
 *
 * Only a position that is too high changes, and nothing else does. A command whose positions are
 * in range comes back as the same object. A position that was left out stays out. When something
 * the command refers to doesn't exist the command comes back unchanged, for `apply` to reject.
 */
export function clampPositions(snapshot: JourneySnapshot, command: Command): Command {
  switch (command.type) {
    case 'addStage': {
      const order = atMost(command.stage.order, snapshot.journey.stageIds.length);
      return order === command.stage.order
        ? command
        : { ...command, stage: { ...command.stage, order } };
    }
    case 'addLane': {
      const order = atMost(command.lane.order, snapshot.journey.laneIds.length);
      return order === command.lane.order
        ? command
        : { ...command, lane: { ...command.lane, order } };
    }
    case 'moveStage': {
      if (snapshot.stages[command.stageId] === undefined) {
        return command;
      }
      const toIndex = atMost(command.toIndex, snapshot.journey.stageIds.length - 1);
      return toIndex === command.toIndex ? command : { ...command, toIndex };
    }
    case 'moveLane': {
      if (snapshot.lanes[command.laneId] === undefined) {
        return command;
      }
      const toIndex = atMost(command.toIndex, snapshot.journey.laneIds.length - 1);
      return toIndex === command.toIndex ? command : { ...command, toIndex };
    }
    case 'addElement': {
      const { element } = command;
      if (
        snapshot.stages[element.stageId] === undefined ||
        snapshot.lanes[element.laneId] === undefined
      ) {
        return command;
      }
      const count = cellElementIds(snapshot.elements, element.stageId, element.laneId).length;
      const slot = atMost(element.slot, count);
      return slot === element.slot ? command : { ...command, element: { ...element, slot } };
    }
    case 'moveElement': {
      if (
        snapshot.elements[command.elementId] === undefined ||
        snapshot.stages[command.stageId] === undefined ||
        snapshot.lanes[command.laneId] === undefined
      ) {
        return command;
      }
      const others = cellElementIds(snapshot.elements, command.stageId, command.laneId).filter(
        (id) => id !== command.elementId,
      );
      const slot = atMost(command.slot, others.length);
      return slot === command.slot ? command : { ...command, slot };
    }
    case 'attachMetric': {
      const outcome = snapshot.outcomes[command.outcomeId];
      if (outcome === undefined || command.index === undefined) {
        return command;
      }
      const index = atMost(command.index, outcome.metricIds.length);
      return index === command.index ? command : { ...command, index };
    }
    case 'addHardLimit': {
      if (snapshot.purpose === undefined || command.index === undefined) {
        return command;
      }
      const index = atMost(command.index, snapshot.purpose.hardLimits.length);
      return index === command.index ? command : { ...command, index };
    }
    case 'addDetailPage': {
      const element = snapshot.elements[command.page.elementId];
      if (element === undefined || command.index === undefined) {
        return command;
      }
      const index = atMost(command.index, element.detailIds?.length ?? 0);
      return index === command.index ? command : { ...command, index };
    }
    case 'addSource': {
      const element = snapshot.elements[command.elementId];
      if (element === undefined || command.index === undefined) {
        return command;
      }
      const index = atMost(command.index, element.sources?.length ?? 0);
      return index === command.index ? command : { ...command, index };
    }
    default:
      return command;
  }
}

// --- Preview -----------------------------------------------------------------------------------

function compareIds(a: Id, b: Id): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The distinct ids the events name, sorted. */
function touchedIds(events: readonly DomainEvent[]): Id[] {
  return [...new Set(events.map((event) => event.id))].sort(compareIds);
}

/**
 * Walks the commands in order from `base`. A line that isn't selected is `skipped`. A selected
 * line is clamped, then applied: on success it's `applied` and the journey moves on; on failure
 * it's `failed` and the journey stays as it was. Later lines carry on either way.
 *
 * `selected` null selects every line. When given, it must be as long as `commands`: a mismatch is
 * a programming error, so this throws a plain `Error`. The inputs are never mutated.
 */
export function previewSuggestion(
  base: JourneySnapshot,
  commands: readonly Command[],
  selected: readonly boolean[] | null,
  actor: Actor,
): SuggestionPreview {
  if (selected !== null && selected.length !== commands.length) {
    throw new Error(
      `The selection has ${selected.length} entries but the suggestion has ${commands.length} commands: ` +
        'pass one entry per command, or null to select every line.',
    );
  }

  let current = base;
  const lines: LinePreview[] = [];
  const failed: number[] = [];
  for (const [index, original] of commands.entries()) {
    const isSelected = selected === null || selected[index] === true;
    if (!isSelected) {
      lines.push({
        index,
        selected: false,
        status: 'skipped',
        command: original,
        events: [],
        touched: [],
      });
      continue;
    }

    const command = clampPositions(current, original);
    const result = apply(current, command, actor);
    if (result.ok) {
      current = result.snapshot;
      lines.push({
        index,
        selected: true,
        status: 'applied',
        command,
        events: result.events,
        touched: touchedIds(result.events),
      });
    } else {
      failed.push(index);
      lines.push({
        index,
        selected: true,
        status: 'failed',
        command,
        error: result.error,
        events: [],
        touched: [],
      });
    }
  }
  return { after: current, lines, failed };
}

// --- Dependencies ------------------------------------------------------------------------------

/**
 * The ids the command creates: the R2 fields of contract 3.2, the sources an `addSource` or an
 * `addElement` brings (D38), and M8's touchpoints and cast members. A `setPurpose` creates the
 * purpose only when `createsPurpose` says there is none yet; otherwise its purpose id is a
 * reference to the one that exists.
 */
function createdIdsOf(command: Command, createsPurpose: boolean): Id[] {
  switch (command.type) {
    case 'addStage':
      return [command.stage.id];
    case 'addLane':
      return [command.lane.id];
    case 'addElement':
      return [command.element.id, ...(command.element.sources ?? []).map((source) => source.id)];
    case 'linkElements':
      return [command.link.id];
    case 'addOutcome':
      return [command.outcome.id];
    case 'addDetailPage':
      return [command.page.id];
    case 'addHardLimit':
      return [command.hardLimit.id];
    case 'setPurpose':
      return createsPurpose ? [command.purpose.id] : [];
    case 'addSource':
      return [command.source.id];
    case 'addTouchpoint':
      return [command.touchpoint.id];
    case 'addCastMember':
      return [command.member.id];
    default:
      return [];
  }
}

/** Adds every string anywhere inside `value` that is an id. */
function collectIds(value: unknown, into: Set<Id>): void {
  if (typeof value === 'string') {
    if (isId(value)) {
      into.add(value);
    }
  } else if (Array.isArray(value)) {
    for (const item of value as unknown[]) {
      collectIds(item, into);
    }
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) {
      collectIds(item, into);
    }
  }
}

/** The commands that need a purpose to exist. */
const NEEDS_PURPOSE: ReadonlySet<Command['type']> = new Set([
  'addHardLimit',
  'removeHardLimit',
  'clearPurpose',
]);

/**
 * For each line, the earlier lines it needs, directly: ascending, no duplicates, never itself or
 * a later line (contract 3.5). Line `j` needs line `i` when `j`'s payload holds, anywhere, an id
 * that `i` creates, other than `j`'s own created ids; and when `j` is `addHardLimit`,
 * `removeHardLimit` or `clearPurpose` and `i` is the line that creates the purpose because `base`
 * has none. A line that refers to an id `base` already has needs nothing for it.
 */
export function lineDependencies(base: JourneySnapshot, commands: readonly Command[]): number[][] {
  // Every earlier line that creates an id, by id.
  const creators = new Map<Id, number[]>();
  let purposeExists = base.purpose !== undefined;
  let purposeCreator: number | undefined;

  const dependencies: number[][] = [];
  for (const [index, command] of commands.entries()) {
    const created = createdIdsOf(command, !purposeExists);
    const needs = new Set<number>();

    const references = new Set<Id>();
    collectIds(command, references);
    for (const id of created) {
      references.delete(id);
    }
    for (const id of references) {
      for (const creator of creators.get(id) ?? []) {
        needs.add(creator);
      }
    }
    if (NEEDS_PURPOSE.has(command.type) && purposeCreator !== undefined) {
      needs.add(purposeCreator);
    }
    dependencies.push([...needs].sort((a, b) => a - b));

    // This line's own creations only count for the lines after it.
    for (const id of created) {
      creators.set(id, [...(creators.get(id) ?? []), index]);
    }
    if (command.type === 'setPurpose' && !purposeExists) {
      purposeExists = true;
      purposeCreator = index;
    }
  }
  return dependencies;
}

/**
 * Every line reachable from `start`, directly or through others, sorted ascending and without
 * `start`. `'needs'` follows the dependencies (every line `start` needs); `'neededBy'` follows
 * them backwards (every line that needs `start`).
 */
export function dependencyClosure(
  deps: readonly (readonly number[])[],
  start: number,
  direction: 'needs' | 'neededBy',
): number[] {
  let edges: readonly (readonly number[])[] = deps;
  if (direction === 'neededBy') {
    const reversed: number[][] = deps.map(() => []);
    for (const [line, needs] of deps.entries()) {
      for (const needed of needs) {
        reversed[needed]?.push(line);
      }
    }
    edges = reversed;
  }

  const reached = new Set<number>([start]);
  const pending = [start];
  for (let line = pending.pop(); line !== undefined; line = pending.pop()) {
    for (const neighbour of edges[line] ?? []) {
      if (!reached.has(neighbour)) {
        reached.add(neighbour);
        pending.push(neighbour);
      }
    }
  }
  reached.delete(start);
  return [...reached].sort((a, b) => a - b);
}

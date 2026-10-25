import { apply } from '../apply/index.js';
import { STATUS_WORDS } from '../apply/visual.js';
import { plural } from '../errors.js';
import type { CommandOf } from '../schemas/commands.js';
import {
  cellElements,
  findCastMember,
  findSource,
  findTouchpoint,
  linksTouching,
  orderedLanes,
  orderedStages,
} from '../snapshot.js';
import type {
  Actor,
  Command,
  ElementType,
  Feeling,
  Id,
  JourneySnapshot,
  Source,
} from '../types.js';

// Summary lines (MCP-CONTRACT 3.4, B37): one line of plain English per blueprint command, written
// by the model from the command itself, so a line can never say more than the command does. Each
// line names things as they are just before its command: `describeCommands` applies the commands
// in order and moves on only when one succeeds. Ids never appear; what can't be found reads as
// "an element", "a stage" and so on.
//
// Pure: no clock, no I/O, and the inputs are never mutated.

/** Names that live outside a snapshot, for the lines that mention a metric or another journey. */
export interface DescribeNames {
  metrics?: Record<Id, string>;
  journeys?: Record<Id, string>;
}

/** Text longer than this is cut: its first `MAX_TEXT_LENGTH - 1` characters and an ellipsis. */
const MAX_TEXT_LENGTH = 60;

/** `apply` needs an actor and the result doesn't depend on which. */
const DESCRIBER: Actor = { kind: 'assistant', client: 'describeCommands' };

// --- Words and text ----------------------------------------------------------------------------

const ELEMENT_TYPE_WORDS: Record<ElementType, string> = {
  action: 'action',
  touchpoint: 'touchpoint',
  handoff: 'handoff',
  decision: 'decision',
  system: 'system',
  agentTask: 'agent task',
};

/** `a` or `an` for the word that follows. */
function article(word: string): string {
  return /^[aeiou]/iu.test(word) ? 'an' : 'a';
}

/** The word with its article: `a decision`, `an agent task`. */
function withArticle(word: string): string {
  return `${article(word)} ${word}`;
}

/** Whether the text has anything in it after trimming. */
function hasText(text: string | undefined): text is string {
  return text !== undefined && text.trim() !== '';
}

/**
 * The text on one line: runs of white space become one space, and text longer than 60
 * characters keeps its first 59 and an ellipsis. Characters are counted as code points, so a
 * cut never splits a surrogate pair.
 */
function clip(text: string): string {
  const flat = text.replace(/\s+/gu, ' ').trim();
  const characters = Array.from(flat);
  return characters.length > MAX_TEXT_LENGTH
    ? `${characters.slice(0, MAX_TEXT_LENGTH - 1).join('')}…`
    : flat;
}

/** The text in single quotes, clipped: `'Assess'`. */
function quote(text: string): string {
  return `'${clip(text)}'`;
}

/** The text in single quotes, or `fallback` ("an element") when there is no text. */
function quotedOr(text: string | undefined, fallback: string): string {
  return hasText(text) ? quote(text) : fallback;
}

/** The text without quotes (lane and stage names after "in"), or `fallback` when there is none. */
function plainOr(text: string | undefined, fallback: string): string {
  return hasText(text) ? clip(text) : fallback;
}

/** `the stage 'Assess'`, or `a stage` when the stage couldn't be found. */
function theOr(word: string, text: string | undefined): string {
  return hasText(text) ? `the ${word} ${quote(text)}` : withArticle(word);
}

/** `'A'`, `'A' and 'B'`, `'A', 'B' and 'C'`. */
function listOf(items: readonly string[]): string {
  const last = items.at(-1);
  if (last === undefined) {
    return '';
  }
  return items.length === 1 ? last : `${items.slice(0, -1).join(', ')} and ${last}`;
}

// --- Looking things up -------------------------------------------------------------------------

/** The entry stored under `id`, ignoring anything a record inherits (an id could say `constructor`). */
function own<T>(record: Readonly<Record<Id, T>> | undefined, id: Id): T | undefined {
  return record !== undefined && Object.hasOwn(record, id) ? record[id] : undefined;
}

function stageRef(before: JourneySnapshot, id: Id): string {
  return quotedOr(own(before.stages, id)?.name, 'a stage');
}

function elementRef(before: JourneySnapshot, id: Id): string {
  return quotedOr(own(before.elements, id)?.title, 'an element');
}

/** Where a cell is, as the lines name it: lane first, then stage, without quotes. */
function cellRef(before: JourneySnapshot, stageId: Id, laneId: Id): string {
  return (
    `${plainOr(own(before.lanes, laneId)?.name, 'a lane')}, ` +
    plainOr(own(before.stages, stageId)?.name, 'a stage')
  );
}

// --- Parts of lines ----------------------------------------------------------------------------

/**
 * Where a new stage or lane goes among the names already there (in journey order): nothing for
 * an empty list, ` before 'First'` at the start, otherwise ` after 'Previous'`. A position past
 * the end counts as the end.
 */
function placement(existing: readonly string[], order: number): string {
  const at = Math.min(Math.max(order, 0), existing.length);
  const neighbour = at === 0 ? existing[0] : existing[at - 1];
  return neighbour === undefined ? '' : ` ${at === 0 ? 'before' : 'after'} ${quote(neighbour)}`;
}

/**
 * ` to position 3 of 5` for a move to 0-based `toIndex` among `count` stages or lanes (the index
 * held to the list, as the preview holds it), or nothing when the list is empty.
 */
function positionPhrase(toIndex: number, count: number): string {
  return count <= 0
    ? ''
    : ` to position ${Math.min(Math.max(toIndex, 0), count - 1) + 1} of ${count}`;
}

/** ` and the 4 elements and 1 outcome in it` from the non-zero counts, or nothing when all are zero. */
function containedIn(counts: readonly (readonly [number, string])[]): string {
  const parts = counts.filter(([count]) => count > 0).map(([count, noun]) => plural(count, noun));
  return parts.length === 0 ? '' : ` and the ${listOf(parts)} in it`;
}

/** ` for 'X' and 'Stage'`: the elements and stages a hard limit applies to, skipping any not found. */
function appliesToPhrase(before: JourneySnapshot, appliesTo: readonly Id[]): string {
  const names = appliesTo.flatMap((id) => {
    const name = own(before.elements, id)?.title ?? own(before.stages, id)?.name;
    return hasText(name) ? [quote(name)] : [];
  });
  return names.length === 0 ? '' : ` for ${listOf(names)}`;
}

/** The changes an `updateElement` patch makes, in the order the contract lists them. */
function elementChanges(patch: CommandOf<'updateElement'>['patch']): string[] {
  const changes: string[] = [];
  if (patch.title !== undefined) {
    changes.push(`rename it ${quote(patch.title)}`);
  }
  if (patch.type !== undefined) {
    changes.push(`make it ${withArticle(ELEMENT_TYPE_WORDS[patch.type])}`);
  }
  if (patch.description !== undefined) {
    if (patch.description === null) {
      changes.push('remove the description');
    } else {
      // The new text itself, so the person can judge the line without opening anything.
      changes.push(
        hasText(patch.description)
          ? `set the description to ${quote(patch.description)}`
          : 'set an empty description',
      );
    }
  }
  if (patch.ownerRole !== undefined) {
    changes.push(
      patch.ownerRole === null
        ? 'remove the owner role'
        : `set the owner role to ${quote(patch.ownerRole)}`,
    );
  }
  return changes;
}

/** A feeling's score as the lines write it: `-2`, `-1`, `0`, `+1`, `+2`. */
function scoreText(score: Feeling['score']): string {
  return score > 0 ? `+${score}` : String(score);
}

/** The text with its first letter in lower case, for a line that follows another in one line. */
function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/**
 * The lines an `updateElement` patch's M8 fields give (VISUAL-CONTRACT 2.2), one per field, in
 * the order picture, feeling, status (with `plannedFor`), touchpoints. `step` names the element.
 */
function visualChanges(
  before: JourneySnapshot,
  step: string,
  patch: CommandOf<'updateElement'>['patch'],
): string[] {
  const lines: string[] = [];
  const { picture, feeling, status, plannedFor, touchpointIds } = patch;
  if (picture !== undefined) {
    if (picture === null) {
      lines.push(`Remove the picture from ${step}`);
    } else {
      const what = picture.kind === 'scene' ? 'Draw a picture for' : 'Add an image to';
      lines.push(`${what} ${step}: ${clip(picture.description)}`);
    }
  }
  if (feeling !== undefined) {
    lines.push(
      feeling === null
        ? `Remove the feeling from ${step}`
        : `Record that the person feels ${quote(feeling.word)} (${scoreText(feeling.score)}) at ${step}`,
    );
  }
  if (status !== undefined) {
    const now = status ?? 'live';
    const when =
      now === 'planned' && typeof plannedFor === 'string' ? ` for ${clip(plannedFor)}` : '';
    lines.push(`Mark ${step} as ${STATUS_WORDS[now]}${when}`);
  } else if (plannedFor !== undefined) {
    lines.push(
      plannedFor === null
        ? `Remove the planned date from ${step}`
        : `Mark ${step} as planned for ${clip(plannedFor)}`,
    );
  }
  if (touchpointIds !== undefined) {
    if (touchpointIds === null) {
      lines.push(`Remove the touchpoints from ${step}`);
    } else {
      const names = touchpointIds.map((id) =>
        quotedOr(findTouchpoint(before, id)?.name, 'a touchpoint'),
      );
      lines.push(`Place ${names.join(', ')} on ${step}`);
    }
  }
  return lines;
}

/**
 * Whether an `updateSource` patch only marks the source as checked (D38): it sets `freshness`,
 * and every other key it sets is what the source already has. With no source to compare, any
 * other key counts as a change.
 */
function onlyMarksChecked(
  patch: CommandOf<'updateSource'>['patch'],
  source: Source | undefined,
): boolean {
  const unchanged = (value: string | null | undefined, current: string | undefined): boolean =>
    value === undefined || (source !== undefined && (value ?? undefined) === current);
  return (
    patch.freshness !== undefined &&
    unchanged(patch.label, source?.label) &&
    unchanged(patch.url, source?.url) &&
    unchanged(patch.system, source?.system)
  );
}

// --- The lines, command by command -------------------------------------------------------------

interface Context {
  before: JourneySnapshot;
  names: DescribeNames;
}

type Describer<T extends Command['type']> = (context: Context, cmd: CommandOf<T>) => string;

/** A describer for every blueprint command type: leaving one out is a type error. */
type DescriberTable = { [T in Command['type']]: Describer<T> };

const DESCRIBERS: DescriberTable = {
  // Structure (MODEL-CONTRACT 3.1)
  addStage: ({ before }, { stage }) =>
    `Add the stage ${quote(stage.name)}${placement(
      orderedStages(before).map((existing) => existing.name),
      stage.order,
    )}`,

  renameStage: ({ before }, cmd) =>
    `Rename ${theOr('stage', own(before.stages, cmd.stageId)?.name)} to ${quote(cmd.name)}`,

  moveStage: ({ before }, cmd) =>
    `Move ${theOr('stage', own(before.stages, cmd.stageId)?.name)}` +
    positionPhrase(cmd.toIndex, before.journey.stageIds.length),

  removeStage: ({ before }, cmd) => {
    const target = theOr('stage', own(before.stages, cmd.stageId)?.name);
    if (cmd.cascade !== true) {
      return `Remove ${target}`;
    }
    const elements = Object.values(before.elements).filter((e) => e.stageId === cmd.stageId);
    const outcomes = Object.values(before.outcomes).filter((o) => o.stageId === cmd.stageId);
    return `Remove ${target}${containedIn([
      [elements.length, 'element'],
      [outcomes.length, 'outcome'],
    ])}`;
  },

  addLane: ({ before }, { lane }) =>
    `Add the ${lane.kind} lane ${quote(lane.name)}${placement(
      orderedLanes(before).map((existing) => existing.name),
      lane.order,
    )}`,

  moveLane: ({ before }, cmd) =>
    `Move ${theOr('lane', own(before.lanes, cmd.laneId)?.name)}` +
    positionPhrase(cmd.toIndex, before.journey.laneIds.length),

  removeLane: ({ before }, cmd) => {
    const target = theOr('lane', own(before.lanes, cmd.laneId)?.name);
    if (cmd.cascade !== true) {
      return `Remove ${target}`;
    }
    const elements = Object.values(before.elements).filter((e) => e.laneId === cmd.laneId);
    return `Remove ${target}${containedIn([[elements.length, 'element']])}`;
  },

  // Elements (MODEL-CONTRACT 3.2)
  addElement: ({ before }, { element }) => {
    const what =
      element.type === 'action'
        ? quote(element.title)
        : `the ${ELEMENT_TYPE_WORDS[element.type]} ${quote(element.title)}`;
    return `Add ${what} in ${cellRef(before, element.stageId, element.laneId)}`;
  },

  // One part per field (M8): the fields of MCP-CONTRACT 3.4 as `Change 'X': …`, then a line for
  // each M8 field, all joined by `; ` into the command's one line.
  updateElement: ({ before }, cmd) => {
    const target = elementRef(before, cmd.elementId);
    const changes = elementChanges(cmd.patch);
    const visual = visualChanges(before, target, cmd.patch);
    const head =
      changes.length > 0
        ? [`Change ${target}: ${changes.join('; ')}`]
        : visual.length === 0
          ? [`Change ${target}`]
          : [];
    return [...head, ...visual]
      .map((line, index) => (index === 0 ? line : lowerFirst(line)))
      .join('; ');
  },

  moveElement: ({ before }, cmd) => {
    const element = own(before.elements, cmd.elementId);
    const target = elementRef(before, cmd.elementId);
    if (element?.stageId === cmd.stageId && element.laneId === cmd.laneId) {
      // Within its own cell: the cell holds the element itself, so the last slot is one less.
      const count = cellElements(before.elements, cmd.stageId, cmd.laneId).length;
      const slot = Math.min(Math.max(cmd.slot, 0), Math.max(count - 1, 0));
      return `Move ${target} to position ${slot + 1} in its cell`;
    }
    return `Move ${target} to ${cellRef(before, cmd.stageId, cmd.laneId)}`;
  },

  removeElement: ({ before }, cmd) => {
    const element = own(before.elements, cmd.elementId);
    const target = elementRef(before, cmd.elementId);
    if (element === undefined) {
      return `Remove ${target}`;
    }
    const links = linksTouching(before, new Set([element.id])).length;
    return (
      `Remove ${target} from ${cellRef(before, element.stageId, element.laneId)}` +
      (links > 0 ? ` and its ${plural(links, 'link')}` : '')
    );
  },

  linkElements: ({ before }, { link }) => {
    const from = elementRef(before, link.from);
    const to = elementRef(before, link.to);
    switch (link.kind) {
      case 'flow':
        return `Link ${from} to ${to}`;
      case 'handoff':
        return `Add a handoff from ${from} to ${to}`;
      case 'escalation':
        return `Add an escalation from ${from} to ${to}`;
    }
  },

  unlinkElements: ({ before }, cmd) => {
    const link = own(before.links, cmd.linkId);
    return link === undefined
      ? 'Remove a link'
      : `Remove the link from ${elementRef(before, link.from)} to ${elementRef(before, link.to)}`;
  },

  // Meaning and purpose (MODEL-CONTRACT 3.3)
  setIntendedOutcome: ({ before }, cmd) => {
    const stage = stageRef(before, cmd.stageId);
    return hasText(cmd.intendedOutcome)
      ? `Set the intended outcome of ${stage} to ${quote(cmd.intendedOutcome)}`
      : `Clear the intended outcome of ${stage}`;
  },

  addOutcome: ({ before }, { outcome }) =>
    `Add ${withArticle(outcome.level)} outcome to ${stageRef(before, outcome.stageId)}: ` +
    quote(outcome.statement),

  removeOutcome: ({ before }, cmd) => {
    const outcome = own(before.outcomes, cmd.outcomeId);
    return outcome === undefined
      ? 'Remove an outcome'
      : `Remove the outcome ${quote(outcome.statement)} from ${stageRef(before, outcome.stageId)}`;
  },

  attachMetric: ({ before, names }, cmd) =>
    `Measure ${quotedOr(own(before.outcomes, cmd.outcomeId)?.statement, 'an outcome')} with ` +
    quotedOr(own(names.metrics, cmd.metricId), 'a metric'),

  detachMetric: ({ before, names }, cmd) =>
    `Stop measuring ${quotedOr(own(before.outcomes, cmd.outcomeId)?.statement, 'an outcome')} with ` +
    quotedOr(own(names.metrics, cmd.metricId), 'a metric'),

  verifyElement: ({ before }, cmd) => `Mark ${elementRef(before, cmd.elementId)} as verified`,

  bindAgent: ({ before }, cmd) =>
    `Bind the agent ${quote(cmd.binding.agentName)} (${cmd.binding.authority}) to ` +
    elementRef(before, cmd.elementId),

  unbindAgent: ({ before }, cmd) => {
    const agentName = own(before.elements, cmd.elementId)?.agent?.agentName;
    const agent = hasText(agentName) ? `the agent ${quote(agentName)}` : 'the agent';
    return `Unbind ${agent} from ${elementRef(before, cmd.elementId)}`;
  },

  setPurpose: ({ before }) =>
    before.purpose === undefined ? "Set the journey's purpose" : "Change the journey's purpose",

  clearPurpose: ({ before }) => {
    const limits = before.purpose?.hardLimits.length ?? 0;
    return `Clear the journey's purpose${limits > 0 ? ` and its ${plural(limits, 'hard limit')}` : ''}`;
  },

  addHardLimit: ({ before }, { hardLimit }) =>
    `Add the hard limit ${quote(hardLimit.text)}${appliesToPhrase(before, hardLimit.appliesTo)}`,

  removeHardLimit: ({ before }, cmd) => {
    const limit = before.purpose?.hardLimits.find((candidate) => candidate.id === cmd.hardLimitId);
    return `Remove ${theOr('hard limit', limit?.text)}`;
  },

  // Detail (MODEL-CONTRACT 3.4)
  addDetailPage: ({ before }, { page }) =>
    `Add the ${page.kind} page ${quote(page.title)} to ${elementRef(before, page.elementId)}`,

  updateDetailPage: ({ before }, cmd) =>
    `Change ${theOr('page', own(before.detailPages, cmd.pageId)?.title)}`,

  removeDetailPage: ({ before }, cmd) => {
    const page = own(before.detailPages, cmd.pageId);
    return page === undefined
      ? 'Remove a page'
      : `Remove the page ${quote(page.title)} from ${elementRef(before, page.elementId)}`;
  },

  attachChildJourney: ({ before, names }, cmd) => {
    const journey = own(names.journeys, cmd.childJourneyId);
    return (
      `Blueprint ${elementRef(before, cmd.elementId)} with ` +
      (hasText(journey) ? `the journey ${quote(journey)}` : 'another journey')
    );
  },

  detachChildJourney: ({ before }, cmd) =>
    `Detach the child journey from ${elementRef(before, cmd.elementId)}`,

  // Sources (D38, CONTEXT-CONTRACT 2.2)
  addSource: ({ before }, { elementId, source }) =>
    `Add the source ${quote(source.label)} to ${elementRef(before, elementId)}`,

  updateSource: ({ before }, cmd) => {
    const found = findSource(before, cmd.sourceId);
    const target = theOr('source', found?.source.label);
    const on = found === undefined ? '' : ` on ${elementRef(before, found.element.id)}`;
    return onlyMarksChecked(cmd.patch, found?.source)
      ? `Mark ${target}${on} as checked`
      : `Change ${target}${on}`;
  },

  removeSource: ({ before }, cmd) => {
    const found = findSource(before, cmd.sourceId);
    return found === undefined
      ? 'Remove a source'
      : `Remove the source ${quote(found.source.label)} from ${elementRef(before, found.element.id)}`;
  },

  // Touchpoints and the cast (M8, VISUAL-CONTRACT 2.2)
  addTouchpoint: (_context, { touchpoint }) =>
    `Add the touchpoint ${quote(touchpoint.name)} (${touchpoint.kind})`,

  updateTouchpoint: ({ before }, cmd) =>
    `Change ${theOr('touchpoint', findTouchpoint(before, cmd.touchpointId)?.name)}`,

  removeTouchpoint: ({ before }, cmd) =>
    `Remove ${theOr('touchpoint', findTouchpoint(before, cmd.touchpointId)?.name)}`,

  addCastMember: (_context, { member }) =>
    `Add ${quote(member.name)} (${clip(member.role)}) to the cast`,

  updateCastMember: ({ before }, cmd) =>
    `Change ${quotedOr(findCastMember(before, cmd.memberId)?.name, 'someone')} in the cast`,

  removeCastMember: ({ before }, cmd) =>
    `Remove ${quotedOr(findCastMember(before, cmd.memberId)?.name, 'someone')} from the cast`,
};

function run<T extends Command['type']>(type: T, context: Context, cmd: CommandOf<T>): string {
  const describer: Describer<T> = DESCRIBERS[type];
  return describer(context, cmd);
}

// --- The two functions -------------------------------------------------------------------------

/**
 * The line for one command, naming things as they are in `before`. A command that would fail
 * still gets a line, from what can be found.
 */
export function describeCommand(
  before: JourneySnapshot,
  command: Command,
  names: DescribeNames = {},
): string {
  return run(command.type, { before, names }, command);
}

/**
 * One line per command, in order. Each line names things as they are just before its command:
 * the commands are applied in turn from `base`, and one that fails still gets its line but
 * changes nothing for the lines after it. `names` gives the metric and journey names that aren't
 * in a snapshot, by id.
 */
export function describeCommands(
  base: JourneySnapshot,
  commands: readonly Command[],
  names: DescribeNames = {},
): string[] {
  let current = base;
  return commands.map((command) => {
    const line = describeCommand(current, command, names);
    const result = apply(current, command, DESCRIBER);
    if (result.ok) {
      current = result.snapshot;
    }
    return line;
  });
}

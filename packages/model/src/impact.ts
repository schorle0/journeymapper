import { apply } from './apply/index.js';
import { diffSnapshots } from './diff.js';
import type { SnapshotDiff } from './diff.js';
import { describeEntity } from './errors.js';
import { LOCAL_USER } from './ids.js';
import { lint } from './lint.js';
import {
  cellElements,
  deepEqual,
  describeIn,
  describeSource,
  findById,
  findCastMember,
  findSource,
  findTouchpoint,
  pictureCastIds,
} from './snapshot.js';
import type {
  Command,
  CommandError,
  Conflict,
  DetailPage,
  Element,
  Evidence,
  Id,
  ImpactSummary,
  JourneySnapshot,
  Picture,
  Source,
} from './types.js';

// The rule-based what-if (contract section 9, decisions B10 and B12): replay a proposal's
// commands on the current draft, list what couldn't be applied as conflicts instead of failing,
// and summarise what the rest touches and what lint says afterwards. No predictions.
//
// Pure: no clock, no I/O, and the inputs are never mutated. The same input gives the same result.

/** What `computeImpact` takes. */
export interface ImpactInput {
  /** What the commands will be replayed on. */
  draft: JourneySnapshot;
  /** The version the commands were written against, if known. It enables `slot-taken` conflicts. */
  base?: JourneySnapshot;
  commands: Command[];
  evidence: Record<Id, Evidence>;
  /** ISO datetime, passed on to lint. */
  now: string;
}

/** What `computeImpact` returns. */
export interface ImpactResult {
  summary: ImpactSummary;
  /** The draft with every command that could be applied. */
  after: JourneySnapshot;
  /** `diffSnapshots(draft, after)`: what the proposal changes on the grid. */
  diff: SnapshotDiff;
}

/**
 * Replays `commands` on the draft one at a time. A command the draft rejects is skipped and
 * becomes a conflict, and replay goes on. With `base`, the same commands are applied to it in
 * step, to know what each one expected to find. Then the touched sets come from the diff
 * between the draft and the result, and lint runs on the result.
 */
export function computeImpact(input: ImpactInput): ImpactResult {
  const { draft, base, commands, evidence, now } = input;
  const { after, conflicts } = replay(draft, base, commands);
  const diff = diffSnapshots(draft, after);
  return {
    summary: {
      ...touchedSets(diff, draft, after),
      lintAfter: lint(after, { evidence, now }),
      conflicts,
    },
    after,
    diff,
  };
}

// --- Replay ------------------------------------------------------------------------------------

/**
 * `apply` takes an actor, but the actor never changes the resulting state (contract section 2),
 * so replay uses the MVP's single local user (`LOCAL_USER`) as a fixed stand-in.
 */
const REPLAY_ACTOR = LOCAL_USER;

function replay(
  draft: JourneySnapshot,
  base: JourneySnapshot | undefined,
  commands: readonly Command[],
): { after: JourneySnapshot; conflicts: Conflict[] } {
  let current = draft;
  let expected = base; // what the commands saw so far; moves on even when the draft skips one
  const conflicts: Conflict[] = [];

  for (const [commandIndex, command] of commands.entries()) {
    // The base first: a command that fails there was never valid against the version it was
    // written for, so it is skipped on both sides and the base's message is the one reported.
    let expectedNext: JourneySnapshot | undefined;
    if (expected !== undefined) {
      const onBase = apply(expected, command, REPLAY_ACTOR);
      if (!onBase.ok) {
        conflicts.push(rejectedOnBase(commandIndex, command, onBase.error));
        continue;
      }
      expectedNext = onBase.snapshot;
    }

    // Then the draft. A missing target comes first, because nothing else about a command that
    // points at something gone is worth reporting. A slot that is no longer what the base had
    // comes before the draft's other rejections, as the contract says "before it is applied".
    const onDraft = apply(current, command, REPLAY_ACTOR);
    if (!onDraft.ok && onDraft.error.code === 'NOT_FOUND') {
      conflicts.push(missingTarget(commandIndex, command, current, expected));
    } else {
      const slotConflict =
        expected === undefined ? undefined : slotTaken(commandIndex, command, current, expected);
      if (slotConflict !== undefined) {
        conflicts.push(slotConflict);
      } else if (onDraft.ok) {
        current = onDraft.snapshot;
      } else {
        conflicts.push(rejectedOnDraft(commandIndex, command, onDraft.error));
      }
    }
    expected = expectedNext ?? expected;
  }
  return { after: current, conflicts };
}

// --- Conflicts: missing targets ----------------------------------------------------------------

/** The kinds of entity a command can point at (the ones that can be missing). */
type TargetKind =
  | 'stage'
  | 'lane'
  | 'element'
  | 'link'
  | 'outcome'
  | 'detailPage'
  | 'hardLimit'
  | 'source'
  | 'touchpoint' // M8
  | 'castMember';
interface Target {
  kind: TargetKind;
  id: Id;
}

const stageTarget = (id: Id): Target => ({ kind: 'stage', id });
const laneTarget = (id: Id): Target => ({ kind: 'lane', id });
const elementTarget = (id: Id): Target => ({ kind: 'element', id });
const touchpointTarget = (id: Id): Target => ({ kind: 'touchpoint', id });
const castTarget = (id: Id): Target => ({ kind: 'castMember', id });

/** M8: the touchpoints a step places and the people its picture names, as the command sets them. */
function visualTargets(fields: {
  touchpointIds?: Id[] | null;
  picture?: Picture | null;
}): Target[] {
  return [
    ...(fields.touchpointIds ?? []).map(touchpointTarget),
    ...pictureCastIds(fields.picture ?? undefined).map(castTarget),
  ];
}

/**
 * The existing entities a command points at, in the order the command's handler looks them up.
 * A command that creates something lists only what that thing must sit in or hang off.
 * Exhaustive on purpose: a new command type won't compile until it is listed here.
 */
function targetsOf(command: Command): Target[] {
  switch (command.type) {
    case 'addStage':
    case 'addLane':
    case 'setPurpose':
    case 'clearPurpose':
    case 'addHardLimit':
    case 'addTouchpoint':
    case 'addCastMember':
      return [];
    case 'renameStage':
    case 'moveStage':
    case 'removeStage':
    case 'setIntendedOutcome':
      return [stageTarget(command.stageId)];
    case 'moveLane':
    case 'removeLane':
      return [laneTarget(command.laneId)];
    case 'addElement':
      return [
        stageTarget(command.element.stageId),
        laneTarget(command.element.laneId),
        ...visualTargets(command.element),
      ];
    case 'updateElement':
      return [elementTarget(command.elementId), ...visualTargets(command.patch)];
    case 'moveElement':
      return [
        elementTarget(command.elementId),
        stageTarget(command.stageId),
        laneTarget(command.laneId),
      ];
    case 'removeElement':
    case 'verifyElement':
    case 'bindAgent':
    case 'unbindAgent':
    case 'attachChildJourney':
    case 'detachChildJourney':
      return [elementTarget(command.elementId)];
    case 'linkElements':
      return [elementTarget(command.link.from), elementTarget(command.link.to)];
    case 'unlinkElements':
      return [{ kind: 'link', id: command.linkId }];
    case 'addOutcome':
      return [stageTarget(command.outcome.stageId)];
    case 'removeOutcome':
    case 'attachMetric':
    case 'detachMetric':
      return [{ kind: 'outcome', id: command.outcomeId }];
    case 'removeHardLimit':
      return [{ kind: 'hardLimit', id: command.hardLimitId }];
    case 'addDetailPage':
      return [elementTarget(command.page.elementId)];
    case 'updateDetailPage':
    case 'removeDetailPage':
      return [{ kind: 'detailPage', id: command.pageId }];
    case 'addSource':
      return [elementTarget(command.elementId)];
    case 'updateSource':
    case 'removeSource':
      return [{ kind: 'source', id: command.sourceId }];
    case 'updateTouchpoint':
    case 'removeTouchpoint':
      return [touchpointTarget(command.touchpointId)];
    case 'updateCastMember':
    case 'removeCastMember':
      return [castTarget(command.memberId)];
  }
}

function exists(snapshot: JourneySnapshot, target: Target): boolean {
  switch (target.kind) {
    case 'stage':
      return snapshot.stages[target.id] !== undefined;
    case 'lane':
      return snapshot.lanes[target.id] !== undefined;
    case 'element':
      return snapshot.elements[target.id] !== undefined;
    case 'link':
      return snapshot.links[target.id] !== undefined;
    case 'outcome':
      return snapshot.outcomes[target.id] !== undefined;
    case 'detailPage':
      return snapshot.detailPages[target.id] !== undefined;
    case 'hardLimit':
      return snapshot.purpose?.hardLimits.some((limit) => limit.id === target.id) === true;
    case 'source':
      return findSource(snapshot, target.id) !== undefined;
    case 'touchpoint':
      return findTouchpoint(snapshot, target.id) !== undefined;
    case 'castMember':
      return findCastMember(snapshot, target.id) !== undefined;
  }
}

function missingTarget(
  commandIndex: number,
  command: Command,
  draft: JourneySnapshot,
  base: JourneySnapshot | undefined,
): Conflict {
  // The draft said NOT_FOUND, so one of the command's targets isn't there: the first that isn't.
  const missing = targetsOf(command).find((target) => !exists(draft, target));
  const what = missing === undefined ? 'something it refers to' : nameOf(missing, draft, base);
  return {
    commandIndex,
    kind: 'missing-target',
    ...(missing === undefined ? {} : { targetId: missing.id }),
    message:
      `Couldn't ${phrase(command)}: ${what} can't be found in the current draft. It may have ` +
      `been removed or replaced since this change was written. Check the draft, then make the ` +
      `change by hand if it still matters.`,
  };
}

// --- Conflicts: slots that changed -------------------------------------------------------------

/** Where an `addElement` or `moveElement` wants to put an element. */
interface Placement {
  verb: 'add' | 'move';
  elementId: Id;
  stageId: Id;
  laneId: Id;
  slot: number;
}

function placementOf(command: Command): Placement | undefined {
  switch (command.type) {
    case 'addElement': {
      const { id, stageId, laneId, slot } = command.element;
      return { verb: 'add', elementId: id, stageId, laneId, slot };
    }
    case 'moveElement':
      return {
        verb: 'move',
        elementId: command.elementId,
        stageId: command.stageId,
        laneId: command.laneId,
        slot: command.slot,
      };
    default:
      return undefined;
  }
}

/** The element at a slot of a cell, or `undefined` for an empty slot (which counts as a value). */
function occupant(snapshot: JourneySnapshot, place: Placement): Element | undefined {
  return cellElements(snapshot.elements, place.stageId, place.laneId).find(
    (candidate) => candidate.slot === place.slot,
  );
}

function slotTaken(
  commandIndex: number,
  command: Command,
  draft: JourneySnapshot,
  base: JourneySnapshot,
): Conflict | undefined {
  const place = placementOf(command);
  if (place === undefined) {
    return undefined;
  }
  const inDraft = occupant(draft, place);
  const inBase = occupant(base, place);
  if (inDraft?.id === inBase?.id) {
    return undefined;
  }

  const who = command.type === 'addElement' ? command.element.title : undefined;
  const mover =
    who === undefined || who.trim() === ''
      ? nameOf({ kind: 'element', id: place.elementId }, draft, base)
      : describeEntity('element', place.elementId, who);
  const cell =
    `the cell where ${nameOf({ kind: 'stage', id: place.stageId }, draft, base)} meets ` +
    nameOf({ kind: 'lane', id: place.laneId }, draft, base);
  const holds = (found: Element | undefined, from: JourneySnapshot): string =>
    found === undefined ? 'nothing' : describeIn(from, 'element', found.id);
  return {
    commandIndex,
    kind: 'slot-taken',
    targetId: place.elementId,
    message:
      `Couldn't ${place.verb} ${mover} to slot ${place.slot} of ${cell}. That slot has changed ` +
      `since this change was written: the draft has ${holds(inDraft, draft)} there now, and the ` +
      `version the change was written against had ${holds(inBase, base)}. Decide by hand where ` +
      `${mover} should go.`,
  };
}

// --- Conflicts: rejections ---------------------------------------------------------------------

function rejectedOnDraft(commandIndex: number, command: Command, error: CommandError): Conflict {
  return {
    commandIndex,
    kind: 'rejected',
    message:
      `Couldn't ${phrase(command)}. ${endSentence(error.message)} It was left out of the result, ` +
      `so make the change by hand if it still matters.`,
  };
}

function rejectedOnBase(commandIndex: number, command: Command, error: CommandError): Conflict {
  return {
    commandIndex,
    kind: 'rejected',
    message:
      `Couldn't ${phrase(command)} even on the version it was written against, so it was left ` +
      `out. ${endSentence(error.message)} Check the change itself before you decide.`,
  };
}

// --- Words for messages ------------------------------------------------------------------------

/** What each command does, in plain words, for the start of a conflict message. */
const COMMAND_PHRASES: Record<Command['type'], string> = {
  addStage: 'add a stage',
  renameStage: 'rename a stage',
  moveStage: 'move a stage',
  removeStage: 'remove a stage',
  addLane: 'add a lane',
  moveLane: 'move a lane',
  removeLane: 'remove a lane',
  addElement: 'add an element',
  updateElement: 'change an element',
  moveElement: 'move an element',
  removeElement: 'remove an element',
  linkElements: 'link two elements',
  unlinkElements: 'remove a link',
  setIntendedOutcome: "set a stage's intended outcome",
  addOutcome: 'add an outcome',
  removeOutcome: 'remove an outcome',
  attachMetric: 'attach a metric to an outcome',
  detachMetric: 'detach a metric from an outcome',
  verifyElement: 'verify an element',
  bindAgent: 'bind an agent to an element',
  unbindAgent: 'unbind an agent from an element',
  setPurpose: "set the journey's purpose",
  clearPurpose: "clear the journey's purpose",
  addHardLimit: 'add a hard limit',
  removeHardLimit: 'remove a hard limit',
  addDetailPage: 'add a detail page',
  updateDetailPage: 'change a detail page',
  removeDetailPage: 'remove a detail page',
  attachChildJourney: 'attach a child journey',
  detachChildJourney: 'detach a child journey',
  addSource: 'add a source',
  updateSource: 'change a source',
  removeSource: 'remove a source',
  addTouchpoint: 'add a touchpoint',
  updateTouchpoint: 'change a touchpoint',
  removeTouchpoint: 'remove a touchpoint',
  addCastMember: 'add someone to the cast',
  updateCastMember: 'change someone in the cast',
  removeCastMember: 'remove someone from the cast',
};

function phrase(command: Command): string {
  return COMMAND_PHRASES[command.type];
}

/** Makes sure a sentence ends with a full stop (or other end mark), so messages can be joined. */
function endSentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/**
 * Names an entity for a message, by its name or title where it has one. It may be gone from the
 * draft, so the base (the version the command was written against) is asked next.
 */
function nameOf(target: Target, draft: JourneySnapshot, base: JourneySnapshot | undefined): string {
  if (target.kind === 'source') {
    // A source isn't one of the entities `findById` knows (D38): it lives inside its element.
    const holder = base === undefined || findSource(draft, target.id) !== undefined ? draft : base;
    const found = findSource(holder, target.id);
    return found === undefined
      ? `the source ${target.id}`
      : `${describeSource(found.source)} on ${describeIn(holder, 'element', found.element.id)}`;
  }
  const holder =
    base !== undefined && findById(draft, target.id)?.kind !== target.kind ? base : draft;
  if (target.kind === 'link') {
    const link = holder.links[target.id];
    if (link !== undefined) {
      return (
        `the link from ${describeIn(holder, 'element', link.from)} ` +
        `to ${describeIn(holder, 'element', link.to)}`
      );
    }
  }
  return describeIn(holder, target.kind, target.id);
}

// --- What the proposal touches -----------------------------------------------------------------

/** The touched sets of the contract's section 9, from the diff between the draft and `after`. */
type Touched = Pick<
  ImpactSummary,
  'stagesTouched' | 'elementsTouched' | 'rolesTouched' | 'agentsTouched' | 'outcomesTouched'
>;

function touchedSets(diff: SnapshotDiff, draft: JourneySnapshot, after: JourneySnapshot): Touched {
  const elementIds = touchedElementIds(diff, draft, after);
  const stageIds = touchedStageIds(diff, draft, after, elementIds);

  // Every touched element as it was and as it is now; either side may be missing.
  const elements = elementIds
    .flatMap((id) => [draft.elements[id], after.elements[id]])
    .filter(isSet);
  const pages = touchedPages(diff);

  return {
    stagesTouched: stageIds,
    elementsTouched: elementIds,
    rolesTouched: sortedUnique(
      [
        ...elements.flatMap((touched) => [
          touched.ownerRole,
          touched.agent?.accountableRole,
          touched.agent?.escalatesTo,
        ]),
        ...pages.flatMap((page) => page.audienceRoles),
      ].flatMap(trimmedRole),
    ),
    agentsTouched: sortedUnique(elements.flatMap((touched) => touched.agent?.agentName ?? [])),
    outcomesTouched: touchedOutcomeIds(diff, draft, after, new Set(stageIds)),
  };
}

/**
 * Elements added, removed, changed or moved; both ends of every link added, removed or changed;
 * and the element of every detail page added, removed or changed. Ids that resolve in neither
 * the draft nor `after` are dropped.
 */
function touchedElementIds(
  diff: SnapshotDiff,
  draft: JourneySnapshot,
  after: JourneySnapshot,
): Id[] {
  const ids = [
    ...diff.elements.added.map((touched) => touched.id),
    ...diff.elements.removed.map((touched) => touched.id),
    ...diff.elements.changed.map((change) => change.id),
    ...diff.elements.moved.map((move) => move.id),
    ...[...diff.links.added, ...diff.links.removed].flatMap((link) => [link.from, link.to]),
    ...diff.links.changed.flatMap((change) => [
      change.before.from,
      change.before.to,
      change.after.from,
      change.after.to,
    ]),
    ...touchedPages(diff).map((page) => page.elementId),
  ];
  return sortedUnique(
    ids.filter((id) => draft.elements[id] !== undefined || after.elements[id] !== undefined),
  );
}

/**
 * Stages added, removed, changed or moved; the stage of every touched element, before and after;
 * and the stage of every outcome added, removed or changed. Ids that resolve in neither the draft
 * nor `after` are dropped.
 */
function touchedStageIds(
  diff: SnapshotDiff,
  draft: JourneySnapshot,
  after: JourneySnapshot,
  elementIds: readonly Id[],
): Id[] {
  const ids = [
    ...diff.stages.added.map((touched) => touched.id),
    ...diff.stages.removed.map((touched) => touched.id),
    ...diff.stages.changed.map((change) => change.id),
    ...diff.stages.moved.map((move) => move.id),
    ...elementIds.flatMap((id) => [draft.elements[id]?.stageId, after.elements[id]?.stageId]),
    ...[...diff.outcomes.added, ...diff.outcomes.removed].map((outcome) => outcome.stageId),
    ...diff.outcomes.changed.flatMap((change) => [change.before.stageId, change.after.stageId]),
  ].filter(isSet);
  return sortedUnique(
    ids.filter((id) => draft.stages[id] !== undefined || after.stages[id] !== undefined),
  );
}

/** Outcomes added, removed or changed, and every outcome whose stage is touched, before or after. */
function touchedOutcomeIds(
  diff: SnapshotDiff,
  draft: JourneySnapshot,
  after: JourneySnapshot,
  stageIds: ReadonlySet<Id>,
): Id[] {
  return sortedUnique([
    ...diff.outcomes.added.map((outcome) => outcome.id),
    ...diff.outcomes.removed.map((outcome) => outcome.id),
    ...diff.outcomes.changed.map((change) => change.id),
    ...[...Object.values(draft.outcomes), ...Object.values(after.outcomes)]
      .filter((outcome) => stageIds.has(outcome.stageId))
      .map((outcome) => outcome.id),
  ]);
}

/** Detail pages added or removed, and a changed page as it was and as it is now. */
function touchedPages(diff: SnapshotDiff): DetailPage[] {
  return [
    ...diff.detailPages.added,
    ...diff.detailPages.removed,
    ...diff.detailPages.changed.flatMap((change) => [change.before, change.after]),
  ];
}

// --- Small helpers -----------------------------------------------------------------------------

function isSet<T>(value: T | undefined): value is T {
  return value !== undefined;
}

/** A role without surrounding spaces, or nothing at all when it's absent or blank. */
function trimmedRole(role: string | undefined): string[] {
  const trimmed = role?.trim() ?? '';
  return trimmed === '' ? [] : [trimmed];
}

/** Sorted by UTF-16 code unit, never by locale, so the result is the same everywhere. */
function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((a, b) => {
    if (a < b) {
      return -1;
    }
    return a > b ? 1 : 0;
  });
}

// --- Sources on the steps a change touches (D38) -----------------------------------------------

/** What a change does to the sources of one step in both snapshots (CONTEXT-CONTRACT 2.3). */
export interface SourceChanges {
  elementId: Id;
  added: number;
  removed: number;
  /** Sources in both whose label, link, system or freshness differ: a checked source counts. */
  changed: number;
  /** The fewest sources in both that must move for the rest to stand in their new order. */
  moved: number;
  /** `Sources on "Assess": 1 added, 1 removed, 2 changed`, naming the step as it is after. */
  line: string;
}

/**
 * For each element whose sources the diff finds changed, what happened to them, with the line
 * that names it; the parts that are 0 are left out. In the diff's order, by element id. An element
 * that is added or removed brings or takes its sources with it, so it gets no line of its own.
 */
export function sourceChanges(diff: SnapshotDiff): SourceChanges[] {
  return diff.elements.changed.flatMap(({ id, before, after, fields }): SourceChanges[] => {
    if (!fields.some(({ field }) => field === 'sources')) {
      return [];
    }
    const old = new Map((before.sources ?? []).map((source) => [source.id, source]));
    const next = after.sources ?? [];
    const nextIds = new Set(next.map((source) => source.id));
    const kept = next.filter((source) => old.has(source.id));
    const counts = {
      added: next.length - kept.length,
      removed: [...old.keys()].filter((sourceId) => !nextIds.has(sourceId)).length,
      changed: kept.filter((source) => !deepEqual(source, old.get(source.id))).length,
      moved: kept.length - longestInOrder(kept, before.sources ?? []),
    };
    const parts = (['added', 'removed', 'changed', 'moved'] as const)
      .filter((part) => counts[part] > 0)
      .map((part) => `${counts[part]} ${part}`);
    if (parts.length === 0) {
      return [];
    }
    const step = after.title.replace(/\s+/gu, ' ').trim();
    return [{ elementId: id, ...counts, line: `Sources on "${step}": ${parts.join(', ')}` }];
  });
}

/** How many of `kept` (in their new order) can stay put: the longest run in their old order. */
function longestInOrder(kept: readonly Source[], old: readonly Source[]): number {
  const oldIndex = new Map(old.map((source, index) => [source.id, index]));
  const ranks = kept.map((source) => oldIndex.get(source.id) ?? 0);
  const longest: number[] = [];
  ranks.forEach((rank, at) => {
    let best = 1;
    for (let earlier = 0; earlier < at; earlier += 1) {
      if ((ranks[earlier] ?? 0) < rank) {
        best = Math.max(best, (longest[earlier] ?? 0) + 1);
      }
    }
    longest.push(best);
  });
  return Math.max(0, ...longest);
}

// --- Feelings, touchpoints and the cast (M8, VISUAL-CONTRACT 2.3) -------------------------------

/** A step whose feeling a change sets, changes or removes. */
export interface FeelingChange {
  elementId: Id;
  /** `Feelings changed at "Call 111"`, naming the step as it is after. */
  line: string;
}

/**
 * For each element in both snapshots whose feeling differs, the line that names it, in the diff's
 * order, by element id. An element that is added or removed brings or takes its feeling with it,
 * so it gets no line of its own.
 */
export function feelingChanges(diff: SnapshotDiff): FeelingChange[] {
  return diff.elements.changed.flatMap(({ id, after, fields }): FeelingChange[] =>
    fields.some(({ field }) => field === 'feeling')
      ? [{ elementId: id, line: `Feelings changed at "${stepTitle(after.title)}"` }]
      : [],
  );
}

/** What a change does to the touchpoint registry or to the cast. */
export interface RegistryChanges {
  added: number;
  removed: number;
  changed: number;
  /** `Touchpoints: 1 added, 1 changed` or `Cast: 1 added`; the parts that are 0 are left out. */
  line: string;
}

/** What the diff does to the touchpoint registry, or `undefined` when it leaves it as it was. */
export function touchpointChanges(diff: SnapshotDiff): RegistryChanges | undefined {
  return registryChanges('Touchpoints', diff.touchpoints);
}

/** What the diff does to the cast, or `undefined` when it leaves it as it was. */
export function castChanges(diff: SnapshotDiff): RegistryChanges | undefined {
  return registryChanges('Cast', diff.cast);
}

function registryChanges(
  label: string,
  part: { added: readonly unknown[]; removed: readonly unknown[]; changed: readonly unknown[] },
): RegistryChanges | undefined {
  const counts = {
    added: part.added.length,
    removed: part.removed.length,
    changed: part.changed.length,
  };
  const parts = (['added', 'removed', 'changed'] as const)
    .filter((name) => counts[name] > 0)
    .map((name) => `${counts[name]} ${name}`);
  return parts.length === 0 ? undefined : { ...counts, line: `${label}: ${parts.join(', ')}` };
}

/** A step's title on one line, as the summary lines name it. */
function stepTitle(title: string): string {
  return title.replace(/\s+/gu, ' ').trim();
}

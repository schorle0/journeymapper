import { apply } from './apply/index.js';
import { applyRecord } from './apply/records.js';
import {
  capitalize,
  commandScope,
  commandTypeOf,
  describeEntity,
  fail,
  formatZodIssues,
  notFound,
  scopeFailure,
  wrongScope,
} from './errors.js';
import type { Failure } from './errors.js';
import { WorkspaceCommandSchema } from './schemas/commands.js';
import type { CommandOf } from './schemas/commands.js';
import { canonical, deepEqual, emptyRecords, emptySnapshot } from './snapshot.js';
import type {
  Actor,
  AnyCommand,
  Command,
  CommandError,
  DomainEvent,
  Id,
  JourneyState,
  LogEntry,
  RecordCommand,
  Version,
  WorkspaceCommand,
  WorkspaceState,
} from './types.js';

// The workspace reducer (contract sections 2, 3.6, 4 rules 12 and 13, and 10): it applies one
// log entry's commands to the whole workspace, replays a log, and finds what undo and redo
// would act on. M3 adds versions (BRANCH-CONTRACT 2.2): `releaseVersion`, and the two helpers
// that read a journey's versions. M4 lets `releaseVersion` release later versions.

/** The default gap threshold of a new journey: three branches make a gap worth a proposal. */
const DEFAULT_GAP_THRESHOLD = 3;

export type ApplyToWorkspaceResult =
  | { ok: true; state: WorkspaceState; events: DomainEvent[]; inverse: AnyCommand[] }
  | { ok: false; error: CommandError; index: number };

/** A workspace with no services, journeys or versions: where replaying a log starts. */
export function emptyWorkspace(): WorkspaceState {
  return { services: {}, journeys: {}, versions: {} };
}

/** A journey's versions, by number ascending (and by id for equal numbers, which don't occur). */
export function journeyVersions(state: WorkspaceState, journeyId: Id): Version[] {
  return Object.values(state.versions)
    .filter((version) => version.journeyId === journeyId)
    .sort((a, b) => a.number - b.number || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** A journey's official version: the one with the highest number, or `undefined` without any. */
export function officialVersion(state: WorkspaceState, journeyId: Id): Version | undefined {
  return journeyVersions(state, journeyId).at(-1);
}

/**
 * Applies one log entry's commands, all or nothing. With `journeyId: null`, every command must
 * be a workspace command; with a journey id, every command must be a blueprint or record command
 * for that journey. The inverse undoes the whole entry; workspace commands have none.
 */
export function applyToWorkspace(
  state: WorkspaceState,
  journeyId: Id | null,
  commands: AnyCommand[],
  actor: Actor,
): ApplyToWorkspaceResult {
  return journeyId === null
    ? applyWorkspaceCommands(state, commands)
    : applyJourneyCommands(state, journeyId, commands, actor);
}

// --- Workspace commands (3.6) ------------------------------------------------------------------

type WorkspaceStep = { ok: true; state: WorkspaceState; events: DomainEvent[] } | Failure;

function idInUse(state: WorkspaceState, id: Id): string | undefined {
  const service = state.services[id];
  if (service !== undefined) {
    return describeEntity('service', id, service.name);
  }
  const journey = state.journeys[id];
  if (journey !== undefined) {
    return describeEntity('journey', id, journey.draft.journey.name);
  }
  const version = state.versions[id];
  if (version !== undefined) {
    const name = state.journeys[version.journeyId]?.draft.journey.name ?? version.journeyId;
    return describeEntity('version', id, `${name}, version ${version.number}`);
  }
  return undefined;
}

function createService(state: WorkspaceState, cmd: CommandOf<'createService'>): WorkspaceStep {
  const { id, name, audience } = cmd.service;
  const owner = idInUse(state, id);
  if (owner !== undefined) {
    return fail(
      'DUPLICATE_ID',
      `The id ${id} is already used by ${owner}. Give the service "${name}" a new id.`,
    );
  }
  return {
    ok: true,
    state: {
      ...state,
      services: { ...state.services, [id]: { id, name, audience, journeyIds: [] } },
    },
    events: [{ type: 'added', entity: 'service', id }],
  };
}

function createJourney(state: WorkspaceState, cmd: CommandOf<'createJourney'>): WorkspaceStep {
  const { id, serviceId, name, gapThreshold } = cmd.journey;
  const owner = idInUse(state, id);
  if (owner !== undefined) {
    return fail(
      'DUPLICATE_ID',
      `The id ${id} is already used by ${owner}. Give the journey "${name}" a new id.`,
    );
  }
  const service = state.services[serviceId];
  if (service === undefined) {
    return notFound('service', serviceId);
  }
  const draft = emptySnapshot({
    id,
    serviceId,
    name,
    stageIds: [],
    laneIds: [],
    gapThreshold: gapThreshold ?? DEFAULT_GAP_THRESHOLD,
  });
  return {
    ok: true,
    state: {
      ...state,
      services: {
        ...state.services,
        [service.id]: { ...service, journeyIds: [...service.journeyIds, id] },
      },
      journeys: { ...state.journeys, [id]: { draft, records: emptyRecords() } },
    },
    events: [{ type: 'added', entity: 'journey', id }],
  };
}

/**
 * Releases the journey's draft as a version (BRANCH-CONTRACT 2.2, DECISION-CONTRACT 2.2). Version
 * 1 is released straight from the draft (D27); every later version is the next number and names
 * the decision that releases it. The model doesn't check that the decision exists: decisions
 * live in the store, which writes both in one transaction. The version holds its own deep copy
 * of the draft, so nothing that happens to the draft afterwards reaches it.
 */
function releaseVersion(state: WorkspaceState, cmd: CommandOf<'releaseVersion'>): WorkspaceStep {
  const { id, journeyId, number, note, releasedAt, decisionId } = cmd.version;
  const journey = state.journeys[journeyId];
  if (journey === undefined) {
    return notFound('journey', journeyId);
  }
  const owner = idInUse(state, id);
  if (owner !== undefined) {
    return fail(
      'DUPLICATE_ID',
      `The id ${id} is already used by ${owner}. Give the new version a new id.`,
    );
  }
  const name = journey.draft.journey.name;
  const next = (officialVersion(state, journeyId)?.number ?? 0) + 1;
  if (number !== next) {
    return fail('INVALID_COMMAND', `The next version of "${name}" is ${next}, not ${number}.`);
  }
  if (number === 1 && decisionId !== undefined) {
    return fail('INVALID_COMMAND', `Version 1 of "${name}" is released without a decision.`);
  }
  if (number > 1 && decisionId === undefined) {
    return fail(
      'INVALID_COMMAND',
      `Version ${number} of "${name}" needs the decision that releases it.`,
    );
  }
  const version: Version = {
    id,
    journeyId,
    number,
    snapshot: canonical(journey.draft),
    note,
    ...(decisionId === undefined ? {} : { decisionId }),
    releasedAt,
  };
  return {
    ok: true,
    state: { ...state, versions: { ...state.versions, [id]: version } },
    events: [{ type: 'added', entity: 'version', id }],
  };
}

function applyWorkspaceCommand(state: WorkspaceState, cmd: WorkspaceCommand): WorkspaceStep {
  switch (cmd.type) {
    case 'createService':
      return createService(state, cmd);
    case 'createJourney':
      return createJourney(state, cmd);
    case 'releaseVersion':
      return releaseVersion(state, cmd);
  }
}

function applyWorkspaceCommands(
  state: WorkspaceState,
  commands: AnyCommand[],
): ApplyToWorkspaceResult {
  let current = state;
  const events: DomainEvent[] = [];
  for (const [index, cmd] of commands.entries()) {
    const parsed = WorkspaceCommandSchema.safeParse(cmd);
    if (!parsed.success) {
      const error =
        wrongScope(cmd, 'workspace') ??
        fail('INVALID_COMMAND', `The command isn't valid. ${formatZodIssues(parsed.error)}`);
      return { ok: false, error: error.error, index };
    }
    const step = applyWorkspaceCommand(current, parsed.data);
    if (!step.ok) {
      return { ok: false, error: step.error, index };
    }
    current = step.state;
    events.push(...step.events);
  }

  // Rule 13, as a safety net: the commands above keep it, so this never fires.
  const broken = serviceJourneyMismatch(current);
  if (broken !== undefined) {
    return {
      ok: false,
      error: { code: 'INVARIANT_VIOLATION', message: broken },
      index: Math.max(commands.length - 1, 0),
    };
  }
  return { ok: true, state: current, events, inverse: [] };
}

/** Rule 13: each service lists exactly the journeys whose `serviceId` is that service. */
function serviceJourneyMismatch(state: WorkspaceState): string | undefined {
  const expected = new Map<Id, Set<Id>>();
  for (const [id, journey] of Object.entries(state.journeys)) {
    const { serviceId } = journey.draft.journey;
    if (state.services[serviceId] === undefined) {
      return `The journey ${id} belongs to the service ${serviceId}, which doesn't exist.`;
    }
    const ids = expected.get(serviceId) ?? new Set<Id>();
    ids.add(id);
    expected.set(serviceId, ids);
  }
  for (const service of Object.values(state.services)) {
    const ids = expected.get(service.id) ?? new Set<Id>();
    const listed = new Set(service.journeyIds);
    if (
      listed.size !== service.journeyIds.length ||
      listed.size !== ids.size ||
      ![...ids].every((id) => listed.has(id))
    ) {
      return `${capitalize(describeEntity('service', service.id, service.name))} doesn't list exactly its journeys.`;
    }
  }
  return undefined;
}

// --- Journey commands: blueprint and records ---------------------------------------------------

function applyJourneyCommands(
  state: WorkspaceState,
  journeyId: Id,
  commands: AnyCommand[],
  actor: Actor,
): ApplyToWorkspaceResult {
  const journey = state.journeys[journeyId];
  if (journey === undefined) {
    return { ok: false, error: notFound('journey', journeyId).error, index: 0 };
  }

  let { draft, records } = journey;
  const events: DomainEvent[] = [];
  const inverses: AnyCommand[][] = [];
  for (const [index, cmd] of commands.entries()) {
    const scope = commandScope(cmd);
    if (scope === 'workspace') {
      return { ok: false, error: scopeFailure(commandTypeOf(cmd) ?? '', scope).error, index };
    }
    if (scope === 'record') {
      const result = applyRecord(records, cmd as RecordCommand, actor);
      if (!result.ok) {
        return { ok: false, error: result.error, index };
      }
      records = result.records;
      events.push(...result.events);
      inverses.push(result.inverse);
    } else {
      // Blueprint commands, and anything that names no command: `apply` rejects the latter.
      const result = apply(draft, cmd as Command, actor);
      if (!result.ok) {
        return { ok: false, error: result.error, index };
      }
      draft = result.snapshot;
      events.push(...result.events);
      inverses.push(result.inverse);
    }
  }

  const journeys: Record<Id, JourneyState> = { ...state.journeys, [journeyId]: { draft, records } };
  const childFailure = childJourneyFailure(journeys, journeyId);
  if (childFailure !== undefined) {
    return { ok: false, error: childFailure.error, index: blameIndex(commands, childFailure.ids) };
  }
  return {
    ok: true,
    state: { ...state, journeys },
    events,
    inverse: inverses.reverse().flat(),
  };
}

// --- Rule 12: child journeys exist and never loop ----------------------------------------------

/** The distinct child journey ids that a journey's draft points at. */
function childJourneyIds(journeys: Record<Id, JourneyState>, journeyId: Id): Id[] {
  const elements = Object.values(journeys[journeyId]?.draft.elements ?? {});
  return [
    ...new Set(
      elements.flatMap((element) =>
        element.childJourneyId === undefined ? [] : [element.childJourneyId],
      ),
    ),
  ];
}

function journeyName(journeys: Record<Id, JourneyState>, id: Id): string {
  return journeys[id]?.draft.journey.name ?? id;
}

/** Checks rule 12 for one journey: its child journeys exist, and following them never loops. */
function childJourneyFailure(
  journeys: Record<Id, JourneyState>,
  journeyId: Id,
): { error: CommandError; ids: Set<Id> } | undefined {
  for (const childId of childJourneyIds(journeys, journeyId)) {
    if (journeys[childId] === undefined) {
      return {
        error: {
          code: 'NOT_FOUND',
          message:
            `${capitalize(describeEntity('journey', journeyId, journeyName(journeys, journeyId)))} opens the ` +
            `child journey ${childId}, which doesn't exist. Create that journey first, or choose another.`,
        },
        ids: new Set([childId]),
      };
    }
  }

  const cycle = findCycle(journeys, journeyId);
  if (cycle !== undefined) {
    const path = cycle.map((id) => `"${journeyName(journeys, id)}"`).join(' → ');
    return {
      error: {
        code: 'CHILD_JOURNEY_CYCLE',
        message:
          `Following child journeys from ${describeEntity('journey', journeyId, journeyName(journeys, journeyId))} ` +
          `leads back to where it started: ${path}. Choose a child journey that doesn't lead back.`,
      },
      ids: new Set(cycle),
    };
  }
  return undefined;
}

/** A path of journey ids that starts and ends at the same journey, reachable from `start`. */
function findCycle(journeys: Record<Id, JourneyState>, start: Id): Id[] | undefined {
  const finished = new Set<Id>();
  const path: Id[] = [];
  const visit = (id: Id): Id[] | undefined => {
    const onPath = path.indexOf(id);
    if (onPath >= 0) {
      return [...path.slice(onPath), id];
    }
    if (finished.has(id)) {
      return undefined;
    }
    path.push(id);
    for (const childId of childJourneyIds(journeys, id)) {
      const cycle = visit(childId);
      if (cycle !== undefined) {
        return cycle;
      }
    }
    path.pop();
    finished.add(id);
    return undefined;
  };
  return visit(start);
}

/** The child journey id a command sets, if it sets one. */
function childJourneyIdSetBy(cmd: AnyCommand): Id | undefined {
  if (cmd.type === 'addElement') {
    return cmd.element.childJourneyId;
  }
  if (cmd.type === 'attachChildJourney') {
    return cmd.childJourneyId;
  }
  return undefined;
}

/** The last command that set one of the given child journey ids, or the entry's last command. */
function blameIndex(commands: AnyCommand[], ids: ReadonlySet<Id>): number {
  const index = commands.findLastIndex((cmd) => {
    const childId = childJourneyIdSetBy(cmd);
    return childId !== undefined && ids.has(childId);
  });
  return index >= 0 ? index : Math.max(commands.length - 1, 0);
}

// --- Replay and undo (section 10) --------------------------------------------------------------

/** Rebuilds the workspace by applying every log entry in order. Throws if an entry fails. */
export function replayLog(entries: LogEntry[]): WorkspaceState {
  let state = emptyWorkspace();
  for (const entry of entries) {
    const result = applyToWorkspace(state, entry.journeyId, entry.commands, entry.actor);
    if (!result.ok) {
      throw new Error(
        `Log entry ${entry.seq} doesn't apply: its command ${result.index + 1} failed ` +
          `(${result.error.code}). ${result.error.message}`,
      );
    }
    state = result.state;
  }
  return state;
}

/**
 * What undo and redo would act on for one actor in one journey. Walks that actor's entries for
 * that journey in order: `do` pushes onto the undo stack and clears the redo stack; `undo` pops
 * the undo stack and pushes the undo entry onto the redo stack; `redo` pops the redo stack and
 * pushes the redo entry onto the undo stack. Undo's target is the top of the undo stack, redo's
 * the top of the redo stack. Actors are compared by deep equality.
 */
export function undoTargets(
  entries: LogEntry[],
  journeyId: Id,
  actor: Actor,
): { undo?: LogEntry; redo?: LogEntry } {
  const undoStack: LogEntry[] = [];
  let redoStack: LogEntry[] = [];
  for (const entry of entries) {
    if (entry.journeyId !== journeyId || !deepEqual(entry.actor, actor)) {
      continue;
    }
    switch (entry.kind) {
      case 'do':
        undoStack.push(entry);
        redoStack = [];
        break;
      case 'undo':
        undoStack.pop();
        redoStack.push(entry);
        break;
      case 'redo':
        redoStack.pop();
        undoStack.push(entry);
        break;
    }
  }
  const undo = undoStack.at(-1);
  const redo = redoStack.at(-1);
  return {
    ...(undo === undefined ? {} : { undo }),
    ...(redo === undefined ? {} : { redo }),
  };
}

import { capitalize, describeEntity, fail, notFound, plural } from '../errors.js';
import type { CommandOf } from '../schemas/commands.js';
import {
  canonical,
  duplicateIdFailure,
  insertAt,
  moveItem,
  removeAt,
  renumberOrder,
  sortById,
  withoutKeys,
} from '../snapshot.js';
import type { ApplyResult, Command, DomainEvent, Id, JourneySnapshot } from '../types.js';
import { removeElements } from './elements.js';
import type { HandlerTable } from './index.js';

// Structure commands (contract section 3.1): stages and lanes. Their `order` is a 0-based
// insertion point; inserting shifts later items down, removing closes the gap (B8).

function positionFailure(
  kind: 'stage' | 'lane',
  id: Id,
  name: string | undefined,
  position: number,
  count: number,
  highest: number,
): ApplyResult {
  return fail(
    'INVALID_POSITION',
    `${capitalize(describeEntity(kind, id, name))} can't go at position ${position}: the journey has ` +
      `${plural(count, kind)}, so use a position from 0 to ${highest}.`,
  );
}

// --- Stages ------------------------------------------------------------------------------------

function addStage(snapshot: JourneySnapshot, cmd: CommandOf<'addStage'>): ApplyResult {
  const stage = canonical(cmd.stage);
  const duplicate = duplicateIdFailure(snapshot, 'stage', stage.id, stage.name);
  if (duplicate !== undefined) {
    return duplicate;
  }
  const count = snapshot.journey.stageIds.length;
  if (stage.order > count) {
    return positionFailure('stage', stage.id, stage.name, stage.order, count, count);
  }
  const stageIds = insertAt(snapshot.journey.stageIds, stage.order, stage.id);
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      journey: { ...snapshot.journey, stageIds },
      stages: renumberOrder({ ...snapshot.stages, [stage.id]: stage }, stageIds),
    },
    events: [{ type: 'added', entity: 'stage', id: stage.id }],
    inverse: [{ type: 'removeStage', stageId: stage.id }],
  };
}

function renameStage(snapshot: JourneySnapshot, cmd: CommandOf<'renameStage'>): ApplyResult {
  const stage = snapshot.stages[cmd.stageId];
  if (stage === undefined) {
    return notFound('stage', cmd.stageId);
  }
  const inverse: Command[] = [{ type: 'renameStage', stageId: stage.id, name: stage.name }];
  if (stage.name === cmd.name) {
    return { ok: true, snapshot, events: [], inverse };
  }
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      stages: { ...snapshot.stages, [stage.id]: { ...stage, name: cmd.name } },
    },
    events: [{ type: 'changed', entity: 'stage', id: stage.id }],
    inverse,
  };
}

function moveStage(snapshot: JourneySnapshot, cmd: CommandOf<'moveStage'>): ApplyResult {
  const stage = snapshot.stages[cmd.stageId];
  if (stage === undefined) {
    return notFound('stage', cmd.stageId);
  }
  const { stageIds } = snapshot.journey;
  if (cmd.toIndex > stageIds.length - 1) {
    return positionFailure(
      'stage',
      stage.id,
      stage.name,
      cmd.toIndex,
      stageIds.length,
      stageIds.length - 1,
    );
  }
  const from = stageIds.indexOf(stage.id);
  const inverse: Command[] = [{ type: 'moveStage', stageId: stage.id, toIndex: from }];
  if (from === cmd.toIndex) {
    return { ok: true, snapshot, events: [], inverse };
  }
  const moved = moveItem(stageIds, from, cmd.toIndex);
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      journey: { ...snapshot.journey, stageIds: moved },
      stages: renumberOrder(snapshot.stages, moved),
    },
    events: [{ type: 'moved', entity: 'stage', id: stage.id }],
    inverse,
  };
}

function removeStage(snapshot: JourneySnapshot, cmd: CommandOf<'removeStage'>): ApplyResult {
  const stage = snapshot.stages[cmd.stageId];
  if (stage === undefined) {
    return notFound('stage', cmd.stageId);
  }
  const elementIds = new Set(
    Object.values(snapshot.elements)
      .filter((element) => element.stageId === stage.id)
      .map((element) => element.id),
  );
  const outcomes = sortById(
    Object.values(snapshot.outcomes).filter((outcome) => outcome.stageId === stage.id),
  );
  if ((elementIds.size > 0 || outcomes.length > 0) && cmd.cascade !== true) {
    const held = [
      ...(elementIds.size > 0 ? [plural(elementIds.size, 'element')] : []),
      ...(outcomes.length > 0 ? [plural(outcomes.length, 'outcome')] : []),
    ].join(' and ');
    const them = elementIds.size + outcomes.length === 1 ? 'it' : 'them';
    return fail(
      'STAGE_NOT_EMPTY',
      `${capitalize(describeEntity('stage', stage.id, stage.name))} still holds ${held}. ` +
        `Remove ${them} first, or send removeStage again with cascade: true.`,
    );
  }

  const removal = removeElements(snapshot, elementIds);
  const stageIds = removeAt(snapshot.journey.stageIds, snapshot.journey.stageIds.indexOf(stage.id));
  return {
    ok: true,
    snapshot: {
      ...removal.snapshot,
      journey: { ...removal.snapshot.journey, stageIds },
      stages: renumberOrder(withoutKeys(snapshot.stages, [stage.id]), stageIds),
      outcomes: withoutKeys(
        snapshot.outcomes,
        outcomes.map((outcome) => outcome.id),
      ),
    },
    events: [
      { type: 'removed', entity: 'stage', id: stage.id },
      ...outcomes.map((outcome): DomainEvent => ({
        type: 'removed',
        entity: 'outcome',
        id: outcome.id,
      })),
      ...removal.events,
    ],
    inverse: [
      { type: 'addStage', stage },
      ...outcomes.map((outcome): Command => ({ type: 'addOutcome', outcome })),
      ...removal.inverse,
    ],
  };
}

// --- Lanes -------------------------------------------------------------------------------------

function addLane(snapshot: JourneySnapshot, cmd: CommandOf<'addLane'>): ApplyResult {
  const lane = canonical(cmd.lane);
  const duplicate = duplicateIdFailure(snapshot, 'lane', lane.id, lane.name);
  if (duplicate !== undefined) {
    return duplicate;
  }
  const count = snapshot.journey.laneIds.length;
  if (lane.order > count) {
    return positionFailure('lane', lane.id, lane.name, lane.order, count, count);
  }
  const laneIds = insertAt(snapshot.journey.laneIds, lane.order, lane.id);
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      journey: { ...snapshot.journey, laneIds },
      lanes: renumberOrder({ ...snapshot.lanes, [lane.id]: lane }, laneIds),
    },
    events: [{ type: 'added', entity: 'lane', id: lane.id }],
    inverse: [{ type: 'removeLane', laneId: lane.id }],
  };
}

function moveLane(snapshot: JourneySnapshot, cmd: CommandOf<'moveLane'>): ApplyResult {
  const lane = snapshot.lanes[cmd.laneId];
  if (lane === undefined) {
    return notFound('lane', cmd.laneId);
  }
  const { laneIds } = snapshot.journey;
  if (cmd.toIndex > laneIds.length - 1) {
    return positionFailure(
      'lane',
      lane.id,
      lane.name,
      cmd.toIndex,
      laneIds.length,
      laneIds.length - 1,
    );
  }
  const from = laneIds.indexOf(lane.id);
  const inverse: Command[] = [{ type: 'moveLane', laneId: lane.id, toIndex: from }];
  if (from === cmd.toIndex) {
    return { ok: true, snapshot, events: [], inverse };
  }
  const moved = moveItem(laneIds, from, cmd.toIndex);
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      journey: { ...snapshot.journey, laneIds: moved },
      lanes: renumberOrder(snapshot.lanes, moved),
    },
    events: [{ type: 'moved', entity: 'lane', id: lane.id }],
    inverse,
  };
}

function removeLane(snapshot: JourneySnapshot, cmd: CommandOf<'removeLane'>): ApplyResult {
  const lane = snapshot.lanes[cmd.laneId];
  if (lane === undefined) {
    return notFound('lane', cmd.laneId);
  }
  const elementIds = new Set(
    Object.values(snapshot.elements)
      .filter((element) => element.laneId === lane.id)
      .map((element) => element.id),
  );
  if (elementIds.size > 0 && cmd.cascade !== true) {
    return fail(
      'LANE_NOT_EMPTY',
      `${capitalize(describeEntity('lane', lane.id, lane.name))} still holds ${plural(elementIds.size, 'element')}. ` +
        `Remove ${elementIds.size === 1 ? 'it' : 'them'} first, or send removeLane again with cascade: true.`,
    );
  }

  const removal = removeElements(snapshot, elementIds);
  const laneIds = removeAt(snapshot.journey.laneIds, snapshot.journey.laneIds.indexOf(lane.id));
  return {
    ok: true,
    snapshot: {
      ...removal.snapshot,
      journey: { ...removal.snapshot.journey, laneIds },
      lanes: renumberOrder(withoutKeys(snapshot.lanes, [lane.id]), laneIds),
    },
    events: [{ type: 'removed', entity: 'lane', id: lane.id }, ...removal.events],
    inverse: [{ type: 'addLane', lane }, ...removal.inverse],
  };
}

export const structureHandlers = {
  addStage,
  renameStage,
  moveStage,
  removeStage,
  addLane,
  moveLane,
  removeLane,
} satisfies HandlerTable;

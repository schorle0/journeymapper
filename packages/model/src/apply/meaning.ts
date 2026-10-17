import { capitalize, describeEntity, fail, notFound, plural } from '../errors.js';
import type { Failure } from '../errors.js';
import type { CommandOf } from '../schemas/commands.js';
import {
  canonical,
  deepEqual,
  describeIn,
  duplicateIdFailure,
  insertAt,
  removeAt,
  withoutKeys,
} from '../snapshot.js';
import type {
  ApplyResult,
  Command,
  DomainEvent,
  Element,
  HardLimit,
  JourneySnapshot,
  Outcome,
  Purpose,
} from '../types.js';
import type { HandlerTable } from './index.js';

// Meaning and purpose commands (contract section 3.3): intended outcomes, outcomes and their
// metrics, freshness, agent bindings, and the purpose with its hard limits. `appliesTo` and
// `metricIds` are never checked against anything (B10), so undo can always put things back.

// --- Shared ------------------------------------------------------------------------------------

/**
 * The result of replacing one element. An element that comes out equal to the old one succeeds
 * with the same snapshot and no events. Also used by the child journey commands in `detail.ts`.
 */
export function elementChange(
  snapshot: JourneySnapshot,
  old: Element,
  next: Element,
  inverse: Command[],
): ApplyResult {
  if (deepEqual(old, next)) {
    return { ok: true, snapshot, events: [], inverse };
  }
  return {
    ok: true,
    snapshot: { ...snapshot, elements: { ...snapshot.elements, [next.id]: next } },
    events: [{ type: 'changed', entity: 'element', id: next.id }],
    inverse,
  };
}

function outcomeChange(snapshot: JourneySnapshot, next: Outcome, inverse: Command[]): ApplyResult {
  return {
    ok: true,
    snapshot: { ...snapshot, outcomes: { ...snapshot.outcomes, [next.id]: next } },
    events: [{ type: 'changed', entity: 'outcome', id: next.id }],
    inverse,
  };
}

function journeyName(snapshot: JourneySnapshot): string {
  return describeEntity('journey', snapshot.journey.id, snapshot.journey.name);
}

// --- Intended outcomes and outcomes ------------------------------------------------------------

function setIntendedOutcome(
  snapshot: JourneySnapshot,
  cmd: CommandOf<'setIntendedOutcome'>,
): ApplyResult {
  const stage = snapshot.stages[cmd.stageId];
  if (stage === undefined) {
    return notFound('stage', cmd.stageId);
  }
  const inverse: Command[] = [
    { type: 'setIntendedOutcome', stageId: stage.id, intendedOutcome: stage.intendedOutcome },
  ];
  if (stage.intendedOutcome === cmd.intendedOutcome) {
    return { ok: true, snapshot, events: [], inverse };
  }
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      stages: {
        ...snapshot.stages,
        [stage.id]: { ...stage, intendedOutcome: cmd.intendedOutcome },
      },
    },
    events: [{ type: 'changed', entity: 'stage', id: stage.id }],
    inverse,
  };
}

function addOutcome(snapshot: JourneySnapshot, cmd: CommandOf<'addOutcome'>): ApplyResult {
  const outcome: Outcome = canonical(cmd.outcome);
  const duplicate = duplicateIdFailure(snapshot, 'outcome', outcome.id);
  if (duplicate !== undefined) {
    return duplicate;
  }
  if (snapshot.stages[outcome.stageId] === undefined) {
    return notFound('stage', outcome.stageId);
  }
  return {
    ok: true,
    snapshot: { ...snapshot, outcomes: { ...snapshot.outcomes, [outcome.id]: outcome } },
    events: [{ type: 'added', entity: 'outcome', id: outcome.id }],
    inverse: [{ type: 'removeOutcome', outcomeId: outcome.id }],
  };
}

function removeOutcome(snapshot: JourneySnapshot, cmd: CommandOf<'removeOutcome'>): ApplyResult {
  const outcome = snapshot.outcomes[cmd.outcomeId];
  if (outcome === undefined) {
    return notFound('outcome', cmd.outcomeId);
  }
  return {
    ok: true,
    snapshot: { ...snapshot, outcomes: withoutKeys(snapshot.outcomes, [outcome.id]) },
    events: [{ type: 'removed', entity: 'outcome', id: outcome.id }],
    inverse: [{ type: 'addOutcome', outcome }],
  };
}

function attachMetric(snapshot: JourneySnapshot, cmd: CommandOf<'attachMetric'>): ApplyResult {
  const outcome = snapshot.outcomes[cmd.outcomeId];
  if (outcome === undefined) {
    return notFound('outcome', cmd.outcomeId);
  }
  const outcomeName = describeIn(snapshot, 'outcome', outcome.id);
  const metric = describeEntity('metric', cmd.metricId);
  if (outcome.metricIds.includes(cmd.metricId)) {
    return fail(
      'ALREADY_ATTACHED',
      `${capitalize(outcomeName)} already has ${metric} attached. Detach it first if you want to put it at another position.`,
    );
  }
  const count = outcome.metricIds.length;
  const index = cmd.index ?? count;
  if (index > count) {
    return fail(
      'INVALID_POSITION',
      `${capitalize(metric)} can't go at position ${index}: ${outcomeName} lists ` +
        `${plural(count, 'metric')}, so use a position from 0 to ${count}.`,
    );
  }
  return outcomeChange(
    snapshot,
    { ...outcome, metricIds: insertAt(outcome.metricIds, index, cmd.metricId) },
    [{ type: 'detachMetric', outcomeId: outcome.id, metricId: cmd.metricId }],
  );
}

function detachMetric(snapshot: JourneySnapshot, cmd: CommandOf<'detachMetric'>): ApplyResult {
  const outcome = snapshot.outcomes[cmd.outcomeId];
  if (outcome === undefined) {
    return notFound('outcome', cmd.outcomeId);
  }
  const index = outcome.metricIds.indexOf(cmd.metricId);
  if (index < 0) {
    return fail(
      'NOT_ATTACHED',
      `${capitalize(describeIn(snapshot, 'outcome', outcome.id))} doesn't have ` +
        `${describeEntity('metric', cmd.metricId)} attached, so there is nothing to detach. Check the metric id.`,
    );
  }
  return outcomeChange(snapshot, { ...outcome, metricIds: removeAt(outcome.metricIds, index) }, [
    { type: 'attachMetric', outcomeId: outcome.id, metricId: cmd.metricId, index },
  ]);
}

// --- Freshness and agent bindings --------------------------------------------------------------

function verifyElement(snapshot: JourneySnapshot, cmd: CommandOf<'verifyElement'>): ApplyResult {
  const element = snapshot.elements[cmd.elementId];
  if (element === undefined) {
    return notFound('element', cmd.elementId);
  }
  return elementChange(snapshot, element, { ...element, freshness: canonical(cmd.freshness) }, [
    { type: 'verifyElement', elementId: element.id, freshness: element.freshness },
  ]);
}

function bindAgent(snapshot: JourneySnapshot, cmd: CommandOf<'bindAgent'>): ApplyResult {
  const element = snapshot.elements[cmd.elementId];
  if (element === undefined) {
    return notFound('element', cmd.elementId);
  }
  const inverse: Command[] =
    element.agent === undefined
      ? [{ type: 'unbindAgent', elementId: element.id }]
      : [{ type: 'bindAgent', elementId: element.id, binding: element.agent }];
  return elementChange(snapshot, element, { ...element, agent: canonical(cmd.binding) }, inverse);
}

function unbindAgent(snapshot: JourneySnapshot, cmd: CommandOf<'unbindAgent'>): ApplyResult {
  const element = snapshot.elements[cmd.elementId];
  if (element === undefined) {
    return notFound('element', cmd.elementId);
  }
  const name = describeEntity('element', element.id, element.title);
  if (element.agent === undefined) {
    return fail(
      'NOT_ATTACHED',
      `${capitalize(name)} has no agent binding, so there is nothing to remove.`,
    );
  }
  if (element.type === 'agentTask') {
    return fail(
      'AGENT_BINDING_REQUIRED',
      `${capitalize(name)} is an agent task, so it must keep its agent binding. ` +
        `Change its type first, or send bindAgent to bind a different agent.`,
    );
  }
  const next: Element = { ...element };
  delete next.agent;
  return elementChange(snapshot, element, next, [
    { type: 'bindAgent', elementId: element.id, binding: element.agent },
  ]);
}

// --- Purpose and hard limits -------------------------------------------------------------------

type PurposeText = CommandOf<'setPurpose'>['purpose'];

function purposeText(purpose: Purpose): PurposeText {
  return {
    id: purpose.id,
    identity: purpose.identity,
    intent: purpose.intent,
    operations: purpose.operations,
  };
}

function withoutPurpose(snapshot: JourneySnapshot): JourneySnapshot {
  const copy = { ...snapshot };
  delete copy.purpose;
  return copy;
}

function setPurpose(snapshot: JourneySnapshot, cmd: CommandOf<'setPurpose'>): ApplyResult {
  const { id, identity, intent, operations } = cmd.purpose;
  const current = snapshot.purpose;
  if (current === undefined) {
    const duplicate = duplicateIdFailure(snapshot, 'purpose', id);
    if (duplicate !== undefined) {
      return duplicate;
    }
    return {
      ok: true,
      snapshot: { ...snapshot, purpose: { id, identity, intent, operations, hardLimits: [] } },
      events: [{ type: 'added', entity: 'purpose', id }],
      inverse: [{ type: 'clearPurpose' }],
    };
  }
  if (current.id !== id) {
    return fail(
      'PURPOSE_ID_MISMATCH',
      `${capitalize(journeyName(snapshot))} already has a purpose with the id ${current.id}, so setPurpose can't use the id ${id}. ` +
        `Send setPurpose again with the existing id to change its text, or send clearPurpose first to start a new one.`,
    );
  }
  const inverse: Command[] = [{ type: 'setPurpose', purpose: purposeText(current) }];
  if (
    current.identity === identity &&
    current.intent === intent &&
    current.operations === operations
  ) {
    return { ok: true, snapshot, events: [], inverse };
  }
  return {
    ok: true,
    snapshot: { ...snapshot, purpose: { ...current, identity, intent, operations } },
    events: [{ type: 'changed', entity: 'purpose', id }],
    inverse,
  };
}

function clearPurpose(snapshot: JourneySnapshot): ApplyResult {
  const { purpose } = snapshot;
  if (purpose === undefined) {
    return fail(
      'NO_PURPOSE',
      `${capitalize(journeyName(snapshot))} has no purpose, so there is nothing to clear.`,
    );
  }
  return {
    ok: true,
    snapshot: withoutPurpose(snapshot),
    events: [
      { type: 'removed', entity: 'purpose', id: purpose.id },
      ...purpose.hardLimits.map((limit): DomainEvent => ({
        type: 'removed',
        entity: 'hardLimit',
        id: limit.id,
      })),
    ],
    inverse: [
      { type: 'setPurpose', purpose: purposeText(purpose) },
      ...purpose.hardLimits.map((hardLimit, index): Command => ({
        type: 'addHardLimit',
        hardLimit,
        index,
      })),
    ],
  };
}

/** The NO_PURPOSE failure for a hard limit command on a journey that has no purpose yet. */
function noPurposeForLimits(snapshot: JourneySnapshot): Failure {
  return fail(
    'NO_PURPOSE',
    `${capitalize(journeyName(snapshot))} has no purpose yet, so it has no hard limits. Set the purpose first with setPurpose.`,
  );
}

function addHardLimit(snapshot: JourneySnapshot, cmd: CommandOf<'addHardLimit'>): ApplyResult {
  const { purpose } = snapshot;
  if (purpose === undefined) {
    return noPurposeForLimits(snapshot);
  }
  const hardLimit: HardLimit = canonical(cmd.hardLimit);
  const duplicate = duplicateIdFailure(snapshot, 'hardLimit', hardLimit.id, hardLimit.text);
  if (duplicate !== undefined) {
    return duplicate;
  }
  const count = purpose.hardLimits.length;
  const index = cmd.index ?? count;
  if (index > count) {
    return fail(
      'INVALID_POSITION',
      `${capitalize(describeEntity('hardLimit', hardLimit.id, hardLimit.text))} can't go at position ${index}: ` +
        `the purpose has ${plural(count, 'hard limit')}, so use a position from 0 to ${count}.`,
    );
  }
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      purpose: { ...purpose, hardLimits: insertAt(purpose.hardLimits, index, hardLimit) },
    },
    events: [{ type: 'added', entity: 'hardLimit', id: hardLimit.id }],
    inverse: [{ type: 'removeHardLimit', hardLimitId: hardLimit.id }],
  };
}

function removeHardLimit(
  snapshot: JourneySnapshot,
  cmd: CommandOf<'removeHardLimit'>,
): ApplyResult {
  const { purpose } = snapshot;
  if (purpose === undefined) {
    return noPurposeForLimits(snapshot);
  }
  const index = purpose.hardLimits.findIndex((limit) => limit.id === cmd.hardLimitId);
  const hardLimit = purpose.hardLimits[index];
  if (hardLimit === undefined) {
    return notFound('hardLimit', cmd.hardLimitId);
  }
  return {
    ok: true,
    snapshot: {
      ...snapshot,
      purpose: { ...purpose, hardLimits: removeAt(purpose.hardLimits, index) },
    },
    events: [{ type: 'removed', entity: 'hardLimit', id: hardLimit.id }],
    inverse: [{ type: 'addHardLimit', hardLimit, index }],
  };
}

export const meaningHandlers = {
  setIntendedOutcome,
  addOutcome,
  removeOutcome,
  attachMetric,
  detachMetric,
  verifyElement,
  bindAgent,
  unbindAgent,
  setPurpose,
  clearPurpose,
  addHardLimit,
  removeHardLimit,
} satisfies HandlerTable;

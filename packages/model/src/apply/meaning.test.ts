import { describe, expect, it } from 'vitest';

import { checkInvariants } from '../invariants.js';
import {
  applyInverse,
  codeOf,
  detailedJourneySnapshot,
  entityAt,
  fixedActor,
  fixtureBinding,
  fixtureBusinessOutcome,
  fixtureHardLimits,
  fixtureId,
  fixtureOutcome,
  fixturePurpose,
  fixtureTransportBinding,
  IDS,
  mustApply,
  richJourneySnapshot,
  RICH_IDS,
  smallJourneySnapshot,
} from '../testing/index.js';
import type { Command, Freshness, HardLimit, JourneySnapshot, Outcome } from '../types.js';
import { apply } from './index.js';

// Unit tests for the meaning and purpose commands (contract section 3.3): intended outcomes,
// outcomes and their metrics, freshness, agent bindings, and the purpose with its hard limits.

const S = smallJourneySnapshot;
const D = detailedJourneySnapshot;
const R = richJourneySnapshot;
const { assess, goHome } = IDS.stages;
const E = IDS.elements;
const M = RICH_IDS.metrics;
const { carer, signOff } = fixtureHardLimits;

/** The small journey with the purpose set and no hard limits. */
const P = mustApply(S, { type: 'setPurpose', purpose: fixturePurpose }).snapshot;

function messageOf(result: { ok: true } | { ok: false; error: { message: string } }): string {
  return result.ok ? '' : result.error.message;
}

function expectRoundTrip(snapshot: JourneySnapshot, cmd: Command): void {
  const result = mustApply(snapshot, cmd);
  const back = applyInverse(result.snapshot, result.inverse);
  expect(back).toStrictEqual(snapshot);
  expect(checkInvariants(back)).toStrictEqual([]);
}

function notFoundMessage(kind: string, id: string): string {
  return `There is no ${kind} with the id ${id}. Check the id and send the command again.`;
}

describe('setIntendedOutcome', () => {
  it('sets the stage text', () => {
    const cmd: Command = {
      type: 'setIntendedOutcome',
      stageId: assess,
      intendedOutcome: 'The whole team agrees the plan',
    };
    const result = mustApply(S, cmd);
    expect(result.snapshot).toStrictEqual({
      ...S,
      stages: {
        ...S.stages,
        [assess]: {
          ...entityAt(S.stages, assess),
          intendedOutcome: 'The whole team agrees the plan',
        },
      },
    });
    expect(result.events).toStrictEqual([{ type: 'changed', entity: 'stage', id: assess }]);
    expect(result.inverse).toStrictEqual([
      { type: 'setIntendedOutcome', stageId: assess, intendedOutcome: 'Needs understood' },
    ]);
  });

  it('accepts an empty text', () => {
    const result = mustApply(S, {
      type: 'setIntendedOutcome',
      stageId: goHome,
      intendedOutcome: '',
    });
    expect(result.snapshot.stages[goHome]?.intendedOutcome).toBe('');
  });

  it('succeeds with no events when the text is the same', () => {
    const cmd: Command = {
      type: 'setIntendedOutcome',
      stageId: assess,
      intendedOutcome: 'Needs understood',
    };
    const result = mustApply(S, cmd);
    expect(result.snapshot).toStrictEqual(S);
    expect(result.events).toStrictEqual([]);
    expect(result.inverse).toStrictEqual([cmd]);
  });

  it('rejects a missing stage with NOT_FOUND', () => {
    const missing = fixtureId(999);
    const cmd: Command = { type: 'setIntendedOutcome', stageId: missing, intendedOutcome: 'X' };
    expect(apply(S, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('stage', missing) },
    });
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, { type: 'setIntendedOutcome', stageId: assess, intendedOutcome: 'Clear' });
    expectRoundTrip(S, { type: 'setIntendedOutcome', stageId: assess, intendedOutcome: '' });
  });
});

describe('addOutcome', () => {
  const outcome: Outcome = {
    id: fixtureId(120),
    stageId: goHome,
    level: 'operations',
    statement: 'Beds are free by noon.',
    metricIds: [fixtureId(121), fixtureId(122)],
  };

  it('adds the outcome, and does not check its metric ids', () => {
    const result = mustApply(D, { type: 'addOutcome', outcome });
    expect(result.snapshot).toStrictEqual({
      ...D,
      outcomes: { ...D.outcomes, [outcome.id]: outcome },
    });
    expect(result.events).toStrictEqual([{ type: 'added', entity: 'outcome', id: outcome.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'removeOutcome', outcomeId: outcome.id }]);
  });

  it('rejects an id used anywhere in the snapshot with DUPLICATE_ID', () => {
    const cmd: Command = { type: 'addOutcome', outcome: { ...outcome, id: assess } };
    expect(apply(D, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'DUPLICATE_ID',
        message: `The id ${assess} is already used by the stage "Assess". Give the new outcome a new id.`,
      },
    });
    const sameOutcome: Command = { type: 'addOutcome', outcome: fixtureOutcome };
    expect(codeOf(apply(D, sameOutcome, fixedActor))).toBe('DUPLICATE_ID');
  });

  it('rejects a missing stage with NOT_FOUND', () => {
    const missing = fixtureId(999);
    const cmd: Command = { type: 'addOutcome', outcome: { ...outcome, stageId: missing } };
    expect(apply(D, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('stage', missing) },
    });
  });

  it('checks DUPLICATE_ID before NOT_FOUND', () => {
    const cmd: Command = {
      type: 'addOutcome',
      outcome: { ...outcome, id: assess, stageId: fixtureId(999) },
    };
    expect(codeOf(apply(D, cmd, fixedActor))).toBe('DUPLICATE_ID');
  });

  it('rejects the same metric id twice through the schema', () => {
    const cmd: Command = {
      type: 'addOutcome',
      outcome: { ...outcome, metricIds: [fixtureId(121), fixtureId(121)] },
    };
    expect(codeOf(apply(D, cmd, fixedActor))).toBe('INVALID_COMMAND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(D, { type: 'addOutcome', outcome });
    expectRoundTrip(S, { type: 'addOutcome', outcome: { ...outcome, metricIds: [] } });
  });
});

describe('removeOutcome', () => {
  it('removes the outcome and leaves its stage', () => {
    const result = mustApply(R, { type: 'removeOutcome', outcomeId: RICH_IDS.businessOutcome });
    expect(result.snapshot).toStrictEqual({
      ...R,
      outcomes: { [fixtureOutcome.id]: entityAt(R.outcomes, fixtureOutcome.id) },
    });
    expect(result.events).toStrictEqual([
      { type: 'removed', entity: 'outcome', id: RICH_IDS.businessOutcome },
    ]);
    expect(result.inverse).toStrictEqual([{ type: 'addOutcome', outcome: fixtureBusinessOutcome }]);
  });

  it('rejects a missing outcome with NOT_FOUND', () => {
    const missing = fixtureId(999);
    expect(apply(R, { type: 'removeOutcome', outcomeId: missing }, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('outcome', missing) },
    });
  });

  it('is undone exactly by its inverse, with its metric ids', () => {
    expectRoundTrip(R, { type: 'removeOutcome', outcomeId: RICH_IDS.businessOutcome });
    expectRoundTrip(R, { type: 'removeOutcome', outcomeId: fixtureOutcome.id });
    expectRoundTrip(D, { type: 'removeOutcome', outcomeId: fixtureOutcome.id });
  });
});

describe('attachMetric', () => {
  const business = RICH_IDS.businessOutcome; // metricIds: readmissions, satisfaction
  const extra = fixtureId(130);
  const attach = (index?: number): Command => ({
    type: 'attachMetric',
    outcomeId: business,
    metricId: extra,
    ...(index === undefined ? {} : { index }),
  });
  const metricIdsAfter = (cmd: Command): string[] =>
    mustApply(R, cmd).snapshot.outcomes[business]?.metricIds ?? [];

  it('adds the metric id at the end by default', () => {
    const result = mustApply(R, attach());
    expect(result.snapshot).toStrictEqual({
      ...R,
      outcomes: {
        ...R.outcomes,
        [business]: {
          ...fixtureBusinessOutcome,
          metricIds: [M.readmissions, M.satisfaction, extra],
        },
      },
    });
    expect(result.events).toStrictEqual([{ type: 'changed', entity: 'outcome', id: business }]);
    expect(result.inverse).toStrictEqual([
      { type: 'detachMetric', outcomeId: business, metricId: extra },
    ]);
  });

  it('inserts at the index, from the front to the end', () => {
    expect(metricIdsAfter(attach(0))).toStrictEqual([extra, M.readmissions, M.satisfaction]);
    expect(metricIdsAfter(attach(1))).toStrictEqual([M.readmissions, extra, M.satisfaction]);
    expect(metricIdsAfter(attach(2))).toStrictEqual([M.readmissions, M.satisfaction, extra]);
  });

  it('fills an outcome with no metrics', () => {
    const cmd: Command = { type: 'attachMetric', outcomeId: fixtureOutcome.id, metricId: extra };
    expect(mustApply(D, cmd).snapshot.outcomes[fixtureOutcome.id]?.metricIds).toStrictEqual([
      extra,
    ]);
  });

  it('rejects a missing outcome with NOT_FOUND', () => {
    const missing = fixtureId(999);
    const cmd: Command = { type: 'attachMetric', outcomeId: missing, metricId: extra };
    expect(apply(R, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('outcome', missing) },
    });
  });

  it('rejects a metric that is already attached with ALREADY_ATTACHED', () => {
    const cmd: Command = { type: 'attachMetric', outcomeId: business, metricId: M.satisfaction };
    expect(apply(R, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'ALREADY_ATTACHED',
        message: `The outcome ${business} already has the metric ${M.satisfaction} attached. Detach it first if you want to put it at another position.`,
      },
    });
  });

  it('rejects an index past the end with INVALID_POSITION', () => {
    expect(apply(R, attach(3), fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'INVALID_POSITION',
        message: `The metric ${extra} can't go at position 3: the outcome ${business} lists 2 metrics, so use a position from 0 to 2.`,
      },
    });
  });

  it('checks NOT_FOUND, then ALREADY_ATTACHED, then INVALID_POSITION', () => {
    const attached: Command = {
      type: 'attachMetric',
      outcomeId: business,
      metricId: M.readmissions,
      index: 9,
    };
    expect(codeOf(apply(R, attached, fixedActor))).toBe('ALREADY_ATTACHED');
    const missing: Command = { ...attached, outcomeId: fixtureId(999) };
    expect(codeOf(apply(R, missing, fixedActor))).toBe('NOT_FOUND');
  });

  it('rejects a negative index through the schema', () => {
    expect(codeOf(apply(R, attach(-1), fixedActor))).toBe('INVALID_COMMAND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(R, attach());
    expectRoundTrip(R, attach(0));
    expectRoundTrip(R, attach(1));
  });
});

describe('detachMetric', () => {
  const business = RICH_IDS.businessOutcome; // metricIds: readmissions, satisfaction
  const detach = (metricId: string): Command => ({
    type: 'detachMetric',
    outcomeId: business,
    metricId,
  });

  it('removes the metric id and keeps its index in the inverse', () => {
    const first = mustApply(R, detach(M.readmissions));
    expect(first.snapshot).toStrictEqual({
      ...R,
      outcomes: {
        ...R.outcomes,
        [business]: { ...fixtureBusinessOutcome, metricIds: [M.satisfaction] },
      },
    });
    expect(first.events).toStrictEqual([{ type: 'changed', entity: 'outcome', id: business }]);
    expect(first.inverse).toStrictEqual([
      { type: 'attachMetric', outcomeId: business, metricId: M.readmissions, index: 0 },
    ]);

    const last = mustApply(R, detach(M.satisfaction));
    expect(last.snapshot.outcomes[business]?.metricIds).toStrictEqual([M.readmissions]);
    expect(last.inverse).toStrictEqual([
      { type: 'attachMetric', outcomeId: business, metricId: M.satisfaction, index: 1 },
    ]);
  });

  it('keeps the index of a metric in the middle', () => {
    const three = mustApply(R, {
      type: 'attachMetric',
      outcomeId: business,
      metricId: fixtureId(130),
    }).snapshot;
    const result = mustApply(three, detach(M.satisfaction));
    expect(result.snapshot.outcomes[business]?.metricIds).toStrictEqual([
      M.readmissions,
      fixtureId(130),
    ]);
    expect(result.inverse).toStrictEqual([
      { type: 'attachMetric', outcomeId: business, metricId: M.satisfaction, index: 1 },
    ]);
  });

  it('rejects a missing outcome with NOT_FOUND', () => {
    const missing = fixtureId(999);
    const cmd: Command = { type: 'detachMetric', outcomeId: missing, metricId: M.readmissions };
    expect(codeOf(apply(R, cmd, fixedActor))).toBe('NOT_FOUND');
    expect(messageOf(apply(R, cmd, fixedActor))).toBe(notFoundMessage('outcome', missing));
  });

  it('rejects a metric that is not attached with NOT_ATTACHED', () => {
    expect(apply(R, detach(M.delays), fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_ATTACHED',
        message: `The outcome ${business} doesn't have the metric ${M.delays} attached, so there is nothing to detach. Check the metric id.`,
      },
    });
  });

  it('is undone exactly by its inverse, wherever the metric sat', () => {
    expectRoundTrip(R, detach(M.readmissions));
    expectRoundTrip(R, detach(M.satisfaction));
    expectRoundTrip(R, {
      type: 'detachMetric',
      outcomeId: fixtureOutcome.id,
      metricId: M.delays,
    });
  });
});

describe('verifyElement', () => {
  const fresh: Freshness = {
    verifiedAt: '2026-11-01T09:30:00.000Z',
    verifiedBy: { kind: 'feed', source: 'EPR' },
  };

  it('replaces the freshness', () => {
    const cmd: Command = { type: 'verifyElement', elementId: E.admissionCheck, freshness: fresh };
    const result = mustApply(S, cmd);
    expect(result.snapshot).toStrictEqual({
      ...S,
      elements: {
        ...S.elements,
        [E.admissionCheck]: { ...entityAt(S.elements, E.admissionCheck), freshness: fresh },
      },
    });
    expect(result.events).toStrictEqual([
      { type: 'changed', entity: 'element', id: E.admissionCheck },
    ]);
    expect(result.inverse).toStrictEqual([
      {
        type: 'verifyElement',
        elementId: E.admissionCheck,
        freshness: entityAt(S.elements, E.admissionCheck).freshness,
      },
    ]);
  });

  it('succeeds with no events when the freshness is the same', () => {
    const same = entityAt(S.elements, E.leaveWard).freshness;
    const result = mustApply(S, { type: 'verifyElement', elementId: E.leaveWard, freshness: same });
    expect(result.snapshot).toStrictEqual(S);
    expect(result.events).toStrictEqual([]);
  });

  it('rejects a missing element with NOT_FOUND', () => {
    const missing = fixtureId(999);
    const cmd: Command = { type: 'verifyElement', elementId: missing, freshness: fresh };
    expect(apply(S, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('element', missing) },
    });
  });

  it('rejects a timestamp that is not an ISO datetime through the schema', () => {
    const cmd: Command = {
      type: 'verifyElement',
      elementId: E.leaveWard,
      freshness: { ...fresh, verifiedAt: 'yesterday' },
    };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('INVALID_COMMAND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, { type: 'verifyElement', elementId: E.admissionCheck, freshness: fresh });
    expectRoundTrip(S, {
      type: 'verifyElement',
      elementId: E.draftLetter,
      freshness: {
        verifiedAt: fresh.verifiedAt,
        verifiedBy: { kind: 'branch', branchId: fixtureId(5) },
      },
    });
  });
});

describe('bindAgent', () => {
  it('sets a binding on an element that has none, and the inverse removes it', () => {
    const cmd: Command = {
      type: 'bindAgent',
      elementId: E.admissionCheck,
      binding: fixtureBinding,
    };
    const result = mustApply(S, cmd);
    expect(result.snapshot).toStrictEqual({
      ...S,
      elements: {
        ...S.elements,
        [E.admissionCheck]: { ...entityAt(S.elements, E.admissionCheck), agent: fixtureBinding },
      },
    });
    expect(result.events).toStrictEqual([
      { type: 'changed', entity: 'element', id: E.admissionCheck },
    ]);
    expect(result.inverse).toStrictEqual([{ type: 'unbindAgent', elementId: E.admissionCheck }]);
  });

  it('replaces a binding, and the inverse restores the old one', () => {
    const cmd: Command = {
      type: 'bindAgent',
      elementId: E.draftLetter,
      binding: fixtureTransportBinding,
    };
    const result = mustApply(S, cmd);
    expect(result.snapshot.elements[E.draftLetter]?.agent).toStrictEqual(fixtureTransportBinding);
    expect(result.events).toStrictEqual([
      { type: 'changed', entity: 'element', id: E.draftLetter },
    ]);
    expect(result.inverse).toStrictEqual([
      { type: 'bindAgent', elementId: E.draftLetter, binding: fixtureBinding },
    ]);
  });

  it('succeeds with no events when the binding is the same', () => {
    const cmd: Command = { type: 'bindAgent', elementId: E.draftLetter, binding: fixtureBinding };
    const result = mustApply(S, cmd);
    expect(result.snapshot).toStrictEqual(S);
    expect(result.events).toStrictEqual([]);
  });

  it('rejects a missing element with NOT_FOUND', () => {
    const missing = fixtureId(999);
    const cmd: Command = { type: 'bindAgent', elementId: missing, binding: fixtureBinding };
    expect(apply(S, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('element', missing) },
    });
  });

  it('rejects a binding without an accountable role through the schema', () => {
    const cmd: Command = {
      type: 'bindAgent',
      elementId: E.admissionCheck,
      binding: { ...fixtureBinding, accountableRole: '  ' },
    };
    const result = apply(S, cmd, fixedActor);
    expect(codeOf(result)).toBe('INVALID_COMMAND');
    expect(messageOf(result)).toContain('binding.accountableRole: must not be blank');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, { type: 'bindAgent', elementId: E.admissionCheck, binding: fixtureBinding });
    expectRoundTrip(S, {
      type: 'bindAgent',
      elementId: E.draftLetter,
      binding: fixtureTransportBinding,
    });
    expectRoundTrip(R, { type: 'bindAgent', elementId: E.bookTransport, binding: fixtureBinding });
  });
});

describe('unbindAgent', () => {
  it('removes the binding from an element that is not an agent task', () => {
    const result = mustApply(R, { type: 'unbindAgent', elementId: E.bookTransport });
    const { agent, ...unbound } = entityAt(R.elements, E.bookTransport);
    expect(agent).toStrictEqual(fixtureTransportBinding);
    expect(result.snapshot).toStrictEqual({
      ...R,
      elements: { ...R.elements, [E.bookTransport]: unbound },
    });
    expect(result.snapshot.elements[E.bookTransport]).not.toHaveProperty('agent');
    expect(result.events).toStrictEqual([
      { type: 'changed', entity: 'element', id: E.bookTransport },
    ]);
    expect(result.inverse).toStrictEqual([
      { type: 'bindAgent', elementId: E.bookTransport, binding: fixtureTransportBinding },
    ]);
  });

  it('rejects a missing element with NOT_FOUND', () => {
    const missing = fixtureId(999);
    expect(apply(R, { type: 'unbindAgent', elementId: missing }, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('element', missing) },
    });
  });

  it('rejects an element with no binding with NOT_ATTACHED', () => {
    expect(
      apply(S, { type: 'unbindAgent', elementId: E.admissionCheck }, fixedActor),
    ).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_ATTACHED',
        message:
          'The element "Admission check" has no agent binding, so there is nothing to remove.',
      },
    });
  });

  it('rejects an agent task with AGENT_BINDING_REQUIRED', () => {
    expect(apply(S, { type: 'unbindAgent', elementId: E.draftLetter }, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'AGENT_BINDING_REQUIRED',
        message:
          'The element "Draft the discharge letter" is an agent task, so it must keep its agent binding. Change its type first, or send bindAgent to bind a different agent.',
      },
    });
  });

  it('checks NOT_ATTACHED before AGENT_BINDING_REQUIRED, as the contract lists them', () => {
    // Only a broken snapshot has an agent task with no binding; the order shows on it.
    const { agent, ...unbound } = entityAt(S.elements, E.draftLetter);
    expect(agent).toBeDefined();
    const broken: JourneySnapshot = { ...S, elements: { ...S.elements, [E.draftLetter]: unbound } };
    const result = apply(broken, { type: 'unbindAgent', elementId: E.draftLetter }, fixedActor);
    expect(codeOf(result)).toBe('NOT_ATTACHED');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(R, { type: 'unbindAgent', elementId: E.bookTransport });
  });
});

describe('setPurpose', () => {
  it('creates the purpose with no hard limits, and the inverse clears it', () => {
    const result = mustApply(S, { type: 'setPurpose', purpose: fixturePurpose });
    expect(result.snapshot).toStrictEqual({ ...S, purpose: { ...fixturePurpose, hardLimits: [] } });
    expect(result.events).toStrictEqual([
      { type: 'added', entity: 'purpose', id: fixturePurpose.id },
    ]);
    expect(result.inverse).toStrictEqual([{ type: 'clearPurpose' }]);
  });

  it('sets the three text fields of an existing purpose and keeps its hard limits', () => {
    const next = {
      id: fixturePurpose.id,
      identity: 'We get people home.',
      intent: 'A safe plan for everyone.',
      operations: '',
    };
    const result = mustApply(R, { type: 'setPurpose', purpose: next });
    expect(result.snapshot).toStrictEqual({
      ...R,
      purpose: { ...next, hardLimits: [carer, signOff] },
    });
    expect(result.events).toStrictEqual([
      { type: 'changed', entity: 'purpose', id: fixturePurpose.id },
    ]);
    expect(result.inverse).toStrictEqual([{ type: 'setPurpose', purpose: fixturePurpose }]);
  });

  it('succeeds with no events when the text is the same', () => {
    const result = mustApply(R, { type: 'setPurpose', purpose: fixturePurpose });
    expect(result.snapshot).toStrictEqual(R);
    expect(result.events).toStrictEqual([]);
    expect(result.inverse).toStrictEqual([{ type: 'setPurpose', purpose: fixturePurpose }]);
  });

  it('rejects an id used by something else, when creating, with DUPLICATE_ID', () => {
    const cmd: Command = { type: 'setPurpose', purpose: { ...fixturePurpose, id: assess } };
    expect(apply(S, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'DUPLICATE_ID',
        message: `The id ${assess} is already used by the stage "Assess". Give the new purpose a new id.`,
      },
    });
  });

  it('rejects another id when a purpose exists with PURPOSE_ID_MISMATCH', () => {
    const other = fixtureId(998);
    const cmd: Command = { type: 'setPurpose', purpose: { ...fixturePurpose, id: other } };
    expect(apply(R, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'PURPOSE_ID_MISMATCH',
        message: `The journey "Hospital discharge" already has a purpose with the id ${fixturePurpose.id}, so setPurpose can't use the id ${other}. Send setPurpose again with the existing id to change its text, or send clearPurpose first to start a new one.`,
      },
    });
    // An id that something else uses is a mismatch too: the purpose exists, so nothing is created.
    const taken: Command = { type: 'setPurpose', purpose: { ...fixturePurpose, id: assess } };
    expect(codeOf(apply(R, taken, fixedActor))).toBe('PURPOSE_ID_MISMATCH');
  });

  it('rejects hardLimits in the payload through the schema', () => {
    const purpose = { ...fixturePurpose, hardLimits: [] };
    expect(codeOf(apply(S, { type: 'setPurpose', purpose }, fixedActor))).toBe('INVALID_COMMAND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(S, { type: 'setPurpose', purpose: fixturePurpose });
    expectRoundTrip(R, {
      type: 'setPurpose',
      purpose: { ...fixturePurpose, identity: 'Changed', operations: 'Changed too' },
    });
  });
});

describe('clearPurpose', () => {
  it('removes the purpose and its hard limits, and the inverse puts them back in order', () => {
    const result = mustApply(R, { type: 'clearPurpose' });
    const { purpose, ...withoutPurpose } = R;
    expect(purpose).toBeDefined();
    expect(result.snapshot).toStrictEqual(withoutPurpose);
    expect(result.snapshot).not.toHaveProperty('purpose');
    expect(result.events).toStrictEqual([
      { type: 'removed', entity: 'purpose', id: fixturePurpose.id },
      { type: 'removed', entity: 'hardLimit', id: carer.id },
      { type: 'removed', entity: 'hardLimit', id: signOff.id },
    ]);
    expect(result.inverse).toStrictEqual([
      { type: 'setPurpose', purpose: fixturePurpose },
      { type: 'addHardLimit', hardLimit: carer, index: 0 },
      { type: 'addHardLimit', hardLimit: signOff, index: 1 },
    ]);
  });

  it('has only setPurpose as its inverse when there are no hard limits', () => {
    const result = mustApply(P, { type: 'clearPurpose' });
    expect(result.snapshot).toStrictEqual(S);
    expect(result.events).toStrictEqual([
      { type: 'removed', entity: 'purpose', id: fixturePurpose.id },
    ]);
    expect(result.inverse).toStrictEqual([{ type: 'setPurpose', purpose: fixturePurpose }]);
  });

  it('rejects a journey with no purpose with NO_PURPOSE', () => {
    expect(apply(S, { type: 'clearPurpose' }, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'NO_PURPOSE',
        message: 'The journey "Hospital discharge" has no purpose, so there is nothing to clear.',
      },
    });
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(R, { type: 'clearPurpose' });
    expectRoundTrip(P, { type: 'clearPurpose' });
  });
});

describe('addHardLimit', () => {
  const limit: HardLimit = {
    id: fixtureId(140),
    text: 'No discharge on a Friday night.',
    appliesTo: [assess, fixtureId(998)],
  };
  const add = (index?: number): Command => ({
    type: 'addHardLimit',
    hardLimit: limit,
    ...(index === undefined ? {} : { index }),
  });
  const orderAfter = (cmd: Command): string[] =>
    (mustApply(R, cmd).snapshot.purpose?.hardLimits ?? []).map((item) => item.id);

  it('adds the hard limit at the end by default, and does not check appliesTo', () => {
    const result = mustApply(R, add());
    expect(result.snapshot).toStrictEqual({
      ...R,
      purpose: { ...fixturePurpose, hardLimits: [carer, signOff, limit] },
    });
    expect(result.events).toStrictEqual([{ type: 'added', entity: 'hardLimit', id: limit.id }]);
    expect(result.inverse).toStrictEqual([{ type: 'removeHardLimit', hardLimitId: limit.id }]);
  });

  it('inserts at the index, from the front to the end', () => {
    expect(orderAfter(add(0))).toStrictEqual([limit.id, carer.id, signOff.id]);
    expect(orderAfter(add(1))).toStrictEqual([carer.id, limit.id, signOff.id]);
    expect(orderAfter(add(2))).toStrictEqual([carer.id, signOff.id, limit.id]);
  });

  it('adds the first hard limit to a purpose that has none, with no applies-to', () => {
    const empty: HardLimit = { ...limit, appliesTo: [] };
    const result = mustApply(P, { type: 'addHardLimit', hardLimit: empty, index: 0 });
    expect(result.snapshot.purpose?.hardLimits).toStrictEqual([empty]);
  });

  it('rejects a journey with no purpose with NO_PURPOSE', () => {
    expect(apply(S, add(), fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'NO_PURPOSE',
        message:
          'The journey "Hospital discharge" has no purpose yet, so it has no hard limits. Set the purpose first with setPurpose.',
      },
    });
  });

  it('rejects a taken id with DUPLICATE_ID', () => {
    const cmd: Command = { type: 'addHardLimit', hardLimit: { ...limit, id: carer.id } };
    expect(apply(R, cmd, fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'DUPLICATE_ID',
        message: `The id ${carer.id} is already used by the hard limit ${carer.id}. Give the hard limit "No discharge on a Friday night." a new id.`,
      },
    });
  });

  it('rejects an index past the end with INVALID_POSITION', () => {
    expect(apply(R, add(3), fixedActor)).toStrictEqual({
      ok: false,
      error: {
        code: 'INVALID_POSITION',
        message:
          'The hard limit "No discharge on a Friday night." can\'t go at position 3: the purpose has 2 hard limits, so use a position from 0 to 2.',
      },
    });
  });

  it('checks NO_PURPOSE, then DUPLICATE_ID, then INVALID_POSITION', () => {
    const taken: Command = {
      type: 'addHardLimit',
      hardLimit: { ...limit, id: carer.id },
      index: 9,
    };
    expect(codeOf(apply(R, taken, fixedActor))).toBe('DUPLICATE_ID');
    expect(codeOf(apply(S, taken, fixedActor))).toBe('NO_PURPOSE');
  });

  it('rejects blank text and a repeated applies-to id through the schema', () => {
    const blank: Command = { type: 'addHardLimit', hardLimit: { ...limit, text: ' ' } };
    expect(codeOf(apply(R, blank, fixedActor))).toBe('INVALID_COMMAND');
    const twice: Command = {
      type: 'addHardLimit',
      hardLimit: { ...limit, appliesTo: [assess, assess] },
    };
    expect(codeOf(apply(R, twice, fixedActor))).toBe('INVALID_COMMAND');
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(R, add());
    expectRoundTrip(R, add(0));
    expectRoundTrip(R, add(1));
    expectRoundTrip(P, add());
  });
});

describe('removeHardLimit', () => {
  it('removes the hard limit and keeps its index in the inverse', () => {
    const first = mustApply(R, { type: 'removeHardLimit', hardLimitId: carer.id });
    expect(first.snapshot).toStrictEqual({
      ...R,
      purpose: { ...fixturePurpose, hardLimits: [signOff] },
    });
    expect(first.events).toStrictEqual([{ type: 'removed', entity: 'hardLimit', id: carer.id }]);
    expect(first.inverse).toStrictEqual([{ type: 'addHardLimit', hardLimit: carer, index: 0 }]);

    const last = mustApply(R, { type: 'removeHardLimit', hardLimitId: signOff.id });
    expect(last.snapshot.purpose?.hardLimits).toStrictEqual([carer]);
    expect(last.inverse).toStrictEqual([{ type: 'addHardLimit', hardLimit: signOff, index: 1 }]);
  });

  it('rejects a journey with no purpose with NO_PURPOSE', () => {
    const cmd: Command = { type: 'removeHardLimit', hardLimitId: carer.id };
    expect(codeOf(apply(S, cmd, fixedActor))).toBe('NO_PURPOSE');
    expect(codeOf(apply(P, cmd, fixedActor))).toBe('NOT_FOUND');
  });

  it('rejects an id that is not a hard limit of the purpose with NOT_FOUND', () => {
    expect(apply(R, { type: 'removeHardLimit', hardLimitId: assess }, fixedActor)).toStrictEqual({
      ok: false,
      error: { code: 'NOT_FOUND', message: notFoundMessage('hard limit', assess) },
    });
  });

  it('is undone exactly by its inverse', () => {
    expectRoundTrip(R, { type: 'removeHardLimit', hardLimitId: carer.id });
    expectRoundTrip(R, { type: 'removeHardLimit', hardLimitId: signOff.id });
  });
});

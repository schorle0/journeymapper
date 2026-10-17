import { describe, expect, it } from 'vitest';

import { LogEntrySchema } from './schemas/log.js';
import { emptyRecords, emptySnapshot } from './snapshot.js';
import {
  codeOf,
  deepFreeze,
  emptyJourneySnapshot,
  fixedActor,
  fixedFreshness,
  fixtureId,
  IDS,
  smallJourneyCommands,
  smallJourneySnapshot,
} from './testing/index.js';
import type { Actor, AnyCommand, Command, Id, LogEntry, WorkspaceState } from './types.js';
import { applyToWorkspace, emptyWorkspace, replayLog, undoTargets } from './workspace.js';

// Unit tests for the workspace reducer (contract sections 2, 3.6, 4 rules 12 and 13, and 10).

const SERVICE = IDS.service;
const J1 = IDS.journey;
const J2 = fixtureId(3);
const J3 = fixtureId(4);
const assistant: Actor = { kind: 'assistant', client: 'claude-code' };

const createService: AnyCommand = {
  type: 'createService',
  service: { id: SERVICE, name: 'Frailty pathway', audience: 'Older people and their families' },
};

function createJourney(id: Id, name: string, gapThreshold?: number): AnyCommand {
  return {
    type: 'createJourney',
    journey: {
      id,
      serviceId: SERVICE,
      name,
      ...(gapThreshold === undefined ? {} : { gapThreshold }),
    },
  };
}

/** Applies an entry and returns the new state, or throws with the error. */
function mustApplyEntry(
  state: WorkspaceState,
  journeyId: Id | null,
  commands: AnyCommand[],
  actor: Actor = fixedActor,
): WorkspaceState {
  const result = applyToWorkspace(state, journeyId, commands, actor);
  if (!result.ok) {
    throw new Error(
      `Command ${result.index} failed: ${result.error.code}. ${result.error.message}`,
    );
  }
  return result.state;
}

/** A service with the given journeys, each holding one stage and one lane to put elements in. */
function workspaceWith(journeys: { id: Id; name: string }[]): WorkspaceState {
  let state = mustApplyEntry(emptyWorkspace(), null, [
    createService,
    ...journeys.map(({ id, name }) => createJourney(id, name)),
  ]);
  journeys.forEach(({ id }, index) => {
    state = mustApplyEntry(state, id, [
      {
        type: 'addStage',
        stage: {
          id: fixtureId(500 + index * 10),
          name: 'Only stage',
          intendedOutcome: '',
          order: 0,
        },
      },
      {
        type: 'addLane',
        lane: { id: fixtureId(501 + index * 10), kind: 'person', name: 'Only lane', order: 0 },
      },
    ]);
  });
  return deepFreeze(state);
}

/** An addElement for the workspace built above, opening a child journey. */
function opens(journeyIndex: number, n: number, childJourneyId: Id): Command {
  return {
    type: 'addElement',
    element: {
      id: fixtureId(n),
      stageId: fixtureId(500 + journeyIndex * 10),
      laneId: fixtureId(501 + journeyIndex * 10),
      slot: 0,
      type: 'action',
      title: `Opens ${childJourneyId}`,
      freshness: fixedFreshness,
      childJourneyId,
    },
  };
}

/** An addElement for the workspace built above that opens no child journey. */
function plain(journeyIndex: number, n: number): Command {
  return {
    type: 'addElement',
    element: {
      id: fixtureId(n),
      stageId: fixtureId(500 + journeyIndex * 10),
      laneId: fixtureId(501 + journeyIndex * 10),
      slot: 0,
      type: 'action',
      title: `Element ${n}`,
      freshness: fixedFreshness,
    },
  };
}

/** An attachChildJourney that makes the element `n` open the journey `childJourneyId`. */
function attaches(n: number, childJourneyId: Id): Command {
  return { type: 'attachChildJourney', elementId: fixtureId(n), childJourneyId };
}

const evidence: AnyCommand = {
  type: 'addEvidence',
  evidence: {
    id: fixtureId(210),
    attachedTo: IDS.stages.arrive,
    strength: 'qualitative',
    summary: 'Interviews with five families.',
    source: 'Research',
    addedBy: fixedActor,
    addedAt: '2026-10-02T10:00:00.000Z',
  },
};

const metric: AnyCommand = {
  type: 'addMetric',
  metric: {
    id: fixtureId(211),
    name: 'Readmissions within 30 days',
    unit: '%',
    source: 'csv',
    synthetic: true,
    series: [],
  },
};

describe('emptyWorkspace', () => {
  it('has no services and no journeys', () => {
    expect(emptyWorkspace()).toStrictEqual({ services: {}, journeys: {} });
  });
});

describe('createService', () => {
  it('adds the service with no journeys, and has no inverse', () => {
    expect(applyToWorkspace(emptyWorkspace(), null, [createService], fixedActor)).toStrictEqual({
      ok: true,
      state: {
        services: {
          [SERVICE]: {
            id: SERVICE,
            name: 'Frailty pathway',
            audience: 'Older people and their families',
            journeyIds: [],
          },
        },
        journeys: {},
      },
      events: [{ type: 'added', entity: 'service', id: SERVICE }],
      inverse: [],
    });
  });

  it('rejects a taken id with DUPLICATE_ID', () => {
    const state = mustApplyEntry(emptyWorkspace(), null, [createService]);
    const result = applyToWorkspace(state, null, [createService], fixedActor);
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'DUPLICATE_ID',
        message: `The id ${SERVICE} is already used by the service "Frailty pathway". Give the service "Frailty pathway" a new id.`,
      },
      index: 0,
    });
  });
});

describe('createJourney', () => {
  const withService = deepFreeze(mustApplyEntry(emptyWorkspace(), null, [createService]));

  it('adds a journey with an empty draft and records, and lists it on its service', () => {
    const result = applyToWorkspace(
      withService,
      null,
      [createJourney(J1, 'Hospital discharge')],
      fixedActor,
    );
    expect(result).toStrictEqual({
      ok: true,
      state: {
        services: { [SERVICE]: { ...withService.services[SERVICE], journeyIds: [J1] } },
        journeys: { [J1]: { draft: emptyJourneySnapshot, records: emptyRecords() } },
      },
      events: [{ type: 'added', entity: 'journey', id: J1 }],
      inverse: [],
    });
  });

  it('takes a gap threshold, and appends journeys in order', () => {
    const state = mustApplyEntry(withService, null, [
      createJourney(J1, 'Hospital discharge'),
      createJourney(J2, 'Medication reconciliation', 5),
    ]);
    expect(state.services[SERVICE]?.journeyIds).toStrictEqual([J1, J2]);
    expect(state.journeys[J2]?.draft).toStrictEqual(
      emptySnapshot({
        id: J2,
        serviceId: SERVICE,
        name: 'Medication reconciliation',
        stageIds: [],
        laneIds: [],
        gapThreshold: 5,
      }),
    );
  });

  it('rejects a missing service with NOT_FOUND', () => {
    const cmd: AnyCommand = {
      type: 'createJourney',
      journey: { id: J1, serviceId: fixtureId(999), name: 'Orphan' },
    };
    const result = applyToWorkspace(withService, null, [cmd], fixedActor);
    expect(codeOf(result)).toBe('NOT_FOUND');
    expect(result.ok ? -1 : result.index).toBe(0);
  });

  it('rejects an id taken by a journey or a service with DUPLICATE_ID', () => {
    const state = mustApplyEntry(withService, null, [createJourney(J1, 'Hospital discharge')]);
    expect(codeOf(applyToWorkspace(state, null, [createJourney(J1, 'Again')], fixedActor))).toBe(
      'DUPLICATE_ID',
    );
    expect(
      codeOf(applyToWorkspace(state, null, [createJourney(SERVICE, 'Clash')], fixedActor)),
    ).toBe('DUPLICATE_ID');
  });

  it('is all or nothing within an entry', () => {
    const result = applyToWorkspace(
      withService,
      null,
      [createJourney(J1, 'One'), createJourney(J2, 'Two'), createJourney(J1, 'One again')],
      fixedActor,
    );
    expect(codeOf(result)).toBe('DUPLICATE_ID');
    expect(result.ok ? -1 : result.index).toBe(2);
    expect(withService.journeys).toStrictEqual({});
  });
});

describe('applyToWorkspace', () => {
  const W = workspaceWith([{ id: J1, name: 'Hospital discharge' }]);
  const second = { id: fixtureId(600), name: 'Second', intendedOutcome: '', order: 1 };
  const stage: Command = { type: 'addStage', stage: second };
  const lane: Command = {
    type: 'addLane',
    lane: { id: fixtureId(601), kind: 'agent', name: 'Agents', order: 1 },
  };

  it('rejects anything but workspace commands without a journey id, with WRONG_SCOPE', () => {
    const blueprint = applyToWorkspace(emptyWorkspace(), null, [createService, stage], fixedActor);
    expect(codeOf(blueprint)).toBe('WRONG_SCOPE');
    expect(blueprint.ok ? -1 : blueprint.index).toBe(1);
    expect(codeOf(applyToWorkspace(W, null, [evidence], fixedActor))).toBe('WRONG_SCOPE');
  });

  it('rejects workspace commands with a journey id, with WRONG_SCOPE', () => {
    const result = applyToWorkspace(W, J1, [stage, createJourney(J2, 'Nested')], fixedActor);
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'WRONG_SCOPE',
        message:
          'The command "createJourney" creates a service or a journey, so it can\'t be applied here. Send it on its own, without a journey id.',
      },
      index: 1,
    });
  });

  it('rejects a journey that does not exist with NOT_FOUND', () => {
    const result = applyToWorkspace(W, fixtureId(999), [stage], fixedActor);
    expect(codeOf(result)).toBe('NOT_FOUND');
  });

  it('routes blueprint commands to the draft and record commands to the records', () => {
    const result = applyToWorkspace(W, J1, [stage, evidence, lane, metric], fixedActor);
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const journey = result.state.journeys[J1];
    expect(journey?.draft.journey.stageIds).toStrictEqual([fixtureId(500), fixtureId(600)]);
    expect(journey?.draft.journey.laneIds).toStrictEqual([fixtureId(501), fixtureId(601)]);
    expect(Object.keys(journey?.records.evidence ?? {})).toStrictEqual([fixtureId(210)]);
    expect(Object.keys(journey?.records.metrics ?? {})).toStrictEqual([fixtureId(211)]);
    expect(result.state.services).toBe(W.services);
    expect(result.events).toStrictEqual([
      { type: 'added', entity: 'stage', id: fixtureId(600) },
      { type: 'added', entity: 'evidence', id: fixtureId(210) },
      { type: 'added', entity: 'lane', id: fixtureId(601) },
      { type: 'added', entity: 'metric', id: fixtureId(211) },
    ]);
    expect(result.inverse).toStrictEqual([
      { type: 'removeMetric', metricId: fixtureId(211) },
      { type: 'removeLane', laneId: fixtureId(601) },
      { type: 'removeEvidence', evidenceId: fixtureId(210) },
      { type: 'removeStage', stageId: fixtureId(600) },
    ]);
  });

  it('undoes a mixed entry exactly with its inverse', () => {
    const forward = applyToWorkspace(W, J1, [stage, evidence, lane, metric], fixedActor);
    if (!forward.ok) {
      expect.fail(forward.error.message);
    }
    const back = mustApplyEntry(forward.state, J1, forward.inverse);
    expect(back).toStrictEqual(W);
  });

  it('is all or nothing: a failing third command leaves the state unchanged', () => {
    const duplicate: Command = { type: 'addStage', stage: { ...second, order: 0 } };
    const result = applyToWorkspace(W, J1, [stage, evidence, duplicate, lane], fixedActor);
    expect(codeOf(result)).toBe('DUPLICATE_ID');
    expect(result.ok ? -1 : result.index).toBe(2);
    expect(result).not.toHaveProperty('state');
    // W is deep-frozen, so nothing could have changed it; it still has one stage and no records.
    expect(W.journeys[J1]?.draft.journey.stageIds).toStrictEqual([fixtureId(500)]);
    expect(W.journeys[J1]?.records).toStrictEqual(emptyRecords());
  });
});

describe('child journeys (rule 12)', () => {
  const W2 = workspaceWith([
    { id: J1, name: 'Hospital discharge' },
    { id: J2, name: 'Medication reconciliation' },
  ]);
  const W3 = workspaceWith([
    { id: J1, name: 'Hospital discharge' },
    { id: J2, name: 'Medication reconciliation' },
    { id: J3, name: 'Community follow-up' },
  ]);

  it('accepts a child journey that exists, and a diamond that never loops', () => {
    let state = mustApplyEntry(W3, J1, [opens(0, 700, J2), opens(0, 701, J3)]);
    state = mustApplyEntry(state, J2, [opens(1, 702, J3)]);
    expect(state.journeys[J1]?.draft.elements[fixtureId(700)]?.childJourneyId).toBe(J2);
  });

  it('rejects a child journey that does not exist with NOT_FOUND', () => {
    const result = applyToWorkspace(W2, J1, [opens(0, 700, fixtureId(999))], fixedActor);
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: `The journey "Hospital discharge" opens the child journey ${fixtureId(999)}, which doesn't exist. Create that journey first, or choose another.`,
      },
      index: 0,
    });
  });

  it('rejects a two-journey loop with CHILD_JOURNEY_CYCLE', () => {
    const state = mustApplyEntry(W2, J1, [opens(0, 700, J2)]);
    const rename: Command = { type: 'renameStage', stageId: fixtureId(510), name: 'Renamed' };
    const result = applyToWorkspace(state, J2, [rename, opens(1, 701, J1), rename], fixedActor);
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'CHILD_JOURNEY_CYCLE',
        message:
          'Following child journeys from the journey "Medication reconciliation" leads back to where it started: "Medication reconciliation" → "Hospital discharge" → "Medication reconciliation". Choose a child journey that doesn\'t lead back.',
      },
      index: 1,
    });
  });

  it('rejects a three-journey loop with CHILD_JOURNEY_CYCLE', () => {
    let state = mustApplyEntry(W3, J1, [opens(0, 700, J2)]);
    state = mustApplyEntry(state, J2, [opens(1, 701, J3)]);
    const result = applyToWorkspace(state, J3, [opens(2, 702, J1)], fixedActor);
    expect(codeOf(result)).toBe('CHILD_JOURNEY_CYCLE');
    expect(result.ok ? '' : result.error.message).toContain(
      '"Community follow-up" → "Hospital discharge" → "Medication reconciliation" → "Community follow-up"',
    );
  });

  describe('through attachChildJourney', () => {
    // Each journey holds one element that opens nothing yet: 700 in J1, 701 in J2, 702 in J3.
    const withElements = (): WorkspaceState => {
      let state = mustApplyEntry(W3, J1, [plain(0, 700)]);
      state = mustApplyEntry(state, J2, [plain(1, 701)]);
      return deepFreeze(mustApplyEntry(state, J3, [plain(2, 702)]));
    };
    const W = withElements();

    it('accepts a child journey that exists, and a diamond that never loops', () => {
      let state = mustApplyEntry(W, J1, [attaches(700, J2)]);
      state = mustApplyEntry(state, J2, [attaches(701, J3)]);
      expect(state.journeys[J1]?.draft.elements[fixtureId(700)]?.childJourneyId).toBe(J2);
      expect(state.journeys[J2]?.draft.elements[fixtureId(701)]?.childJourneyId).toBe(J3);
      // J1 opens J2 and J3, J2 opens J3: two paths to J3, no loop.
      const diamond = mustApplyEntry(state, J1, [plain(0, 703), attaches(703, J3)]);
      expect(Object.keys(diamond.journeys[J1]?.draft.elements ?? {})).toHaveLength(2);
    });

    it('rejects a two-journey loop with CHILD_JOURNEY_CYCLE', () => {
      const state = mustApplyEntry(W, J1, [attaches(700, J2)]);
      const result = applyToWorkspace(state, J2, [attaches(701, J1)], fixedActor);
      expect(result).toStrictEqual({
        ok: false,
        error: {
          code: 'CHILD_JOURNEY_CYCLE',
          message:
            'Following child journeys from the journey "Medication reconciliation" leads back to where it started: "Medication reconciliation" → "Hospital discharge" → "Medication reconciliation". Choose a child journey that doesn\'t lead back.',
        },
        index: 0,
      });
    });

    it('rejects a three-journey loop with CHILD_JOURNEY_CYCLE', () => {
      let state = mustApplyEntry(W, J1, [attaches(700, J2)]);
      state = mustApplyEntry(state, J2, [attaches(701, J3)]);
      const result = applyToWorkspace(state, J3, [attaches(702, J1)], fixedActor);
      expect(codeOf(result)).toBe('CHILD_JOURNEY_CYCLE');
      expect(result.ok ? -1 : result.index).toBe(0);
      expect(result.ok ? '' : result.error.message).toContain(
        '"Community follow-up" → "Hospital discharge" → "Medication reconciliation" → "Community follow-up"',
      );
    });

    it('rejects the loop when an entry closes it with a later command, and changes nothing', () => {
      const state = mustApplyEntry(W, J1, [attaches(700, J2)]);
      const rename: Command = { type: 'renameStage', stageId: fixtureId(510), name: 'Renamed' };
      const result = applyToWorkspace(state, J2, [rename, attaches(701, J1), rename], fixedActor);
      expect(codeOf(result)).toBe('CHILD_JOURNEY_CYCLE');
      expect(result.ok ? -1 : result.index).toBe(1);
      expect(state.journeys[J2]?.draft.stages[fixtureId(510)]?.name).toBe('Only stage');
    });

    it('rejects a journey that does not exist in the workspace with NOT_FOUND', () => {
      const result = applyToWorkspace(W, J1, [attaches(700, fixtureId(999))], fixedActor);
      expect(result).toStrictEqual({
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: `The journey "Hospital discharge" opens the child journey ${fixtureId(999)}, which doesn't exist. Create that journey first, or choose another.`,
        },
        index: 0,
      });
    });

    it("rejects a journey's own id with CHILD_JOURNEY_SELF before the workspace looks at loops", () => {
      const result = applyToWorkspace(W, J1, [attaches(700, J1)], fixedActor);
      expect(codeOf(result)).toBe('CHILD_JOURNEY_SELF');
      expect(result.ok ? -1 : result.index).toBe(0);
    });

    it('undoes an attach exactly with its inverse, and a detach can break a loop', () => {
      const attached = applyToWorkspace(W, J1, [attaches(700, J2)], fixedActor);
      if (!attached.ok) {
        expect.fail(attached.error.message);
      }
      expect(attached.inverse).toStrictEqual([
        { type: 'detachChildJourney', elementId: fixtureId(700) },
      ]);
      expect(mustApplyEntry(attached.state, J1, attached.inverse)).toStrictEqual(W);

      // J2 may open J1 again once J1 no longer opens J2.
      const detached = mustApplyEntry(attached.state, J1, [
        { type: 'detachChildJourney', elementId: fixtureId(700) },
      ]);
      expect(codeOf(applyToWorkspace(detached, J2, [attaches(701, J1)], fixedActor))).toBe('OK');
    });
  });
});

/** A command log that records entries the way the store will: apply, then append. */
class TestLog {
  state: WorkspaceState = emptyWorkspace();
  readonly entries: LogEntry[] = [];

  do(journeyId: Id | null, commands: AnyCommand[], actor: Actor = fixedActor): LogEntry {
    return this.append(actor, journeyId, 'do', null, commands);
  }

  undo(journeyId: Id, actor: Actor = fixedActor): LogEntry {
    const { undo } = undoTargets(this.entries, journeyId, actor);
    if (undo === undefined) {
      throw new Error('Nothing to undo.');
    }
    return this.append(actor, journeyId, 'undo', undo.seq, undo.inverse);
  }

  redo(journeyId: Id, actor: Actor = fixedActor): LogEntry {
    const { redo } = undoTargets(this.entries, journeyId, actor);
    if (redo === undefined) {
      throw new Error('Nothing to redo.');
    }
    return this.append(actor, journeyId, 'redo', redo.seq, redo.inverse);
  }

  private append(
    actor: Actor,
    journeyId: Id | null,
    kind: LogEntry['kind'],
    targetSeq: number | null,
    commands: AnyCommand[],
  ): LogEntry {
    const result = applyToWorkspace(this.state, journeyId, commands, actor);
    if (!result.ok) {
      throw new Error(
        `Command ${result.index} failed: ${result.error.code}. ${result.error.message}`,
      );
    }
    const seq = this.entries.length + 1;
    const entry: LogEntry = {
      seq,
      at: `2026-10-17T12:00:${String(seq).padStart(2, '0')}.000Z`,
      actor,
      journeyId,
      kind,
      targetSeq,
      commands,
      inverse: result.inverse,
    };
    LogEntrySchema.parse(entry);
    this.entries.push(entry);
    this.state = result.state;
    return entry;
  }
}

describe('replayLog', () => {
  it('reproduces the state of a 20-entry log', () => {
    const log = new TestLog();
    const [stages, lanes, elements, links] = [
      smallJourneyCommands.slice(0, 3),
      smallJourneyCommands.slice(3, 6),
      smallJourneyCommands.slice(6, 12),
      smallJourneyCommands.slice(12),
    ];
    log.do(null, [createService]); // 1
    log.do(null, [createJourney(J1, 'Hospital discharge')]); // 2
    log.do(null, [createJourney(J2, 'Medication reconciliation')]); // 3
    log.do(J1, [...stages]); // 4
    log.do(J1, [...lanes]); // 5
    for (const cmd of elements) {
      log.do(J1, [cmd]); // 6 to 11
    }
    log.do(J1, [...links]); // 12
    log.do(J1, [evidence, metric]); // 13
    log.do(J1, [{ type: 'renameStage', stageId: IDS.stages.goHome, name: 'Home' }]); // 14
    log.undo(J1); // 15
    log.redo(J1); // 16
    log.do(J2, [
      {
        type: 'addStage',
        stage: { id: fixtureId(800), name: 'Review', intendedOutcome: '', order: 0 },
      },
      {
        type: 'addLane',
        lane: { id: fixtureId(801), kind: 'backstage', name: 'Pharmacy', order: 0 },
      },
    ]); // 17
    log.do(
      J1,
      [
        {
          type: 'moveElement',
          elementId: IDS.elements.bookTransport,
          stageId: IDS.stages.goHome,
          laneId: IDS.lanes.ward,
          slot: 0,
        },
      ],
      assistant,
    ); // 18
    log.do(J1, [
      {
        type: 'setMetricSeries',
        metricId: fixtureId(211),
        series: [{ at: '2026-10-01T00:00:00.000Z', value: 12 }],
      },
    ]); // 19
    log.do(J1, [{ type: 'removeStage', stageId: IDS.stages.arrive, cascade: true }]); // 20

    expect(log.entries).toHaveLength(20);
    expect(replayLog(log.entries)).toStrictEqual(log.state);
    expect(replayLog(log.entries.slice(0, 12)).journeys[J1]?.draft).toStrictEqual(
      smallJourneySnapshot,
    );
  });

  it('starts from an empty workspace', () => {
    expect(replayLog([])).toStrictEqual(emptyWorkspace());
  });

  it('throws an error naming the entry that does not apply', () => {
    const log = new TestLog();
    log.do(null, [createService]);
    const journey = log.do(null, [createJourney(J1, 'Hospital discharge')]);
    const broken: LogEntry = { ...journey, seq: 3 };
    expect(() => replayLog([...log.entries, broken])).toThrow(/^Log entry 3 doesn't apply/);
  });
});

describe('undoTargets', () => {
  const rename = (name: string): Command => ({
    type: 'renameStage',
    stageId: IDS.stages.arrive,
    name,
  });

  function startLog(): TestLog {
    const log = new TestLog();
    log.do(null, [
      createService,
      createJourney(J1, 'Hospital discharge'),
      createJourney(J2, 'Other'),
    ]);
    log.do(J1, [...smallJourneyCommands]);
    return log;
  }

  it('finds nothing to undo or redo in an empty log', () => {
    expect(undoTargets([], J1, fixedActor)).toStrictEqual({});
  });

  it('follows do, do, undo, redo, do, where the last do clears redo', () => {
    const log = startLog();
    const first = log.do(J1, [rename('Arrival')]);
    const second = log.do(J1, [rename('Come in')]);
    expect(undoTargets(log.entries, J1, fixedActor)).toStrictEqual({ undo: second });

    const undo = log.undo(J1);
    expect(undo.targetSeq).toBe(second.seq);
    expect(undo.commands).toStrictEqual(second.inverse);
    expect(log.state.journeys[J1]?.draft.stages[IDS.stages.arrive]?.name).toBe('Arrival');
    expect(undoTargets(log.entries, J1, fixedActor)).toStrictEqual({ undo: first, redo: undo });

    const redo = log.redo(J1);
    expect(redo.targetSeq).toBe(undo.seq);
    expect(log.state.journeys[J1]?.draft.stages[IDS.stages.arrive]?.name).toBe('Come in');
    expect(undoTargets(log.entries, J1, fixedActor)).toStrictEqual({ undo: redo });

    const undoRedo = log.undo(J1);
    expect(undoRedo.targetSeq).toBe(redo.seq);
    expect(undoTargets(log.entries, J1, fixedActor)).toStrictEqual({ undo: first, redo: undoRedo });

    const third = log.do(J1, [rename('Welcome')]);
    expect(undoTargets(log.entries, J1, fixedActor)).toStrictEqual({ undo: third });
  });

  it("ignores other actors' entries and other journeys' entries", () => {
    const log = startLog();
    const mine = log.do(J1, [rename('Arrival')]);
    const theirs = log.do(J1, [rename('Arrive at hospital')], assistant);
    log.do(J2, [
      {
        type: 'addStage',
        stage: { id: fixtureId(800), name: 'Elsewhere', intendedOutcome: '', order: 0 },
      },
    ]);
    expect(undoTargets(log.entries, J1, fixedActor)).toStrictEqual({ undo: mine });
    expect(undoTargets(log.entries, J1, assistant)).toStrictEqual({ undo: theirs });

    // Actors match by value, not by reference.
    const sameAssistant: Actor = { kind: 'assistant', client: 'claude-code' };
    expect(undoTargets(log.entries, J1, sameAssistant)).toStrictEqual({ undo: theirs });

    const undoTheirs = log.undo(J1, assistant);
    expect(undoTargets(log.entries, J1, fixedActor)).toStrictEqual({ undo: mine });
    expect(undoTargets(log.entries, J1, assistant)).toStrictEqual({ redo: undoTheirs });
  });
});

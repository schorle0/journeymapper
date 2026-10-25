import { describe, expect, it } from 'vitest';

import { LogEntrySchema } from './schemas/log.js';
import { VersionSchema } from './schemas/workflow.js';
import { emptyRecords, emptySnapshot } from './snapshot.js';
import {
  codeOf,
  deepFreeze,
  emptyJourneySnapshot,
  fixedActor,
  fixedFreshness,
  fixtureId,
  fixtureSources,
  IDS,
  smallJourneyCommands,
  smallJourneySnapshot,
  VISUAL_IDS,
  visualJourneyCommands,
} from './testing/index.js';
import type { Actor, AnyCommand, Command, Id, LogEntry, Version, WorkspaceState } from './types.js';
import {
  applyToWorkspace,
  emptyWorkspace,
  journeyVersions,
  officialVersion,
  replayLog,
  undoTargets,
} from './workspace.js';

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
  it('has no services, no journeys and no versions', () => {
    expect(emptyWorkspace()).toStrictEqual({ services: {}, journeys: {}, versions: {} });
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
        versions: {},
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
        versions: {},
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

// --- Versions (BRANCH-CONTRACT 2.2, DECISION-CONTRACT 2.2) -------------------------------------

const VERSION_ID = fixtureId(900);
const VERSION_2_ID = fixtureId(901);
const VERSION_3_ID = fixtureId(902);
const DECISION_2_ID = fixtureId(950);
const DECISION_3_ID = fixtureId(951);
const RELEASED_AT = '2026-10-20T09:00:00.000Z';

type ReleasePayload = Pick<
  Version,
  'id' | 'journeyId' | 'number' | 'note' | 'releasedAt' | 'decisionId'
>;

/** A releaseVersion command; `decisionId` is on the command only when it is given. */
function releaseOf(overrides: Partial<ReleasePayload> = {}): AnyCommand {
  const { id, journeyId, number, note, releasedAt, decisionId } = {
    id: VERSION_ID,
    journeyId: J1,
    number: 1,
    note: 'Version 1',
    releasedAt: RELEASED_AT,
    ...overrides,
  };
  return {
    type: 'releaseVersion',
    version: {
      id,
      journeyId,
      number,
      note,
      releasedAt,
      ...(decisionId === undefined ? {} : { decisionId }),
    },
  };
}

/** Version 2 of J1 (or the given number), released by decision 2. */
function laterReleaseOf(
  number: number,
  id: Id,
  decisionId: Id,
  overrides: Partial<ReleasePayload> = {},
): AnyCommand {
  return releaseOf({ id, number, decisionId, note: `Version ${number}`, ...overrides });
}

describe('releaseVersion', () => {
  // One journey with a stage and a lane; nothing released yet.
  const W = workspaceWith([{ id: J1, name: 'Hospital discharge' }]);
  const draft = W.journeys[J1]?.draft;
  if (draft === undefined) {
    throw new Error('The test workspace is missing its journey.');
  }
  const released = deepFreeze(mustApplyEntry(W, null, [releaseOf()]));

  it("stores the version with the journey's draft as its snapshot, and has no inverse", () => {
    const result = applyToWorkspace(W, null, [releaseOf()], fixedActor);
    expect(result).toStrictEqual({
      ok: true,
      state: {
        services: W.services,
        journeys: W.journeys,
        versions: {
          [VERSION_ID]: {
            id: VERSION_ID,
            journeyId: J1,
            number: 1,
            snapshot: draft,
            note: 'Version 1',
            releasedAt: RELEASED_AT,
          },
        },
      },
      events: [{ type: 'added', entity: 'version', id: VERSION_ID }],
      inverse: [],
    });
  });

  it('leaves the draft, the records and the services exactly as they were', () => {
    expect(released.journeys).toBe(W.journeys);
    expect(released.services).toBe(W.services);
    expect(released.journeys[J1]?.draft).toStrictEqual(draft);
    expect(released.journeys[J1]?.draft.journey.officialVersionId).toBeUndefined();
  });

  it('keeps the note and the release time as given, and stores a version the schema accepts', () => {
    const version = released.versions[VERSION_ID];
    expect(version?.note).toBe('Version 1');
    expect(version?.releasedAt).toBe(RELEASED_AT);
    expect(VersionSchema.safeParse(version).success).toBe(true);
  });

  it('stores a deep copy of the draft, so it is not the draft itself', () => {
    const snapshot = released.versions[VERSION_ID]?.snapshot;
    expect(snapshot).toStrictEqual(draft);
    expect(snapshot).not.toBe(draft);
    expect(snapshot?.journey).not.toBe(draft.journey);
    expect(snapshot?.journey.stageIds).not.toBe(draft.journey.stageIds);
    expect(snapshot?.stages).not.toBe(draft.stages);
    expect(snapshot?.stages[fixtureId(500)]).not.toBe(draft.stages[fixtureId(500)]);
  });

  it('is not changed by draft commands applied after the release', () => {
    const before = JSON.parse(JSON.stringify(released.versions[VERSION_ID])) as unknown;
    const later = mustApplyEntry(released, J1, [
      { type: 'renameStage', stageId: fixtureId(500), name: 'Renamed after release' },
      plain(0, 700),
    ]);
    expect(later.journeys[J1]?.draft.stages[fixtureId(500)]?.name).toBe('Renamed after release');
    expect(later.versions[VERSION_ID]).toBe(released.versions[VERSION_ID]);
    expect(later.versions[VERSION_ID]).toStrictEqual(before);
    expect(later.versions[VERSION_ID]?.snapshot.stages[fixtureId(500)]?.name).toBe('Only stage');
    expect(Object.keys(later.versions[VERSION_ID]?.snapshot.elements ?? {})).toStrictEqual([]);
  });

  it('is not changed even when the draft is changed in place afterwards', () => {
    // A workspace nobody froze, so the draft can be altered behind the model's back.
    const open = mustApplyEntry(
      mustApplyEntry(emptyWorkspace(), null, [createService, createJourney(J1, 'Open journey')]),
      J1,
      [
        {
          type: 'addStage',
          stage: { id: fixtureId(500), name: 'Before', intendedOutcome: '', order: 0 },
        },
      ],
    );
    const withVersion = mustApplyEntry(open, null, [releaseOf()]);
    const stage = open.journeys[J1]?.draft.stages[fixtureId(500)];
    const ids = open.journeys[J1]?.draft.journey.stageIds;
    if (stage === undefined || ids === undefined) {
      throw new Error('The test journey is missing its stage.');
    }
    stage.name = 'Changed in place';
    ids.push(fixtureId(999));
    const snapshot = withVersion.versions[VERSION_ID]?.snapshot;
    expect(snapshot?.stages[fixtureId(500)]?.name).toBe('Before');
    expect(snapshot?.journey.stageIds).toStrictEqual([fixtureId(500)]);
  });

  it('rejects a command the schema refuses with INVALID_COMMAND', () => {
    for (const bad of [
      releaseOf({ note: '' }),
      releaseOf({ note: '   ' }),
      releaseOf({ number: 0 }),
      releaseOf({ number: 1.5 }),
      releaseOf({ releasedAt: '2026-10-20T09:00:00' }),
      releaseOf({ id: 'not-an-id' }),
    ]) {
      const result = applyToWorkspace(W, null, [bad], fixedActor);
      expect(codeOf(result)).toBe('INVALID_COMMAND');
      expect(result.ok ? -1 : result.index).toBe(0);
    }
    const blank = applyToWorkspace(W, null, [releaseOf({ note: ' ' })], fixedActor);
    expect(blank.ok ? '' : blank.error.message).toContain('version.note');
  });

  it('rejects a journey that does not exist with NOT_FOUND', () => {
    const result = applyToWorkspace(
      W,
      null,
      [releaseOf({ journeyId: fixtureId(999) })],
      fixedActor,
    );
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'NOT_FOUND',
        message: `There is no journey with the id ${fixtureId(999)}. Check the id and send the command again.`,
      },
      index: 0,
    });
  });

  it('rejects an id used by a service, a journey or a version with DUPLICATE_ID', () => {
    expect(codeOf(applyToWorkspace(W, null, [releaseOf({ id: SERVICE })], fixedActor))).toBe(
      'DUPLICATE_ID',
    );
    const byJourney = applyToWorkspace(W, null, [releaseOf({ id: J1 })], fixedActor);
    expect(byJourney).toStrictEqual({
      ok: false,
      error: {
        code: 'DUPLICATE_ID',
        message: `The id ${J1} is already used by the journey "Hospital discharge". Give the new version a new id.`,
      },
      index: 0,
    });
    const byVersion = applyToWorkspace(released, null, [releaseOf({ number: 2 })], fixedActor);
    expect(byVersion).toStrictEqual({
      ok: false,
      error: {
        code: 'DUPLICATE_ID',
        message: `The id ${VERSION_ID} is already used by the version "Hospital discharge, version 1". Give the new version a new id.`,
      },
      index: 0,
    });
  });

  it('rejects a second release of number 1, and says the next version is 2', () => {
    const result = applyToWorkspace(
      released,
      null,
      [releaseOf({ id: fixtureId(901) })],
      fixedActor,
    );
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'INVALID_COMMAND',
        message: 'The next version of "Hospital discharge" is 2, not 1.',
      },
      index: 0,
    });
  });

  it('rejects a first version that is not number 1, and says the next version is 1', () => {
    for (const number of [2, 3, 10]) {
      const result = applyToWorkspace(W, null, [releaseOf({ number })], fixedActor);
      expect(result).toStrictEqual({
        ok: false,
        error: {
          code: 'INVALID_COMMAND',
          message: `The next version of "Hospital discharge" is 1, not ${number}.`,
        },
        index: 0,
      });
    }
  });

  it('checks in order: schema, journey, id, number, then decision', () => {
    // No journey and a taken id: the missing journey comes first.
    expect(
      codeOf(
        applyToWorkspace(
          W,
          null,
          [releaseOf({ journeyId: fixtureId(999), id: SERVICE, number: 1 })],
          fixedActor,
        ),
      ),
    ).toBe('NOT_FOUND');
    // A taken id and a bad number: the taken id comes first.
    expect(codeOf(applyToWorkspace(W, null, [releaseOf({ id: J1, number: 5 })], fixedActor))).toBe(
      'DUPLICATE_ID',
    );
    // A bad number and a missing decision: the number comes first.
    const numberFirst = applyToWorkspace(
      released,
      null,
      [releaseOf({ id: VERSION_2_ID, number: 5 })],
      fixedActor,
    );
    expect(numberFirst.ok ? '' : numberFirst.error.message).toBe(
      'The next version of "Hospital discharge" is 2, not 5.',
    );
    // A taken id and a missing decision: the taken id comes first.
    expect(codeOf(applyToWorkspace(released, null, [releaseOf({ number: 2 })], fixedActor))).toBe(
      'DUPLICATE_ID',
    );
    // A bad number and a blank note: the schema comes first.
    const schemaFirst = applyToWorkspace(
      W,
      null,
      [releaseOf({ number: 5, note: '', journeyId: fixtureId(999) })],
      fixedActor,
    );
    expect(codeOf(schemaFirst)).toBe('INVALID_COMMAND');
    expect(schemaFirst.ok ? '' : schemaFirst.error.message).toContain('version.note');
  });

  it('rejects the command with a journey id, with WRONG_SCOPE', () => {
    const result = applyToWorkspace(W, J1, [releaseOf()], fixedActor);
    expect(codeOf(result)).toBe('WRONG_SCOPE');
    expect(result.ok ? -1 : result.index).toBe(0);
  });

  it('is all or nothing within an entry', () => {
    const result = applyToWorkspace(
      W,
      null,
      [releaseOf(), releaseOf({ id: fixtureId(901) })],
      fixedActor,
    );
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'INVALID_COMMAND',
        message: 'The next version of "Hospital discharge" is 2, not 1.',
      },
      index: 1,
    });
    expect(W.versions).toStrictEqual({});
  });

  it('releases a journey created in the same entry, and each journey on its own', () => {
    const state = mustApplyEntry(W, null, [
      createJourney(J2, 'Medication reconciliation'),
      releaseOf({ id: VERSION_2_ID, journeyId: J2 }),
      releaseOf(),
    ]);
    expect(Object.keys(state.versions)).toStrictEqual([VERSION_2_ID, VERSION_ID]);
    expect(state.versions[VERSION_2_ID]?.snapshot).toStrictEqual(state.journeys[J2]?.draft);
    expect(state.versions[VERSION_ID]?.snapshot).toStrictEqual(draft);
  });

  it('keeps the versions when services and journeys are created afterwards', () => {
    const state = mustApplyEntry(released, null, [createJourney(J2, 'Medication reconciliation')]);
    expect(state.versions).toBe(released.versions);
    expect(state.journeys[J2]).toBeDefined();
  });
});

describe('releaseVersion: later versions (DECISION-CONTRACT 2.2)', () => {
  const W = workspaceWith([
    { id: J1, name: 'Hospital discharge' },
    { id: J2, name: 'Medication reconciliation' },
  ]);
  const v1 = deepFreeze(mustApplyEntry(W, null, [releaseOf()]));
  // Version 1, then a change to the draft, then version 2 by decision 2.
  const afterChange = deepFreeze(
    mustApplyEntry(v1, J1, [
      { type: 'renameStage', stageId: fixtureId(500), name: 'Renamed for version 2' },
      plain(0, 700),
    ]),
  );
  const v2 = deepFreeze(
    mustApplyEntry(afterChange, null, [laterReleaseOf(2, VERSION_2_ID, DECISION_2_ID)]),
  );

  const rejectionOf = (
    state: WorkspaceState,
    command: AnyCommand,
  ): { code: string; message: string } | undefined => {
    const result = applyToWorkspace(state, null, [command], fixedActor);
    return result.ok ? undefined : result.error;
  };

  it('releases version 2 with the decision, and has no inverse', () => {
    const result = applyToWorkspace(
      afterChange,
      null,
      [laterReleaseOf(2, VERSION_2_ID, DECISION_2_ID)],
      fixedActor,
    );
    expect(result).toStrictEqual({
      ok: true,
      state: {
        services: afterChange.services,
        journeys: afterChange.journeys,
        versions: {
          ...afterChange.versions,
          [VERSION_2_ID]: {
            id: VERSION_2_ID,
            journeyId: J1,
            number: 2,
            snapshot: afterChange.journeys[J1]?.draft,
            note: 'Version 2',
            decisionId: DECISION_2_ID,
            releasedAt: RELEASED_AT,
          },
        },
      },
      events: [{ type: 'added', entity: 'version', id: VERSION_2_ID }],
      inverse: [],
    });
  });

  it('releases version 3 with its own decision', () => {
    const v3 = mustApplyEntry(v2, null, [laterReleaseOf(3, VERSION_3_ID, DECISION_3_ID)]);
    expect(journeyVersions(v3, J1).map((version) => version.number)).toStrictEqual([1, 2, 3]);
    expect(v3.versions[VERSION_3_ID]?.decisionId).toBe(DECISION_3_ID);
    expect(officialVersion(v3, J1)).toBe(v3.versions[VERSION_3_ID]);
  });

  it('keeps no decisionId key on version 1, and the decisionId on a later one', () => {
    expect(Object.hasOwn(v2.versions[VERSION_ID] ?? {}, 'decisionId')).toBe(false);
    expect(v2.versions[VERSION_2_ID]?.decisionId).toBe(DECISION_2_ID);
    for (const version of Object.values(v2.versions)) {
      expect(VersionSchema.safeParse(version).success).toBe(true);
    }
  });

  it("takes the draft as it is now as the snapshot, which is not version 1's", () => {
    const snapshot = v2.versions[VERSION_2_ID]?.snapshot;
    expect(snapshot).toStrictEqual(afterChange.journeys[J1]?.draft);
    expect(snapshot).not.toBe(afterChange.journeys[J1]?.draft);
    expect(snapshot).not.toStrictEqual(v2.versions[VERSION_ID]?.snapshot);
    expect(snapshot?.stages[fixtureId(500)]?.name).toBe('Renamed for version 2');
    expect(Object.keys(snapshot?.elements ?? {})).toStrictEqual([fixtureId(700)]);
  });

  it('leaves the draft, the records, the services and the earlier versions exactly as they were', () => {
    expect(v2.journeys).toBe(afterChange.journeys);
    expect(v2.services).toBe(afterChange.services);
    expect(v2.versions[VERSION_ID]).toBe(afterChange.versions[VERSION_ID]);
    expect(v2.versions[VERSION_ID]?.snapshot.stages[fixtureId(500)]?.name).toBe('Only stage');
    expect(Object.keys(v2.versions[VERSION_ID]?.snapshot.elements ?? {})).toStrictEqual([]);
  });

  it('never changes an earlier version when later ones are released or the draft moves on', () => {
    const before = JSON.parse(JSON.stringify(v2.versions)) as unknown;
    const moved = mustApplyEntry(v2, J1, [
      { type: 'renameStage', stageId: fixtureId(500), name: 'Renamed again' },
    ]);
    const v3 = mustApplyEntry(moved, null, [laterReleaseOf(3, VERSION_3_ID, DECISION_3_ID)]);
    expect(v3.versions[VERSION_ID]).toBe(v2.versions[VERSION_ID]);
    expect(v3.versions[VERSION_2_ID]).toBe(v2.versions[VERSION_2_ID]);
    expect({
      [VERSION_ID]: v3.versions[VERSION_ID],
      [VERSION_2_ID]: v3.versions[VERSION_2_ID],
    }).toStrictEqual(before);
    expect(v3.versions[VERSION_3_ID]?.snapshot.stages[fixtureId(500)]?.name).toBe('Renamed again');
  });

  it('does not check that the decision exists: decisions live in the store', () => {
    const result = applyToWorkspace(
      afterChange,
      null,
      [laterReleaseOf(2, VERSION_2_ID, fixtureId(999))],
      fixedActor,
    );
    expect(result.ok).toBe(true);
  });

  it('numbers each journey on its own', () => {
    const both = mustApplyEntry(v2, null, [releaseOf({ id: VERSION_3_ID, journeyId: J2 })]);
    expect(officialVersion(both, J1)?.number).toBe(2);
    expect(officialVersion(both, J2)?.number).toBe(1);
    expect(
      rejectionOf(both, laterReleaseOf(3, fixtureId(903), DECISION_3_ID, { journeyId: J2 })),
    ).toStrictEqual({
      code: 'INVALID_COMMAND',
      message: 'The next version of "Medication reconciliation" is 2, not 3.',
    });
  });

  it('releases version 1 and version 2 in one entry', () => {
    const state = mustApplyEntry(W, null, [
      releaseOf(),
      laterReleaseOf(2, VERSION_2_ID, DECISION_2_ID),
    ]);
    expect(journeyVersions(state, J1).map((version) => version.number)).toStrictEqual([1, 2]);
    expect(state.versions[VERSION_2_ID]?.snapshot).toStrictEqual(
      state.versions[VERSION_ID]?.snapshot,
    );
  });

  describe('rejects a number that is not the next one', () => {
    it('says what the next version is, with the contract words', () => {
      expect(rejectionOf(v2, laterReleaseOf(5, VERSION_3_ID, DECISION_3_ID))).toStrictEqual({
        code: 'INVALID_COMMAND',
        message: 'The next version of "Hospital discharge" is 3, not 5.',
      });
    });

    it.each([
      [1, 'is 3, not 1'],
      [2, 'is 3, not 2'],
      [4, 'is 3, not 4'],
      [10, 'is 3, not 10'],
    ])('after version 2, number %i: %s', (number, words) => {
      const result = applyToWorkspace(
        v2,
        null,
        [laterReleaseOf(number, VERSION_3_ID, DECISION_3_ID)],
        fixedActor,
      );
      expect(result).toStrictEqual({
        ok: false,
        error: {
          code: 'INVALID_COMMAND',
          message: `The next version of "Hospital discharge" ${words}.`,
        },
        index: 0,
      });
    });

    it('says so before it asks for a decision, and before it says there must be none', () => {
      expect(rejectionOf(v2, releaseOf({ id: VERSION_3_ID, number: 5 }))?.message).toBe(
        'The next version of "Hospital discharge" is 3, not 5.',
      );
      expect(rejectionOf(W, laterReleaseOf(3, VERSION_3_ID, DECISION_3_ID))?.message).toBe(
        'The next version of "Hospital discharge" is 1, not 3.',
      );
      expect(rejectionOf(v1, laterReleaseOf(1, VERSION_3_ID, DECISION_3_ID))?.message).toBe(
        'The next version of "Hospital discharge" is 2, not 1.',
      );
    });
  });

  describe('version 1 is released without a decision', () => {
    it('rejects a decision on version 1 with the contract words', () => {
      const result = applyToWorkspace(
        W,
        null,
        [laterReleaseOf(1, VERSION_ID, DECISION_2_ID)],
        fixedActor,
      );
      expect(result).toStrictEqual({
        ok: false,
        error: {
          code: 'INVALID_COMMAND',
          message: 'Version 1 of "Hospital discharge" is released without a decision.',
        },
        index: 0,
      });
    });

    it('names the journey it is about', () => {
      expect(
        rejectionOf(W, laterReleaseOf(1, VERSION_ID, DECISION_2_ID, { journeyId: J2 }))?.message,
      ).toBe('Version 1 of "Medication reconciliation" is released without a decision.');
    });
  });

  describe('every later version needs the decision that releases it', () => {
    it('rejects version 2 without a decision with the contract words', () => {
      const result = applyToWorkspace(
        v1,
        null,
        [releaseOf({ id: VERSION_2_ID, number: 2 })],
        fixedActor,
      );
      expect(result).toStrictEqual({
        ok: false,
        error: {
          code: 'INVALID_COMMAND',
          message: 'Version 2 of "Hospital discharge" needs the decision that releases it.',
        },
        index: 0,
      });
    });

    it('rejects version 3 without a decision, with its own number', () => {
      expect(rejectionOf(v2, releaseOf({ id: VERSION_3_ID, number: 3 }))).toStrictEqual({
        code: 'INVALID_COMMAND',
        message: 'Version 3 of "Hospital discharge" needs the decision that releases it.',
      });
    });
  });

  it('rejects a malformed decision id through the schema', () => {
    for (const decisionId of ['not-an-id', '', fixtureId(950).toLowerCase()]) {
      const result = applyToWorkspace(
        v1,
        null,
        [laterReleaseOf(2, VERSION_2_ID, decisionId)],
        fixedActor,
      );
      expect(codeOf(result)).toBe('INVALID_COMMAND');
      expect(result.ok ? '' : result.error.message).toContain('version.decisionId');
    }
  });

  it('checks the journey, then the id, before the number and the decision', () => {
    expect(
      rejectionOf(v2, laterReleaseOf(9, VERSION_3_ID, DECISION_3_ID, { journeyId: fixtureId(999) }))
        ?.code,
    ).toBe('NOT_FOUND');
    expect(rejectionOf(v2, laterReleaseOf(9, VERSION_2_ID, DECISION_3_ID))?.code).toBe(
      'DUPLICATE_ID',
    );
    expect(rejectionOf(v2, releaseOf({ id: VERSION_2_ID, number: 9 }))?.code).toBe('DUPLICATE_ID');
  });

  it('is all or nothing within an entry', () => {
    const result = applyToWorkspace(
      v1,
      null,
      [
        laterReleaseOf(2, VERSION_2_ID, DECISION_2_ID),
        laterReleaseOf(2, VERSION_3_ID, DECISION_3_ID),
      ],
      fixedActor,
    );
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'INVALID_COMMAND',
        message: 'The next version of "Hospital discharge" is 3, not 2.',
      },
      index: 1,
    });
    expect(Object.keys(v1.versions)).toStrictEqual([VERSION_ID]);
  });
});

describe('officialVersion and journeyVersions', () => {
  const W = workspaceWith([
    { id: J1, name: 'Hospital discharge' },
    { id: J2, name: 'Medication reconciliation' },
  ]);
  const draft = W.journeys[J1]?.draft;
  if (draft === undefined) {
    throw new Error('The test workspace is missing its journey.');
  }
  const versionOf = (id: Id, journeyId: Id, number: number): Version => ({
    id,
    journeyId,
    number,
    snapshot: draft,
    note: `Version ${number}`,
    releasedAt: RELEASED_AT,
  });

  it('finds nothing for a journey without versions', () => {
    expect(officialVersion(W, J1)).toBeUndefined();
    expect(journeyVersions(W, J1)).toStrictEqual([]);
    expect(officialVersion(W, fixtureId(999))).toBeUndefined();
  });

  it('finds the one version of a journey', () => {
    const state = mustApplyEntry(W, null, [releaseOf()]);
    const version = state.versions[VERSION_ID];
    expect(officialVersion(state, J1)).toBe(version);
    expect(journeyVersions(state, J1)).toStrictEqual([version]);
    expect(officialVersion(state, J2)).toBeUndefined();
    expect(journeyVersions(state, J2)).toStrictEqual([]);
  });

  it('finds the highest number as the official version, and lists by number ascending', () => {
    // Built by hand, out of order, so the sort is what puts them right.
    const v1 = versionOf(fixtureId(901), J1, 1);
    const v2 = versionOf(fixtureId(902), J1, 2);
    const v3 = versionOf(fixtureId(903), J1, 3);
    const elsewhere = versionOf(fixtureId(904), J2, 9);
    const state: WorkspaceState = {
      ...W,
      versions: {
        [v3.id]: v3,
        [elsewhere.id]: elsewhere,
        [v1.id]: v1,
        [v2.id]: v2,
      },
    };
    expect(journeyVersions(state, J1)).toStrictEqual([v1, v2, v3]);
    expect(officialVersion(state, J1)).toBe(v3);
    expect(journeyVersions(state, J2)).toStrictEqual([elsewhere]);
    expect(officialVersion(state, J2)).toBe(elsewhere);
  });

  it('works for two versions, and does not change the state', () => {
    const v1 = versionOf(fixtureId(901), J1, 1);
    const v2 = versionOf(fixtureId(902), J1, 2);
    const state = deepFreeze<WorkspaceState>({ ...W, versions: { [v2.id]: v2, [v1.id]: v1 } });
    expect(journeyVersions(state, J1).map((version) => version.number)).toStrictEqual([1, 2]);
    expect(officialVersion(state, J1)?.id).toBe(v2.id);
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
          'The command "createJourney" changes the workspace (a service, a journey or a version), so it can\'t be applied here. Send it on its own, without a journey id.',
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

  it('rebuilds versions, and a version keeps the draft it was released with', () => {
    const log = new TestLog();
    log.do(null, [createService, createJourney(J1, 'Hospital discharge')]); // 1
    log.do(J1, [...smallJourneyCommands.slice(0, 6)]); // 2
    const release = log.do(null, [releaseOf()]); // 3
    log.do(J1, [...smallJourneyCommands.slice(6)]); // 4
    log.do(J1, [{ type: 'renameStage', stageId: IDS.stages.goHome, name: 'Home' }]); // 5

    expect(release.inverse).toStrictEqual([]);
    const replayed = replayLog(log.entries);
    expect(replayed).toStrictEqual(log.state);
    expect(Object.keys(replayed.versions)).toStrictEqual([VERSION_ID]);
    const version = replayed.versions[VERSION_ID];
    expect(version?.snapshot).toStrictEqual(replayLog(log.entries.slice(0, 2)).journeys[J1]?.draft);
    expect(version?.snapshot).not.toStrictEqual(replayed.journeys[J1]?.draft);
    expect(officialVersion(replayed, J1)).toStrictEqual(version);
    // Replaying only up to the release gives the same version, and none before it.
    expect(replayLog(log.entries.slice(0, 2)).versions).toStrictEqual({});
    expect(replayLog(log.entries.slice(0, 3)).versions).toStrictEqual({ [VERSION_ID]: version });
  });

  it('rebuilds versions 1 to 3 with their decisions, each with the draft of its moment', () => {
    const log = new TestLog();
    log.do(null, [createService, createJourney(J1, 'Hospital discharge')]); // 1
    log.do(J1, [...smallJourneyCommands.slice(0, 6)]); // 2
    log.do(null, [releaseOf()]); // 3: version 1
    log.do(J1, [...smallJourneyCommands.slice(6, 9)]); // 4
    log.do(null, [laterReleaseOf(2, VERSION_2_ID, DECISION_2_ID)]); // 5: version 2
    log.do(J1, [...smallJourneyCommands.slice(9)]); // 6
    log.do(J1, [{ type: 'renameStage', stageId: IDS.stages.goHome, name: 'Home' }]); // 7
    log.do(null, [laterReleaseOf(3, VERSION_3_ID, DECISION_3_ID)]); // 8: version 3
    log.do(J1, [{ type: 'renameStage', stageId: IDS.stages.arrive, name: 'Arrival' }]); // 9

    const replayed = replayLog(log.entries);
    expect(replayed).toStrictEqual(log.state);
    expect(journeyVersions(replayed, J1).map((version) => version.number)).toStrictEqual([1, 2, 3]);
    expect(journeyVersions(replayed, J1).map((version) => version.decisionId)).toStrictEqual([
      undefined,
      DECISION_2_ID,
      DECISION_3_ID,
    ]);
    expect(Object.hasOwn(replayed.versions[VERSION_ID] ?? {}, 'decisionId')).toBe(false);
    expect(officialVersion(replayed, J1)).toStrictEqual(replayed.versions[VERSION_3_ID]);

    // Each version is the draft as it was when it was released, and none is the draft now.
    for (const [id, upTo] of [
      [VERSION_ID, 3],
      [VERSION_2_ID, 5],
      [VERSION_3_ID, 8],
    ] as const) {
      expect(replayed.versions[id]?.snapshot).toStrictEqual(
        replayLog(log.entries.slice(0, upTo)).journeys[J1]?.draft,
      );
      expect(replayed.versions[id]?.snapshot).not.toStrictEqual(replayed.journeys[J1]?.draft);
    }

    // Replaying a prefix gives the versions released so far, and later ones never change them.
    const afterOne = replayLog(log.entries.slice(0, 3));
    const afterTwo = replayLog(log.entries.slice(0, 5));
    expect(Object.keys(afterOne.versions)).toStrictEqual([VERSION_ID]);
    expect(Object.keys(afterTwo.versions)).toStrictEqual([VERSION_ID, VERSION_2_ID]);
    expect(replayed.versions[VERSION_ID]).toStrictEqual(afterOne.versions[VERSION_ID]);
    expect(replayed.versions[VERSION_2_ID]).toStrictEqual(afterTwo.versions[VERSION_2_ID]);
  });

  it("ignores an entry's source, so the entries a merge writes replay like any others", () => {
    const log = new TestLog();
    log.do(null, [createService, createJourney(J1, 'Hospital discharge')]);
    log.do(J1, [...smallJourneyCommands.slice(0, 6)]);
    log.do(null, [releaseOf()]);
    log.do(J1, [...smallJourneyCommands.slice(6)]);
    log.do(null, [laterReleaseOf(2, VERSION_2_ID, DECISION_2_ID)]);

    const sourced = log.entries.map((entry, index) =>
      index >= 3
        ? { ...entry, source: { kind: 'decision', decisionId: DECISION_2_ID } as const }
        : entry,
    );
    for (const entry of sourced) {
      expect(LogEntrySchema.safeParse(entry).success).toBe(true);
    }
    expect(replayLog(sourced)).toStrictEqual(log.state);
  });

  it('throws an error naming the entry that does not apply', () => {
    const log = new TestLog();
    log.do(null, [createService]);
    const journey = log.do(null, [createJourney(J1, 'Hospital discharge')]);
    const broken: LogEntry = { ...journey, seq: 3 };
    expect(() => replayLog([...log.entries, broken])).toThrow(/^Log entry 3 doesn't apply/);
  });
});

describe('sources through the log (D38)', () => {
  const { dischargePolicy, frailtyGuidance, medicinesSop } = fixtureSources;
  const addSources: Command[] = [
    { type: 'addSource', elementId: IDS.elements.assessFrailty, source: frailtyGuidance },
    { type: 'addSource', elementId: IDS.elements.assessFrailty, source: dischargePolicy },
    { type: 'addSource', elementId: IDS.elements.admissionCheck, source: medicinesSop },
  ];

  function sourcedLog(): TestLog {
    const log = new TestLog();
    log.do(null, [createService, createJourney(J1, 'Hospital discharge')]);
    log.do(J1, [...smallJourneyCommands]);
    log.do(J1, addSources);
    return log;
  }

  const draftOf = (log: TestLog) => log.state.journeys[J1]?.draft;

  it('undoes removeElement, removeStage and removeLane with the sources as they were, and redoes them', () => {
    const log = sourcedLog();
    const sourced = draftOf(log);
    expect(sourced?.elements[IDS.elements.assessFrailty]?.sources).toStrictEqual([
      frailtyGuidance,
      dischargePolicy,
    ]);
    for (const removal of [
      { type: 'removeElement', elementId: IDS.elements.assessFrailty },
      { type: 'removeStage', stageId: IDS.stages.assess, cascade: true },
      { type: 'removeLane', laneId: IDS.lanes.ward, cascade: true },
    ] satisfies Command[]) {
      const done = log.do(J1, [removal]);
      expect(draftOf(log)?.elements[IDS.elements.assessFrailty]).toBeUndefined();
      expect(
        done.inverse.some(
          (cmd) =>
            cmd.type === 'addElement' &&
            JSON.stringify(cmd.element.sources) ===
              JSON.stringify([frailtyGuidance, dischargePolicy]),
        ),
      ).toBe(true);
      log.undo(J1);
      expect(draftOf(log)).toStrictEqual(sourced);
      log.redo(J1);
      expect(draftOf(log)?.elements[IDS.elements.assessFrailty]).toBeUndefined();
      log.undo(J1);
      expect(draftOf(log)).toStrictEqual(sourced);
    }
    expect(replayLog(log.entries)).toStrictEqual(log.state);
  });

  it('undoes and redoes addSource, updateSource and removeSource', () => {
    const log = sourcedLog();
    const sourced = draftOf(log);
    log.do(J1, [
      {
        type: 'updateSource',
        sourceId: dischargePolicy.id,
        patch: {
          url: null,
          freshness: { verifiedAt: '2026-11-01T09:30:00.000Z', verifiedBy: fixedActor },
        },
      },
      { type: 'removeSource', sourceId: frailtyGuidance.id },
      { type: 'removeSource', sourceId: medicinesSop.id },
    ]);
    const changed = draftOf(log);
    expect(
      changed?.elements[IDS.elements.assessFrailty]?.sources?.map(({ id }) => id),
    ).toStrictEqual([dischargePolicy.id]);
    expect(Object.hasOwn(changed?.elements[IDS.elements.admissionCheck] ?? {}, 'sources')).toBe(
      false,
    );
    log.undo(J1);
    expect(draftOf(log)).toStrictEqual(sourced);
    log.redo(J1);
    expect(draftOf(log)).toStrictEqual(changed);
    log.undo(J1);
    log.undo(J1); // the three addSource commands
    expect(draftOf(log)).toStrictEqual(smallJourneySnapshot);
    expect(replayLog(log.entries)).toStrictEqual(log.state);
    for (const entry of log.entries) {
      expect(LogEntrySchema.safeParse(entry).success).toBe(true);
    }
  });
});

describe('touchpoints, the cast and the M8 fields through the log', () => {
  const T = VISUAL_IDS.touchpoints;

  function visualLog(): TestLog {
    const log = new TestLog();
    log.do(null, [createService, createJourney(J1, 'Hospital discharge')]);
    log.do(J1, [...smallJourneyCommands]);
    log.do(J1, [...visualJourneyCommands]);
    return log;
  }

  const draftOf = (log: TestLog) => log.state.journeys[J1]?.draft;

  it('undoes and redoes the visual changes as one entry, back to the journey without them', () => {
    const log = visualLog();
    const visual = draftOf(log);
    expect(visual?.elements[IDS.elements.leaveWard]?.status).toBe('planned');
    log.undo(J1);
    expect(draftOf(log)).toStrictEqual(smallJourneySnapshot);
    log.redo(J1);
    expect(draftOf(log)).toStrictEqual(visual);
    expect(replayLog(log.entries)).toStrictEqual(log.state);
  });

  it('undoes removeElement and a cascade with the step and its fields, and the registry left alone', () => {
    const log = visualLog();
    const visual = draftOf(log);
    for (const removal of [
      { type: 'removeElement', elementId: IDS.elements.leaveWard },
      { type: 'removeStage', stageId: IDS.stages.goHome, cascade: true },
      { type: 'removeLane', laneId: IDS.lanes.patient, cascade: true },
    ] satisfies Command[]) {
      log.do(J1, [removal]);
      expect(draftOf(log)?.elements[IDS.elements.leaveWard]).toBeUndefined();
      expect(draftOf(log)?.touchpoints).toStrictEqual(visual?.touchpoints);
      log.undo(J1);
      expect(draftOf(log)).toStrictEqual(visual);
    }
    expect(replayLog(log.entries)).toStrictEqual(log.state);
  });

  it('undoes and redoes a touchpoint taken off its steps and removed, and a cast member removed', () => {
    const log = visualLog();
    const visual = draftOf(log);
    log.do(J1, [
      {
        type: 'updateElement',
        elementId: IDS.elements.bookTransport,
        patch: { touchpointIds: null },
      },
      { type: 'removeTouchpoint', touchpointId: T.record },
      { type: 'removeCastMember', memberId: VISUAL_IDS.cast.amara },
      { type: 'updateElement', elementId: IDS.elements.leaveWard, patch: { status: 'live' } },
    ]);
    const changed = draftOf(log);
    expect(Object.hasOwn(changed?.touchpoints ?? {}, T.record)).toBe(false);
    expect(Object.hasOwn(changed?.elements[IDS.elements.leaveWard] ?? {}, 'plannedFor')).toBe(
      false,
    );
    log.undo(J1);
    expect(draftOf(log)).toStrictEqual(visual);
    log.redo(J1);
    expect(draftOf(log)).toStrictEqual(changed);
    expect(replayLog(log.entries)).toStrictEqual(log.state);
    for (const entry of log.entries) {
      expect(LogEntrySchema.safeParse(entry).success).toBe(true);
    }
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

import { describe, expect, it } from 'vitest';

import { applyAll } from '../apply/index.js';
import {
  deepFreeze,
  entityAt,
  FIXED_AT,
  fixedFreshness,
  fixtureId,
  IDS,
  smallJourneySnapshot,
} from '../testing/index.js';
import type { Actor, Branch, Command, Version, WorkspaceState } from '../types.js';
import { emptyWorkspace } from '../workspace.js';
import { branchBase, branchSnapshot } from './state.js';

// Unit tests for a branch's state (BRANCH-CONTRACT 2.4).

const VERSION_ID = fixtureId(500);
const BRANCH_ID = fixtureId(510);
const assistant: Actor = { kind: 'assistant', client: 'claude-code' };

const version: Version = {
  id: VERSION_ID,
  journeyId: IDS.journey,
  number: 1,
  snapshot: smallJourneySnapshot,
  note: 'First official version',
  releasedAt: FIXED_AT,
};

/** A workspace that holds the version. Built by hand: only `versions` matters here. */
function workspaceWithVersion(): WorkspaceState {
  return { ...emptyWorkspace(), versions: { [VERSION_ID]: version } };
}

/** A deep copy of plain data, to compare with after a call. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function branchWith(commands: Command[], overrides: Partial<Branch> = {}): Branch {
  return {
    id: BRANCH_ID,
    journeyId: IDS.journey,
    baseVersionId: VERSION_ID,
    author: assistant,
    authorRole: 'Ward nurse',
    showName: false,
    account: { text: 'We collect belongings first.', stageId: IDS.stages.goHome },
    commands,
    status: 'draft',
    createdAt: FIXED_AT,
    ...overrides,
  };
}

const addBelongings: Command = {
  type: 'addElement',
  element: {
    id: fixtureId(300),
    stageId: IDS.stages.goHome,
    laneId: IDS.lanes.patient,
    slot: 1,
    type: 'action',
    title: 'Collect belongings',
    freshness: fixedFreshness,
  },
};

const renameLeave: Command = {
  type: 'updateElement',
  elementId: IDS.elements.leaveWard,
  patch: { title: 'Leave the ward with a carer' },
};

describe('branchBase', () => {
  it("is the snapshot of the branch's base version", () => {
    expect(branchBase(workspaceWithVersion(), branchWith([]))).toBe(smallJourneySnapshot);
  });

  it("is undefined when the workspace doesn't hold the base version", () => {
    expect(branchBase(emptyWorkspace(), branchWith([]))).toBeUndefined();
    expect(
      branchBase(workspaceWithVersion(), branchWith([], { baseVersionId: fixtureId(999) })),
    ).toBeUndefined();
  });
});

describe('branchSnapshot', () => {
  it('gives the base as the state of a branch with no commands', () => {
    const result = branchSnapshot(workspaceWithVersion(), branchWith([]));
    expect(result).toStrictEqual({
      ok: true,
      base: smallJourneySnapshot,
      snapshot: smallJourneySnapshot,
    });
    if (result.ok) {
      expect(result.snapshot).toBe(result.base);
    }
  });

  it("gives applyAll's result for a branch with commands, beside the unchanged base", () => {
    const commands = [addBelongings, renameLeave];
    const expected = applyAll(smallJourneySnapshot, commands, assistant);
    if (!expected.ok) {
      throw new Error(`The fixture commands failed: ${expected.error.message}`);
    }

    const result = branchSnapshot(workspaceWithVersion(), branchWith(commands));
    expect(result).toStrictEqual({
      ok: true,
      base: smallJourneySnapshot,
      snapshot: expected.snapshot,
    });
    if (!result.ok) {
      throw new Error('The branch should have applied.');
    }
    expect(entityAt(result.snapshot.elements, fixtureId(300)).title).toBe('Collect belongings');
    expect(entityAt(result.snapshot.elements, IDS.elements.leaveWard).title).toBe(
      'Leave the ward with a carer',
    );
    expect(entityAt(result.base.elements, IDS.elements.leaveWard).title).toBe('Leave the ward');
    expect(result.base.elements[fixtureId(300)]).toBeUndefined();
  });

  it('fails with NO_VERSION, in plain words, when the base version is missing', () => {
    const missing = fixtureId(999);
    const result = branchSnapshot(
      workspaceWithVersion(),
      branchWith([], { baseVersionId: missing }),
    );
    expect(result).toStrictEqual({
      ok: false,
      error: {
        code: 'NO_VERSION',
        message:
          `The branch starts from the version ${missing}, which isn't in the workspace, ` +
          `so its state can't be worked out. Record the branch against a version that exists.`,
      },
    });
  });

  it('fails with NO_VERSION when the workspace has no versions at all', () => {
    const result = branchSnapshot(emptyWorkspace(), branchWith([addBelongings]));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('NO_VERSION');
      expect(result.index).toBeUndefined();
    }
  });

  it("passes on the model's error and the index of the command that fails", () => {
    const duplicate: Command = { ...addBelongings }; // the same id again
    const commands = [addBelongings, duplicate, renameLeave];
    const direct = applyAll(smallJourneySnapshot, commands, assistant);
    if (direct.ok) {
      throw new Error('The duplicate should have failed.');
    }

    const result = branchSnapshot(workspaceWithVersion(), branchWith(commands));
    expect(result).toStrictEqual({ ok: false, error: direct.error, index: 1 });
    expect(direct.error.code).toBe('DUPLICATE_ID');
  });

  it('reports index 0 when the first command fails', () => {
    const result = branchSnapshot(
      workspaceWithVersion(),
      branchWith([{ type: 'removeElement', elementId: fixtureId(998) }, addBelongings]),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('NOT_FOUND');
      expect(result.index).toBe(0);
    }
  });

  it('changes nothing it is given', () => {
    const state = deepFreeze(workspaceWithVersion());
    const ok = deepFreeze(branchWith([addBelongings, renameLeave]));
    const failing = deepFreeze(branchWith([addBelongings, { ...addBelongings }]));
    const noVersion = deepFreeze(branchWith([], { baseVersionId: fixtureId(999) }));
    const before = clone({ state, ok, failing, noVersion });

    expect(branchSnapshot(state, ok).ok).toBe(true);
    expect(branchSnapshot(state, failing).ok).toBe(false);
    expect(branchSnapshot(state, noVersion).ok).toBe(false);
    expect(branchBase(state, ok)).toBe(smallJourneySnapshot);

    expect({ state, ok, failing, noVersion }).toStrictEqual(before);
  });
});

import { applyAll, LOCAL_USER, officialVersion } from '@journeymapper/model';
import type { Branch, Command, Version } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { branchByRole, branchKitId, ownBranch } from '../branches/test-kit.js';
import { renameStageCommand } from '../editing/commands.js';
import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import { createFakeStore } from './test-kit.js';

// The shell's fake store, for the branch actions (BRANCH-CONTRACT 3.2 and 6.1): it changes the
// branch list as the server does, before it resolves, and refuses what the server refuses, in
// the server's words and codes.

const workspace = seedWorkspace(SEED_NOW);
const seeded = seedBranches(SEED_NOW);
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const gp = branchByRole(seeded, 'GP');
const pending = branchByRole(seeded, 'Carer support worker');

function requireVersion(): Version {
  const found = officialVersion(workspace, FRAILTY);
  if (found === undefined) throw new Error('Expected version 1 of the frailty journey.');
  return found;
}
const version = requireVersion();
const firstStage = version.snapshot.journey.stageIds[0] ?? '';
const rename: Command = renameStageCommand(firstStage, 'First contact');

/** A record without one key. */
function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));
}

/** A store holding these branches, with a fixed clock and fixed new ids. */
function storeWith(branches: Branch[]) {
  let next = 40;
  return createFakeStore(
    workspace,
    { branches: { status: 'ready', rev: 3, list: branches } },
    {
      now: () => '2026-10-18T09:00:00.000Z',
      newId: () => {
        next += 1;
        return branchKitId(next);
      },
    },
  );
}

describe('the fake store: changing your branch', () => {
  it('appends commands that apply to the branch’s state, and a pending account becomes a draft', async () => {
    const store = storeWith([pending, ...seeded.filter((branch) => branch !== pending)]);

    const result = await store.appendBranchCommands(pending.id, [rename]);

    const changed = { ...pending, commands: [rename], status: 'draft' as const };
    expect(result).toStrictEqual({ ok: true, value: { branch: changed } });
    expect(store.get().branches.list[0]).toStrictEqual(changed);
    expect(store.get().branches.rev).toBe(4);
    expect(store.calls.appendBranchCommands).toStrictEqual([
      { id: pending.id, commands: [rename] },
    ]);
    // The draft itself never changes.
    expect(store.get().state).toBe(workspace);
  });

  it('refuses commands that don’t apply, with the model’s message and the index', async () => {
    const store = storeWith([pending]);
    const bad = renameStageCommand(branchKitId(99), 'Nowhere');

    const result = await store.appendBranchCommands(pending.id, [rename, bad]);

    const expected = applyAll(version.snapshot, [rename, bad], LOCAL_USER);
    expect(expected.ok).toBe(false);
    expect(result).toStrictEqual({
      ok: false,
      error: {
        status: 422,
        code: expected.ok ? '' : expected.error.code,
        message: expected.ok ? '' : expected.error.message,
        index: 1,
      },
    });
    expect(store.get().branches.list).toStrictEqual([pending]);
    expect(store.get().branches.rev).toBe(3);
  });

  it('undoes the last command, and says when there is none', async () => {
    const draft = ownBranch(workspace, FRAILTY, [rename, renameStageCommand(firstStage, 'Again')]);
    const store = storeWith([draft]);

    await store.undoBranch(draft.id);
    expect(store.get().branches.list[0]?.commands).toStrictEqual([rename]);
    await store.undoBranch(draft.id);
    expect(store.get().branches.list[0]?.commands).toStrictEqual([]);

    expect(await store.undoBranch(draft.id)).toStrictEqual({
      ok: false,
      error: {
        status: 422,
        code: 'NOT_FOUND',
        message: 'There is nothing to undo in this branch.',
      },
    });
    expect(store.calls.undoBranch).toStrictEqual([draft.id, draft.id, draft.id]);
  });

  it('saves a draft privately, and shares a draft or a private branch', async () => {
    const draft = ownBranch(workspace, FRAILTY, [rename]);
    const store = storeWith([draft]);

    expect(await store.saveBranch(draft.id)).toStrictEqual({
      ok: true,
      value: { branch: { ...draft, status: 'private' } },
    });
    expect(await store.shareBranch(draft.id)).toStrictEqual({
      ok: true,
      value: { branch: { ...draft, status: 'shared' } },
    });
    expect(store.get().branches.list).toStrictEqual([{ ...draft, status: 'shared' }]);
    expect(store.get().branches.rev).toBe(5);
  });

  it('discards an open branch: it leaves the list', async () => {
    const draft = ownBranch(workspace, FRAILTY, [rename]);
    const store = storeWith([draft, pending]);

    expect(await store.discardBranch(draft.id)).toStrictEqual({ ok: true, value: {} });
    expect(store.get().branches.list).toStrictEqual([pending]);
    expect(store.calls.discardBranch).toStrictEqual([draft.id]);
  });
});

describe('the fake store: refusing as the server does', () => {
  const conflict = (message: string) => ({
    ok: false,
    error: { status: 409, code: 'WRONG_STATUS', message },
  });

  it('refuses every change to someone else’s branch', async () => {
    const store = storeWith(seeded);
    const refusal = conflict('Only the author can change a branch.');

    expect(await store.appendBranchCommands(gp.id, [rename])).toStrictEqual(refusal);
    expect(await store.undoBranch(gp.id)).toStrictEqual(refusal);
    expect(await store.saveBranch(gp.id)).toStrictEqual(refusal);
    expect(await store.shareBranch(gp.id)).toStrictEqual(refusal);
    expect(await store.discardBranch(gp.id)).toStrictEqual(refusal);
    expect(store.get().branches.list).toStrictEqual(seeded);
    expect(store.get().branches.rev).toBe(3);
  });

  it('refuses a branch it doesn’t have', async () => {
    const store = storeWith(seeded);
    const id = branchKitId(98);
    expect(await store.shareBranch(id)).toStrictEqual({
      ok: false,
      error: {
        status: 422,
        code: 'NOT_FOUND',
        message: `There is no branch with the id ${id}. Check the id and try again.`,
      },
    });
  });

  it('refuses changes to your branch once it is shared', async () => {
    const shared = ownBranch(workspace, FRAILTY, [rename], { status: 'shared' });
    const store = storeWith([shared]);

    expect(await store.appendBranchCommands(shared.id, [rename])).toStrictEqual(
      conflict("A shared branch can't change."),
    );
    expect(await store.undoBranch(shared.id)).toStrictEqual(
      conflict("A shared branch can't change."),
    );
    expect(await store.saveBranch(shared.id)).toStrictEqual(
      conflict("A shared branch can't change."),
    );
    expect(await store.shareBranch(shared.id)).toStrictEqual(
      conflict('This branch is already shared.'),
    );
    expect(await store.discardBranch(shared.id)).toStrictEqual(
      conflict("A shared branch can't be discarded."),
    );
  });

  it('refuses the wrong status for saving and sharing, in the server’s words', async () => {
    const privateOne = ownBranch(workspace, FRAILTY, [rename], { status: 'private' });
    const store = storeWith([pending, privateOne]);

    expect(await store.saveBranch(privateOne.id)).toStrictEqual(
      conflict('This branch is already saved privately.'),
    );
    expect(await store.saveBranch(pending.id)).toStrictEqual(
      conflict(
        'This branch is still an account waiting for Claude to structure it, so there is nothing to save yet.',
      ),
    );
    expect(await store.shareBranch(pending.id)).toStrictEqual(
      conflict(
        'This branch is still an account waiting for Claude to structure it, so there is nothing to share yet.',
      ),
    );
  });
});

describe('the fake store: accounts and versions', () => {
  it('saves an account as your pending branch on the official version, newest first', async () => {
    const store = storeWith(seeded);
    const stageId = firstStage;

    const result = await store.saveAccount({
      journeyId: FRAILTY,
      authorRole: ' Ward clerk ',
      text: 'What really happens.',
      stageId,
    });

    const branch: Branch = {
      id: branchKitId(41),
      journeyId: FRAILTY,
      baseVersionId: version.id,
      author: LOCAL_USER,
      authorRole: 'Ward clerk',
      showName: false,
      account: { text: 'What really happens.', stageId },
      commands: [],
      status: 'pending',
      createdAt: '2026-10-18T09:00:00.000Z',
    };
    expect(result).toStrictEqual({ ok: true, value: { branch } });
    expect(store.get().branches.list[0]).toStrictEqual(branch);
    expect(store.get().branches.list).toHaveLength(seeded.length + 1);
  });

  it('refuses an account for a journey with no version, or with a stage it doesn’t have', async () => {
    const versions = without(workspace.versions, version.id);
    const store = createFakeStore({ ...workspace, versions });
    const name = workspace.journeys[FRAILTY]?.draft.journey.name ?? '';

    expect(
      await store.saveAccount({ journeyId: FRAILTY, authorRole: 'Nurse', text: 'Account' }),
    ).toStrictEqual({
      ok: false,
      error: {
        status: 409,
        code: 'NO_VERSION',
        message: `"${name}" has no official version yet. Release version 1 first.`,
      },
    });

    const other = storeWith([]);
    const result = await other.saveAccount({
      journeyId: FRAILTY,
      authorRole: 'Nurse',
      text: 'Account',
      stageId: branchKitId(97),
    });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });

  it('releases version 1 of a journey once, as a workspace write', async () => {
    const versions = without(workspace.versions, version.id);
    const store = createFakeStore(
      { ...workspace, versions },
      {},
      { now: () => SEED_NOW, newId: () => branchKitId(60) },
    );

    const result = await store.releaseVersion(FRAILTY);

    expect(result.ok).toBe(true);
    expect(store.calls.releaseVersion).toStrictEqual([{ journeyId: FRAILTY }]);
    const released = store.get().state?.versions[branchKitId(60)];
    expect(released?.number).toBe(1);
    expect(released?.note).toBe('Version 1');
    expect(released?.snapshot).toStrictEqual(workspace.journeys[FRAILTY]?.draft);

    const again = await store.releaseVersion(FRAILTY, 'Again');
    expect(again.ok).toBe(false);
    expect(store.calls.releaseVersion).toStrictEqual([
      { journeyId: FRAILTY },
      { journeyId: FRAILTY, note: 'Again' },
    ]);
    // Another journey's version is its own.
    expect(officialVersion(store.get().state ?? workspace, MEDICINES)).toBeDefined();
  });
});

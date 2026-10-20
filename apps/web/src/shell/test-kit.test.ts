import {
  applyAll,
  computeImpact,
  journeyVersions,
  LOCAL_USER,
  officialVersion,
} from '@journeymapper/model';
import type { Branch, Command, Proposal, Version, WorkspaceState } from '@journeymapper/model';
import { buildFrailtySeed, createSeedContext, seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { branchByRole, branchKitId, ownBranch } from '../branches/test-kit.js';
import { renameStageCommand } from '../editing/commands.js';
import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import { createFakeStore } from './test-kit.js';

// The shell's fake store, for the branch actions (BRANCH-CONTRACT 3.2 and 6.1) and the decision
// flow's (DECISION-CONTRACT 3.2, 3.3, 6.1): it changes the branch list and the flow as the server
// does, before it resolves, and refuses what the server refuses, with the server's codes.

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

// --- The decision flow ---------------------------------------------------------------------------

describe('the fake store: the decision flow', () => {
  const NOW = '2026-10-20T12:00:00.000Z';
  const plan = buildFrailtySeed(createSeedContext(SEED_NOW));
  const open = plan.flow.openProposal;
  const claude: Proposal = {
    id: open.id,
    journeyId: FRAILTY,
    baseVersionId: version.id,
    title: open.title,
    source: { kind: 'assistant' },
    commands: open.commands,
    rationale: open.rationale,
    evidenceIds: open.evidenceIds,
    impact: computeImpact({
      draft: version.snapshot,
      base: version.snapshot,
      commands: open.commands,
      evidence: {},
      now: NOW,
    }).summary,
    status: 'open',
    createdAt: NOW,
  };
  const nurse = branchByRole(seeded, 'Community nurse');
  const fromBranches: Proposal = {
    ...claude,
    id: branchKitId(70),
    source: { kind: 'branches', branchIds: [nurse.id] },
    commands: [],
  };

  /** A store holding these proposals, with a fixed clock and fixed new ids. */
  function flowStore(proposals: Proposal[], state: WorkspaceState = workspace) {
    let next = 80;
    return createFakeStore(
      state,
      {
        branches: { status: 'ready', rev: 3, list: seeded },
        flow: {
          status: 'ready',
          rev: 7,
          proposals,
          decisions: [],
          investigations: [],
          narratives: [],
          gapLabels: [],
        },
      },
      {
        now: () => NOW,
        newId: () => {
          next += 1;
          return branchKitId(next);
        },
      },
    );
  }

  it('starts empty and ready, and records each action', async () => {
    const store = createFakeStore(workspace);
    expect(store.get().flow).toStrictEqual({
      status: 'ready',
      rev: 0,
      proposals: [],
      decisions: [],
      investigations: [],
      narratives: [],
      gapLabels: [],
    });
    await store.refreshFlow();
    expect(store.calls.refreshFlow).toBe(1);
  });

  it('merges as the server does: the draft gets the lines, version 2 its decision, the flow moves on', async () => {
    const store = flowStore([claude]);

    const result = await store.decideProposal(claude.id, {
      outcome: 'merge',
      rationale: ' Agreed. ',
      loop: 'double',
    });

    if (!result.ok) throw new Error(result.error.message);
    const { decision, version: released, proposal, writes } = result.value;
    expect(decision).toStrictEqual({
      id: branchKitId(81),
      proposalId: claude.id,
      outcome: 'merge',
      rationale: 'Agreed.',
      decidedBy: [LOCAL_USER.userId],
      loop: 'double',
      decidedAt: NOW,
      versionId: branchKitId(82),
    });
    expect(proposal.status).toBe('decided');
    expect(writes).toHaveLength(2);
    const state = store.get().state ?? workspace;
    const after = applyAll(version.snapshot, claude.commands, LOCAL_USER);
    if (!after.ok) throw new Error(after.error.message);
    expect(state.journeys[FRAILTY]?.draft).toStrictEqual(after.snapshot);
    expect(released).toMatchObject({ number: 2, note: claude.title, decisionId: decision.id });
    expect(journeyVersions(state, FRAILTY).map((item) => item.number)).toStrictEqual([1, 2]);
    expect(store.get().flow.rev).toBe(8);
    expect(store.get().flow.decisions).toStrictEqual([decision]);
    expect(store.calls.decideProposal).toStrictEqual([
      { id: claude.id, input: { outcome: 'merge', rationale: ' Agreed. ', loop: 'double' } },
    ]);

    // Decided, it can't be decided again.
    const again = await store.decideProposal(claude.id, {
      outcome: 'decline',
      rationale: 'No.',
      loop: 'single',
    });
    expect(!again.ok && again.error).toMatchObject({ status: 409, code: 'NOT_OPEN' });
  });

  it('refuses a merge with nothing to release, in the review’s words', async () => {
    const store = flowStore([{ ...claude, commands: [] }]);

    const result = await store.decideProposal(claude.id, {
      outcome: 'merge',
      rationale: 'Agreed.',
      loop: 'single',
    });

    expect(!result.ok && result.error).toMatchObject({
      status: 409,
      code: 'NOTHING_TO_RELEASE',
      message: 'Nothing to release: with this proposal the draft is the same as version 1.',
    });
    expect(store.get().flow.rev).toBe(7);
  });

  it('declines, closing the proposal and its branches', async () => {
    const store = flowStore([fromBranches]);

    const result = await store.decideProposal(fromBranches.id, {
      outcome: 'decline',
      rationale: 'Not now.',
      loop: 'single',
    });

    expect(result.ok && result.value.decision.outcome).toBe('decline');
    expect(store.get().flow.proposals[0]?.status).toBe('decided');
    expect(store.get().branches.list.find((item) => item.id === nurse.id)?.status).toBe('declined');
    expect(store.get().state).toBe(workspace);
  });

  it('investigates, keeping the proposal open, and opens investigations on a gap', async () => {
    const store = flowStore([claude]);

    const decided = await store.decideProposal(claude.id, {
      outcome: 'investigate',
      rationale: 'Ask first.',
      loop: 'single',
      investigation: { hypothesis: 'It is fine.', ownerRole: 'Duty nurse' },
    });

    expect(decided.ok && decided.value.investigation).toMatchObject({
      journeyId: FRAILTY,
      hypothesis: 'It is fine.',
      ownerRole: 'Duty nurse',
      status: 'open',
      openedAt: NOW,
    });
    expect(store.get().flow.proposals[0]?.status).toBe('open');

    const gap = plan.flow.investigation;
    const opened = await store.openInvestigation({
      journeyId: FRAILTY,
      gapId: gap.gapId,
      hypothesis: 'Later.',
      ownerRole: 'Pharmacist',
    });
    // With only a gap, the investigation is on the gap's element.
    expect(opened.ok && opened.value.investigation).toMatchObject({
      gapId: gap.gapId,
      elementId: gap.elementId,
    });
    const nowhere = await store.openInvestigation({
      journeyId: FRAILTY,
      gapId: branchKitId(99),
      hypothesis: 'Later.',
      ownerRole: 'Pharmacist',
    });
    expect(!nowhere.ok && nowhere.error.code).toBe('NOT_FOUND');
    expect(store.calls.openInvestigation).toHaveLength(2);
  });

  it('moves investigations on, never from closed or to the same status', async () => {
    const store = flowStore([]);
    const opened = await store.openInvestigation({
      journeyId: FRAILTY,
      elementId: Object.keys(version.snapshot.elements)[0] ?? '',
      hypothesis: 'Later.',
      ownerRole: 'Pharmacist',
    });
    if (!opened.ok) throw new Error(opened.error.message);
    const { id } = opened.value.investigation;

    expect((await store.setInvestigationStatus(id, 'reporting')).ok).toBe(true);
    const same = await store.setInvestigationStatus(id, 'reporting');
    expect(!same.ok && same.error).toMatchObject({
      code: 'WRONG_STATUS',
      message: 'This investigation is already reporting.',
    });
    expect((await store.setInvestigationStatus(id, 'closed')).ok).toBe(true);
    const closed = await store.setInvestigationStatus(id, 'open');
    expect(!closed.ok && closed.error.message).toBe('This investigation is closed.');
    expect(store.calls.setInvestigationStatus).toHaveLength(4);
  });

  it('files a person’s release only when the draft differs, and edits an open proposal', async () => {
    const store = flowStore([claude]);
    const nothing = await store.fileReleaseProposal({
      journeyId: FRAILTY,
      title: 'Release',
      rationale: 'Ready.',
    });
    expect(!nothing.ok && nothing.error.code).toBe('NOTHING_TO_RELEASE');

    await store.send(FRAILTY, [rename]);
    const filed = await store.fileReleaseProposal({
      journeyId: FRAILTY,
      title: ' Release ',
      rationale: 'Ready.',
    });
    expect(filed.ok && filed.value.proposal).toMatchObject({
      title: 'Release',
      source: { kind: 'person', userId: LOCAL_USER.userId },
      commands: [],
      baseVersionId: version.id,
      status: 'open',
      createdAt: NOW,
    });
    expect(store.get().flow.proposals).toHaveLength(2);

    const edited = await store.editProposal(claude.id, { title: 'Sign off', removeLines: [0] });
    expect(edited.ok && edited.value.removed).toStrictEqual([0]);
    expect(store.get().flow.proposals.find((item) => item.id === claude.id)).toMatchObject({
      title: 'Sign off',
      commands: [],
    });
    const bad = await store.editProposal(claude.id, { removeLines: [3] });
    expect(bad.ok).toBe(false);
  });

  it('removes a board summary once, and says when there is none', async () => {
    const store = createFakeStore(workspace, {
      flow: {
        status: 'ready',
        rev: 1,
        proposals: [],
        decisions: [],
        investigations: [],
        narratives: [
          {
            journeyId: FRAILTY,
            text: 'A summary.',
            author: { kind: 'assistant', client: 'claude-code' },
            writtenAt: SEED_NOW,
          },
        ],
        gapLabels: [],
      },
    });

    expect((await store.clearNarrative(FRAILTY)).ok).toBe(true);
    expect(store.get().flow.narratives).toStrictEqual([]);
    const again = await store.clearNarrative(FRAILTY);
    expect(!again.ok && again.error.code).toBe('NOT_FOUND');
    expect(store.calls.clearNarrative).toStrictEqual([FRAILTY, FRAILTY]);
  });
});

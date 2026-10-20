import {
  applyAll,
  branchOverlay,
  computeGaps,
  describeGaps,
  LOCAL_USER,
  officialVersion,
} from '@journeymapper/model';
import type { Branch, GapInput, Version } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { addElementCommand, addStageCommand } from '../editing/commands.js';
import { SEED_NOW, seedBranches, seedWorkspace } from '../test/seed-state.js';
import {
  allGaps,
  branchDisplay,
  branchMarks,
  canAdjust,
  gapsOf,
  groupByStage,
  isOwnBranch,
  officialMarks,
  overlayMarks,
  sharedCount,
  withDraft,
} from './modes.js';
import { branchByRole, branchKitId, ownBranch } from './test-kit.js';
import { JOURNEY_GONE_TEXT } from './words.js';

// What the grid draws for a branch, and the gaps the shared ones make (BRANCH-CONTRACT 2.4 to
// 2.6, 6.3 to 6.6), on the frailty demo and its seed branches: three shared branches by other
// people and one pending account by the local user.

const workspace = seedWorkspace(SEED_NOW);
const branches = seedBranches(SEED_NOW);
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');

function requireVersion(): Version {
  const found = officialVersion(workspace, FRAILTY);
  if (found === undefined) throw new Error('Expected version 1 of the frailty journey.');
  return found;
}
const version = requireVersion();
const nurse = branchByRole(branches, 'Community nurse');
const careWorker = branchByRole(branches, 'Home care worker');
const gp = branchByRole(branches, 'GP');
const pending = branches.find((branch) => branch.status === 'pending');
if (pending === undefined) throw new Error('Expected the seed’s pending account.');

/** A record without one key. */
function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([id]) => id !== key));
}

/** The branch's state: its version with its commands applied. */
function afterOf(branch: Branch) {
  const result = applyAll(version.snapshot, branch.commands, branch.author);
  if (!result.ok) throw new Error(result.error.message);
  return result.snapshot;
}

describe('whose branch, and what can be done with it', () => {
  it('knows the local user’s own branches', () => {
    expect(isOwnBranch(pending)).toBe(true);
    expect([nurse, careWorker, gp].map(isOwnBranch)).toStrictEqual([false, false, false]);
    expect(isOwnBranch({ ...gp, author: { kind: 'assistant', client: 'claude-code' } })).toBe(
      false,
    );
  });

  it('lets the author adjust a draft or private branch, and nothing else', () => {
    const own = ownBranch(workspace, FRAILTY, []);
    expect(canAdjust(own)).toBe(true);
    expect(canAdjust({ ...own, status: 'private' })).toBe(true);
    for (const status of ['pending', 'shared', 'proposed', 'merged', 'declined'] as const) {
      expect(canAdjust({ ...own, status })).toBe(false);
    }
    expect(canAdjust({ ...gp, status: 'draft' })).toBe(false);
  });

  it('counts the shared branches, whoever wrote them', () => {
    expect(sharedCount(branches)).toBe(3);
    expect(
      sharedCount([...branches, ownBranch(workspace, FRAILTY, [], { status: 'shared' })]),
    ).toBe(4);
    expect(sharedCount([pending])).toBe(0);
  });
});

describe('branchDisplay', () => {
  it('draws the overlay, the version and the branch as the journey’s draft', () => {
    const built = branchDisplay(workspace, gp);
    if (!built.ok) throw new Error(built.message);
    const { display } = built;
    const after = afterOf(gp);
    const overlay = branchOverlay(version.snapshot, after);

    expect(display.version).toBe(version);
    expect(display.base).toStrictEqual(version.snapshot);
    expect(display.after).toStrictEqual(after);
    expect(display.overlay).toStrictEqual(overlay);
    expect(display.overlayState.journeys[FRAILTY]?.draft).toStrictEqual(overlay.display);
    expect(display.officialState.journeys[FRAILTY]?.draft).toStrictEqual(version.snapshot);
    expect(display.branchState.journeys[FRAILTY]?.draft).toStrictEqual(after);
    // Everything else is the workspace's own.
    for (const state of [display.overlayState, display.officialState, display.branchState]) {
      expect(state.journeys[MEDICINES]).toBe(workspace.journeys[MEDICINES]);
      expect(state.journeys[FRAILTY]?.records).toBe(workspace.journeys[FRAILTY]?.records);
      expect(state.services).toBe(workspace.services);
      expect(state.versions).toBe(workspace.versions);
    }
  });

  it('draws a pending account as its version, with nothing marked', () => {
    const built = branchDisplay(workspace, pending);
    if (!built.ok) throw new Error(built.message);
    expect(built.display.after).toStrictEqual(version.snapshot);
    expect(built.display.overlay.marks.added.size).toBe(0);
    expect(built.display.overlay.marks.removed.size).toBe(0);
    expect(built.display.overlay.marks.changed.size).toBe(0);
  });

  it('says why when the version or the journey is missing', () => {
    const noVersion = branchDisplay(workspace, { ...gp, baseVersionId: branchKitId(9) });
    expect(noVersion.ok).toBe(false);
    expect(!noVersion.ok && noVersion.message).toMatch(/isn't in the workspace/);

    const journeys = without(workspace.journeys, FRAILTY);
    const noJourney = branchDisplay({ ...workspace, journeys }, gp);
    expect(noJourney).toStrictEqual({ ok: false, message: JOURNEY_GONE_TEXT });
  });

  it('gives withDraft no workspace for a journey that is gone', () => {
    expect(withDraft(workspace, branchKitId(9), version.snapshot)).toBeNull();
  });
});

describe('the marks', () => {
  const overlay = branchOverlay(version.snapshot, afterOf(nurse));

  it('marks everything on the overlay, with its ghosts', () => {
    const marks = overlayMarks(overlay);
    expect(marks.added).toBe(overlay.marks.added);
    expect(marks.changed).toBe(overlay.marks.changed);
    expect(marks.removed).toBe(overlay.marks.removed);
    expect(marks.moved).toBe(overlay.marks.moved);
    expect(marks.ghosts).toBe(overlay.marks.ghosts);
    expect(marks.hovered.size).toBe(0);
    // The nurse moves one step and removes another, so there is something to show.
    expect(overlay.marks.ghosts.size).toBeGreaterThan(0);
    expect(overlay.marks.removed.size).toBeGreaterThan(0);
  });

  it('marks what the branch removes and changes on the version', () => {
    const marks = officialMarks(overlay);
    expect(marks.removed).toBe(overlay.marks.removed);
    expect(marks.changed).toBe(overlay.marks.changed);
    expect(marks.added.size).toBe(0);
    expect(marks.moved).toBeUndefined();
    expect(marks.ghosts).toBeUndefined();
  });

  it('marks what the branch adds, changes and moves on the branch, with no ghosts', () => {
    const marks = branchMarks(overlay);
    expect(marks.added).toBe(overlay.marks.added);
    expect(marks.changed).toBe(overlay.marks.changed);
    expect(marks.moved).toBe(overlay.marks.moved);
    expect(marks.removed).toBeUndefined();
    expect(marks.ghosts).toBeUndefined();
  });
});

describe('gaps', () => {
  /** The model's own answer, from the three shared branches. */
  function expected() {
    const shared: GapInput[] = [gp, nurse, careWorker].map((branch) => ({
      branch,
      base: version.snapshot,
      after: afterOf(branch),
    }));
    return describeGaps(version, computeGaps(version, shared), branches, shared);
  }

  it('finds the seven gaps the three shared branches make, as the model describes them', () => {
    const found = gapsOf(workspace, branches, FRAILTY);
    expect(found?.version).toBe(version);
    expect(found?.views).toHaveLength(7);
    expect(found?.views).toStrictEqual(expected());
    expect(found?.views.map((view) => view.gap.kind)).toStrictEqual([
      'extra',
      'missing',
      'moved',
      'differs',
      'differs',
      'differs',
      'differs',
    ]);
  });

  it('reaches the threshold only where all three branches agree', () => {
    const views = gapsOf(workspace, branches, FRAILTY)?.views ?? [];
    const extra = views[0];
    expect(extra?.reachedThreshold).toBe(true);
    expect(extra?.roles).toStrictEqual(['GP', 'Community nurse', 'Home care worker']);
    expect(views.slice(1).every((view) => !view.reachedThreshold)).toBe(true);
  });

  it('counts only shared branches on the official version', () => {
    const notShared = branches.map((branch) =>
      branch.id === gp.id ? { ...branch, status: 'private' as const } : branch,
    );
    const views = gapsOf(workspace, notShared, FRAILTY)?.views ?? [];
    expect(views.every((view) => !view.gap.branchIds.includes(gp.id))).toBe(true);
    expect(views[0]?.reachedThreshold).toBe(false);

    const elsewhere = branches.map((branch) =>
      branch.id === gp.id ? { ...branch, baseVersionId: branchKitId(9) } : branch,
    );
    expect(
      (gapsOf(workspace, elsewhere, FRAILTY)?.views ?? []).some((view) =>
        view.gap.branchIds.includes(gp.id),
      ),
    ).toBe(false);
  });

  it('has none for a journey with no version, and none with no shared branches', () => {
    const versions = without(workspace.versions, version.id);
    expect(gapsOf({ ...workspace, versions }, branches, FRAILTY)).toBeNull();
    expect(gapsOf(workspace, [pending], FRAILTY)?.views).toStrictEqual([]);
    expect(gapsOf(workspace, branches, MEDICINES)?.views).toStrictEqual([]);
  });

  it('lists only the journeys that have gaps, with their names', () => {
    const all = allGaps(workspace, branches);
    expect(all.map((entry) => entry.journeyId)).toStrictEqual([FRAILTY]);
    expect(all[0]?.journeyName).toBe(workspace.journeys[FRAILTY]?.draft.journey.name);
    expect(all[0]?.views).toStrictEqual(expected());
    expect(allGaps(workspace, [pending])).toStrictEqual([]);
  });

  it('groups gaps by stage, in the version’s stage order', () => {
    const views = expected();
    const groups = groupByStage(version, views);
    const stageNames = groups.map((group) => group.stageName);
    const order = version.snapshot.journey.stageIds.map(
      (stageId) => version.snapshot.stages[stageId]?.name,
    );
    expect(stageNames).toStrictEqual(order.filter((name) => stageNames.includes(name ?? '')));
    expect(stageNames).toStrictEqual(['Access care', 'Cared for', 'Return home']);
    // Every gap once, each group keeping the gaps' own order.
    expect(groups.flatMap((group) => group.views).length).toBe(views.length);
    for (const group of groups) {
      const inOrder = views.filter((view) => view.gap.stageId === group.stageId);
      expect(group.views).toStrictEqual(inOrder);
    }
  });

  it('puts stages that only branches add after the version’s own', () => {
    const NEW_STAGE = branchKitId(20);
    const NEW_ELEMENT = branchKitId(21);
    const laneId = version.snapshot.journey.laneIds[0] ?? '';
    const commands = [
      addStageCommand({ id: NEW_STAGE, name: 'Follow up', index: 0 }),
      addElementCommand({
        id: NEW_ELEMENT,
        stageId: NEW_STAGE,
        laneId,
        slot: 0,
        title: 'Ring the family',
        now: SEED_NOW,
        actor: LOCAL_USER,
      }),
    ];
    const extra = ownBranch(workspace, FRAILTY, commands, {
      id: branchKitId(22),
      author: { kind: 'person', userId: branchKitId(23) },
      status: 'shared',
      createdAt: '2026-10-17T14:00:00.000Z',
    });
    const views = gapsOf(workspace, [...branches, extra], FRAILTY)?.views ?? [];
    const groups = groupByStage(version, views);
    expect(groups.at(-1)?.stageId).toBe(NEW_STAGE);
    expect(groups.at(-1)?.stageName).toBe('Follow up');
  });
});

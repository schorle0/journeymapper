import {
  branchOverlay,
  branchSnapshot,
  describeCommands,
  derivedId,
  officialVersion,
} from '@journeymapper/model';
import type { Branch, Command, Id } from '@journeymapper/model';
import { seedId } from '@journeymapper/seed';
import { describe, expect, it } from 'vitest';

import { seedBranches, seedWorkspace } from '../test/seed-state.js';
import {
  accountProblems,
  branchPreview,
  canPreview,
  isOwnBranch,
  ownBranches,
  previewStageId,
} from './branches.js';
import { resolveMyStep } from './resolve.js';
import { caredForCommands, elementTitled, stageNamed, testBranch } from './test-kit.js';
import { agentText, AUTHORITY_WORDS, STATUS_WORDS, textTooLongText } from './words.js';

// My step's pure parts: whose branches are listed, what a preview draws and where it opens, the
// account's checks, the words, and how a URL resolves against the workspace.

const workspace = seedWorkspace();
const FRAILTY = seedId('journey.frailty');
const MEDICINES = seedId('journey.medicines');
const versionOrThrow = (journeyId: Id) => {
  const version = officialVersion(workspace, journeyId);
  if (version === undefined) throw new Error('Expected the seed to release version 1.');
  return version;
};
const version = versionOrThrow(FRAILTY);
const v1 = version.snapshot;
const CARED_FOR = stageNamed(v1, 'Cared for');
const ACCESS_CARE = stageNamed(v1, 'Access care');
const VISIT = elementTitled(v1, 'Visit at home each week');
const PASS_PLAN = elementTitled(v1, 'Pass the plan to the community team');
const CHECK_MEDICINES = elementTitled(v1, 'Check medicines at home');

/** Changes, removes and moves one step each, all in Cared for. */
const CARED_FOR_COMMANDS: Command[] = caredForCommands(v1);

const draft = testBranch(version, 'draft', {
  status: 'draft',
  account: { text: 'The weekly visit is every two weeks.', stageId: CARED_FOR },
  commands: CARED_FOR_COMMANDS,
});

describe('whose branches', () => {
  it('lists only the local user’s, on the journey, newest first', () => {
    const older = testBranch(version, 'older', { createdAt: '2026-10-10T09:00:00.000Z' });
    const newer = testBranch(version, 'newer', { createdAt: '2026-10-18T09:00:00.000Z' });
    const elsewhere = testBranch(versionOrThrow(MEDICINES), 'elsewhere');
    const theirs = seedBranches().filter((branch) => !isOwnBranch(branch));
    const pending = seedBranches().filter(isOwnBranch);
    expect(theirs).toHaveLength(3);
    expect(pending).toHaveLength(1);
    const list = [older, ...theirs, elsewhere, ...pending, newer, draft];
    expect(ownBranches(list, FRAILTY).map((branch) => branch.id)).toStrictEqual([
      newer.id,
      draft.id,
      ...pending.map((branch) => branch.id),
      older.id,
    ]);
  });

  it('previews drafts and private branches only', () => {
    const statuses: Branch['status'][] = ['pending', 'draft', 'private', 'shared', 'proposed'];
    expect(statuses.filter((status) => canPreview({ ...draft, status }))).toStrictEqual([
      'draft',
      'private',
    ]);
  });
});

describe('the preview', () => {
  it('draws the overlay over the base version, with its marks and summary lines', () => {
    const result = branchPreview(workspace, draft);
    if (!result.ok) throw new Error(result.message);
    const { preview } = result;
    const ghost = derivedId(`ghost:${CHECK_MEDICINES}`);
    expect(preview.version.id).toBe(version.id);
    expect(preview.display.journeys[FRAILTY]?.draft).toBe(preview.overlay.display);
    expect(preview.marks.removed?.has(PASS_PLAN)).toBe(true);
    expect(preview.marks.changed.has(VISIT)).toBe(true);
    expect(preview.marks.moved?.has(CHECK_MEDICINES)).toBe(true);
    expect(preview.marks.ghosts?.get(ghost)).toBe(CHECK_MEDICINES);
    expect(preview.marks.hovered.size).toBe(0);
    expect(preview.stageId).toBe(CARED_FOR);
    expect(preview.lines).toStrictEqual(describeCommands(v1, CARED_FOR_COMMANDS));
    // The workspace itself is untouched: the display is a copy.
    expect(workspace.journeys[FRAILTY]?.draft.elements[PASS_PLAN]).toBeDefined();
  });

  it('opens on the account’s stage, else the stage holding most of the changes', () => {
    const overlay = branchOverlay(v1, applied(CARED_FOR_COMMANDS));
    expect(previewStageId(draft, overlay)).toBe(CARED_FOR);
    // The account names Access care, so the preview opens there though nothing changes in it.
    expect(
      previewStageId({ ...draft, account: { text: 'x', stageId: ACCESS_CARE } }, overlay),
    ).toBe(ACCESS_CARE);
    // No stage named: Cared for holds every change.
    expect(previewStageId({ ...draft, account: { text: 'x' } }, overlay)).toBe(CARED_FOR);
    // A stage the display doesn't have counts as none.
    expect(
      previewStageId({ ...draft, account: { text: 'x', stageId: derivedId('nowhere') } }, overlay),
    ).toBe(CARED_FOR);
    // Nothing changes and no stage named: the first stage.
    expect(previewStageId({ ...draft, account: { text: 'x' } }, branchOverlay(v1, v1))).toBe(
      v1.journey.stageIds[0],
    );
  });

  it('says so when the base version is missing', () => {
    const lost = { ...draft, baseVersionId: derivedId('no-such-version') };
    const result = branchPreview(workspace, lost);
    expect(result.ok).toBe(false);
  });
});

/** Version 1 with the commands applied: the branch's state. */
function applied(commands: Command[]) {
  const result = branchSnapshot(workspace, { ...draft, commands });
  if (!result.ok) throw new Error(result.error.message);
  return result.snapshot;
}

describe('an account’s checks', () => {
  it('asks for a role and some text', () => {
    expect(accountProblems('', '')).toStrictEqual({
      role: 'Add your role, such as Community nurse.',
      text: 'Write how it really works before you save.',
    });
    expect(accountProblems('  ', '  \n ')).toStrictEqual({
      role: 'Add your role, such as Community nurse.',
      text: 'Write how it really works before you save.',
    });
    expect(accountProblems('GP', 'It goes like this.')).toStrictEqual({});
  });

  it('takes at most 20,000 characters, once trimmed', () => {
    expect(accountProblems('GP', `  ${'a'.repeat(20_000)}  `)).toStrictEqual({});
    expect(accountProblems('GP', 'a'.repeat(20_001))).toStrictEqual({
      text: 'This is 20,001 characters. Shorten it to 20,000 or fewer.',
    });
    expect(textTooLongText(123_456, 20_000)).toBe(
      'This is 123,456 characters. Shorten it to 20,000 or fewer.',
    );
  });
});

describe('words', () => {
  it('says each authority in words', () => {
    expect(AUTHORITY_WORDS).toStrictEqual({
      assistive: 'assists',
      collaborative: 'works alongside',
      delegated: 'acts for',
      autonomous: 'acts on its own',
    });
    expect(agentText('Intake assistant', 'assistive', 'Care navigator')).toBe(
      'Intake assistant assists the Care navigator.',
    );
    expect(agentText('Review planner', 'collaborative', ' Frailty nurse ')).toBe(
      'Review planner works alongside the Frailty nurse.',
    );
    expect(agentText('Booker', 'delegated', 'Transport coordinator')).toBe(
      'Booker acts for the Transport coordinator.',
    );
    expect(agentText('Booker', 'autonomous', 'Transport coordinator')).toBe(
      'Booker acts on its own.',
    );
  });

  it('says each status in words', () => {
    expect(STATUS_WORDS.pending).toBe('Waiting for Claude');
    expect(STATUS_WORDS.draft).toBe('Draft');
    expect(STATUS_WORDS.private).toBe('Private');
    expect(STATUS_WORDS.shared).toBe('Shared');
  });
});

describe('resolving the URL', () => {
  const ready = (list: readonly Branch[]) => ({ status: 'ready' as const, list });
  const theirs = seedBranches().find((branch) => !isOwnBranch(branch));
  if (theirs === undefined) throw new Error('Expected a branch by someone else in the seed.');

  it('keeps a journey and stage that exist, and drops what doesn’t', () => {
    const url = {
      journeyId: FRAILTY,
      focus: { kind: 'stage' as const, stageId: CARED_FOR },
      branchId: null,
    };
    const resolved = resolveMyStep(url, workspace, ready([]), null);
    expect(resolved.url).toStrictEqual(url);
    expect(resolved.version?.id).toBe(version.id);
    expect(resolved.brief?.ok).toBe(true);

    const unknown = derivedId('unknown');
    expect(
      resolveMyStep({ journeyId: unknown, focus: null, branchId: null }, workspace, ready([]), null)
        .url,
    ).toStrictEqual({ journeyId: null, focus: null, branchId: null });
    expect(
      resolveMyStep(
        { journeyId: FRAILTY, focus: { kind: 'stage', stageId: unknown }, branchId: null },
        workspace,
        ready([]),
        null,
      ).url,
    ).toStrictEqual({ journeyId: FRAILTY, focus: null, branchId: null });
  });

  it('keeps a role that names no step, with the model’s message', () => {
    const resolved = resolveMyStep(
      { journeyId: FRAILTY, focus: { kind: 'role', role: 'Astronaut' }, branchId: null },
      workspace,
      ready([]),
      null,
    );
    expect(resolved.brief).toStrictEqual({
      ok: false,
      message: `No step in "${v1.journey.name}" names the role "Astronaut".`,
    });
  });

  it('opens a review link on its journey and stage once the branches are here', () => {
    const link = { journeyId: null, focus: null, branchId: draft.id };
    expect(resolveMyStep(link, workspace, { status: 'loading', list: [] }, null)).toMatchObject({
      url: link,
      linkMissing: false,
      openBranch: null,
    });
    const resolved = resolveMyStep(link, workspace, ready([draft]), null);
    expect(resolved.url).toStrictEqual({
      journeyId: FRAILTY,
      focus: { kind: 'stage', stageId: CARED_FOR },
      branchId: draft.id,
    });
    expect(resolved.arrived).toBe(true);
    expect(resolved.openBranch).toBe(draft);
  });

  it('says a link to someone else’s branch, or none, is missing', () => {
    for (const branchId of [theirs.id, derivedId('gone')]) {
      const resolved = resolveMyStep(
        { journeyId: FRAILTY, focus: null, branchId },
        workspace,
        ready([theirs, draft]),
        null,
      );
      expect(resolved.linkMissing).toBe(true);
      expect(resolved.url).toStrictEqual({ journeyId: FRAILTY, focus: null, branchId: null });
      expect(resolved.openBranch).toBeNull();
    }
  });

  it('closes the preview of a branch that can no longer change, without a message', () => {
    const shared: Branch = { ...draft, status: 'shared' };
    const resolved = resolveMyStep(
      { journeyId: FRAILTY, focus: null, branchId: shared.id },
      workspace,
      ready([shared]),
      null,
    );
    expect(resolved.linkMissing).toBe(false);
    expect(resolved.url.branchId).toBeNull();
    expect(resolved.openBranch).toBeNull();
  });

  it('leaves a branch alone while the page is changing it', () => {
    const resolved = resolveMyStep(
      { journeyId: FRAILTY, focus: null, branchId: draft.id },
      workspace,
      ready([]),
      draft.id,
    );
    expect(resolved.linkMissing).toBe(false);
    expect(resolved.url.branchId).toBe(draft.id);
  });
});

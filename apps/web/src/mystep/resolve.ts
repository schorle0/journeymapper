import { myStepBrief, officialVersion } from '@journeymapper/model';
import type { Branch, Id, MyStepBrief, Version, WorkspaceState } from '@journeymapper/model';

import { branchPreview, canPreview, isOwnBranch } from './branches.js';
import type { MyStepUrl, MyStepUrlFocus } from './url.js';

// What My step shows for a URL (BRANCH-CONTRACT 6.2 and 6.7), worked out from the workspace and
// the branches. Pure. The page renders what this says, and brings the address bar in line with
// `url` when it differs: a journey or stage that isn't there is dropped, and a review link
// (`branch=<id>`) picks its branch's journey and stage once the branches have loaded.

/** The branches as the page has them. */
export interface BranchesView {
  status: 'loading' | 'ready' | 'error';
  list: readonly Branch[];
}

export interface Resolved {
  /** The URL the page shows, which the address bar should match. */
  url: MyStepUrl;
  /** The picked journey's official version, if it has one. */
  version: Version | null;
  /** The brief for the picked stage or role; the model's message when the role names no step. */
  brief: { ok: true; brief: MyStepBrief } | { ok: false; message: string } | null;
  /** `branch=<id>` names a branch that isn't the person's own, or no branch at all. */
  linkMissing: boolean;
  /** A review link just picked its branch's journey: the page should take the person to it. */
  arrived: boolean;
  /** The branch whose preview is open. */
  openBranch: Branch | null;
}

/** The stage a branch's link opens on, if the official version has it. */
function linkFocus(
  state: WorkspaceState,
  branch: Branch,
  version: Version | undefined,
): MyStepUrlFocus | null {
  if (version === undefined) {
    return null;
  }
  const preview = branchPreview(state, branch);
  const stageId: Id | undefined =
    (preview.ok ? preview.preview.stageId : null) ?? branch.account.stageId ?? undefined;
  return stageId !== undefined && version.snapshot.stages[stageId] !== undefined
    ? { kind: 'stage', stageId }
    : null;
}

/**
 * Works out the page for `url`. `actingOn` is a branch the page is saving, sharing or discarding:
 * while that is in flight its link is left alone, so a branch that leaves the list because the
 * person discarded it doesn't read as missing.
 */
export function resolveMyStep(
  url: MyStepUrl,
  state: WorkspaceState | null,
  branches: BranchesView,
  actingOn: Id | null,
): Resolved {
  const none: Resolved = {
    url,
    version: null,
    brief: null,
    linkMissing: false,
    arrived: false,
    openBranch: null,
  };
  if (state === null) {
    return none;
  }

  let { journeyId, focus, branchId } = url;
  let linkMissing = false;
  let arrived = false;
  let openBranch: Branch | null = null;

  // A review link, once the branches are here: the person's own branch picks its journey and
  // stage; any other id is gone. While its change is in flight, the page leaves it alone.
  if (branchId !== null && branches.status === 'ready' && branchId !== actingOn) {
    const branch = branches.list.find((item) => item.id === branchId);
    if (branch === undefined || !isOwnBranch(branch)) {
      linkMissing = true;
      branchId = null;
    } else {
      if (journeyId !== branch.journeyId) {
        journeyId = branch.journeyId;
        focus = linkFocus(state, branch, officialVersion(state, branch.journeyId));
        arrived = true;
      }
      if (canPreview(branch)) {
        openBranch = branch;
      } else {
        branchId = null;
      }
    }
  } else if (branchId !== null && branchId === actingOn) {
    const branch = branches.list.find((item) => item.id === branchId);
    openBranch = branch !== undefined && canPreview(branch) ? branch : null;
  }

  // A journey that isn't in the workspace is no pick at all.
  if (journeyId !== null && state.journeys[journeyId] === undefined) {
    journeyId = null;
    focus = null;
  }
  const version = journeyId === null ? undefined : officialVersion(state, journeyId);
  if (version === undefined) {
    focus = null;
  } else if (focus?.kind === 'stage' && version.snapshot.stages[focus.stageId] === undefined) {
    focus = null;
  }
  if (openBranch !== null && openBranch.journeyId !== journeyId) {
    openBranch = null;
    branchId = branches.status === 'ready' ? null : branchId;
  }

  let brief: Resolved['brief'] = null;
  if (version !== undefined && focus !== null) {
    const result = myStepBrief(
      version.snapshot,
      focus.kind === 'stage' ? focus : { kind: 'role', role: focus.role },
    );
    brief = result.ok ? result : { ok: false, message: result.error.message };
  }

  return {
    url: { journeyId, focus, branchId },
    version: version ?? null,
    brief,
    linkMissing,
    arrived,
    openBranch,
  };
}

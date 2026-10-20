import {
  branchOverlay,
  branchSnapshot,
  computeGaps,
  describeGaps,
  LOCAL_USER,
  officialVersion,
} from '@journeymapper/model';
import type {
  Branch,
  GapExtras,
  GapInput,
  GapView,
  Id,
  JourneySnapshot,
  Overlay,
  Version,
  WorkspaceState,
} from '@journeymapper/model';

import type { CanvasMarks } from '../canvas/index.js';
import { JOURNEY_GONE_TEXT } from './words.js';

// Branches on the grid, worked out from the workspace and the branch list (BRANCH-CONTRACT 2.4
// to 2.6, 6.3 to 6.6). Pure: the shell keeps what is open, and these say what to draw for it.

// --- Whose branch, and what can be done with it -----------------------------------------------

/** Whether the local user wrote the branch: theirs to adjust, save, share and discard. */
export function isOwnBranch(branch: Branch): boolean {
  return branch.author.kind === 'person' && branch.author.userId === LOCAL_USER.userId;
}

/** Whether the person can adjust the branch on the grid: their own draft or private branch. */
export function canAdjust(branch: Branch): boolean {
  return isOwnBranch(branch) && (branch.status === 'draft' || branch.status === 'private');
}

/** How many branches are shared: the Branches button's badge. */
export function sharedCount(branches: readonly Branch[]): number {
  return branches.filter((branch) => branch.status === 'shared').length;
}

// --- What a branch looks like on the grid -------------------------------------------------------

/** The workspace with `snapshot` as the journey's draft; `null` when the journey is gone. */
export function withDraft(
  state: WorkspaceState,
  journeyId: Id,
  snapshot: JourneySnapshot,
): WorkspaceState | null {
  const journey = state.journeys[journeyId];
  if (journey === undefined) {
    return null;
  }
  return {
    ...state,
    journeys: { ...state.journeys, [journeyId]: { ...journey, draft: snapshot } },
  };
}

/** A branch, its version and its state, as the grid draws them in each mode. */
export interface BranchDisplay {
  branch: Branch;
  /** The version the branch starts from. */
  version: Version;
  /** That version's snapshot, and the branch's state: the snapshot with its commands applied. */
  base: JourneySnapshot;
  after: JourneySnapshot;
  overlay: Overlay;
  /**
   * The workspace with the overlay's display as the branch's journey: what the overlay draws, and
   * what the view runs against in overlay and side by side, since it holds every id of both.
   */
  overlayState: WorkspaceState;
  /** The workspace with the version as the journey: the left pane side by side. */
  officialState: WorkspaceState;
  /** The workspace with the branch's state as the journey: the right pane, and what adjusting edits. */
  branchState: WorkspaceState;
}

/**
 * Everything the grid needs to draw a branch, or why it can't: the base version is missing (the
 * model's message), or the branch's journey is gone.
 */
export function branchDisplay(
  state: WorkspaceState,
  branch: Branch,
): { ok: true; display: BranchDisplay } | { ok: false; message: string } {
  const version = state.versions[branch.baseVersionId];
  const built = branchSnapshot(state, branch);
  if (!built.ok || version === undefined) {
    return { ok: false, message: built.ok ? JOURNEY_GONE_TEXT : built.error.message };
  }
  const { base, snapshot: after } = built;
  const overlay = branchOverlay(base, after);
  const overlayState = withDraft(state, branch.journeyId, overlay.display);
  const officialState = withDraft(state, branch.journeyId, base);
  const branchState = withDraft(state, branch.journeyId, after);
  if (overlayState === null || officialState === null || branchState === null) {
    return { ok: false, message: JOURNEY_GONE_TEXT };
  }
  return {
    ok: true,
    display: { branch, version, base, after, overlay, overlayState, officialState, branchState },
  };
}

const NONE: ReadonlySet<Id> = new Set<Id>();

/** The overlay's marks on one canvas: added, removed, changed and moved, with the ghosts. */
export function overlayMarks(overlay: Overlay): CanvasMarks {
  const { added, changed, removed, moved, ghosts } = overlay.marks;
  return { added, changed, hovered: NONE, removed, moved, ghosts };
}

/** Side by side, the official version's marks: what the branch removes and changes. */
export function officialMarks(overlay: Overlay): CanvasMarks {
  const { changed, removed } = overlay.marks;
  return { added: NONE, changed, hovered: NONE, removed };
}

/**
 * The branch's own marks, side by side and while adjusting: what it adds, changes and moves.
 * Its state holds no ghosts and nothing it removed.
 */
export function branchMarks(overlay: Overlay): CanvasMarks {
  const { added, changed, moved } = overlay.marks;
  return { added, changed, hovered: NONE, moved };
}

// --- Gaps -----------------------------------------------------------------------------------------

/** The gaps on one journey's official version. */
export interface JourneyGaps {
  journeyId: Id;
  journeyName: string;
  version: Version;
  views: GapView[];
}

/** The journeys of the workspace in a steady order: services by id, then each one's journeys. */
function journeyOrder(state: WorkspaceState): Id[] {
  const ids: Id[] = [];
  for (const serviceId of Object.keys(state.services).sort()) {
    for (const journeyId of state.services[serviceId]?.journeyIds ?? []) {
      if (!ids.includes(journeyId)) {
        ids.push(journeyId);
      }
    }
  }
  return ids;
}

/**
 * The gaps on a journey's official version (BRANCH-CONTRACT 2.6), from the shared and proposed
 * branches that start from it (DECISION-CONTRACT 2.6: a gap stays until its branches are merged or
 * declined), with their words; none when the journey has no version. Computed here in the browser,
 * so they follow a branch the moment it is shared. `extras` adds each view's `proposalIds` and
 * `label`; without it the views are as M3 made them.
 */
export function gapsOf(
  state: WorkspaceState,
  branches: readonly Branch[],
  journeyId: Id,
  extras?: GapExtras,
): { version: Version; views: GapView[] } | null {
  const version = officialVersion(state, journeyId);
  if (version === undefined) {
    return null;
  }
  const shared: GapInput[] = [];
  for (const branch of branches) {
    if (
      branch.journeyId !== journeyId ||
      (branch.status !== 'shared' && branch.status !== 'proposed') ||
      branch.baseVersionId !== version.id
    ) {
      continue;
    }
    const built = branchSnapshot(state, branch);
    if (built.ok) {
      shared.push({ branch, base: built.base, after: built.snapshot });
    }
  }
  const gaps = computeGaps(version, shared);
  return { version, views: describeGaps(version, gaps, branches, shared, extras) };
}

/**
 * Every journey's gaps, for the journeys that have any, in the workspace's journey order.
 * `extras` is passed to each journey's gaps, so the views carry `proposalIds` and `label`.
 */
export function allGaps(
  state: WorkspaceState,
  branches: readonly Branch[],
  extras?: GapExtras,
): JourneyGaps[] {
  const found: JourneyGaps[] = [];
  for (const journeyId of journeyOrder(state)) {
    const gaps = gapsOf(state, branches, journeyId, extras);
    if (gaps === null || gaps.views.length === 0) {
      continue;
    }
    found.push({
      journeyId,
      // The name the grid shows, which may have changed since the version was released.
      journeyName:
        state.journeys[journeyId]?.draft.journey.name ?? gaps.version.snapshot.journey.name,
      version: gaps.version,
      views: gaps.views,
    });
  }
  return found;
}

/** One stage's gaps. */
export interface GapGroup {
  stageId: Id;
  stageName: string;
  views: GapView[];
}

/**
 * Gaps grouped by stage: the official version's stages in its order, then stages that only
 * branches add, in the order their first gap comes. Each group keeps the gaps' own order.
 */
export function groupByStage(version: Version, views: readonly GapView[]): GapGroup[] {
  const groups = new Map<Id, GapGroup>();
  for (const view of views) {
    const { stageId } = view.gap;
    const group = groups.get(stageId);
    if (group === undefined) {
      groups.set(stageId, { stageId, stageName: view.stageName, views: [view] });
    } else {
      group.views.push(view);
    }
  }
  const order = version.snapshot.journey.stageIds;
  const rank = (stageId: Id): number => {
    const index = order.indexOf(stageId);
    return index === -1 ? order.length : index;
  };
  // A stable sort: stages only branches add stay in the order their first gap came.
  return [...groups.values()].sort((a, b) => rank(a.stageId) - rank(b.stageId));
}

/** The gaps that share one label (D33). */
export interface LabelGroup {
  label: string;
  views: GapView[];
}

/**
 * Gaps split by label (D33): the labelled ones in a group for each label, the groups in the order
 * their first gap comes in `views`, each keeping the gaps' own order; and the gaps with no label,
 * in their own order, for `groupByStage`. Labels are compared as they are written.
 */
export function groupByLabel(views: readonly GapView[]): {
  groups: LabelGroup[];
  unlabelled: GapView[];
} {
  const groups = new Map<string, LabelGroup>();
  const unlabelled: GapView[] = [];
  for (const view of views) {
    const { label } = view;
    if (label === undefined || label === '') {
      unlabelled.push(view);
      continue;
    }
    const group = groups.get(label);
    if (group === undefined) {
      groups.set(label, { label, views: [view] });
    } else {
      group.views.push(view);
    }
  }
  return { groups: [...groups.values()], unlabelled };
}

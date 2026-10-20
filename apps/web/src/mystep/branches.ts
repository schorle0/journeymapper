import {
  branchOverlay,
  branchSnapshot,
  describeCommands,
  LOCAL_USER_ID,
  MAX_ACCOUNT_LENGTH,
} from '@journeymapper/model';
import type {
  Branch,
  Id,
  JourneySnapshot,
  Overlay,
  Version,
  WorkspaceState,
} from '@journeymapper/model';

import type { CanvasMarks } from '../canvas/index.js';
import { ROLE_MISSING_TEXT, TEXT_MISSING_TEXT, textTooLongText } from './words.js';

// The parts of My step that are pure: whose branches are listed and in what order, what a
// branch's preview draws (BRANCH-CONTRACT 2.4, 2.5 and 6.4), which stage it opens on, and the
// checks on an account before it is sent. No React, no DOM.

/** Whether the local user wrote this branch. */
export function isOwnBranch(branch: Branch): boolean {
  return branch.author.kind === 'person' && branch.author.userId === LOCAL_USER_ID;
}

/** Newest first, then by id, so equal times keep one order. */
function newestFirst(a: Branch, b: Branch): number {
  if (a.createdAt !== b.createdAt) {
    return a.createdAt < b.createdAt ? 1 : -1;
  }
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** The local user's branches on a journey, newest first. */
export function ownBranches(list: readonly Branch[], journeyId: Id): Branch[] {
  return list
    .filter((branch) => branch.journeyId === journeyId && isOwnBranch(branch))
    .sort(newestFirst);
}

/** Whether a branch opens a preview: a draft, or one saved privately. */
export function canPreview(branch: Branch): boolean {
  return branch.status === 'draft' || branch.status === 'private';
}

/** The workspace with a journey's draft replaced by `snapshot`, so the canvas draws it. */
export function withDraft(
  state: WorkspaceState,
  journeyId: Id,
  snapshot: JourneySnapshot,
): WorkspaceState {
  const journey = state.journeys[journeyId];
  if (journey === undefined) {
    return state;
  }
  return {
    ...state,
    journeys: { ...state.journeys, [journeyId]: { ...journey, draft: snapshot } },
  };
}

/** The canvas's marks for an overlay, with nothing hovered (BRANCH-CONTRACT 6.4). */
export function overlayMarks(overlay: Overlay): CanvasMarks {
  const { added, changed, removed, moved, ghosts } = overlay.marks;
  return { added, changed, removed, moved, ghosts, hovered: new Set<Id>() };
}

/** The stage an item of the display sits in: its own for a stage, its element's, a link's start. */
function stageOfItem(display: JourneySnapshot, id: Id): Id | null {
  if (display.stages[id] !== undefined) {
    return id;
  }
  const element = display.elements[id];
  if (element !== undefined) {
    return element.stageId;
  }
  const link = display.links[id];
  return link === undefined ? null : (display.elements[link.from]?.stageId ?? null);
}

/**
 * The stage a branch's preview opens on: the stage its account is about, when the display has it;
 * else the stage holding most of the changes (every marked stage, element and link, and every
 * ghost), the earliest of equals; else the first stage. `null` for a journey with no stages.
 */
export function previewStageId(branch: Branch, overlay: Overlay): Id | null {
  const { display, marks } = overlay;
  const named = branch.account.stageId;
  if (named !== undefined && display.stages[named] !== undefined) {
    return named;
  }
  const counts = new Map<Id, number>();
  const count = (id: Id): void => {
    const stageId = stageOfItem(display, id);
    if (stageId !== null) {
      counts.set(stageId, (counts.get(stageId) ?? 0) + 1);
    }
  };
  for (const set of [marks.added, marks.removed, marks.changed, marks.moved]) {
    for (const id of set) {
      count(id);
    }
  }
  for (const ghost of marks.ghosts.keys()) {
    count(ghost);
  }
  let best: Id | null = null;
  let most = 0;
  for (const stageId of display.journey.stageIds) {
    const found = counts.get(stageId) ?? 0;
    if (found > most) {
      best = stageId;
      most = found;
    }
  }
  return best ?? display.journey.stageIds[0] ?? null;
}

/** Everything a branch's preview draws. */
export interface BranchPreview {
  version: Version;
  overlay: Overlay;
  /** The workspace with the overlay's display as the journey's draft. */
  display: WorkspaceState;
  marks: CanvasMarks;
  stageId: Id | null;
  /** One line per command, said against the base version (MCP contract 3.4). */
  lines: string[];
}

/**
 * A branch's preview: its overlay over its base version, the stage it opens on and its summary
 * lines. Fails with the model's message when the base version is missing or a command doesn't
 * apply, which the store prevents.
 */
export function branchPreview(
  state: WorkspaceState,
  branch: Branch,
): { ok: true; preview: BranchPreview } | { ok: false; message: string } {
  const version = state.versions[branch.baseVersionId];
  const result = branchSnapshot(state, branch);
  if (!result.ok) {
    return { ok: false, message: result.error.message };
  }
  if (version === undefined || state.journeys[branch.journeyId] === undefined) {
    return { ok: false, message: 'The journey this branch belongs to is no longer here.' };
  }
  const overlay = branchOverlay(result.base, result.snapshot);
  return {
    ok: true,
    preview: {
      version,
      overlay,
      display: withDraft(state, branch.journeyId, overlay.display),
      marks: overlayMarks(overlay),
      stageId: previewStageId(branch, overlay),
      lines: describeCommands(result.base, branch.commands),
    },
  };
}

/** What is wrong with an account before it is sent; empty when nothing is. */
export interface AccountProblems {
  role?: string;
  text?: string;
}

/**
 * Checks an account as the server will (BRANCH-CONTRACT 2.1): a role, and text that isn't blank
 * and, once trimmed, is at most `MAX_ACCOUNT_LENGTH` characters.
 */
export function accountProblems(role: string, text: string): AccountProblems {
  const problems: AccountProblems = {};
  if (role.trim() === '') {
    problems.role = ROLE_MISSING_TEXT;
  }
  const trimmed = text.trim();
  if (trimmed === '') {
    problems.text = TEXT_MISSING_TEXT;
  } else if (trimmed.length > MAX_ACCOUNT_LENGTH) {
    problems.text = textTooLongText(trimmed.length, MAX_ACCOUNT_LENGTH);
  }
  return problems;
}

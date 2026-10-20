import { applyAll } from '../apply/index.js';
import { describeEntity, fail } from '../errors.js';
import type { Branch, CommandError, JourneySnapshot, WorkspaceState } from '../types.js';

// A branch's state (BRANCH-CONTRACT 2.4): the snapshot of the version it starts from, and that
// snapshot with the branch's commands applied. Pure: nothing here changes its inputs.

/** The snapshot of the version a branch starts from, or `undefined` when the workspace lacks it. */
export function branchBase(state: WorkspaceState, branch: Branch): JourneySnapshot | undefined {
  return state.versions[branch.baseVersionId]?.snapshot;
}

/**
 * A branch's state: its base version's snapshot, and that snapshot with the branch's commands
 * applied as the branch's author. A branch with no commands has the base itself as its state.
 *
 * Fails with `NO_VERSION` when the base version isn't in the workspace. When a command doesn't
 * apply (which the store prevents), it fails with the model's error and the index of that command.
 */
export function branchSnapshot(
  state: WorkspaceState,
  branch: Branch,
):
  | { ok: true; base: JourneySnapshot; snapshot: JourneySnapshot }
  | { ok: false; error: CommandError; index?: number } {
  const base = branchBase(state, branch);
  if (base === undefined) {
    return fail(
      'NO_VERSION',
      `The branch starts from ${describeEntity('version', branch.baseVersionId)}, ` +
        `which isn't in the workspace, so its state can't be worked out. ` +
        `Record the branch against a version that exists.`,
    );
  }
  const applied = applyAll(base, branch.commands, branch.author);
  if (!applied.ok) {
    return { ok: false, error: applied.error, index: applied.index };
  }
  return { ok: true, base, snapshot: applied.snapshot };
}

import { branchOverlay, describeCommands, resolveDraft } from '@journeymapper/model';
import type { Actor, Command, Id, JourneySnapshot, Overlay } from '@journeymapper/model';

// The check a branch goes through before it is drawn (demo/artifact/README.md): the same check
// `record_branch` makes on the local server. The model's `resolveDraft` checks Claude's draft
// commands against version 1 in its four passes and names every problem by its command, as
// `Command 4 (updateElement), patch.status: …`; a clean branch then gets the overlay that marks it on the grid and
// the plain line per command that My step shows. Pure: ids and the time come from the caller.

/** The draft commands a worker's account needs, and the only ones the demo takes. */
export const BRANCH_COMMANDS = [
  'addElement',
  'updateElement',
  'linkElements',
  'unlinkElements',
  'removeElement',
] as const;

/** Who the branch's new steps are verified by, as the server stamps what Claude records. */
export const CLAUDE_ACTOR: Actor = { kind: 'assistant', client: 'claude-ai-artifact' };

export interface BranchContext {
  /** Fresh ids, drawn in the order the commands need them. */
  newId: () => Id;
  /** The time the branch is recorded at, as an ISO date and time. */
  now: string;
}

/** A branch that passes: its real commands, the overlay to draw and My step's lines. */
export interface CheckedBranch {
  ok: true;
  commands: Command[];
  /** Each placeholder, with its `$`, and the id it got. */
  ids: Record<string, Id>;
  /** Version 1 with the branch applied. */
  after: JourneySnapshot;
  overlay: Overlay;
  /** One plain line per command, said against version 1, as My step shows them. */
  lines: string[];
}

/** A branch that doesn't pass: every problem, in plain words. */
export interface BranchProblems {
  ok: false;
  problems: string[];
}

export type BranchCheck = CheckedBranch | BranchProblems;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `Command 3 (addStage)`, as the model names a command in its messages. */
function commandName(index: number, type: unknown): string {
  return typeof type === 'string' ? `Command ${index + 1} (${type})` : `Command ${index + 1}`;
}

/**
 * What the demo itself refuses before the model looks: a command of another type, and a
 * picture, which the page can't draw. Empty when there is nothing to refuse.
 */
function demoProblems(input: readonly unknown[]): string[] {
  const allowed: readonly string[] = BRANCH_COMMANDS;
  const problems: string[] = [];
  input.forEach((command, index) => {
    if (!isRecord(command)) {
      return; // the model names it
    }
    const { type } = command;
    if (typeof type === 'string' && !allowed.includes(type)) {
      problems.push(
        `${commandName(index, type)}: a branch here can only use ${BRANCH_COMMANDS.join(', ')}.`,
      );
      return;
    }
    const holder =
      type === 'addElement' ? command['element'] : type === 'updateElement' ? command['patch'] : {};
    if (isRecord(holder) && holder['picture'] !== undefined) {
      problems.push(
        `${commandName(index, type)}: leave out "picture". This demo can't draw new pictures.`,
      );
    }
  });
  return problems;
}

/**
 * Checks Claude's draft commands against `base` (version 1), as `record_branch` does, and on
 * success works out the overlay and My step's lines. Never throws for bad input: every problem
 * comes back in words.
 */
export function checkBranch(
  base: JourneySnapshot,
  input: unknown,
  ctx: BranchContext,
): BranchCheck {
  if (!Array.isArray(input)) {
    return {
      ok: false,
      problems: ['The branch must be a list of draft commands, such as [{"type": …}, …].'],
    };
  }
  const refused = demoProblems(input);
  if (refused.length > 0) {
    return { ok: false, problems: refused };
  }
  const resolved = resolveDraft(base, input, {
    newId: ctx.newId,
    now: ctx.now,
    actor: CLAUDE_ACTOR,
    subject: 'branch',
  });
  if (!resolved.ok) {
    return { ok: false, problems: resolved.issues.map((issue) => issue.message) };
  }
  return {
    ok: true,
    commands: resolved.commands,
    ids: resolved.ids,
    after: resolved.after,
    overlay: branchOverlay(base, resolved.after),
    lines: describeCommands(base, resolved.commands),
  };
}

/** What `check_branch` hands back to Claude: "ok" with the lines, or the problems. */
export function checkReport(check: BranchCheck): string {
  if (check.ok) {
    const lines = check.lines.map((line, index) => `${index + 1}. ${line}`).join('\n');
    return `ok. The branch passes the check. My step will show these lines:\n${lines}`;
  }
  const count = check.problems.length;
  return (
    `The branch has ${count} problem${count === 1 ? '' : 's'}. Fix every one and check the ` +
    `whole branch again:\n${check.problems.map((problem) => `- ${problem}`).join('\n')}`
  );
}

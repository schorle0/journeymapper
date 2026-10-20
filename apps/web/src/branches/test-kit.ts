import { encodeUlid, LOCAL_USER, officialVersion } from '@journeymapper/model';
import type { Branch, Command, Id, WorkspaceState } from '@journeymapper/model';

// Branches for the tests of the Branches panel and the shell's branch modes. Each is built from
// a workspace and a branch list the test passes in (the seed's, in practice), so this file holds
// no test framework code and imports no seed, and the app's own type-check compiles it.

/** A valid ULID that differs for each `n`, for branches and the things they add. */
export function branchKitId(n: number): Id {
  const random = new Uint8Array(10);
  random[8] = 0xb7;
  random[9] = n;
  return encodeUlid(2_000, random);
}

/** The branch written in this role, or a plain error. */
export function branchByRole(branches: readonly Branch[], role: string): Branch {
  const found = branches.find((branch) => branch.authorRole === role);
  if (found === undefined) {
    throw new Error(`Expected a branch written as "${role}".`);
  }
  return found;
}

/**
 * The local user's own branch on the journey's official version, with these commands: a draft
 * unless `overrides` says otherwise.
 */
export function ownBranch(
  state: WorkspaceState,
  journeyId: Id,
  commands: Command[],
  overrides: Partial<Branch> = {},
): Branch {
  const version = officialVersion(state, journeyId);
  if (version === undefined) {
    throw new Error(`Expected the journey ${journeyId} to have an official version.`);
  }
  return {
    id: branchKitId(1),
    journeyId,
    baseVersionId: version.id,
    author: LOCAL_USER,
    authorRole: 'Duty nurse',
    showName: false,
    account: { text: 'How the step really goes.' },
    commands,
    status: 'draft',
    createdAt: '2026-10-17T13:00:00.000Z',
    ...overrides,
  };
}

import { LOCAL_USER } from '@journeymapper/model';
import type { Branch } from '@journeymapper/model';

// Who sees which branches (BRANCH-CONTRACT 4): private means private. The local user sees their
// own branches in every status and other people's only once they are shared. The branch routes
// and the live `branch` events both apply this one rule.

/** The statuses in which other people's branches are visible. */
const SHARED_STATUSES: ReadonlySet<Branch['status']> = new Set([
  'shared',
  'proposed',
  'merged',
  'declined',
]);

/** Whether the local user may see the branch: their own in every status, others' once shared. */
export function visibleToLocalUser(branch: Branch): boolean {
  const { author } = branch;
  return (
    (author.kind === 'person' && author.userId === LOCAL_USER.userId) ||
    SHARED_STATUSES.has(branch.status)
  );
}

import { branchOverlay } from '../branches/overlay.js';
import type { Overlay } from '../branches/overlay.js';
import { diffToCommands } from '../diff-to-commands.js';
import { isEmptyDiff } from '../diff.js';
import type { SnapshotDiff } from '../diff.js';
import { fail, notFound } from '../errors.js';
import { computeImpact } from '../impact.js';
import { describeCommands } from '../suggestions/describe.js';
import type { DescribeNames } from '../suggestions/describe.js';
import type {
  Command,
  CommandError,
  Conflict,
  Decision,
  Id,
  ImpactSummary,
  JourneySnapshot,
  JourneyState,
  Proposal,
  Version,
  WorkspaceState,
} from '../types.js';
import { officialVersion } from '../workspace.js';

// Reviewing a proposal (DECISION-CONTRACT 2.3, decisions B57 to B60): everything a person needs
// to decide on a proposal, and everything a merge does, worked out by one function. The app's
// proposal view and the store's decide both call it, so what the person sees is what they get.
//
// - The proposal's commands were written against its base version and are replayed on the
//   journey's draft as it is now (B57). `computeImpact` with the base flags what no longer fits
//   as conflicts; the rest gives `after`, which is what the next version would be.
// - A merge releases the whole draft, so the draft's own changes since the official version go
//   out with the proposal. They're listed one line each, and a person's proposal with no
//   commands releases only them (B59).
// - The next version is drawn against the official version, and the loop is suggested from that
//   same comparison, so it covers the unreleased changes too (B60).
//
// Pure: no clock, no randomness, no I/O, and the inputs are never mutated. The review shares
// objects with its inputs: `official` and `base` are the workspace's own versions.

// --- Types -------------------------------------------------------------------------------------

/** One of the proposal's commands, as the review shows it. */
export interface ProposalLine {
  index: number;
  /** `describeCommands(draft, commands)[index]`: the command in plain words, as on the draft. */
  text: string;
  /** This line's conflict, when it can't be applied to the draft as it is now. */
  conflict?: Conflict;
}

/** What a proposal would do if it were merged now, and whether it can be. */
export interface ProposalReview {
  /** The journey's official version now. */
  official: Version;
  /** The version the proposal was written against. */
  base: Version;
  /** `computeImpact({ draft, base: base.snapshot, commands, evidence, now }).summary`. */
  impact: ImpactSummary;
  /** The draft with every line that applies: the next version. */
  after: JourneySnapshot;
  lines: ProposalLine[];
  /** The draft's changes since the official version, one line each. */
  unreleased: string[];
  /** `branchOverlay(official.snapshot, after)`: the next version on the grid. */
  release: Overlay;
  /** `official.number + 1`. */
  nextVersion: number;
  /** `suggestLoop(release.diff)`. */
  suggestedLoop: Decision['loop'];
  /** Why it can't be merged now, or `null` when it can. */
  blocked: string | null;
}

// --- Public API --------------------------------------------------------------------------------

/**
 * Reviews a proposal against the workspace as it is now: its impact on the draft, its lines and
 * their conflicts, the draft's unreleased changes, the next version against the official one,
 * the suggested loop, and what stops a merge.
 *
 * Fails with `NOT_FOUND` when the journey is gone, `NO_VERSION` when it has no official version,
 * and `NOT_FOUND` when the version the proposal was written against is gone.
 */
export function proposalReview(
  state: WorkspaceState,
  proposal: Proposal,
  now: string,
): { ok: true; review: ProposalReview } | { ok: false; error: CommandError } {
  const journey = own(state.journeys, proposal.journeyId);
  if (journey === undefined) {
    return notFound('journey', proposal.journeyId);
  }
  const official = officialVersion(state, proposal.journeyId);
  if (official === undefined) {
    return fail(
      'NO_VERSION',
      `"${journey.draft.journey.name}" has no official version yet. Release version 1 first.`,
    );
  }
  const base = own(state.versions, proposal.baseVersionId);
  if (base === undefined) {
    return fail('NOT_FOUND', 'The version this proposal was written against is gone.');
  }

  const { draft } = journey;
  const { commands } = proposal;
  const impact = computeImpact({
    draft,
    base: base.snapshot,
    commands,
    evidence: journey.records.evidence,
    now,
  });
  const names = namesFor(state, journey);
  const release = branchOverlay(official.snapshot, impact.after);

  return {
    ok: true,
    review: {
      official,
      base,
      impact: impact.summary,
      after: impact.after,
      lines: linesOf(draft, commands, impact.summary.conflicts, names),
      unreleased: unreleasedLines(official, draft, names),
      release,
      nextVersion: official.number + 1,
      suggestedLoop: suggestLoop(release.diff),
      blocked: blockedBy(impact.summary.conflicts, release.diff, official),
    },
  };
}

/**
 * The element fields whose change alone suggests a `single` loop: they document the service
 * rather than change how it runs. Freshness and sources (B86), and from M8 a step's picture,
 * feeling, plannedFor and touchpoints (B99). Its status is not among them: a step that becomes
 * planned, built, at risk or retired changes how the service runs.
 */
const MINOR_ELEMENT_FIELDS: ReadonlySet<string> = new Set([
  'freshness',
  'sources',
  'picture',
  'feeling',
  'plannedFor',
  'touchpointIds',
]);

/**
 * The loop a decision on this change suggests (B60), from the spec: "Suggest double when
 * elements or agent bindings change and triple when Purpose changes".
 *
 * - `triple` when the purpose is added, removed or changed, or any hard limit is added, removed,
 *   changed or moved;
 * - else `double` when any element is added, removed or moved, or changed in any field but the
 *   minor ones above (an agent binding and a status are element fields);
 * - else `single`. The touchpoint registry and the cast (M8, B99) never raise the loop: like
 *   sources, they document the service.
 */
export function suggestLoop(diff: SnapshotDiff): Decision['loop'] {
  const { purpose, hardLimits, elements } = diff;
  const purposeChanged =
    purpose.added !== undefined || purpose.removed !== undefined || purpose.changed !== undefined;
  const limitsChanged =
    hardLimits.added.length > 0 ||
    hardLimits.removed.length > 0 ||
    hardLimits.changed.length > 0 ||
    hardLimits.moved.length > 0;
  if (purposeChanged || limitsChanged) {
    return 'triple';
  }

  // Verifying an element only renews its freshness, its sources only say where it is written
  // down, and its picture, feeling, plannedFor and touchpoints describe it: none of them changes
  // how the step works.
  const elementsChanged =
    elements.added.length > 0 ||
    elements.removed.length > 0 ||
    elements.moved.length > 0 ||
    elements.changed.some((change) =>
      change.fields.some(({ field }) => !MINOR_ELEMENT_FIELDS.has(field)),
    );
  return elementsChanged ? 'double' : 'single';
}

// --- Parts of the review -----------------------------------------------------------------------

/**
 * The names a summary line needs that aren't in a snapshot: the journey's metrics, and every
 * journey in the workspace by its draft's name. The same names the server gives a branch's lines.
 */
function namesFor(state: WorkspaceState, journey: JourneyState): DescribeNames {
  return {
    metrics: Object.fromEntries(
      Object.values(journey.records.metrics).map((metric) => [metric.id, metric.name]),
    ),
    journeys: Object.fromEntries(
      Object.values(state.journeys).map((other) => [
        other.draft.journey.id,
        other.draft.journey.name,
      ]),
    ),
  };
}

/** One line per command, named as on the draft, each with its conflict if it has one. */
function linesOf(
  draft: JourneySnapshot,
  commands: readonly Command[],
  conflicts: readonly Conflict[],
  names: DescribeNames,
): ProposalLine[] {
  // `computeImpact` gives each command at most one conflict, by its index.
  const conflictAt = new Map(conflicts.map((conflict) => [conflict.commandIndex, conflict]));
  return describeCommands(draft, commands, names).map((text, index) => {
    const conflict = conflictAt.get(index);
    return conflict === undefined ? { index, text } : { index, text, conflict };
  });
}

/**
 * The draft's changes since the official version, one line each, as the commands that would
 * make them. Some differences have no command (a lane renamed by reusing a removed lane's id,
 * say), and then `diffToCommands` throws and one line says so instead.
 */
function unreleasedLines(
  official: Version,
  draft: JourneySnapshot,
  names: DescribeNames,
): string[] {
  let commands: Command[];
  try {
    commands = diffToCommands(official.snapshot, draft);
  } catch {
    return [
      `The draft differs from version ${official.number} in ways no single change describes.`,
    ];
  }
  return describeCommands(official.snapshot, commands, names);
}

/**
 * Why the proposal can't be merged now, the first that applies: it has conflicts, or with it the
 * draft is the same as the official version. `releaseDiff` is `diffSnapshots(official, after)`.
 */
function blockedBy(
  conflicts: readonly Conflict[],
  releaseDiff: SnapshotDiff,
  official: Version,
): string | null {
  if (conflicts.length === 1) {
    return (
      'Resolve the conflict first: remove the line that conflicts, or change the draft so it ' +
      'applies.'
    );
  }
  if (conflicts.length > 1) {
    return (
      `Resolve the ${conflicts.length} conflicts first: remove the lines that conflict, or ` +
      'change the draft so they apply.'
    );
  }
  if (isEmptyDiff(releaseDiff)) {
    return (
      'Nothing to release: with this proposal the draft is the same as ' +
      `version ${official.number}.`
    );
  }
  return null;
}

// --- Small helpers -----------------------------------------------------------------------------

/** The entry stored under `id`, ignoring what a record inherits (an id could say `constructor`). */
function own<T>(record: Readonly<Record<Id, T>>, id: Id): T | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}

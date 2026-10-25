import { diffSnapshots } from '../diff.js';
import type { SnapshotDiff } from '../diff.js';
import { derivedId } from '../ids-derived.js';
import type {
  Branch,
  Element,
  Gap,
  GapLabel,
  Id,
  JourneySnapshot,
  Proposal,
  Version,
} from '../types.js';

// Gaps (BRANCH-CONTRACT 2.6, decision B50; DECISION-CONTRACT 2.6, decision B61). A gap is a place
// where the shared branches say reality differs from the official version: an element they leave
// out, move, do differently or add. In M4 a branch that is in a proposal (`proposed`) still counts,
// so a gap stays until its branches are merged or declined. Gaps are computed, never stored, so
// they can't drift from the branches behind them, and their ids come from their key (`derivedId`),
// so they stay the same from one computation to the next.
//
// Pure: no clock, no randomness, no I/O, and the inputs are never mutated.

/** A shared or proposed branch with the snapshot it started from and the snapshot it ends in. */
export interface GapInput {
  branch: Branch;
  base: JourneySnapshot;
  after: JourneySnapshot;
}

/** A gap with the words a person needs to read it. */
export interface GapView {
  gap: Gap;
  /** From the official version, or the branch's own stage for a stage the branch adds. */
  stageName: string;
  /** The element's official title; for an `extra` gap, the first branch's element title. */
  title: string;
  /** The `authorRole` of each branch, in `branchIds` order. */
  roles: string[];
  /** `branchIds.length` has reached the journey's `gapThreshold`. */
  reachedThreshold: boolean;
  /**
   * The open proposals whose `branches` source names any branch behind the gap, by `createdAt`,
   * then id. Absent when there are none, and whenever `describeGaps` got no proposals.
   */
  proposalIds?: Id[];
  /** The gap's label (D33). Absent when it has none, and whenever `describeGaps` got no labels. */
  label?: string;
}

/** What `describeGaps` may add to each view: the proposals and the labels it knows of. */
export interface GapExtras {
  proposals?: readonly Proposal[];
  labels?: readonly GapLabel[];
}

// --- Similar titles ----------------------------------------------------------------------------

const STOPWORDS: ReadonlySet<string> = new Set([
  'a',
  'an',
  'the',
  'to',
  'of',
  'and',
  'or',
  'for',
  'with',
  'at',
  'in',
  'on',
  'by',
  'from',
  'about',
  'their',
  'them',
  'they',
  'it',
  'is',
]);

/** Words longer than this lose a trailing `s`, so `visits` becomes `visit` and `bus` stays `bus`. */
const PLURAL_MIN_LENGTH = 3;

/**
 * A title as comparable words: lower case; every character outside `a-z0-9` becomes a space; split
 * on spaces; the stopwords dropped; then a trailing `s` stripped from words longer than three
 * letters. The words keep their order and any repeats.
 */
export function normaliseTitle(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')
    .split(' ')
    .filter((word) => word !== '' && !STOPWORDS.has(word))
    .map((word) =>
      word.length > PLURAL_MIN_LENGTH && word.endsWith('s') ? word.slice(0, -1) : word,
    );
}

/**
 * Two titles are similar when the Jaccard index of their word sets (shared words over all words)
 * is at least 0.5, or when both sets are empty. Compared as `shared * 2 >= all`, so there is no
 * rounding at exactly one half.
 */
export function similarTitles(a: string, b: string): boolean {
  const left = new Set(normaliseTitle(a));
  const right = new Set(normaliseTitle(b));
  let shared = 0;
  for (const word of left) {
    if (right.has(word)) {
      shared += 1;
    }
  }
  const all = left.size + right.size - shared;
  return shared * 2 >= all;
}

// --- Collecting what the branches do -----------------------------------------------------------

/**
 * The element fields whose change makes a `differs` gap. Freshness, detail pages and sources
 * (D38) don't: they say where a step is written down and when it was checked, not how it runs.
 * B98: a step's status and its touchpoints do, since a step retired in practice or run through
 * another channel differs from the design; its picture, feeling and plannedFor don't, as a
 * picture illustrates and a feeling belongs to the people served (M9).
 */
const DIFFERS_FIELDS: ReadonlySet<string> = new Set([
  'type',
  'title',
  'description',
  'ownerRole',
  'agent',
  'childJourneyId',
  'status',
  'touchpointIds',
]);

/** A gap in the making: its key, what it is about, and the branches behind it so far. */
interface Candidate {
  key: string;
  kind: Gap['kind'];
  stageId: Id;
  elementId?: Id;
  /** Only on `extra`: the title of the element that started the cluster. */
  firstTitle?: string;
  branchIds: Id[];
}

/** One thing a branch does to an element of its base version. */
interface ElementHit {
  kind: 'missing' | 'moved' | 'differs';
  elementId: Id;
  /** The element's stage in the base. */
  stageId: Id;
}

function compareStrings(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

/**
 * The branches that count: shared or proposed (B61), on the official version, in `createdAt` then
 * id order. `computeGaps` and the titles `describeGaps` reads both start here, so they can't
 * disagree about which branches count.
 */
function countedInputs(official: Version, shared: readonly GapInput[]): GapInput[] {
  return shared
    .filter(
      ({ branch }) =>
        (branch.status === 'shared' || branch.status === 'proposed') &&
        branch.baseVersionId === official.id,
    )
    .sort(
      (a, b) =>
        compareStrings(a.branch.createdAt, b.branch.createdAt) ||
        compareStrings(a.branch.id, b.branch.id),
    );
}

/**
 * What a branch does to the elements of its base: removes, moves or changes them, or changes a
 * link between two of them. A link counts on its `from` element only when both of its ends are in
 * the base and still in the branch: a link that comes or goes only because one of its ends was
 * added or removed is covered by that element's `missing` or `extra` gap. A changed link is tested
 * as it was and as it is, separately, and counts on the `from` of each version that passes.
 */
function elementHits(
  base: JourneySnapshot,
  after: JourneySnapshot,
  diff: SnapshotDiff,
): ElementHit[] {
  const hits: ElementHit[] = [];
  for (const element of diff.elements.removed) {
    hits.push({ kind: 'missing', elementId: element.id, stageId: element.stageId });
  }
  for (const move of diff.elements.moved) {
    hits.push({ kind: 'moved', elementId: move.id, stageId: move.from.stageId });
  }
  for (const change of diff.elements.changed) {
    if (change.fields.some(({ field }) => DIFFERS_FIELDS.has(field))) {
      hits.push({ kind: 'differs', elementId: change.id, stageId: change.before.stageId });
    }
  }
  const links = [
    ...diff.links.added,
    ...diff.links.removed,
    ...diff.links.changed.flatMap((change) => [change.before, change.after]),
  ];
  for (const link of links) {
    const from = base.elements[link.from];
    const bothEndsStay = [link.from, link.to].every(
      (end) => base.elements[end] !== undefined && after.elements[end] !== undefined,
    );
    if (from !== undefined && bothEndsStay) {
      hits.push({ kind: 'differs', elementId: from.id, stageId: from.stageId });
    }
  }
  return hits;
}

/**
 * The stage an added element is clustered under: the stage's id when the official version has
 * that stage, else `new:` plus the stage's normalised name in the branch.
 */
function stageKeyOf(official: Version, after: JourneySnapshot, element: Element): string {
  if (official.snapshot.stages[element.stageId] !== undefined) {
    return element.stageId;
  }
  const name = after.stages[element.stageId]?.name ?? '';
  return `new:${normaliseTitle(name).join(' ')}`;
}

/** Adds the branch to the candidate once, however many times it does something to it. */
function credit(candidate: Candidate, branchId: Id): void {
  if (candidate.branchIds.at(-1) !== branchId) {
    candidate.branchIds.push(branchId);
  }
}

/** Every gap in the making, in the order they were first found. */
function collect(official: Version, shared: readonly GapInput[]): Candidate[] {
  const candidates = new Map<string, Candidate>();
  // The extra-step clusters of each stage key, in creation order.
  const clusters = new Map<string, Candidate[]>();

  for (const { branch, base, after } of countedInputs(official, shared)) {
    const diff = diffSnapshots(base, after);

    for (const hit of elementHits(base, after, diff)) {
      const key = `${hit.kind}:${hit.elementId}`;
      const candidate = candidates.get(key) ?? {
        key,
        kind: hit.kind,
        stageId: hit.stageId,
        elementId: hit.elementId,
        branchIds: [],
      };
      candidates.set(key, candidate);
      credit(candidate, branch.id);
    }

    for (const element of diff.elements.added) {
      const stageKey = stageKeyOf(official, after, element);
      const inStage = clusters.get(stageKey) ?? [];
      clusters.set(stageKey, inStage);
      const key = `extra:${stageKey}:${element.id}`;
      // Only the cluster's first title counts. The `candidates` lookup is for the same element id
      // arriving from two branches, which real ids never do; it keeps the gap ids unique anyway.
      let cluster =
        inStage.find((other) => similarTitles(other.firstTitle ?? '', element.title)) ??
        candidates.get(key);
      if (cluster === undefined) {
        cluster = {
          key,
          kind: 'extra',
          stageId: element.stageId,
          firstTitle: element.title,
          branchIds: [],
        };
        candidates.set(key, cluster);
        inStage.push(cluster);
      }
      credit(cluster, branch.id);
    }
  }
  return [...candidates.values()];
}

// --- Gaps, in order ----------------------------------------------------------------------------

/** Past every stage the official version has, so a stage the branches add sorts last. */
const NEW_STAGE_RANK = Number.MAX_SAFE_INTEGER;

/** Where a gap sits on the official grid, for sorting. */
interface Place {
  stage: number;
  /** 1 when the gap has no element on the official grid (an extra step): after the others. */
  noElement: number;
  lane: number;
  slot: number;
}

function gapIdOf(official: Version, key: string): Id {
  return derivedId(`gap:${official.journeyId}:${key}`);
}

function placeOf(official: Version, candidate: Candidate): Place {
  const { stages, elements, lanes } = official.snapshot;
  const element = candidate.elementId === undefined ? undefined : elements[candidate.elementId];
  return {
    stage: stages[candidate.stageId]?.order ?? NEW_STAGE_RANK,
    noElement: element === undefined ? 1 : 0,
    lane: element === undefined ? 0 : (lanes[element.laneId]?.order ?? 0),
    slot: element?.slot ?? 0,
  };
}

/** The gaps, most branches first, then in official stage order, element position and id. */
function toGaps(official: Version, candidates: readonly Candidate[]): Gap[] {
  return candidates
    .map((candidate) => ({
      place: placeOf(official, candidate),
      gap: {
        id: gapIdOf(official, candidate.key),
        journeyId: official.journeyId,
        stageId: candidate.stageId,
        ...(candidate.elementId === undefined ? {} : { elementId: candidate.elementId }),
        kind: candidate.kind,
        branchIds: [...candidate.branchIds],
      } satisfies Gap,
    }))
    .sort(
      (a, b) =>
        b.gap.branchIds.length - a.gap.branchIds.length ||
        a.place.stage - b.place.stage ||
        a.place.noElement - b.place.noElement ||
        a.place.lane - b.place.lane ||
        a.place.slot - b.place.slot ||
        compareStrings(a.gap.id, b.gap.id),
    )
    .map(({ gap }) => gap);
}

/**
 * The gaps the shared and proposed branches on the official version make (contract 2.6). Branches
 * that are neither, or that start from another version, are ignored: a branch stops counting when
 * it is merged or declined, and when a newer version is released (B61). Each gap lists its
 * branches once, in branch order (`createdAt`, then id), whatever order `shared` came in.
 */
export function computeGaps(official: Version, shared: readonly GapInput[]): Gap[] {
  return toGaps(official, collect(official, shared));
}

// --- Describing gaps ---------------------------------------------------------------------------

/** The first title of each `extra` gap's cluster, by gap id. */
function extraTitles(official: Version, shared: readonly GapInput[]): Map<Id, string> {
  const titles = new Map<Id, string>();
  for (const candidate of collect(official, shared)) {
    if (candidate.firstTitle !== undefined) {
      titles.set(gapIdOf(official, candidate.key), candidate.firstTitle);
    }
  }
  return titles;
}

/**
 * The open proposals whose source is branches, in `createdAt` then id order, each with the branches
 * it names. Decided proposals, and proposals from the assistant or a person, never show on a gap.
 */
function branchProposals(proposals: readonly Proposal[]): { id: Id; branchIds: ReadonlySet<Id> }[] {
  return proposals
    .filter((proposal) => proposal.status === 'open')
    .sort((a, b) => compareStrings(a.createdAt, b.createdAt) || compareStrings(a.id, b.id))
    .flatMap((proposal) =>
      proposal.source.kind === 'branches'
        ? [{ id: proposal.id, branchIds: new Set(proposal.source.branchIds) }]
        : [],
    );
}

/**
 * The label of each gap, by gap id. The store keeps one label per gap. Given several for the same
 * gap, the latest wins (`labelledAt`, then the text), so the order they arrive in doesn't matter.
 */
function labelsByGap(labels: readonly GapLabel[]): Map<Id, string> {
  const latest = new Map<Id, GapLabel>();
  for (const label of labels) {
    const current = latest.get(label.gapId);
    if (
      current === undefined ||
      (compareStrings(label.labelledAt, current.labelledAt) ||
        compareStrings(label.label, current.label)) > 0
    ) {
      latest.set(label.gapId, label);
    }
  }
  return new Map([...latest].map(([gapId, { label }]) => [gapId, label]));
}

/**
 * Adds names to gaps: the stage's name, the element's title, the roles behind the gap and whether
 * it has reached the journey's threshold. `branches` supplies the roles; `shared` supplies the
 * branch states for a new stage's name and for the first title of an `extra` gap. The views come
 * in the order of `gaps`.
 *
 * `extras` (M4, contract 2.6) adds each gap's `proposalIds` and `label`. Without it, or with
 * nothing in it that fits a gap, the views are exactly what M3 gave.
 */
export function describeGaps(
  official: Version,
  gaps: readonly Gap[],
  branches: readonly Branch[],
  shared: readonly GapInput[],
  extras?: GapExtras,
): GapView[] {
  const inputs = new Map<Id, GapInput>(shared.map((input) => [input.branch.id, input]));
  const roles = new Map<Id, string>(shared.map(({ branch }) => [branch.id, branch.authorRole]));
  for (const branch of branches) {
    roles.set(branch.id, branch.authorRole);
  }
  const firstTitles = gaps.some((gap) => gap.kind === 'extra')
    ? extraTitles(official, shared)
    : new Map<Id, string>();
  const proposals = branchProposals(extras?.proposals ?? []);
  const labelOf = labelsByGap(extras?.labels ?? []);

  return gaps.map((gap) => {
    const stageName =
      official.snapshot.stages[gap.stageId]?.name ??
      gap.branchIds
        .map((branchId) => inputs.get(branchId)?.after.stages[gap.stageId]?.name)
        .find((name) => name !== undefined) ??
      '';
    const title =
      gap.elementId === undefined
        ? (firstTitles.get(gap.id) ?? '')
        : (official.snapshot.elements[gap.elementId]?.title ?? '');
    const proposalIds = proposals
      .filter(({ branchIds }) => gap.branchIds.some((branchId) => branchIds.has(branchId)))
      .map(({ id }) => id);
    const label = labelOf.get(gap.id);
    return {
      gap,
      stageName,
      title,
      roles: gap.branchIds.flatMap((branchId) => {
        const role = roles.get(branchId);
        return role === undefined ? [] : [role];
      }),
      reachedThreshold: gap.branchIds.length >= official.snapshot.journey.gapThreshold,
      ...(proposalIds.length === 0 ? {} : { proposalIds }),
      ...(label === undefined ? {} : { label }),
    };
  });
}

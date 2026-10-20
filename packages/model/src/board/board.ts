import { computeGaps, describeGaps } from '../branches/gaps.js';
import type { GapInput, GapView } from '../branches/gaps.js';
import { branchSnapshot } from '../branches/state.js';
import { proposalState, sortProposals } from '../decisions/inbox.js';
import type { ProposalState } from '../decisions/inbox.js';
import { notFound } from '../errors.js';
import { metricHealth } from '../health.js';
import type { HealthStatus } from '../health.js';
import type {
  Branch,
  BoardNarrative,
  CommandError,
  Decision,
  GapLabel,
  Id,
  Investigation,
  JourneyRecords,
  JourneySnapshot,
  Metric,
  Outcome,
  Proposal,
  Stage,
  Version,
  WorkspaceState,
} from '../types.js';
import { officialVersion } from '../workspace.js';

// The board page's data (DECISION-CONTRACT 2.7, decision B62): everything one journey's board
// shows, in one projection, so the page and `get_board_data` never disagree. It reads the official
// version (the draft when there is none) for metrics and gaps, and the decision flow for the rest.
//
// Pure: no clock, no randomness, no I/O, and the inputs are never mutated. Items in the result
// that the input already holds (proposals, decisions, investigations, the narrative) are the
// input's own objects.

/** The most metrics the board shows for each of people and the business. */
const MAX_METRICS = 3;
/** The most gaps the board lists; `gapCount` says how many there are in all. */
const MAX_GAPS = 5;
/** The most decisions the board lists. */
const MAX_DECISIONS = 5;

/** A metric on the board, with the outcome it measures and where it stands against its target. */
export interface BoardMetric {
  metricId: Id;
  name: string;
  unit: string;
  synthetic: boolean;
  /** The statement of the outcome the metric measures. */
  outcome: string;
  /** The name of that outcome's stage. */
  stageName: string;
  status: HealthStatus;
  /** Present when the metric has a data point. */
  latest?: { at: string; value: number };
  /** Present when the metric has a target. */
  threshold?: { op: '<' | '>'; value: number };
}

/** A decision with the words and the version number the board needs to show it. */
export interface BoardDecision {
  decision: Decision;
  proposalTitle: string;
  /** The number of the version a merge released; absent for other decisions. */
  versionNumber?: number;
}

export interface BoardData {
  journey: { id: Id; name: string; serviceName: string };
  /** The official version; null when the journey has none yet. */
  official: { id: Id; number: number; releasedAt: string } | null;
  narrative: BoardNarrative | null;
  /** At most three each. */
  metrics: { person: BoardMetric[]; business: BoardMetric[] };
  /** The top five, with their proposals and labels. */
  gaps: GapView[];
  /** All the gaps, not only the five listed. */
  gapCount: number;
  /** Open and reporting. */
  investigations: Investigation[];
  /** Open proposals, in inbox order. */
  waiting: { proposal: Proposal; state: ProposalState }[];
  /** At most five, newest first. */
  lastDecisions: BoardDecision[];
}

export interface BoardInput {
  state: WorkspaceState;
  journeyId: Id;
  /** The branches the reader may see, of any journey. */
  branches: readonly Branch[];
  proposals: readonly Proposal[];
  decisions: readonly Decision[];
  investigations: readonly Investigation[];
  narrative: BoardNarrative | null;
  labels: readonly GapLabel[];
}

function compareStrings(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

/** `record[id]`, but only for a key the record owns, so an id like `constructor` finds nothing. */
function lookup<T>(record: Readonly<Record<Id, T>>, id: Id): T | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}

// --- Metrics -----------------------------------------------------------------------------------

/** An outcome with its stage. */
interface PlacedOutcome {
  outcome: Outcome;
  stage: Stage;
}

/**
 * The outcomes in stage order (`order`, then id), then outcome id. Invariant 8 keeps every outcome
 * on a stage that exists; one that isn't has nothing to say on the board and is left out.
 */
function placedOutcomes(snapshot: JourneySnapshot): PlacedOutcome[] {
  return Object.values(snapshot.outcomes)
    .flatMap((outcome) => {
      const stage = lookup(snapshot.stages, outcome.stageId);
      return stage === undefined ? [] : [{ outcome, stage }];
    })
    .sort(
      (a, b) =>
        a.stage.order - b.stage.order ||
        compareStrings(a.stage.id, b.stage.id) ||
        compareStrings(a.outcome.id, b.outcome.id),
    );
}

function boardMetric(metric: Metric, { outcome, stage }: PlacedOutcome): BoardMetric {
  const { status, latest } = metricHealth(metric);
  const { threshold } = metric;
  return {
    metricId: metric.id,
    name: metric.name,
    unit: metric.unit,
    synthetic: metric.synthetic,
    outcome: outcome.statement,
    stageName: stage.name,
    status,
    ...(latest === undefined ? {} : { latest }),
    ...(threshold === undefined ? {} : { threshold: { op: threshold.op, value: threshold.value } }),
  };
}

/**
 * The first three metrics of the outcomes at one level: walking the outcomes in order, each
 * outcome's metric ids in list order, skipping ids that aren't in the records and ids already
 * taken at this level. A metric that two levels name shows at both, under each one's outcome.
 */
function metricsAt(
  placed: readonly PlacedOutcome[],
  records: JourneyRecords,
  level: Outcome['level'],
): BoardMetric[] {
  const metrics: BoardMetric[] = [];
  const taken = new Set<Id>();
  for (const entry of placed) {
    if (entry.outcome.level !== level) {
      continue;
    }
    for (const metricId of entry.outcome.metricIds) {
      if (metrics.length === MAX_METRICS) {
        return metrics;
      }
      const metric = taken.has(metricId) ? undefined : lookup(records.metrics, metricId);
      if (metric !== undefined) {
        taken.add(metricId);
        metrics.push(boardMetric(metric, entry));
      }
    }
  }
  return metrics;
}

// --- Gaps --------------------------------------------------------------------------------------

/**
 * The journey's gaps on the official version, with the proposals and labels that belong to them.
 * Only shared and proposed branches of this journey on the official version count (B61), the rule
 * `computeGaps` applies too; picking them here saves working out the state of the others. A branch
 * whose state can't be worked out (which the store prevents) is left out.
 */
function boardGaps(input: BoardInput, official: Version): { gaps: GapView[]; gapCount: number } {
  const { state, journeyId } = input;
  const counted = input.branches.filter(
    (branch) =>
      branch.journeyId === journeyId &&
      branch.baseVersionId === official.id &&
      (branch.status === 'shared' || branch.status === 'proposed'),
  );
  const inputs = counted.flatMap((branch): GapInput[] => {
    const built = branchSnapshot(state, branch);
    return built.ok ? [{ branch, base: built.base, after: built.snapshot }] : [];
  });
  const all = computeGaps(official, inputs);
  return {
    gaps: describeGaps(official, all.slice(0, MAX_GAPS), counted, inputs, {
      proposals: input.proposals.filter((proposal) => proposal.journeyId === journeyId),
      labels: input.labels.filter((label) => label.journeyId === journeyId),
    }),
    gapCount: all.length,
  };
}

// --- The decision flow -------------------------------------------------------------------------

/** The journey's open and reporting investigations: due soonest first, none due last. */
function activeInvestigations(
  investigations: readonly Investigation[],
  journeyId: Id,
): Investigation[] {
  return investigations
    .filter(
      (investigation) =>
        investigation.journeyId === journeyId &&
        (investigation.status === 'open' || investigation.status === 'reporting'),
    )
    .sort(
      (a, b) =>
        Number(a.dueAt === undefined) - Number(b.dueAt === undefined) ||
        compareStrings(a.dueAt ?? '', b.dueAt ?? '') ||
        compareStrings(a.openedAt, b.openedAt) ||
        compareStrings(a.id, b.id),
    );
}

/**
 * The decisions on the journey's proposals, newest first (`decidedAt`, then id, both descending,
 * as the store lists them), at most five. A decision whose proposal isn't in `proposals` has no
 * journey to belong to, so it isn't here.
 */
function recentDecisions(
  state: WorkspaceState,
  journeyId: Id,
  proposals: readonly Proposal[],
  decisions: readonly Decision[],
): BoardDecision[] {
  const titles = new Map<Id, string>(
    proposals
      .filter((proposal) => proposal.journeyId === journeyId)
      .map((proposal): [Id, string] => [proposal.id, proposal.title]),
  );
  return decisions
    .flatMap((decision) => {
      const proposalTitle = titles.get(decision.proposalId);
      return proposalTitle === undefined ? [] : [{ decision, proposalTitle }];
    })
    .sort(
      (a, b) =>
        compareStrings(b.decision.decidedAt, a.decision.decidedAt) ||
        compareStrings(b.decision.id, a.decision.id),
    )
    .slice(0, MAX_DECISIONS)
    .map(({ decision, proposalTitle }) => {
      const version =
        decision.versionId === undefined ? undefined : lookup(state.versions, decision.versionId);
      return {
        decision,
        proposalTitle,
        ...(version === undefined ? {} : { versionNumber: version.number }),
      };
    });
}

// --- The board ---------------------------------------------------------------------------------

/**
 * Everything the board page shows for one journey (contract 2.7). Fails with `NOT_FOUND` for a
 * journey the workspace doesn't have.
 *
 * The blueprint is the official version's snapshot, or the draft when there is no official
 * version; with none there are no gaps either, since gaps are measured against it.
 */
export function boardData(
  input: BoardInput,
): { ok: true; board: BoardData } | { ok: false; error: CommandError } {
  const { state, journeyId, proposals, decisions, investigations } = input;
  const journey = lookup(state.journeys, journeyId);
  if (journey === undefined) {
    return notFound('journey', journeyId);
  }
  const official = officialVersion(state, journeyId);
  const blueprint = official?.snapshot ?? journey.draft;
  const placed = placedOutcomes(blueprint);
  const { gaps, gapCount } =
    official === undefined ? { gaps: [], gapCount: 0 } : boardGaps(input, official);

  return {
    ok: true,
    board: {
      journey: {
        id: journeyId,
        name: blueprint.journey.name,
        serviceName: lookup(state.services, blueprint.journey.serviceId)?.name ?? '',
      },
      official:
        official === undefined
          ? null
          : { id: official.id, number: official.number, releasedAt: official.releasedAt },
      narrative: input.narrative,
      metrics: {
        person: metricsAt(placed, journey.records, 'person'),
        business: metricsAt(placed, journey.records, 'business'),
      },
      gaps,
      gapCount,
      investigations: activeInvestigations(investigations, journeyId),
      waiting: sortProposals(
        proposals.filter(
          (proposal) => proposal.journeyId === journeyId && proposal.status === 'open',
        ),
      ).map((proposal) => ({
        proposal,
        state: proposalState(proposal, decisions, investigations),
      })),
      lastDecisions: recentDecisions(state, journeyId, proposals, decisions),
    },
  };
}

import { LOCAL_USER } from '@journeymapper/model';
import type {
  Actor,
  Branch,
  Command,
  Decision,
  Gap,
  Id,
  LintRule,
  RecordCommand,
} from '@journeymapper/model';

import { seedId } from './ids.js';

// The seed is a plan: typed commands in the order they are applied, plus the lint warnings the
// plan is meant to produce. Building a plan touches no store and no clock, so the same context
// always gives the same plan. Loading it is the seed loader's job (task M0-13).

/** What a seed builder needs from the outside world: ids, timestamps and who is acting. */
export interface SeedContext {
  /** A deterministic id for a readable key such as `stage.access-care`. */
  id: (key: string) => Id;
  /** An ISO UTC datetime, that many days before `now`. */
  at: (daysAgo: number) => string;
  /** Who made the changes: the single local user. */
  actor: Actor;
}

export interface SeedJourney {
  /** A short name the plan's other parts use to refer to this journey: `frailty` or `medicines`. */
  key: string;
  journey: { id: Id; serviceId: Id; name: string; gapThreshold?: number };
  /** Applied before the commands. */
  records: RecordCommand[];
  /** Applied in order, one log entry each. */
  commands: Command[];
}

/** One lint warning the seed is meant to produce, named by the readable key of its target. */
export interface ExpectedLint {
  journeyKey: string;
  rule: LintRule;
  targetKey: string;
}

/** Version 1 of a journey. The loader releases it after the journey's commands. */
export interface SeedVersion {
  journeyKey: string;
  id: Id;
  note: string;
}

/**
 * What a branch is meant to add, remove, change and move, written by hand as an oracle for the
 * diff. Each entry is the readable key passed to `ctx.id`, for elements and for links. `changed`
 * leaves out elements whose only change is freshness.
 */
export interface SeedBranchDiff {
  added: string[];
  removed: string[];
  changed: string[];
  moved: string[];
}

/** A branch to load on a journey's version 1. A pending account has no `expectedDiff`. */
export interface SeedBranch {
  key: string;
  journeyKey: string;
  branch: Branch;
  expectedDiff?: SeedBranchDiff;
}

/**
 * One gap the shared branches are meant to make, written by hand. `elementKey` is absent for an
 * extra step. `branchKeys` follow branch order: by `createdAt`, then id.
 */
export interface ExpectedGap {
  kind: Gap['kind'];
  elementKey?: string;
  stageKey: string;
  branchKeys: string[];
}

/**
 * The history of the decision flow, written to the store after the branches (DECISION-CONTRACT 7):
 * a past release of the medicines journey, an open proposal from Claude on the frailty journey and
 * an open investigation on one of its gaps. `journeyKey` names a journey of the plan, like
 * `SeedVersion.journeyKey`. Every timestamp is the seed's `now`, bar the investigation's due date.
 */
export interface SeedFlow {
  pastRelease: {
    journeyKey: string;
    /** What a coordinator changed in the journey's draft after version 1, one log entry each. */
    commands: Command[];
    /** A person's proposal to release the draft (B59): it carries no commands of its own. */
    proposal: { id: Id; title: string; rationale: string; createdAt: string };
    /** The merge: it releases the next version of the journey and links it to this decision. */
    decision: {
      id: Id;
      rationale: string;
      loop: Decision['loop'];
      note: string;
      decidedAt: string;
    };
    /** Version 2 of the journey. */
    versionId: Id;
    /** Version 1 to version 2, written by hand as an oracle, in the readable keys of the plan. */
    expectedDiff: SeedBranchDiff;
  };
  openProposal: {
    journeyKey: string;
    id: Id;
    title: string;
    rationale: string;
    /** Real commands against version 1. */
    commands: Command[];
    evidenceIds: Id[];
    /** The MCP client that filed it, as the store records it. */
    client: string;
    createdAt: string;
  };
  investigation: {
    id: Id;
    journeyKey: string;
    /** A gap of `SeedPlan.expectedGaps`, with the id `computeGaps` gives it. */
    gapId: Id;
    elementId: Id;
    hypothesis: string;
    ownerRole: string;
    openedAt: string;
    dueAt: string;
  };
}

export interface SeedPlan {
  service: { id: Id; name: string; audience: string };
  /** Every journey is created before any command runs, so a child journey can be attached. */
  journeys: SeedJourney[];
  expectedLint: ExpectedLint[];
  /** Version 1 of each journey, released after its commands and before any branch is inserted. */
  versions: SeedVersion[];
  branches: SeedBranch[];
  expectedGaps: ExpectedGap[];
  /** The decision flow's history: a past release, an open proposal and an open investigation. */
  flow: SeedFlow;
}

const MS_PER_DAY = 86_400_000;

/** Makes the context for a seed built "now". Everything but the timestamps is independent of `now`. */
export function createSeedContext(now: string): SeedContext {
  const nowMs = Date.parse(now);
  if (Number.isNaN(nowMs)) {
    throw new RangeError(`The seed needs an ISO date and time for "now", but got "${now}".`);
  }
  return {
    id: seedId,
    at: (daysAgo) => new Date(nowMs - daysAgo * MS_PER_DAY).toISOString(),
    actor: LOCAL_USER,
  };
}

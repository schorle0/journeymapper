// Lint: the seven warnings of docs/MODEL-CONTRACT.md section 6, plus the readings in DECISIONS.md
// B10 and B11, the two that D38 adds (docs/CONTEXT-CONTRACT.md section 3.1), and M8's
// `step-at-risk` (docs/VISUAL-CONTRACT.md section 2.4). Warnings only, never blocking.
//
// `lint` is pure. It reads no clock (the caller passes `now`), does no I/O and never changes its
// inputs. The same input always gives the same array: rules in the order of `LINT_RULES`, and
// within a rule the stages by `order`, the elements by their stage's order, then their lane's
// order, then slot, and the hard limits by their position in the purpose. Ids break any tie.

import type {
  Element,
  Evidence,
  EvidenceStrength,
  Id,
  JourneySnapshot,
  LintIssue,
  LintRule,
  Stage,
} from './types.js';

/** How long an element can go without being verified before it is flagged. */
export const DEFAULT_NOT_VERIFIED_DAYS = 90;

/** Every rule, in the order their warnings appear in the result. */
export const LINT_RULES: readonly LintRule[] = Object.freeze([
  'stage-without-intended-outcome',
  'element-without-owner',
  'decision-on-weak-evidence',
  'element-not-verified',
  'handoff-without-link',
  'agent-without-escalation',
  'hard-limit-unattached',
  'source-stale',
  'agent-free-under-hard-limit',
  'step-at-risk',
] satisfies LintRule[]);

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Strengths that back a decision. Assumption and anecdote do not.
const STRONG_STRENGTHS: ReadonlySet<EvidenceStrength> = new Set([
  'qualitative',
  'quantitative',
  'tested',
]);
const WEAK_STRENGTHS = ['assumption', 'anecdote'] as const satisfies readonly EvidenceStrength[];

/** What every rule reads, worked out once per call. */
interface LintInput {
  snapshot: JourneySnapshot;
  stages: Stage[]; // by order
  elements: Element[]; // by stage order, lane order, then slot
  strengthsByTarget: Map<Id, Set<EvidenceStrength>>; // evidence strengths per attachedTo id
  handoffSources: Set<Id>; // elements with an outgoing link of kind handoff or flow
  nowMs: number;
  maxAgeMs: number;
}

export function lint(
  snapshot: JourneySnapshot,
  ctx: { evidence: Record<Id, Evidence>; now: string; notVerifiedDays?: number },
): LintIssue[] {
  const notVerifiedDays = ctx.notVerifiedDays ?? DEFAULT_NOT_VERIFIED_DAYS;
  const input: LintInput = {
    snapshot,
    stages: sortedStages(snapshot),
    elements: sortedElements(snapshot),
    strengthsByTarget: strengthsByTarget(ctx.evidence),
    handoffSources: handoffSources(snapshot),
    nowMs: Date.parse(ctx.now),
    maxAgeMs: notVerifiedDays * MS_PER_DAY,
  };
  return LINT_RULES.flatMap((rule) => CHECKS[rule](input));
}

// --- The rules ---------------------------------------------------------------------------------

const CHECKS: Record<LintRule, (input: LintInput) => LintIssue[]> = {
  'stage-without-intended-outcome': ({ stages }) =>
    stages
      .filter((stage) => isBlank(stage.intendedOutcome))
      .map((stage) =>
        warning(
          'stage-without-intended-outcome',
          'stage',
          stage.id,
          `The stage ${quoted(stage.name)} has no intended outcome. Say what this stage should achieve.`,
        ),
      ),

  'element-without-owner': ({ elements }) =>
    elements
      .filter((element) => element.ownerRole === undefined || isBlank(element.ownerRole))
      .map((element) =>
        warning(
          'element-without-owner',
          'element',
          element.id,
          `${quoted(element.title)} has no owner role. Say which role is responsible for it.`,
        ),
      ),

  'decision-on-weak-evidence': ({ elements, strengthsByTarget }) =>
    elements
      .filter((element) => element.type === 'decision')
      .flatMap((element) => {
        const strengths = strengthsByTarget.get(element.id);
        if (strengths !== undefined && [...strengths].some((s) => STRONG_STRENGTHS.has(s))) {
          return [];
        }
        const weak = WEAK_STRENGTHS.filter((strength) => strengths?.has(strength) === true);
        const reason =
          weak.length === 0
            ? 'is a decision with no evidence behind it. Add evidence or test it.'
            : `is a decision backed only by ${weak.join(' and ')}. Add stronger evidence or test it.`;
        return [
          warning(
            'decision-on-weak-evidence',
            'element',
            element.id,
            `${quoted(element.title)} ${reason}`,
          ),
        ];
      }),

  'element-not-verified': ({ elements, nowMs, maxAgeMs }) =>
    elements.flatMap((element) => {
      // An unreadable timestamp gives NaN, and NaN is never greater than the limit.
      const ageMs = nowMs - Date.parse(element.freshness.verifiedAt);
      if (!(ageMs > maxAgeMs)) {
        return [];
      }
      const days = Math.floor(ageMs / MS_PER_DAY);
      return [
        warning(
          'element-not-verified',
          'element',
          element.id,
          `${quoted(element.title)} hasn't been verified for ${days} ${days === 1 ? 'day' : 'days'}. Ask its owner to confirm it still holds.`,
        ),
      ];
    }),

  'handoff-without-link': ({ elements, handoffSources }) =>
    elements
      .filter((element) => element.type === 'handoff' && !handoffSources.has(element.id))
      .map((element) =>
        warning(
          'handoff-without-link',
          'element',
          element.id,
          `The handoff ${quoted(element.title)} doesn't lead to anything. Link it to the element that receives it.`,
        ),
      ),

  'agent-without-escalation': ({ elements }) =>
    elements
      .filter((element) => element.agent !== undefined && isBlank(element.agent.escalatesTo))
      .map((element) =>
        warning(
          'agent-without-escalation',
          'element',
          element.id,
          `The agent on ${quoted(element.title)} has no escalation. Say who it hands over to when it can't carry on.`,
        ),
      ),

  // Ids that match no element or stage in this snapshot are skipped (contract section 5).
  'hard-limit-unattached': ({ snapshot }) =>
    (snapshot.purpose?.hardLimits ?? [])
      .filter(
        (limit) =>
          !limit.appliesTo.some(
            (id) => Object.hasOwn(snapshot.elements, id) || Object.hasOwn(snapshot.stages, id),
          ),
      )
      .map((limit) =>
        warning(
          'hard-limit-unattached',
          'hardLimit',
          limit.id,
          `The hard limit ${quoted(limit.text)} applies to nothing in this journey. Attach it to the stages or elements it governs.`,
        ),
      ),

  // One warning per stale source, in the order the element lists them. The same comparison as
  // `element-not-verified`, so a source and its element go stale by the same rule.
  'source-stale': ({ elements, nowMs, maxAgeMs }) =>
    elements.flatMap((element) =>
      (element.sources ?? []).flatMap((source) => {
        const ageMs = nowMs - Date.parse(source.freshness.verifiedAt);
        if (!(ageMs > maxAgeMs)) {
          return [];
        }
        const days = Math.floor(ageMs / MS_PER_DAY);
        return [
          warning(
            'source-stale',
            'element',
            element.id,
            `The source ${quoted(source.label)} on ${quoted(element.title)} hasn't been checked for ${days} ${days === 1 ? 'day' : 'days'}. Check that it still holds, then mark it as checked.`,
          ),
        ];
      }),
    ),

  // Only an agent that acts without a person on each step (`delegated` or `autonomous`) is free.
  // A limit counts once, whether it names the element, its stage or both.
  'agent-free-under-hard-limit': ({ snapshot, elements }) => {
    const hardLimits = snapshot.purpose?.hardLimits ?? [];
    return elements.flatMap((element) => {
      const authority = element.agent?.authority;
      if (authority !== 'delegated' && authority !== 'autonomous') {
        return [];
      }
      const applying = hardLimits.filter(
        (limit) =>
          limit.appliesTo.includes(element.id) || limit.appliesTo.includes(element.stageId),
      );
      const [first] = applying;
      if (first === undefined) {
        return [];
      }
      const single = applying.length === 1;
      const subject = single
        ? `the hard limit ${quoted(first.text)} applies`
        : `${applying.length} hard limits apply`;
      return [
        warning(
          'agent-free-under-hard-limit',
          'element',
          element.id,
          `The agent on ${quoted(element.title)} has ${authority} authority, and ${subject} to it. Check it stays within ${single ? 'the limit' : 'the limits'}, or lower its authority.`,
        ),
      ];
    });
  },

  // M8: one warning per step whose status is at risk, in position order.
  'step-at-risk': ({ elements }) =>
    elements
      .filter((element) => element.status === 'atRisk')
      .map((element) =>
        warning('step-at-risk', 'element', element.id, `${quoted(element.title)} is at risk.`),
      ),
};

// --- Helpers -----------------------------------------------------------------------------------

function warning(
  rule: LintRule,
  targetKind: LintIssue['targetKind'],
  targetId: Id,
  message: string,
): LintIssue {
  return { rule, severity: 'warning', targetKind, targetId, message };
}

/** Blank means empty after trimming. */
function isBlank(text: string): boolean {
  return text.trim().length === 0;
}

function quoted(name: string): string {
  return `"${name}"`;
}

function compare(a: number | string, b: number | string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function sortedStages(snapshot: JourneySnapshot): Stage[] {
  return Object.values(snapshot.stages).toSorted(
    (a, b) => compare(a.order, b.order) || compare(a.id, b.id),
  );
}

// An element whose stage or lane is missing (a snapshot that breaks an invariant) sorts last.
function sortedElements(snapshot: JourneySnapshot): Element[] {
  const stageOrder = (element: Element): number =>
    snapshot.stages[element.stageId]?.order ?? Number.POSITIVE_INFINITY;
  const laneOrder = (element: Element): number =>
    snapshot.lanes[element.laneId]?.order ?? Number.POSITIVE_INFINITY;
  return Object.values(snapshot.elements).toSorted(
    (a, b) =>
      compare(stageOrder(a), stageOrder(b)) ||
      compare(laneOrder(a), laneOrder(b)) ||
      compare(a.slot, b.slot) ||
      compare(a.id, b.id),
  );
}

function strengthsByTarget(evidence: Record<Id, Evidence>): Map<Id, Set<EvidenceStrength>> {
  const index = new Map<Id, Set<EvidenceStrength>>();
  for (const item of Object.values(evidence)) {
    const strengths = index.get(item.attachedTo) ?? new Set<EvidenceStrength>();
    strengths.add(item.strength);
    index.set(item.attachedTo, strengths);
  }
  return index;
}

function handoffSources(snapshot: JourneySnapshot): Set<Id> {
  const sources = new Set<Id>();
  for (const link of Object.values(snapshot.links)) {
    if (link.kind === 'handoff' || link.kind === 'flow') {
      sources.add(link.from);
    }
  }
  return sources;
}

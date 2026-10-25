// Audit: lint's warnings ranked by what to fix first, each with a fixed sentence on what to do
// about it (docs/CONTEXT-CONTRACT.md section 3.2, DECISIONS.md B84). It adds no checks of its own:
// every finding is one lint warning, so the app, Claude and `lint_blueprint` never disagree about
// what is wrong.
//
// `audit` is pure. It reads no clock (the caller passes `now`), does no I/O and never changes its
// inputs. The same input always gives the same array: findings by tier, then by the rule's order
// within the tier below, then in lint's own order.

import { lint } from './lint.js';
import type {
  AuditFinding,
  Id,
  JourneyRecords,
  JourneySnapshot,
  LintIssue,
  LintRule,
} from './types.js';

interface Tier {
  tier: AuditFinding['tier'];
  tierName: AuditFinding['tierName'];
  rules: readonly LintRule[];
}

/** The tiers, first to fix first, each with its rules in the order they are listed. */
const TIERS: readonly Tier[] = [
  {
    tier: 1,
    tierName: 'Agents and hard limits',
    rules: ['agent-without-escalation', 'agent-free-under-hard-limit', 'hard-limit-unattached'],
  },
  {
    tier: 2,
    tierName: 'Ownership and hand-offs',
    rules: [
      'element-without-owner',
      'handoff-without-link',
      'decision-on-weak-evidence',
      'step-at-risk', // M8 (VISUAL-CONTRACT 2.4): after the existing tier-2 rules
    ],
  },
  {
    tier: 3,
    tierName: 'Freshness',
    rules: ['source-stale', 'element-not-verified'],
  },
  {
    tier: 4,
    tierName: 'Tidiness',
    rules: ['stage-without-intended-outcome'],
  },
];

/** What to do about each rule's warning: one plain sentence, the same every time. */
const FIXES: Record<LintRule, string> = {
  'agent-without-escalation': 'Name the role the agent escalates to.',
  'agent-free-under-hard-limit':
    'Check the agent stays within the hard limit, or lower its authority.',
  'hard-limit-unattached': 'Attach the hard limit to the stages or steps it governs.',
  'element-without-owner': 'Name the role responsible for this step.',
  'handoff-without-link': 'Link the handoff to the step that receives it.',
  'decision-on-weak-evidence': 'Add stronger evidence, or test the decision.',
  'source-stale': 'Check the source still holds, then mark it as checked.',
  'element-not-verified': 'Ask the owner to confirm the step still holds.',
  'stage-without-intended-outcome': 'Say what the stage should achieve.',
  'step-at-risk': 'Find out why, and open an investigation if it needs one.',
};

/**
 * Every lint warning of the journey, ranked. It takes what `lint` takes: the snapshot, the
 * journey's records (lint reads their evidence), the time to judge freshness against, and
 * optionally `notVerifiedDays` (90 unless told otherwise). There is one finding for each warning,
 * so the count always equals lint's.
 */
export function audit(
  snapshot: JourneySnapshot,
  records: JourneyRecords,
  now: string,
  options: { notVerifiedDays?: number } = {},
): AuditFinding[] {
  const issues = lint(snapshot, {
    evidence: records.evidence,
    now,
    notVerifiedDays: options.notVerifiedDays,
  });
  const byRule = new Map<LintRule, LintIssue[]>();
  for (const issue of issues) {
    const same = byRule.get(issue.rule);
    if (same === undefined) {
      byRule.set(issue.rule, [issue]);
    } else {
      same.push(issue);
    }
  }
  return TIERS.flatMap(({ tier, tierName, rules }) =>
    rules.flatMap((rule) =>
      (byRule.get(rule) ?? []).map((issue): AuditFinding => ({
        tier,
        tierName,
        rule,
        message: issue.message,
        fix: FIXES[rule],
        target: target(issue),
      })),
    ),
  );
}

function target(issue: LintIssue): { kind: LintIssue['targetKind']; id: Id } {
  return { kind: issue.targetKind, id: issue.targetId };
}

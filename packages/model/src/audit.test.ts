import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { audit } from './audit.js';
import { LINT_RULES, lint } from './lint.js';
import { JourneySnapshotSchema } from './schemas/index.js';
import { emptyRecords } from './snapshot.js';
import {
  arbIntents,
  deepFreeze,
  emptyJourneySnapshot,
  FIXED_AT,
  fixedActor,
  fixtureId,
  IDS,
  mustApplyAll,
  runIntents,
  SOURCE_IDS,
  sourcedJourneySnapshot,
  STALE_CHECKED_AT,
} from './testing/index.js';
import type {
  AuditFinding,
  Command,
  EvidenceStrength,
  Id,
  JourneyRecords,
  JourneySnapshot,
  LintRule,
} from './types.js';

const NOW = FIXED_AT;
const DAY_MS = 24 * 60 * 60 * 1000;
const staleFreshness = { verifiedAt: STALE_CHECKED_AT, verifiedBy: fixedActor };

// --- A journey that triggers every rule --------------------------------------------------------

// The two hard limits that apply to nothing. Their ids run against their positions, so a sort by
// id (rather than lint's order) would swap them.
const UNATTACHED_LIMITS = {
  nowhere: fixtureId(701),
  unknown: fixtureId(700),
};
const ASSESS_LIMIT = fixtureId(702);

/**
 * The sourced fixture journey, changed so every one of the ten rules fires, most of them more
 * than once:
 *
 *   Arrive   (blank outcome)  Arrive on the ward (stale), Admission check (stale, at risk)
 *   Assess                    Ready to go home? (decision, stale source), Book transport
 *                             (handoff, delegated agent, no owner, no link, at risk),
 *                             Draft the discharge letter (autonomous agent, no escalation)
 *   Go home  (blank outcome)  Leave the ward (no owner, stale source)
 *
 * Two hard limits apply to nothing, and a third applies to the Assess stage, so Book transport
 * has one hard limit over it and the letter drafter has two.
 */
const everyRuleCommands: Command[] = [
  { type: 'setIntendedOutcome', stageId: IDS.stages.arrive, intendedOutcome: '' },
  { type: 'setIntendedOutcome', stageId: IDS.stages.goHome, intendedOutcome: '  ' },
  { type: 'verifyElement', elementId: IDS.elements.admissionCheck, freshness: staleFreshness },
  { type: 'verifyElement', elementId: IDS.elements.arriveOnWard, freshness: staleFreshness },
  { type: 'unlinkElements', linkId: IDS.links.transportToLeave },
  {
    type: 'bindAgent',
    elementId: IDS.elements.bookTransport,
    binding: {
      agentName: 'Transport booker',
      authority: 'delegated',
      escalatesTo: '',
      accountableRole: 'Discharge coordinator',
    },
  },
  {
    type: 'bindAgent',
    elementId: IDS.elements.draftLetter,
    binding: {
      agentName: 'Discharge letter drafter',
      authority: 'autonomous',
      escalatesTo: ' ',
      accountableRole: 'Consultant',
    },
  },
  {
    type: 'addHardLimit',
    hardLimit: {
      id: UNATTACHED_LIMITS.nowhere,
      text: 'Nobody goes home on a Friday night.',
      appliesTo: [],
    },
  },
  {
    type: 'addHardLimit',
    hardLimit: {
      id: UNATTACHED_LIMITS.unknown,
      text: 'Records are shared only with consent.',
      appliesTo: [fixtureId(999)],
    },
  },
  {
    type: 'addHardLimit',
    hardLimit: {
      id: ASSESS_LIMIT,
      text: 'Nothing is booked without a named carer.',
      appliesTo: [IDS.stages.assess],
    },
  },
  {
    type: 'updateSource',
    sourceId: SOURCE_IDS.dischargePolicy,
    patch: { freshness: staleFreshness },
  },
  // M8: two steps at risk, given in the opposite order to the one lint reports them in.
  { type: 'updateElement', elementId: IDS.elements.bookTransport, patch: { status: 'atRisk' } },
  { type: 'updateElement', elementId: IDS.elements.admissionCheck, patch: { status: 'atRisk' } },
];

const everyRuleSnapshot: JourneySnapshot = deepFreeze(
  mustApplyAll(sourcedJourneySnapshot, everyRuleCommands),
);

const element = (id: Id): AuditFinding['target'] => ({ kind: 'element', id });

const T1 = 'Agents and hard limits';
const T2 = 'Ownership and hand-offs';
const T3 = 'Freshness';
const T4 = 'Tidiness';

/** What `audit` must give for the journey above, finding by finding. */
const EXPECTED: [
  AuditFinding['tier'],
  AuditFinding['tierName'],
  LintRule,
  AuditFinding['target'],
][] = [
  [1, T1, 'agent-without-escalation', element(IDS.elements.bookTransport)],
  [1, T1, 'agent-without-escalation', element(IDS.elements.draftLetter)],
  [1, T1, 'agent-free-under-hard-limit', element(IDS.elements.bookTransport)],
  [1, T1, 'agent-free-under-hard-limit', element(IDS.elements.draftLetter)],
  [1, T1, 'hard-limit-unattached', { kind: 'hardLimit', id: UNATTACHED_LIMITS.nowhere }],
  [1, T1, 'hard-limit-unattached', { kind: 'hardLimit', id: UNATTACHED_LIMITS.unknown }],
  [2, T2, 'element-without-owner', element(IDS.elements.bookTransport)],
  [2, T2, 'element-without-owner', element(IDS.elements.leaveWard)],
  [2, T2, 'handoff-without-link', element(IDS.elements.bookTransport)],
  [2, T2, 'decision-on-weak-evidence', element(IDS.elements.assessFrailty)],
  [2, T2, 'step-at-risk', element(IDS.elements.admissionCheck)],
  [2, T2, 'step-at-risk', element(IDS.elements.bookTransport)],
  [3, T3, 'source-stale', element(IDS.elements.assessFrailty)],
  [3, T3, 'source-stale', element(IDS.elements.leaveWard)],
  [3, T3, 'element-not-verified', element(IDS.elements.arriveOnWard)],
  [3, T3, 'element-not-verified', element(IDS.elements.admissionCheck)],
  [4, T4, 'stage-without-intended-outcome', { kind: 'stage', id: IDS.stages.arrive }],
  [4, T4, 'stage-without-intended-outcome', { kind: 'stage', id: IDS.stages.goHome }],
];

const rowOf = (finding: AuditFinding): (typeof EXPECTED)[number] => [
  finding.tier,
  finding.tierName,
  finding.rule,
  finding.target,
];

const everyRuleFindings = (): AuditFinding[] => audit(everyRuleSnapshot, emptyRecords(), NOW);

/** The tiers of contract 3.2: which rules are in each, in the order they are listed. */
const TIER_RULES: Record<AuditFinding['tier'], LintRule[]> = {
  1: ['agent-without-escalation', 'agent-free-under-hard-limit', 'hard-limit-unattached'],
  2: ['element-without-owner', 'handoff-without-link', 'decision-on-weak-evidence', 'step-at-risk'],
  3: ['source-stale', 'element-not-verified'],
  4: ['stage-without-intended-outcome'],
};
const RULE_ORDER: LintRule[] = Object.values(TIER_RULES).flat();
const tierOf = (rule: LintRule): number =>
  Number(Object.entries(TIER_RULES).find(([, rules]) => rules.includes(rule))?.[0]);

// The ten sentences, word for word. A change to one is a change to what the app and Claude say.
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

describe('the journey that triggers every rule', () => {
  it('is a valid snapshot that triggers all ten rules', () => {
    expect(JourneySnapshotSchema.safeParse(everyRuleSnapshot).success).toBe(true);
    const fired = new Set(lint(everyRuleSnapshot, { evidence: {}, now: NOW }).map((i) => i.rule));
    expect([...fired].toSorted()).toStrictEqual([...LINT_RULES].toSorted());
  });
});

describe('audit', () => {
  it('gives every finding in the order of the tiers, then the rules of each tier, then lint', () => {
    expect(everyRuleFindings().map(rowOf)).toStrictEqual(EXPECTED);
  });

  it('uses the four tiers and their names', () => {
    const tiers = new Map(everyRuleFindings().map((f) => [f.tier, f.tierName]));
    expect([...tiers]).toStrictEqual([
      [1, 'Agents and hard limits'],
      [2, 'Ownership and hand-offs'],
      [3, 'Freshness'],
      [4, 'Tidiness'],
    ]);
  });

  it('puts the rules of each tier in the order the contract lists them', () => {
    const rulesOf = (tier: number): LintRule[] => [
      ...new Set(
        everyRuleFindings()
          .filter((f) => f.tier === tier)
          .map((f) => f.rule),
      ),
    ];
    for (const tier of [1, 2, 3, 4] as const) {
      expect(rulesOf(tier)).toStrictEqual(TIER_RULES[tier]);
    }
  });

  it("carries lint's message and target for each finding, one finding for each warning", () => {
    const issues = lint(everyRuleSnapshot, { evidence: {}, now: NOW });
    const findings = everyRuleFindings();
    expect(findings).toHaveLength(issues.length);
    for (const issue of issues) {
      const matches = findings.filter(
        (f) =>
          f.rule === issue.rule &&
          f.message === issue.message &&
          f.target.kind === issue.targetKind &&
          f.target.id === issue.targetId,
      );
      expect(matches).toHaveLength(1);
    }
  });

  it('gives each finding exactly these fields', () => {
    for (const finding of everyRuleFindings()) {
      expect(Object.keys(finding).toSorted()).toStrictEqual(
        ['fix', 'message', 'rule', 'target', 'tier', 'tierName'].toSorted(),
      );
      expect(Object.keys(finding.target).toSorted()).toStrictEqual(['id', 'kind']);
    }
  });

  it('gives a whole finding, message and all', () => {
    const [first] = everyRuleFindings();
    expect(first).toStrictEqual({
      tier: 1,
      tierName: 'Agents and hard limits',
      rule: 'agent-without-escalation',
      message:
        'The agent on "Book transport" has no escalation. Say who it hands over to when it can\'t carry on.',
      fix: 'Name the role the agent escalates to.',
      target: { kind: 'element', id: IDS.elements.bookTransport },
    });
  });

  it('names the hard limit when one applies, and counts them when several do', () => {
    const messageFor = (id: Id): string | undefined =>
      everyRuleFindings().find(
        (f) => f.rule === 'agent-free-under-hard-limit' && f.target.id === id,
      )?.message;
    expect(messageFor(IDS.elements.bookTransport)).toBe(
      'The agent on "Book transport" has delegated authority, and the hard limit "Nothing is booked without a named carer." applies to it. Check it stays within the limit, or lower its authority.',
    );
    expect(messageFor(IDS.elements.draftLetter)).toBe(
      'The agent on "Draft the discharge letter" has autonomous authority, and 2 hard limits apply to it. Check it stays within the limits, or lower its authority.',
    );
  });

  describe('the fix sentences', () => {
    it('has one for each of the ten rules, and none is empty', () => {
      expect(Object.keys(FIXES).toSorted()).toStrictEqual([...LINT_RULES].toSorted());
      const findings = everyRuleFindings();
      expect(new Set(findings.map((f) => f.rule))).toStrictEqual(new Set(LINT_RULES));
      for (const finding of findings) {
        expect(finding.fix.trim()).not.toBe('');
      }
    });

    it.each(Object.entries(FIXES))('says, for %s, "%s"', (rule, fix) => {
      const findings = everyRuleFindings().filter((f) => f.rule === rule);
      expect(findings.length).toBeGreaterThan(0);
      for (const finding of findings) {
        expect(finding.fix).toBe(fix);
      }
    });

    it('is one sentence for each rule, ending in a full stop', () => {
      for (const fix of Object.values(FIXES)) {
        expect(fix).toMatch(/^[A-Z][^.!?]*\.$/u);
      }
    });

    it('is the same for every finding of a rule, whatever it says about', () => {
      const fixes = new Map<LintRule, Set<string>>();
      for (const finding of everyRuleFindings()) {
        fixes.set(finding.rule, (fixes.get(finding.rule) ?? new Set()).add(finding.fix));
      }
      for (const set of fixes.values()) {
        expect(set.size).toBe(1);
      }
    });
  });

  describe('with nothing wrong', () => {
    it('gives no findings for an empty journey', () => {
      expect(audit(emptyJourneySnapshot, emptyRecords(), NOW)).toStrictEqual([]);
    });

    it('gives no findings for a journey with nothing to warn about', () => {
      let snapshot = sourcedJourneySnapshot;
      snapshot = mustApplyAll(snapshot, [
        {
          type: 'bindAgent',
          elementId: IDS.elements.bookTransport,
          binding: {
            agentName: 'Transport booker',
            authority: 'collaborative',
            escalatesTo: 'Discharge coordinator',
            accountableRole: 'Discharge coordinator',
          },
        },
        {
          type: 'updateElement',
          elementId: IDS.elements.bookTransport,
          patch: { ownerRole: 'Discharge coordinator' },
        },
        {
          type: 'updateElement',
          elementId: IDS.elements.leaveWard,
          patch: { ownerRole: 'Ward nurse' },
        },
        {
          type: 'updateSource',
          sourceId: SOURCE_IDS.sharingAgreement,
          patch: { freshness: { verifiedAt: FIXED_AT, verifiedBy: fixedActor } },
        },
      ]);
      const evidence = {
        [fixtureId(500)]: {
          id: fixtureId(500),
          attachedTo: IDS.elements.assessFrailty,
          strength: 'tested' as const,
          summary: 'A trial on two wards.',
          source: 'Ward round',
          addedBy: fixedActor,
          addedAt: FIXED_AT,
        },
      };
      expect(audit(snapshot, { evidence, metrics: {} }, NOW)).toStrictEqual([]);
    });
  });

  describe('with what lint takes', () => {
    it('reads evidence from the records, as lint does', () => {
      const records: JourneyRecords = {
        metrics: {},
        evidence: {
          [fixtureId(500)]: {
            id: fixtureId(500),
            attachedTo: IDS.elements.assessFrailty,
            strength: 'tested',
            summary: 'A trial on two wards.',
            source: 'Ward round',
            addedBy: fixedActor,
            addedAt: FIXED_AT,
          },
        },
      };
      const without = audit(everyRuleSnapshot, emptyRecords(), NOW);
      const backed = audit(everyRuleSnapshot, records, NOW);
      expect(without.some((f) => f.rule === 'decision-on-weak-evidence')).toBe(true);
      expect(backed.some((f) => f.rule === 'decision-on-weak-evidence')).toBe(false);
      expect(backed).toHaveLength(without.length - 1);
    });

    it('judges freshness against `now`', () => {
      const later = new Date(Date.parse(NOW) + 100 * DAY_MS).toISOString();
      const rules = (now: string): LintRule[] =>
        audit(sourcedJourneySnapshot, emptyRecords(), now).map((f) => f.rule);
      expect(rules(NOW)).not.toContain('element-not-verified');
      expect(rules(later)).toContain('element-not-verified');
    });

    it('passes `notVerifiedDays` to lint', () => {
      const count = (notVerifiedDays?: number): number =>
        audit(
          sourcedJourneySnapshot,
          emptyRecords(),
          NOW,
          notVerifiedDays === undefined ? {} : { notVerifiedDays },
        ).filter((f) => f.tier === 3).length;
      // The one stale source is 169 days old, and every element was verified at `now`.
      expect(count()).toBe(1);
      expect(count(365)).toBe(0);
      expect(count(0)).toBe(1);
    });

    it('takes the options as a fourth argument that may be left out', () => {
      expect(audit(everyRuleSnapshot, emptyRecords(), NOW)).toStrictEqual(
        audit(everyRuleSnapshot, emptyRecords(), NOW, {}),
      );
      expect(audit(everyRuleSnapshot, emptyRecords(), NOW)).toStrictEqual(
        audit(everyRuleSnapshot, emptyRecords(), NOW, { notVerifiedDays: 90 }),
      );
    });
  });

  describe('purity', () => {
    it('gives the same answer for the same input, and changes nothing on frozen input', () => {
      const records = deepFreeze(emptyRecords());
      const before = JSON.stringify([everyRuleSnapshot, records]);
      const first = audit(everyRuleSnapshot, records, NOW);
      const second = audit(everyRuleSnapshot, records, NOW);
      expect(second).toStrictEqual(first);
      expect(first.map(rowOf)).toStrictEqual(EXPECTED);
      expect(JSON.stringify([everyRuleSnapshot, records])).toBe(before);
    });

    it('does not depend on the order the records were made in', () => {
      const reversed = (record: Record<Id, unknown>): Record<Id, unknown> =>
        Object.fromEntries(Object.entries(record).toReversed());
      const scrambled = {
        ...everyRuleSnapshot,
        stages: reversed(everyRuleSnapshot.stages),
        lanes: reversed(everyRuleSnapshot.lanes),
        elements: reversed(everyRuleSnapshot.elements),
        links: reversed(everyRuleSnapshot.links),
      } as JourneySnapshot;
      expect(audit(scrambled, emptyRecords(), NOW)).toStrictEqual(everyRuleFindings());
    });
  });
});

// --- A property over the model's arbitraries ---------------------------------------------------

const RUNS = { numRuns: 200 };
/** Each property builds a snapshot from random commands, so it gets a generous limit. */
const TIMEOUT_MS = 60_000;

const STRENGTHS: readonly EvidenceStrength[] = [
  'assumption',
  'anecdote',
  'qualitative',
  'quantitative',
  'tested',
];

interface Scenario {
  snapshot: JourneySnapshot;
  records: JourneyRecords;
  now: string;
  notVerifiedDays: number | undefined;
}

/** A snapshot after random commands on the sourced journey, with some evidence and a time to judge by. */
const arbScenario: fc.Arbitrary<Scenario> = fc
  .record({
    intents: arbIntents({ maxLength: 40 }),
    evidence: fc.array(fc.record({ pick: fc.nat(), strength: fc.constantFrom(...STRENGTHS) }), {
      maxLength: 6,
    }),
    days: fc.integer({ min: 0, max: 400 }),
    notVerifiedDays: fc.option(fc.integer({ min: 0, max: 200 }), { nil: undefined }),
  })
  .map(({ intents, evidence, days, notVerifiedDays }) => {
    const steps = runIntents(sourcedJourneySnapshot, intents, fixedActor);
    const snapshot = steps.at(-1)?.after ?? sourcedJourneySnapshot;
    const elementIds = Object.keys(snapshot.elements);
    const records = emptyRecords();
    evidence.forEach(({ pick, strength }, index) => {
      const attachedTo = elementIds[pick % Math.max(elementIds.length, 1)];
      if (attachedTo !== undefined) {
        const id = fixtureId(5000 + index);
        records.evidence[id] = {
          id,
          attachedTo,
          strength,
          summary: 'What was found.',
          source: 'Ward round',
          addedBy: fixedActor,
          addedAt: FIXED_AT,
        };
      }
    });
    return {
      snapshot,
      records,
      now: new Date(Date.parse(FIXED_AT) + days * DAY_MS).toISOString(),
      notVerifiedDays,
    };
  });

describe('audit, as a property over random journeys', () => {
  it(
    'gives one finding for each lint warning, ranked, with its fix, and repeats itself',
    { timeout: TIMEOUT_MS },
    () => {
      const seen = new Set<LintRule>();
      fc.assert(
        fc.property(arbScenario, ({ snapshot, records, now, notVerifiedDays }) => {
          const options = notVerifiedDays === undefined ? undefined : { notVerifiedDays };
          const issues = lint(snapshot, { evidence: records.evidence, now, notVerifiedDays });
          const findings = audit(snapshot, records, now, options);

          // The count is lint's count, and nothing is dropped or made up.
          expect(findings).toHaveLength(issues.length);
          for (const rule of LINT_RULES) {
            const fromLint = issues
              .filter((issue) => issue.rule === rule)
              .map((issue) => [issue.message, issue.targetKind, issue.targetId]);
            const fromAudit = findings
              .filter((finding) => finding.rule === rule)
              .map((finding) => [finding.message, finding.target.kind, finding.target.id]);
            // Within a rule, lint's own order.
            expect(fromAudit).toStrictEqual(fromLint);
            if (fromLint.length > 0) seen.add(rule);
          }

          // Across rules: by tier, then by the rule's place in its tier.
          const places = findings.map((finding) => RULE_ORDER.indexOf(finding.rule));
          expect(places).toStrictEqual(places.toSorted((a, b) => a - b));
          for (const finding of findings) {
            expect(finding.tier).toBe(tierOf(finding.rule));
            expect(finding.fix).toBe(FIXES[finding.rule]);
          }

          // The same input gives the same findings.
          expect(audit(snapshot, records, now, options)).toStrictEqual(findings);
        }),
        RUNS,
      );
      // The runs must reach every rule, or the property proves little.
      expect([...seen].toSorted()).toStrictEqual([...LINT_RULES].toSorted());
    },
  );
});

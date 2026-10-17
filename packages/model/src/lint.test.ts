import { describe, expect, it } from 'vitest';

import { DEFAULT_NOT_VERIFIED_DAYS, LINT_RULES, lint } from './lint.js';
import { JourneySnapshotSchema } from './schemas/index.js';
import type {
  Actor,
  AgentBinding,
  Element,
  ElementType,
  Evidence,
  EvidenceStrength,
  HardLimit,
  Id,
  JourneySnapshot,
  Lane,
  LaneKind,
  Link,
  LintIssue,
  LintRule,
  Stage,
} from './types.js';

// --- Fixtures ----------------------------------------------------------------------------------
// Snapshots are plain objects written by hand: this file does not use `apply`.

/** A valid ULID: `01HZZZ` plus 20 digits. */
const id = (n: number): Id => `01HZZZ${String(n).padStart(20, '0')}`;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const NOW = '2026-10-17T12:00:00.000Z';
const NOW_MS = Date.parse(NOW);
const msBefore = (ms: number): string => new Date(NOW_MS - ms).toISOString();
const daysAgo = (days: number): string => msBefore(days * DAY_MS);

const person: Actor = { kind: 'person', userId: id(1) };

function keyed<T extends { id: Id }>(items: T[]): Record<Id, T> {
  const record: Record<Id, T> = {};
  for (const item of items) {
    record[item.id] = item;
  }
  return record;
}

function makeStage(
  n: number,
  order: number,
  intendedOutcome = 'Seen quickly',
  name?: string,
): Stage {
  return { id: id(n), name: name ?? `Stage ${n}`, intendedOutcome, order };
}

function makeLane(n: number, order: number, kind: LaneKind = 'person'): Lane {
  return { id: id(n), kind, name: `Lane ${n}`, order };
}

function makeBinding(escalatesTo: string): AgentBinding {
  return {
    agentName: 'Triage assistant',
    authority: 'assistive',
    escalatesTo,
    accountableRole: 'Ward manager',
  };
}

interface ElementSpec {
  slot?: number;
  type?: ElementType;
  title?: string;
  owner?: string | null; // null: the element has no ownerRole at all
  verifiedAt?: string;
  escalatesTo?: string; // when given, the element has an agent binding with this escalation
}

function makeElement(n: number, stage: Stage, lane: Lane, spec: ElementSpec = {}): Element {
  const {
    slot = 0,
    type = 'action',
    title = `Element ${n}`,
    owner = 'Nurse',
    verifiedAt = daysAgo(1),
    escalatesTo,
  } = spec;
  return {
    id: id(n),
    stageId: stage.id,
    laneId: lane.id,
    slot,
    type,
    title,
    ...(owner === null ? {} : { ownerRole: owner }),
    freshness: { verifiedAt, verifiedBy: person },
    ...(escalatesTo === undefined ? {} : { agent: makeBinding(escalatesTo) }),
  };
}

function makeLink(n: number, from: Element, to: Element, kind: Link['kind']): Link {
  return { id: id(n), from: from.id, to: to.id, kind };
}

function makeEvidence(n: number, attachedTo: Id, strength: EvidenceStrength): Evidence {
  return {
    id: id(n),
    attachedTo,
    strength,
    summary: 'What was found.',
    source: 'Ward round',
    addedBy: person,
    addedAt: msBefore(DAY_MS),
  };
}

function makeHardLimit(
  n: number,
  appliesTo: Id[],
  text = 'An agent never makes a clinical decision',
) {
  return { id: id(n), text, appliesTo } satisfies HardLimit;
}

const STAGE = makeStage(10, 0, 'Seen quickly', 'Arrive');
const LANE = makeLane(20, 0);
const AGENT_LANE = makeLane(21, 1, 'agent');

interface SnapshotSpec {
  stages?: Stage[];
  lanes?: Lane[];
  elements?: Element[];
  links?: Link[];
  hardLimits?: HardLimit[]; // when given, the journey has a purpose with these hard limits
}

function makeSnapshot(spec: SnapshotSpec = {}): JourneySnapshot {
  const { stages = [STAGE], lanes = [LANE, AGENT_LANE], elements = [], links = [] } = spec;
  const idsByOrder = (items: { id: Id; order: number }[]): Id[] =>
    items.toSorted((a, b) => a.order - b.order).map((item) => item.id);
  return {
    journey: {
      id: id(3),
      serviceId: id(2),
      name: 'Admission to home',
      stageIds: idsByOrder(stages),
      laneIds: idsByOrder(lanes),
      gapThreshold: 3,
    },
    stages: keyed(stages),
    lanes: keyed(lanes),
    elements: keyed(elements),
    links: keyed(links),
    outcomes: {},
    ...(spec.hardLimits === undefined
      ? {}
      : {
          purpose: {
            id: id(4),
            identity: 'We help older people stay independent.',
            intent: 'Fewer avoidable admissions.',
            operations: 'A single front door.',
            hardLimits: spec.hardLimits,
          },
        }),
    detailPages: {},
  };
}

/** A snapshot with the one stage, both lanes and these elements. */
const snapshotWith = (elements: Element[], extra: SnapshotSpec = {}): JourneySnapshot =>
  makeSnapshot({ ...extra, elements });

function run(
  snapshot: JourneySnapshot,
  evidence: Evidence[] = [],
  notVerifiedDays?: number,
): LintIssue[] {
  return lint(snapshot, {
    evidence: keyed(evidence),
    now: NOW,
    ...(notVerifiedDays === undefined ? {} : { notVerifiedDays }),
  });
}

const only = (rule: LintRule, issues: LintIssue[]): LintIssue[] =>
  issues.filter((issue) => issue.rule === rule);

const warning = (
  rule: LintRule,
  targetKind: LintIssue['targetKind'],
  targetId: Id,
  message: string,
): LintIssue => ({ rule, severity: 'warning', targetKind, targetId, message });

const pairs = (issues: LintIssue[]): [LintRule, Id][] =>
  issues.map((issue) => [issue.rule, issue.targetId]);

function deepFreeze(value: unknown): void {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const child of Object.values(value)) {
    deepFreeze(child);
  }
}

// --- Constants ---------------------------------------------------------------------------------

describe('LINT_RULES and DEFAULT_NOT_VERIFIED_DAYS', () => {
  it('lists the seven rules in the order of the contract table', () => {
    expect(LINT_RULES).toStrictEqual([
      'stage-without-intended-outcome',
      'element-without-owner',
      'decision-on-weak-evidence',
      'element-not-verified',
      'handoff-without-link',
      'agent-without-escalation',
      'hard-limit-unattached',
    ]);
  });

  it('defaults to 90 days', () => {
    expect(DEFAULT_NOT_VERIFIED_DAYS).toBe(90);
  });
});

// --- Rule 1 ------------------------------------------------------------------------------------

describe('stage-without-intended-outcome', () => {
  it.each([
    ['empty', ''],
    ['spaces', '   '],
    ['whitespace of every kind', ' \t\n '],
  ])('fires when the intended outcome is %s', (_label, intendedOutcome) => {
    const stage = makeStage(10, 0, intendedOutcome, 'Return home');
    expect(run(makeSnapshot({ stages: [stage] }))).toStrictEqual([
      warning(
        'stage-without-intended-outcome',
        'stage',
        stage.id,
        'The stage "Return home" has no intended outcome. Say what this stage should achieve.',
      ),
    ]);
  });

  it('does not fire when the stage says what it should achieve', () => {
    expect(run(makeSnapshot({ stages: [makeStage(10, 0, 'Home safely')] }))).toStrictEqual([]);
  });
});

// --- Rule 2 ------------------------------------------------------------------------------------

describe('element-without-owner', () => {
  it.each<[string, string | null]>([
    ['absent', null],
    ['empty', ''],
    ['two spaces', '  '],
  ])('fires when the owner role is %s', (_label, owner) => {
    const element = makeElement(30, STAGE, LANE, { title: 'Check medicines', owner });
    expect(run(snapshotWith([element]))).toStrictEqual([
      warning(
        'element-without-owner',
        'element',
        element.id,
        '"Check medicines" has no owner role. Say which role is responsible for it.',
      ),
    ]);
  });

  it('does not fire when the owner role has a name in it', () => {
    expect(run(snapshotWith([makeElement(30, STAGE, LANE, { owner: 'Nurse' })]))).toStrictEqual([]);
  });
});

// --- Rule 3 ------------------------------------------------------------------------------------

describe('decision-on-weak-evidence', () => {
  const decision = makeElement(30, STAGE, LANE, { type: 'decision', title: 'Ready to go home?' });
  const snapshot = snapshotWith([decision]);
  const noEvidenceMessage =
    '"Ready to go home?" is a decision with no evidence behind it. Add evidence or test it.';
  const weak = (message: string): LintIssue =>
    warning('decision-on-weak-evidence', 'element', decision.id, message);

  it('fires for a decision with no evidence at all', () => {
    expect(run(snapshot)).toStrictEqual([weak(noEvidenceMessage)]);
  });

  it.each<[string, EvidenceStrength[], string]>([
    [
      'assumption only',
      ['assumption'],
      '"Ready to go home?" is a decision backed only by assumption. Add stronger evidence or test it.',
    ],
    [
      'anecdote only',
      ['anecdote'],
      '"Ready to go home?" is a decision backed only by anecdote. Add stronger evidence or test it.',
    ],
    [
      'assumption plus anecdote',
      ['anecdote', 'assumption'],
      '"Ready to go home?" is a decision backed only by assumption and anecdote. Add stronger evidence or test it.',
    ],
    [
      'two anecdotes',
      ['anecdote', 'anecdote'],
      '"Ready to go home?" is a decision backed only by anecdote. Add stronger evidence or test it.',
    ],
  ])('fires and names what it has for %s', (_label, strengths, message) => {
    const evidence = strengths.map((strength, index) =>
      makeEvidence(500 + index, decision.id, strength),
    );
    expect(run(snapshot, evidence)).toStrictEqual([weak(message)]);
  });

  it.each<EvidenceStrength>(['qualitative', 'quantitative', 'tested'])(
    'does not fire with %s evidence',
    (strength) => {
      expect(run(snapshot, [makeEvidence(500, decision.id, strength)])).toStrictEqual([]);
    },
  );

  it('does not fire when one qualitative item sits beside an anecdote', () => {
    const evidence = [
      makeEvidence(500, decision.id, 'anecdote'),
      makeEvidence(501, decision.id, 'qualitative'),
    ];
    expect(run(snapshot, evidence)).toStrictEqual([]);
  });

  it('ignores evidence attached to other elements', () => {
    const other = makeElement(31, STAGE, LANE, { slot: 1, title: 'Other' });
    const evidence = [
      makeEvidence(500, other.id, 'tested'),
      makeEvidence(501, STAGE.id, 'quantitative'),
      makeEvidence(502, id(999), 'qualitative'),
    ];
    expect(run(snapshotWith([decision, other]), evidence)).toStrictEqual([weak(noEvidenceMessage)]);
  });

  it('checks only decision elements', () => {
    const action = makeElement(30, STAGE, LANE, { type: 'action' });
    expect(run(snapshotWith([action]))).toStrictEqual([]);
  });
});

// --- Rule 4 ------------------------------------------------------------------------------------

describe('element-not-verified', () => {
  const check = (verifiedAt: string, notVerifiedDays?: number): LintIssue[] =>
    only(
      'element-not-verified',
      run(
        snapshotWith([makeElement(30, STAGE, LANE, { title: 'Check medicines', verifiedAt })]),
        [],
        notVerifiedDays,
      ),
    );
  const stale = (message: string): LintIssue =>
    warning('element-not-verified', 'element', id(30), message);

  it('fires after more than 90 days and says how many whole days', () => {
    expect(check(daysAgo(120))).toStrictEqual([
      stale(
        '"Check medicines" hasn\'t been verified for 120 days. Ask its owner to confirm it still holds.',
      ),
    ]);
  });

  it('does not fire after exactly 90 days', () => {
    expect(check(daysAgo(90))).toStrictEqual([]);
  });

  it('fires one millisecond past 90 days', () => {
    expect(check(msBefore(90 * DAY_MS + 1))).toStrictEqual([
      stale(
        '"Check medicines" hasn\'t been verified for 90 days. Ask its owner to confirm it still holds.',
      ),
    ]);
  });

  it('rounds the days down', () => {
    expect(check(msBefore(91 * DAY_MS + 23 * HOUR_MS))).toStrictEqual([
      stale(
        '"Check medicines" hasn\'t been verified for 91 days. Ask its owner to confirm it still holds.',
      ),
    ]);
  });

  it('does not fire for a verification just now, or one after `now`', () => {
    expect(check(NOW)).toStrictEqual([]);
    expect(check(daysAgo(-1))).toStrictEqual([]);
    expect(check(daysAgo(-400))).toStrictEqual([]);
  });

  it('does not fire when a timestamp cannot be read', () => {
    expect(check('not a date')).toStrictEqual([]);
    const element = makeElement(30, STAGE, LANE, { verifiedAt: daysAgo(400) });
    expect(
      lint(snapshotWith([element]), { evidence: {}, now: 'not a date' }).map((i) => i.rule),
    ).toStrictEqual([]);
  });

  describe('with notVerifiedDays', () => {
    it('fires at 31 days and not at 30 days when the limit is 30', () => {
      expect(check(daysAgo(31), 30)).toHaveLength(1);
      expect(check(daysAgo(30), 30)).toStrictEqual([]);
    });

    it('moves the limit both ways', () => {
      expect(check(daysAgo(60))).toStrictEqual([]);
      expect(check(daysAgo(60), 30)).toHaveLength(1);
      expect(check(daysAgo(120), 365)).toStrictEqual([]);
      expect(check(daysAgo(366), 365)).toHaveLength(1);
    });

    it('says "1 day" in the singular', () => {
      expect(check(daysAgo(1), 0)).toStrictEqual([
        stale(
          '"Check medicines" hasn\'t been verified for 1 day. Ask its owner to confirm it still holds.',
        ),
      ]);
    });
  });
});

// --- Rule 5 ------------------------------------------------------------------------------------

describe('handoff-without-link', () => {
  const handoff = makeElement(30, STAGE, LANE, { type: 'handoff', title: 'Hand over to GP' });
  const receiver = makeElement(31, STAGE, LANE, { slot: 1, title: 'GP reviews' });
  const missing = warning(
    'handoff-without-link',
    'element',
    handoff.id,
    'The handoff "Hand over to GP" doesn\'t lead to anything. Link it to the element that receives it.',
  );
  const check = (links: Link[]): LintIssue[] => run(snapshotWith([handoff, receiver], { links }));

  it('fires for a handoff with no links', () => {
    expect(check([])).toStrictEqual([missing]);
  });

  it.each<Link['kind']>(['flow', 'handoff'])('does not fire with an outgoing %s link', (kind) => {
    expect(check([makeLink(40, handoff, receiver, kind)])).toStrictEqual([]);
  });

  it('fires when the only outgoing link is an escalation', () => {
    expect(check([makeLink(40, handoff, receiver, 'escalation')])).toStrictEqual([missing]);
  });

  it.each<Link['kind']>(['flow', 'handoff', 'escalation'])(
    'fires when the only link is an incoming %s link',
    (kind) => {
      expect(check([makeLink(40, receiver, handoff, kind)])).toStrictEqual([missing]);
    },
  );

  it('does not ask other kinds of element for a link', () => {
    const action = makeElement(30, STAGE, LANE, { type: 'action' });
    expect(run(snapshotWith([action, receiver]))).toStrictEqual([]);
  });
});

// --- Rule 6 ------------------------------------------------------------------------------------

describe('agent-without-escalation', () => {
  const agentTask = (escalatesTo?: string): Element =>
    makeElement(30, STAGE, AGENT_LANE, {
      type: 'agentTask',
      title: 'Triage the call',
      ...(escalatesTo === undefined ? {} : { escalatesTo }),
    });

  it.each([
    ['empty', ''],
    ['two spaces', '  '],
  ])('fires when the escalation is %s', (_label, escalatesTo) => {
    const element = agentTask(escalatesTo);
    expect(run(snapshotWith([element]))).toStrictEqual([
      warning(
        'agent-without-escalation',
        'element',
        element.id,
        'The agent on "Triage the call" has no escalation. Say who it hands over to when it can\'t carry on.',
      ),
    ]);
  });

  it('does not fire when the binding names who it escalates to', () => {
    expect(run(snapshotWith([agentTask('Charge nurse')]))).toStrictEqual([]);
  });

  it('does not fire for an element with no agent binding', () => {
    expect(only('agent-without-escalation', run(snapshotWith([agentTask()])))).toStrictEqual([]);
  });

  it('fires for a binding on any type of element', () => {
    const action = makeElement(30, STAGE, LANE, { escalatesTo: '' });
    expect(pairs(run(snapshotWith([action])))).toStrictEqual([
      ['agent-without-escalation', action.id],
    ]);
  });
});

// --- Rule 7 ------------------------------------------------------------------------------------

describe('hard-limit-unattached', () => {
  const text = 'An agent never makes a clinical decision';
  const element = makeElement(30, STAGE, LANE);
  const unattached = (limit: HardLimit): LintIssue =>
    warning(
      'hard-limit-unattached',
      'hardLimit',
      limit.id,
      'The hard limit "An agent never makes a clinical decision" applies to nothing in this journey. Attach it to the stages or elements it governs.',
    );
  const check = (limit: HardLimit): LintIssue[] =>
    run(snapshotWith([element], { hardLimits: [limit] }));

  it('fires when it applies to nothing', () => {
    const limit = makeHardLimit(60, [], text);
    expect(check(limit)).toStrictEqual([unattached(limit)]);
  });

  it('fires when it holds only ids that match nothing in the snapshot', () => {
    const limit = makeHardLimit(60, [id(998), id(999)], text);
    expect(check(limit)).toStrictEqual([unattached(limit)]);
  });

  it('fires when the id is a lane, not an element or a stage', () => {
    const limit = makeHardLimit(60, [LANE.id], text);
    expect(check(limit)).toStrictEqual([unattached(limit)]);
  });

  it('does not fire when it applies to an element', () => {
    expect(check(makeHardLimit(60, [element.id]))).toStrictEqual([]);
  });

  it('does not fire when it applies to a stage only', () => {
    expect(check(makeHardLimit(60, [STAGE.id]))).toStrictEqual([]);
  });

  it('does not fire when one id resolves and the others do not', () => {
    expect(check(makeHardLimit(60, [id(999), element.id, id(998)]))).toStrictEqual([]);
  });

  it('gives no warnings when there is no purpose, or no hard limits', () => {
    expect(run(snapshotWith([element]))).toStrictEqual([]);
    expect(run(snapshotWith([element], { hardLimits: [] }))).toStrictEqual([]);
  });

  it('skips ids that were left behind by a removal', () => {
    // The limit applied to an element that has since been removed (DECISIONS.md B10).
    const gone = makeElement(31, STAGE, LANE, { slot: 1 });
    const limit = makeHardLimit(60, [gone.id], text);
    expect(check(limit)).toStrictEqual([unattached(limit)]);
  });
});

// --- A clean journey ---------------------------------------------------------------------------

/** Every stage has an outcome, every element an owner, and so on: nothing to warn about. */
function cleanFixture(): { snapshot: JourneySnapshot; evidence: Evidence[] } {
  const arrive = makeStage(10, 0, 'Seen quickly', 'Arrive');
  const home = makeStage(11, 1, 'Home safely', 'Return home');
  const personLane = makeLane(20, 0, 'person');
  const agentLane = makeLane(21, 1, 'agent');
  const decision = makeElement(30, arrive, personLane, {
    type: 'decision',
    title: 'Ready to go home?',
  });
  const handoff = makeElement(31, arrive, personLane, {
    slot: 1,
    type: 'handoff',
    title: 'Hand over to GP',
  });
  const triage = makeElement(32, arrive, agentLane, {
    type: 'agentTask',
    title: 'Triage the call',
    escalatesTo: 'Charge nurse',
  });
  // Verified exactly 90 days ago: right on the limit, so still fine.
  const review = makeElement(33, home, personLane, {
    title: 'Review plan',
    verifiedAt: daysAgo(90),
  });
  const snapshot = makeSnapshot({
    stages: [arrive, home],
    lanes: [personLane, agentLane],
    elements: [decision, handoff, triage, review],
    links: [makeLink(40, handoff, review, 'handoff')],
    hardLimits: [
      makeHardLimit(60, [home.id]),
      makeHardLimit(61, [triage.id]),
      makeHardLimit(62, [id(999), decision.id]),
    ],
  });
  const evidence = [
    makeEvidence(500, decision.id, 'anecdote'),
    makeEvidence(501, decision.id, 'qualitative'),
  ];
  return { snapshot, evidence };
}

describe('a clean journey', () => {
  it('is a valid snapshot', () => {
    const { snapshot } = cleanFixture();
    expect(JourneySnapshotSchema.safeParse(snapshot).success).toBe(true);
  });

  it('has no warnings', () => {
    const { snapshot, evidence } = cleanFixture();
    expect(run(snapshot, evidence)).toStrictEqual([]);
  });

  it('has no warnings for an empty journey', () => {
    expect(run(makeSnapshot({ stages: [], lanes: [] }))).toStrictEqual([]);
  });
});

// --- Order -------------------------------------------------------------------------------------

/**
 * A journey that triggers every rule at least twice. Ids run against positions on purpose, so a
 * sort by id (or by anything but the contract's order) gives a different answer. In the grid
 * below, a cell is `stage order / lane order / slot`.
 */
function orderFixture() {
  const s0 = makeStage(103, 0, '', 'Arrive'); // fires rule 1
  const s1 = makeStage(102, 1, 'Seen quickly', 'Assess');
  const s2 = makeStage(101, 2, '   ', 'Return home'); // fires rule 1
  const l0 = makeLane(113, 0, 'person');
  const l1 = makeLane(112, 1, 'agent');
  const l2 = makeLane(111, 2, 'backstage');

  // Rules fired: owner(2), decision(3), verified(4), handoff(5), agent(6).
  const a = makeElement(207, s0, l0, { slot: 0, type: 'decision', owner: null }); // 0/0/0: 2, 3
  const b = makeElement(203, s0, l0, {
    slot: 1,
    type: 'handoff',
    owner: null,
    verifiedAt: daysAgo(200),
  }); // 0/0/1: 2, 4, 5
  const c = makeElement(208, s0, l1, {
    type: 'agentTask',
    owner: '  ',
    verifiedAt: daysAgo(95),
    escalatesTo: '',
  }); // 0/1/0: 2, 4, 6
  const d = makeElement(202, s1, l0, {
    type: 'decision',
    owner: '',
    verifiedAt: daysAgo(100),
  }); // 1/0/0: 2, 3, 4
  const e = makeElement(206, s1, l1, { type: 'agentTask', owner: null, escalatesTo: '  ' }); // 1/1/0: 2, 6
  const f = makeElement(201, s1, l2, { type: 'handoff' }); // 1/2/0: 5
  const g = makeElement(205, s2, l0, { type: 'decision' }); // 2/0/0: 3
  const h = makeElement(204, s2, l2, { verifiedAt: daysAgo(91) }); // 2/2/0: 4

  const links = [
    makeLink(401, a, b, 'flow'), // into b: not an outgoing link of b
    makeLink(402, f, g, 'escalation'), // out of f, but an escalation
    makeLink(403, h, g, 'flow'),
  ];

  // Hard limits by position: 0 fires, 1 doesn't, 2 fires, 3 doesn't, 4 fires.
  const limitNowhere = makeHardLimit(304, []);
  const limitOnElement = makeHardLimit(302, [a.id]);
  const limitUnknown = makeHardLimit(305, [id(999)]);
  const limitOnStage = makeHardLimit(301, [id(998), s1.id]);
  const limitOnLane = makeHardLimit(303, [l0.id]);
  const hardLimits = [limitNowhere, limitOnElement, limitUnknown, limitOnStage, limitOnLane];

  const evidence = [
    makeEvidence(501, d.id, 'anecdote'),
    makeEvidence(502, g.id, 'assumption'),
    makeEvidence(503, g.id, 'anecdote'),
    // Strong evidence on things that aren't the decisions: it must not help them.
    makeEvidence(504, e.id, 'tested'),
    makeEvidence(505, f.id, 'qualitative'),
    makeEvidence(506, s1.id, 'quantitative'),
    makeEvidence(507, id(999), 'qualitative'),
  ];

  // Records are built in a scrambled order, so key order can't be what sorts the result.
  const build = (reverse: boolean) => {
    const order = <T>(items: T[]): T[] => (reverse ? items.toReversed() : items);
    return {
      snapshot: makeSnapshot({
        stages: order([s2, s0, s1]),
        lanes: order([l2, l0, l1]),
        elements: order([h, c, f, a, g, d, b, e]),
        links: order(links),
        hardLimits,
      }),
      evidence: order(evidence),
    };
  };

  const expected: [LintRule, Id][] = [
    ['stage-without-intended-outcome', s0.id],
    ['stage-without-intended-outcome', s2.id],
    ['element-without-owner', a.id],
    ['element-without-owner', b.id],
    ['element-without-owner', c.id],
    ['element-without-owner', d.id],
    ['element-without-owner', e.id],
    ['decision-on-weak-evidence', a.id],
    ['decision-on-weak-evidence', d.id],
    ['decision-on-weak-evidence', g.id],
    ['element-not-verified', b.id],
    ['element-not-verified', c.id],
    ['element-not-verified', d.id],
    ['element-not-verified', h.id],
    ['handoff-without-link', b.id],
    ['handoff-without-link', f.id],
    ['agent-without-escalation', c.id],
    ['agent-without-escalation', e.id],
    ['hard-limit-unattached', limitNowhere.id],
    ['hard-limit-unattached', limitUnknown.id],
    ['hard-limit-unattached', limitOnLane.id],
  ];

  // What each target is called, to check that its message names it.
  const names = new Map<Id, string>();
  for (const stage of [s0, s1, s2]) names.set(stage.id, stage.name);
  for (const element of [a, b, c, d, e, f, g, h]) names.set(element.id, element.title);
  for (const limit of hardLimits) names.set(limit.id, limit.text);

  return { build, expected, names };
}

describe('order', () => {
  const { build, expected, names } = orderFixture();
  const ctx = (evidence: Evidence[]) => ({ evidence: keyed(evidence), now: NOW });

  it('is a valid snapshot that triggers every rule at least twice', () => {
    const { snapshot } = build(false);
    expect(JourneySnapshotSchema.safeParse(snapshot).success).toBe(true);
    for (const rule of LINT_RULES) {
      expect(expected.filter(([r]) => r === rule).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('is by rule, then stage order, then lane order, then slot, then hard limit position', () => {
    const { snapshot, evidence } = build(false);
    expect(pairs(lint(snapshot, ctx(evidence)))).toStrictEqual(expected);
  });

  it('does not depend on the order the records were built in', () => {
    const { snapshot, evidence } = build(true);
    expect(pairs(lint(snapshot, ctx(evidence)))).toStrictEqual(expected);
  });

  it('gives each warning the right severity, target kind and a message that names it', () => {
    const { snapshot, evidence } = build(false);
    const targetKinds: Record<LintRule, LintIssue['targetKind']> = {
      'stage-without-intended-outcome': 'stage',
      'element-without-owner': 'element',
      'decision-on-weak-evidence': 'element',
      'element-not-verified': 'element',
      'handoff-without-link': 'element',
      'agent-without-escalation': 'element',
      'hard-limit-unattached': 'hardLimit',
    };
    for (const issue of lint(snapshot, ctx(evidence))) {
      expect(issue.severity).toBe('warning');
      expect(issue.targetKind).toBe(targetKinds[issue.rule]);
      expect(issue.message).toContain(`"${names.get(issue.targetId) ?? 'missing'}"`);
    }
  });
});

// --- Purity ------------------------------------------------------------------------------------

describe('purity', () => {
  it('changes nothing and throws nothing on deep-frozen input, and repeats itself', () => {
    const { build } = orderFixture();
    const { snapshot, evidence } = build(false);
    const expected = lint(snapshot, { evidence: keyed(evidence), now: NOW });
    expect(expected.length).toBeGreaterThan(0);

    const before = JSON.stringify([snapshot, evidence]);
    const frozenEvidence = keyed(evidence);
    const frozenCtx = { evidence: frozenEvidence, now: NOW, notVerifiedDays: 90 };
    deepFreeze(snapshot);
    deepFreeze(frozenCtx);

    let first: LintIssue[] = [];
    expect(() => {
      first = lint(snapshot, frozenCtx);
    }).not.toThrow();
    const second = lint(snapshot, frozenCtx);

    expect(first).toStrictEqual(expected);
    expect(second).toStrictEqual(first);
    expect(JSON.stringify([snapshot, evidence])).toBe(before);
    expect(Object.isFrozen(snapshot)).toBe(true);
  });

  it('gives the same answer for the same input', () => {
    const { snapshot, evidence } = cleanFixture();
    const ctx = { evidence: keyed(evidence), now: NOW };
    expect(lint(snapshot, ctx)).toStrictEqual(lint(snapshot, ctx));
  });
});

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
  Source,
  Stage,
  StepStatus,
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

type Authority = AgentBinding['authority'];

function makeBinding(escalatesTo: string, authority: Authority = 'assistive'): AgentBinding {
  return {
    agentName: 'Triage assistant',
    authority,
    escalatesTo,
    accountableRole: 'Ward manager',
  };
}

function makeSource(n: number, label: string, verifiedAt: string = daysAgo(1)): Source {
  return { id: id(n), label, freshness: { verifiedAt, verifiedBy: person } };
}

interface ElementSpec {
  slot?: number;
  type?: ElementType;
  title?: string;
  owner?: string | null; // null: the element has no ownerRole at all
  verifiedAt?: string;
  escalatesTo?: string; // when given, the element has an agent binding with this escalation
  authority?: Authority; // when given, the element has an agent binding (escalating to 'Charge nurse' unless escalatesTo says otherwise)
  sources?: Source[]; // when given, the element lists these sources
  status?: StepStatus; // M8: when given, the element has this status
}

function makeElement(n: number, stage: Stage, lane: Lane, spec: ElementSpec = {}): Element {
  const {
    slot = 0,
    type = 'action',
    title = `Element ${n}`,
    owner = 'Nurse',
    verifiedAt = daysAgo(1),
    escalatesTo,
    authority,
    sources,
    status,
  } = spec;
  const hasAgent = escalatesTo !== undefined || authority !== undefined;
  return {
    id: id(n),
    stageId: stage.id,
    laneId: lane.id,
    slot,
    type,
    title,
    ...(owner === null ? {} : { ownerRole: owner }),
    freshness: { verifiedAt, verifiedBy: person },
    ...(hasAgent ? { agent: makeBinding(escalatesTo ?? 'Charge nurse', authority) } : {}),
    ...(sources === undefined ? {} : { sources }),
    ...(status === undefined ? {} : { status }),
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
  it('lists the ten rules in the order of the contract tables', () => {
    expect(LINT_RULES).toStrictEqual([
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

// --- Rule 8 ------------------------------------------------------------------------------------

describe('source-stale', () => {
  const element = (sources?: Source[], spec: ElementSpec = {}): Element =>
    makeElement(30, STAGE, LANE, {
      title: 'Leave the ward',
      ...(sources === undefined ? {} : { sources }),
      ...spec,
    });
  const check = (sources: Source[], notVerifiedDays?: number): LintIssue[] =>
    only('source-stale', run(snapshotWith([element(sources)]), [], notVerifiedDays));
  const stale = (label: string, days: number): LintIssue =>
    warning(
      'source-stale',
      'element',
      id(30),
      `The source "${label}" on "Leave the ward" hasn't been checked for ${days} ${days === 1 ? 'day' : 'days'}. Check that it still holds, then mark it as checked.`,
    );

  it('fires after more than 90 days, names the source and says how many whole days', () => {
    expect(check([makeSource(70, 'Discharge policy', daysAgo(120))])).toStrictEqual([
      stale('Discharge policy', 120),
    ]);
  });

  it('targets the element that lists the source', () => {
    const [issue] = check([makeSource(70, 'Discharge policy', daysAgo(120))]);
    expect(issue).toMatchObject({ severity: 'warning', targetKind: 'element', targetId: id(30) });
  });

  it('does not fire after exactly 90 days', () => {
    expect(check([makeSource(70, 'Discharge policy', daysAgo(90))])).toStrictEqual([]);
  });

  it('fires one millisecond past 90 days', () => {
    expect(check([makeSource(70, 'Discharge policy', msBefore(90 * DAY_MS + 1))])).toStrictEqual([
      stale('Discharge policy', 90),
    ]);
  });

  it('does not fire one millisecond short of 90 days', () => {
    expect(check([makeSource(70, 'Discharge policy', msBefore(90 * DAY_MS - 1))])).toStrictEqual(
      [],
    );
  });

  it('rounds the days down', () => {
    expect(
      check([makeSource(70, 'Discharge policy', msBefore(91 * DAY_MS + 23 * HOUR_MS))]),
    ).toStrictEqual([stale('Discharge policy', 91)]);
  });

  it('does not fire for a check just now, or one after `now`', () => {
    expect(check([makeSource(70, 'Discharge policy', NOW)])).toStrictEqual([]);
    expect(check([makeSource(70, 'Discharge policy', daysAgo(-1))])).toStrictEqual([]);
    expect(check([makeSource(70, 'Discharge policy', daysAgo(-400))])).toStrictEqual([]);
  });

  it('does not fire when a timestamp cannot be read', () => {
    expect(check([makeSource(70, 'Discharge policy', 'not a date')])).toStrictEqual([]);
    const sources = [makeSource(70, 'Discharge policy', daysAgo(400))];
    expect(
      lint(snapshotWith([element(sources)]), { evidence: {}, now: 'not a date' }).map(
        (issue) => issue.rule,
      ),
    ).toStrictEqual([]);
  });

  it('gives one warning for each stale source of one element, in the order they are listed', () => {
    const sources = [
      makeSource(72, 'Frailty register guidance', daysAgo(200)),
      makeSource(71, 'Discharge policy', daysAgo(10)),
      makeSource(70, 'Medicines reconciliation procedure', daysAgo(91)),
      makeSource(73, 'Information-sharing agreement', daysAgo(90)),
      makeSource(74, 'Ward welcome leaflet', daysAgo(150)),
    ];
    expect(check(sources)).toStrictEqual([
      stale('Frailty register guidance', 200),
      stale('Medicines reconciliation procedure', 91),
      stale('Ward welcome leaflet', 150),
    ]);
  });

  it('gives one warning for each source, even when they share a label', () => {
    const sources = [
      makeSource(70, 'Discharge policy', daysAgo(100)),
      makeSource(71, 'Discharge policy', daysAgo(101)),
    ];
    expect(check(sources)).toStrictEqual([
      stale('Discharge policy', 100),
      stale('Discharge policy', 101),
    ]);
  });

  it('gives no warning when the element has no sources, or none are listed', () => {
    expect(only('source-stale', run(snapshotWith([element()])))).toStrictEqual([]);
    expect(check([])).toStrictEqual([]);
  });

  it('has its own limit from `notVerifiedDays`', () => {
    const source = makeSource(70, 'Discharge policy', daysAgo(60));
    expect(check([source])).toStrictEqual([]);
    expect(check([source], 30)).toStrictEqual([stale('Discharge policy', 60)]);
    expect(check([makeSource(70, 'Discharge policy', daysAgo(30))], 30)).toStrictEqual([]);
    expect(check([makeSource(70, 'Discharge policy', daysAgo(120))], 365)).toStrictEqual([]);
  });

  it('says "1 day" in the singular', () => {
    expect(check([makeSource(70, 'Discharge policy', daysAgo(1))], 0)).toStrictEqual([
      stale('Discharge policy', 1),
    ]);
  });

  it('judges a source apart from the element that lists it', () => {
    const staleSource = [makeSource(70, 'Discharge policy', daysAgo(120))];
    const freshSource = [makeSource(70, 'Discharge policy', daysAgo(5))];
    // A fresh element with a stale source: only the source is flagged.
    expect(
      pairs(run(snapshotWith([element(staleSource, { verifiedAt: daysAgo(5) })]))),
    ).toStrictEqual([['source-stale', id(30)]]);
    // A stale element with a fresh source: only the element is flagged.
    expect(
      pairs(run(snapshotWith([element(freshSource, { verifiedAt: daysAgo(120) })]))),
    ).toStrictEqual([['element-not-verified', id(30)]]);
    // Both stale: both are flagged, each by its own rule.
    expect(
      pairs(run(snapshotWith([element(staleSource, { verifiedAt: daysAgo(120) })]))),
    ).toStrictEqual([
      ['element-not-verified', id(30)],
      ['source-stale', id(30)],
    ]);
  });

  it('goes through the elements in the order of the grid', () => {
    const later = makeElement(31, STAGE, LANE, {
      slot: 1,
      title: 'Later step',
      sources: [makeSource(71, 'Later source', daysAgo(100))],
    });
    const earlier = makeElement(32, STAGE, LANE, {
      slot: 0,
      title: 'Earlier step',
      sources: [makeSource(72, 'Earlier source', daysAgo(100))],
    });
    expect(pairs(run(snapshotWith([later, earlier])))).toStrictEqual([
      ['source-stale', earlier.id],
      ['source-stale', later.id],
    ]);
  });
});

// --- Rule 9 ------------------------------------------------------------------------------------

describe('agent-free-under-hard-limit', () => {
  const text = 'The agent drafts the letter; a clinician signs it.';
  const SECOND_STAGE = makeStage(11, 1, 'Home safely', 'Return home');
  const agent = (spec: ElementSpec = {}): Element =>
    makeElement(30, STAGE, AGENT_LANE, { type: 'agentTask', title: 'Draft the letter', ...spec });
  const check = (element: Element, hardLimits?: HardLimit[], stages = [STAGE]): LintIssue[] =>
    only(
      'agent-free-under-hard-limit',
      run(
        makeSnapshot({
          stages,
          elements: [element],
          ...(hardLimits === undefined ? {} : { hardLimits }),
        }),
      ),
    );
  const free = (authority: string, what: string): LintIssue =>
    warning(
      'agent-free-under-hard-limit',
      'element',
      id(30),
      `The agent on "Draft the letter" has ${authority} authority, and ${what} to it. Check it stays within ${what.startsWith('the hard limit') ? 'the limit' : 'the limits'}, or lower its authority.`,
    );
  const oneLimit = `the hard limit "${text}" applies`;

  describe('by authority', () => {
    it.each<Authority>(['delegated', 'autonomous'])(
      'fires for %s authority and names it and the hard limit',
      (authority) => {
        const element = agent({ authority });
        expect(check(element, [makeHardLimit(60, [element.id], text)])).toStrictEqual([
          free(authority, oneLimit),
        ]);
      },
    );

    it.each<Authority>(['assistive', 'collaborative'])(
      'does not fire for %s authority',
      (authority) => {
        const element = agent({ authority });
        expect(check(element, [makeHardLimit(60, [element.id], text)])).toStrictEqual([]);
        expect(check(element, [makeHardLimit(60, [STAGE.id], text)])).toStrictEqual([]);
      },
    );

    it('does not fire for an element with no agent', () => {
      const element = makeElement(30, STAGE, LANE, { title: 'Draft the letter' });
      expect(check(element, [makeHardLimit(60, [element.id, STAGE.id], text)])).toStrictEqual([]);
    });

    it('fires for a binding on any type of element', () => {
      const element = makeElement(30, STAGE, LANE, {
        title: 'Draft the letter',
        authority: 'autonomous',
      });
      expect(check(element, [makeHardLimit(60, [element.id], text)])).toStrictEqual([
        free('autonomous', oneLimit),
      ]);
    });

    it('does not depend on the escalation', () => {
      const element = agent({ authority: 'delegated', escalatesTo: '' });
      expect(
        pairs(
          run(
            makeSnapshot({
              elements: [element],
              hardLimits: [makeHardLimit(60, [element.id], text)],
            }),
          ),
        ),
      ).toStrictEqual([
        ['agent-without-escalation', element.id],
        ['agent-free-under-hard-limit', element.id],
      ]);
    });
  });

  describe('by what the hard limit applies to', () => {
    it('fires when it applies to the element', () => {
      const element = agent({ authority: 'delegated' });
      expect(check(element, [makeHardLimit(60, [element.id], text)])).toStrictEqual([
        free('delegated', oneLimit),
      ]);
    });

    it("fires when it applies to the element's stage only", () => {
      const element = agent({ authority: 'autonomous' });
      expect(check(element, [makeHardLimit(60, [STAGE.id], text)])).toStrictEqual([
        free('autonomous', oneLimit),
      ]);
    });

    it('fires when one id resolves and the others do not', () => {
      const element = agent({ authority: 'delegated' });
      expect(check(element, [makeHardLimit(60, [id(998), STAGE.id, id(999)], text)])).toStrictEqual(
        [free('delegated', oneLimit)],
      );
    });

    it('does not fire when it applies to another element or another stage', () => {
      const element = makeElement(30, STAGE, AGENT_LANE, {
        type: 'agentTask',
        title: 'Draft the letter',
        authority: 'autonomous',
      });
      const limits = [
        makeHardLimit(60, [id(31)], text),
        makeHardLimit(61, [SECOND_STAGE.id], text),
      ];
      expect(check(element, limits, [STAGE, SECOND_STAGE])).toStrictEqual([]);
    });

    it('does not fire when it applies to a lane, or to ids that match nothing', () => {
      const element = agent({ authority: 'autonomous' });
      expect(
        check(element, [
          makeHardLimit(60, [AGENT_LANE.id, LANE.id], text),
          makeHardLimit(61, [id(998), id(999)], text),
          makeHardLimit(62, [], text),
        ]),
      ).toStrictEqual([]);
    });

    it('fires for an agent in the second stage when the limit names that stage', () => {
      const element = makeElement(30, SECOND_STAGE, AGENT_LANE, {
        type: 'agentTask',
        title: 'Draft the letter',
        authority: 'delegated',
      });
      expect(
        check(element, [makeHardLimit(60, [SECOND_STAGE.id], text)], [STAGE, SECOND_STAGE]),
      ).toStrictEqual([free('delegated', oneLimit)]);
    });
  });

  describe('with several hard limits', () => {
    it('gives one warning for the element and counts the limits', () => {
      const element = agent({ authority: 'autonomous' });
      const limits = [
        makeHardLimit(60, [element.id], 'First limit'),
        makeHardLimit(61, [STAGE.id], 'Second limit'),
        makeHardLimit(62, [id(999)], 'Third limit'),
        makeHardLimit(63, [element.id, STAGE.id], 'Fourth limit'),
      ];
      expect(check(element, limits)).toStrictEqual([free('autonomous', '3 hard limits apply')]);
    });

    it('says "2 hard limits" for two', () => {
      const element = agent({ authority: 'delegated' });
      const limits = [makeHardLimit(60, [element.id]), makeHardLimit(61, [STAGE.id])];
      expect(check(element, limits)).toStrictEqual([free('delegated', '2 hard limits apply')]);
    });

    it('counts a limit once when it names both the element and its stage', () => {
      const element = agent({ authority: 'delegated' });
      const limits = [makeHardLimit(60, [element.id, STAGE.id, element.id], text)];
      expect(check(element, limits)).toStrictEqual([free('delegated', oneLimit)]);
    });

    it('gives one warning for each free agent', () => {
      const first = makeElement(31, STAGE, AGENT_LANE, {
        type: 'agentTask',
        title: 'Draft the letter',
        authority: 'delegated',
      });
      const second = makeElement(32, STAGE, AGENT_LANE, {
        slot: 1,
        type: 'agentTask',
        title: 'Book the transport',
        authority: 'autonomous',
      });
      const quiet = makeElement(33, STAGE, AGENT_LANE, {
        slot: 2,
        type: 'agentTask',
        title: 'Remind the carer',
        authority: 'collaborative',
      });
      const issues = only(
        'agent-free-under-hard-limit',
        run(
          snapshotWith([quiet, second, first], {
            hardLimits: [makeHardLimit(60, [STAGE.id], text)],
          }),
        ),
      );
      expect(pairs(issues)).toStrictEqual([
        ['agent-free-under-hard-limit', first.id],
        ['agent-free-under-hard-limit', second.id],
      ]);
    });
  });

  describe('with no hard limits', () => {
    it('gives no warning when the journey has no purpose', () => {
      expect(check(agent({ authority: 'autonomous' }))).toStrictEqual([]);
    });

    it('gives no warning when the purpose has no hard limits', () => {
      expect(check(agent({ authority: 'autonomous' }), [])).toStrictEqual([]);
    });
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
    authority: 'collaborative', // under hard limit 61, but a person is with it on every step
  });
  // Verified and checked exactly 90 days ago: right on the limit, so still fine.
  const review = makeElement(33, home, personLane, {
    title: 'Review plan',
    verifiedAt: daysAgo(90),
    sources: [
      makeSource(70, 'Discharge policy', daysAgo(90)),
      makeSource(71, 'Care plan template'),
    ],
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

// --- Rule 10 (M8) -------------------------------------------------------------------------------

describe('step-at-risk', () => {
  const stage = makeStage(10, 0);
  const lane = makeLane(20, 0, 'frontstage');

  /** One step per status, in slot order, titled by its slot. */
  function journeyWith(statuses: (StepStatus | undefined)[]): JourneySnapshot {
    return makeSnapshot({
      stages: [stage],
      lanes: [lane],
      elements: statuses.map((status, slot) =>
        makeElement(30 + slot, stage, lane, {
          slot,
          title: `Step ${slot}`,
          ...(status === undefined ? {} : { status }),
        }),
      ),
    });
  }

  it('warns on a step at risk, naming it, with the element as its target', () => {
    expect(run(journeyWith(['atRisk']))).toStrictEqual([
      warning('step-at-risk', 'element', id(30), '"Step 0" is at risk.'),
    ]);
  });

  it('stays quiet for every other status, and for a step without one', () => {
    const others: (StepStatus | undefined)[] = [
      undefined,
      'proposed',
      'planned',
      'built',
      'live',
      'retired',
    ];
    expect(only('step-at-risk', run(journeyWith(others)))).toStrictEqual([]);
  });

  it('warns once for each step at risk, in position order', () => {
    const issues = only('step-at-risk', run(journeyWith(['atRisk', 'built', 'atRisk'])));
    expect(issues.map((issue) => issue.targetId)).toStrictEqual([id(30), id(32)]);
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

  // Rules fired: owner(2), decision(3), verified(4), handoff(5), agent(6), source(8), free agent(9),
  // at risk(10).
  const a = makeElement(207, s0, l0, { slot: 0, type: 'decision', owner: null }); // 0/0/0: 2, 3
  const b = makeElement(203, s0, l0, {
    slot: 1,
    type: 'handoff',
    owner: null,
    verifiedAt: daysAgo(200),
    sources: [
      makeSource(601, 'Fresh source', daysAgo(10)),
      makeSource(602, 'Old source', daysAgo(200)),
    ],
    status: 'atRisk',
  }); // 0/0/1: 2, 4, 5, 8, 10
  const c = makeElement(208, s0, l1, {
    type: 'agentTask',
    owner: '  ',
    verifiedAt: daysAgo(95),
    escalatesTo: '',
    authority: 'autonomous',
    sources: [
      makeSource(604, 'Second old source', daysAgo(95)),
      makeSource(603, 'First old source', daysAgo(120)),
    ],
  }); // 0/1/0: 2, 4, 6, 8 twice, 9
  const d = makeElement(202, s1, l0, {
    type: 'decision',
    owner: '',
    verifiedAt: daysAgo(100),
  }); // 1/0/0: 2, 3, 4
  const e = makeElement(206, s1, l1, {
    type: 'agentTask',
    owner: null,
    escalatesTo: '  ',
    authority: 'delegated',
  }); // 1/1/0: 2, 6, 9
  const f = makeElement(201, s1, l2, { type: 'handoff', status: 'atRisk' }); // 1/2/0: 5, 10
  const g = makeElement(205, s2, l0, {
    type: 'decision',
    sources: [makeSource(605, 'Old source of g', daysAgo(91))],
  }); // 2/0/0: 3, 8
  const h = makeElement(204, s2, l2, { verifiedAt: daysAgo(91), status: 'retired' }); // 2/2/0: 4

  const links = [
    makeLink(401, a, b, 'flow'), // into b: not an outgoing link of b
    makeLink(402, f, g, 'escalation'), // out of f, but an escalation
    makeLink(403, h, g, 'flow'),
  ];

  // Hard limits by position: 0 fires, 1 doesn't, 2 fires, 3 doesn't, 4 fires.
  const limitNowhere = makeHardLimit(304, []);
  const limitOnElement = makeHardLimit(302, [a.id, c.id]);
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
    ['source-stale', b.id],
    ['source-stale', c.id],
    ['source-stale', c.id],
    ['source-stale', g.id],
    ['agent-free-under-hard-limit', c.id], // through limitOnElement
    ['agent-free-under-hard-limit', e.id], // through limitOnStage
    ['step-at-risk', b.id],
    ['step-at-risk', f.id],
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

  it("lists an element's stale sources in the order it holds them, not by age or id", () => {
    const { snapshot, evidence } = build(false);
    const labels = lint(snapshot, ctx(evidence))
      .filter((issue) => issue.rule === 'source-stale')
      .map((issue) => /^The source "([^"]*)"/u.exec(issue.message)?.[1]);
    expect(labels).toStrictEqual([
      'Old source',
      'Second old source',
      'First old source',
      'Old source of g',
    ]);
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
      'source-stale': 'element',
      'agent-free-under-hard-limit': 'element',
      'step-at-risk': 'element',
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

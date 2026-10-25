import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import type {
  Actor,
  AgentBinding,
  CastMember,
  DetailPage,
  Element,
  Evidence,
  Freshness,
  HardLimit,
  Journey,
  JourneyRecords,
  JourneySnapshot,
  Lane,
  Link,
  Metric,
  Outcome,
  Purpose,
  Service,
  Source,
  Stage,
  Touchpoint,
} from '../types.js';
import {
  ActorSchema,
  AgentBindingSchema,
  CastMemberSchema,
  DetailPageSchema,
  ElementSchema,
  EvidenceSchema,
  FeelingSchema,
  FreshnessSchema,
  HardLimitSchema,
  IdSchema,
  IdSetSchema,
  IsoDateTimeSchema,
  JourneyRecordsSchema,
  JourneySchema,
  JourneySnapshotSchema,
  LaneSchema,
  LinkSchema,
  MAX_CAST_NAME_LENGTH,
  MAX_CAST_ROLE_LENGTH,
  MAX_FEELING_QUOTE_LENGTH,
  MAX_FEELING_WORD_LENGTH,
  MAX_LOOK_JSON_LENGTH,
  MAX_PICTURE_DESCRIPTION_LENGTH,
  MAX_PLANNED_FOR_LENGTH,
  MAX_RECIPE_JSON_LENGTH,
  MAX_SOURCE_LABEL_LENGTH,
  MAX_SOURCE_SYSTEM_LENGTH,
  MAX_SOURCE_URL_LENGTH,
  MAX_TOUCHPOINT_DESCRIPTION_LENGTH,
  MAX_TOUCHPOINT_NAME_LENGTH,
  MAX_TOUCHPOINT_OWNER_LENGTH,
  MetricSchema,
  NonBlankSchema,
  OneLineSchema,
  OutcomeSchema,
  PictureSchema,
  PurposeSchema,
  ServiceSchema,
  SourceSchema,
  StageSchema,
  StepStatusSchema,
  TouchpointSchema,
  ULID_PATTERN,
} from './entities.js';

// --- Fixtures ----------------------------------------------------------------------------------

/** A valid ULID: `01HZZZ` plus 20 digits. */
const id = (n: number): string => `01HZZZ${String(n).padStart(20, '0')}`;

const AT = '2026-10-17T12:00:00.000Z';

const person: Actor = { kind: 'person', userId: id(1) };
const freshness: Freshness = { verifiedAt: AT, verifiedBy: person };

const service: Service = {
  id: id(10),
  name: 'Frailty pathway',
  audience: 'Older adults',
  journeyIds: [id(11)],
};
const hardLimit: HardLimit = {
  id: id(60),
  text: 'Never discharge without a plan',
  appliesTo: [id(30)],
};
const purpose: Purpose = {
  id: id(50),
  identity: 'We help older people stay independent.',
  intent: 'Fewer avoidable admissions.',
  operations: 'A single front door.',
  hardLimits: [hardLimit],
};
const journey: Journey = {
  id: id(11),
  serviceId: id(10),
  name: 'Admission to home',
  stageIds: [id(20)],
  laneIds: [id(21)],
  gapThreshold: 3,
};
const stage: Stage = { id: id(20), name: 'Arrive', intendedOutcome: 'Seen quickly', order: 0 };
const lane: Lane = { id: id(21), kind: 'person', name: 'Patient', order: 0 };
const binding: AgentBinding = {
  agentName: 'Triage assistant',
  authority: 'assistive',
  escalatesTo: 'Charge nurse',
  accountableRole: 'Ward manager',
};
const element: Element = {
  id: id(30),
  stageId: id(20),
  laneId: id(21),
  slot: 0,
  type: 'action',
  title: 'Check in at reception',
  freshness,
};
const link: Link = { id: id(31), from: id(30), to: id(32), kind: 'flow' };
const outcome: Outcome = {
  id: id(40),
  stageId: id(20),
  level: 'person',
  statement: 'Seen within 15 minutes',
  metricIds: [id(70)],
};
const metric: Metric = {
  id: id(70),
  name: 'Wait time',
  unit: 'minutes',
  source: 'manual',
  synthetic: false,
  series: [{ at: AT, value: 12.5 }],
  threshold: { op: '<', value: 15 },
};
const evidence: Evidence = {
  id: id(80),
  attachedTo: id(30),
  strength: 'anecdote',
  summary: 'A nurse said so.',
  source: 'Ward round',
  addedBy: person,
  addedAt: AT,
};
const detailPage: DetailPage = {
  id: id(90),
  elementId: id(30),
  kind: 'manual',
  title: 'Reception script',
  body: '# Steps\n\n1. Greet.',
  audienceRoles: ['Receptionist'],
  refs: [
    { label: 'Policy', url: 'https://example.org/policy' },
    { label: 'EPR', system: 'Cerner' },
  ],
  freshness,
};
const snapshot: JourneySnapshot = {
  journey,
  stages: { [stage.id]: stage },
  lanes: { [lane.id]: lane },
  elements: { [element.id]: { ...element, detailIds: [detailPage.id] } },
  links: {},
  outcomes: {},
  purpose,
  detailPages: { [detailPage.id]: detailPage },
};
const records: JourneyRecords = {
  evidence: { [evidence.id]: evidence },
  metrics: { [metric.id]: metric },
};

// --- Helpers -----------------------------------------------------------------------------------

interface Issue {
  path: string;
  code: string;
}

/** The issues Zod reports for a value, or null when the value is valid. */
function issuesOf(schema: z.ZodType, value: unknown): Issue[] | null {
  const result = schema.safeParse(value);
  if (result.success) return null;
  return result.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code }));
}

/** A copy of an object without one key. */
function without(value: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
}

function expectRejected(schema: z.ZodType, value: unknown, path?: string): void {
  const issues = issuesOf(schema, value);
  expect(issues).not.toBeNull();
  if (path !== undefined) {
    expect(issues?.map((issue) => issue.path)).toContain(path);
  }
}

// --- Tests -------------------------------------------------------------------------------------

describe('valid entities', () => {
  const cases: [string, z.ZodType, unknown][] = [
    ['Actor (person)', ActorSchema, person],
    ['Actor (assistant)', ActorSchema, { kind: 'assistant', client: 'claude-code' }],
    ['Actor (agent)', ActorSchema, { kind: 'agent', agentId: id(2) }],
    [
      'Freshness (feed)',
      FreshnessSchema,
      { verifiedAt: AT, verifiedBy: { kind: 'feed', source: 'EPR' } },
    ],
    [
      'Freshness (branch)',
      FreshnessSchema,
      { verifiedAt: AT, verifiedBy: { kind: 'branch', branchId: id(3) } },
    ],
    ['Service', ServiceSchema, service],
    ['Purpose', PurposeSchema, purpose],
    ['HardLimit', HardLimitSchema, hardLimit],
    ['Journey', JourneySchema, journey],
    ['Journey with officialVersionId', JourneySchema, { ...journey, officialVersionId: id(4) }],
    ['Stage with an empty intendedOutcome', StageSchema, { ...stage, intendedOutcome: '' }],
    ['Lane', LaneSchema, lane],
    ['AgentBinding with an empty escalatesTo', AgentBindingSchema, { ...binding, escalatesTo: '' }],
    ['Element', ElementSchema, element],
    [
      'Element with every optional field',
      ElementSchema,
      {
        ...element,
        description: 'At the front desk',
        ownerRole: 'Receptionist',
        agent: binding,
        detailIds: [id(90)],
        childJourneyId: id(12),
      },
    ],
    ['Link', LinkSchema, link],
    ['Outcome', OutcomeSchema, outcome],
    ['Metric', MetricSchema, metric],
    ['Metric without threshold', MetricSchema, { ...metric, threshold: undefined }],
    ['Evidence', EvidenceSchema, evidence],
    ['DetailPage', DetailPageSchema, detailPage],
    ['JourneySnapshot', JourneySnapshotSchema, snapshot],
    ['JourneyRecords', JourneyRecordsSchema, records],
  ];

  it.each(cases)('%s parses', (_name, schema, value) => {
    expect(schema.safeParse(value).success).toBe(true);
  });

  it('keeps the data as given', () => {
    expect(ElementSchema.parse(element)).toStrictEqual(element);
    expect(JourneySnapshotSchema.parse(snapshot)).toStrictEqual(snapshot);
    expect(JourneyRecordsSchema.parse(records)).toStrictEqual(records);
  });
});

describe('strict objects', () => {
  const cases: [string, z.ZodType, unknown][] = [
    ['Actor', ActorSchema, person],
    ['Freshness', FreshnessSchema, freshness],
    ['Service', ServiceSchema, service],
    ['Purpose', PurposeSchema, purpose],
    ['HardLimit', HardLimitSchema, hardLimit],
    ['Journey', JourneySchema, journey],
    ['Stage', StageSchema, stage],
    ['Lane', LaneSchema, lane],
    ['AgentBinding', AgentBindingSchema, binding],
    ['Element', ElementSchema, element],
    ['Link', LinkSchema, link],
    ['Outcome', OutcomeSchema, outcome],
    ['Metric', MetricSchema, metric],
    ['Evidence', EvidenceSchema, evidence],
    ['DetailPage', DetailPageSchema, detailPage],
    ['JourneySnapshot', JourneySnapshotSchema, snapshot],
    ['JourneyRecords', JourneyRecordsSchema, records],
  ];

  it.each(cases)('%s rejects an unknown key', (_name, schema, value) => {
    const issues = issuesOf(schema, { ...(value as object), unknownKey: 1 });
    expect(issues?.map((issue) => issue.code)).toContain('unrecognized_keys');
  });

  it('rejects an unknown key in a nested object', () => {
    expectRejected(
      ElementSchema,
      { ...element, freshness: { ...freshness, extra: true } },
      'freshness',
    );
    expectRejected(
      MetricSchema,
      { ...metric, threshold: { op: '<', value: 1, extra: 1 } },
      'threshold',
    );
  });

  it('rejects an unknown kind of actor', () => {
    expectRejected(ActorSchema, { kind: 'robot', userId: id(1) });
    expectRejected(FreshnessSchema, { verifiedAt: AT, verifiedBy: { kind: 'robot' } });
  });

  it('rejects an actor with the fields of another kind', () => {
    expectRejected(ActorSchema, { kind: 'person', client: 'claude-code' });
  });
});

describe('ids', () => {
  const valid = [
    id(1),
    '00000000000000000000000001',
    '7ZZZZZZZZZZZZZZZZZZZZZZZZZ',
    '01ARZ3NDEKTSV4RRFFQ69G5FAV',
  ];
  const invalid: [string, string][] = [
    ['lower case', id(1).toLowerCase()],
    ['25 characters', id(1).slice(1)],
    ['27 characters', `${id(1)}0`],
    ['starts with 8', `8${id(1).slice(1)}`],
    ['contains I', `${id(1).slice(0, 25)}I`],
    ['contains L', `${id(1).slice(0, 25)}L`],
    ['contains O', `${id(1).slice(0, 25)}O`],
    ['contains U', `${id(1).slice(0, 25)}U`],
    ['empty', ''],
    ['has a space', ` ${id(1).slice(1)}`],
    ['has a trailing newline', `${id(1)}\n`],
  ];

  it.each(valid)('accepts %s', (value) => {
    expect(IdSchema.safeParse(value).success).toBe(true);
    expect(ULID_PATTERN.test(value)).toBe(true);
  });

  it.each(invalid)('rejects an id that is %s', (_name, value) => {
    expect(IdSchema.safeParse(value).success).toBe(false);
    expect(ULID_PATTERN.test(value)).toBe(false);
  });

  it('rejects a non-string id', () => {
    expect(IdSchema.safeParse(123).success).toBe(false);
    expect(IdSchema.safeParse(null).success).toBe(false);
  });

  it('rejects a malformed id wherever an entity holds one', () => {
    expectRejected(StageSchema, { ...stage, id: id(20).toLowerCase() }, 'id');
    expectRejected(ElementSchema, { ...element, stageId: id(20).slice(1) }, 'stageId');
    expectRejected(LinkSchema, { ...link, to: `8${id(32).slice(1)}` }, 'to');
    expectRejected(JourneySchema, { ...journey, stageIds: ['nope'] }, 'stageIds.0');
    expectRejected(ActorSchema, { kind: 'person', userId: 'local' }, 'userId');
    expectRejected(
      JourneySnapshotSchema,
      { ...snapshot, stages: { 'not-an-id': stage } },
      'stages.not-an-id',
    );
  });
});

describe('timestamps', () => {
  const valid = ['2026-10-17T12:00:00.000Z', '2026-10-17T12:00:00Z', '2026-10-17T12:00:00.5Z'];
  const invalid: [string, string][] = [
    ['has no timezone', '2026-10-17T12:00:00'],
    ['has no timezone and milliseconds', '2026-10-17T12:00:00.000'],
    ['has an offset', '2026-10-17T14:00:00+02:00'],
    ['is a date only', '2026-10-17'],
    ['is not a date', 'yesterday'],
    ['is not a real day', '2026-13-45T12:00:00Z'],
    ['is empty', ''],
  ];

  it.each(valid)('accepts %s', (value) => {
    expect(IsoDateTimeSchema.safeParse(value).success).toBe(true);
  });

  it.each(invalid)('rejects a datetime that %s', (_name, value) => {
    expect(IsoDateTimeSchema.safeParse(value).success).toBe(false);
  });

  it('rejects a datetime without a timezone wherever an entity holds one', () => {
    expectRejected(
      FreshnessSchema,
      { ...freshness, verifiedAt: '2026-10-17T12:00:00' },
      'verifiedAt',
    );
    expectRejected(EvidenceSchema, { ...evidence, addedAt: '2026-10-17T12:00:00' }, 'addedAt');
    expectRejected(
      MetricSchema,
      { ...metric, series: [{ at: '2026-10-17T12:00:00', value: 1 }] },
      'series.0.at',
    );
  });
});

describe('names and titles', () => {
  const cases: [string, z.ZodType, unknown, string][] = [
    ['Service.name', ServiceSchema, service, 'name'],
    ['Journey.name', JourneySchema, journey, 'name'],
    ['Stage.name', StageSchema, stage, 'name'],
    ['Lane.name', LaneSchema, lane, 'name'],
    ['Element.title', ElementSchema, element, 'title'],
    ['DetailPage.title', DetailPageSchema, detailPage, 'title'],
    ['Metric.name', MetricSchema, metric, 'name'],
    ['AgentBinding.agentName', AgentBindingSchema, binding, 'agentName'],
    ['AgentBinding.accountableRole', AgentBindingSchema, binding, 'accountableRole'],
    ['HardLimit.text', HardLimitSchema, hardLimit, 'text'],
  ];
  const blanks = ['', ' ', '   ', '\t\n '];

  describe.each(cases)('%s', (_name, schema, value, field) => {
    it.each(blanks)('rejects the blank value %j', (blank) => {
      expectRejected(schema, { ...(value as object), [field]: blank }, field);
    });

    it('accepts text with surrounding spaces and keeps them', () => {
      const padded = { ...(value as object), [field]: '  Padded  ' };
      expect(schema.parse(padded)).toStrictEqual(padded);
    });
  });

  it('allows an empty value in the other text fields', () => {
    expect(StageSchema.safeParse({ ...stage, intendedOutcome: '' }).success).toBe(true);
    expect(AgentBindingSchema.safeParse({ ...binding, escalatesTo: '' }).success).toBe(true);
    expect(ServiceSchema.safeParse({ ...service, audience: '' }).success).toBe(true);
    expect(
      PurposeSchema.safeParse({ ...purpose, identity: '', intent: '', operations: '' }).success,
    ).toBe(true);
    expect(EvidenceSchema.safeParse({ ...evidence, summary: '', source: '' }).success).toBe(true);
    expect(
      DetailPageSchema.safeParse({ ...detailPage, body: '', audienceRoles: [], refs: [] }).success,
    ).toBe(true);
  });

  it('exports the blank check on its own', () => {
    expect(NonBlankSchema.safeParse('a').success).toBe(true);
    expect(NonBlankSchema.safeParse('  ').success).toBe(false);
  });
});

describe('numbers', () => {
  const bad: [string, number][] = [
    ['negative', -1],
    ['fractional', 1.5],
    ['NaN', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
  ];

  describe.each(bad)('a %s number', (_name, value) => {
    it('is rejected as a slot', () => {
      expectRejected(ElementSchema, { ...element, slot: value }, 'slot');
    });
    it('is rejected as a stage order', () => {
      expectRejected(StageSchema, { ...stage, order: value }, 'order');
    });
    it('is rejected as a lane order', () => {
      expectRejected(LaneSchema, { ...lane, order: value }, 'order');
    });
  });

  it('accepts 0 and larger whole numbers for slot and order', () => {
    expect(ElementSchema.safeParse({ ...element, slot: 0 }).success).toBe(true);
    expect(ElementSchema.safeParse({ ...element, slot: 7 }).success).toBe(true);
    expect(StageSchema.safeParse({ ...stage, order: 12 }).success).toBe(true);
    expect(LaneSchema.safeParse({ ...lane, order: 12 }).success).toBe(true);
  });

  it('requires a gapThreshold of at least 1', () => {
    expectRejected(JourneySchema, { ...journey, gapThreshold: 0 }, 'gapThreshold');
    expectRejected(JourneySchema, { ...journey, gapThreshold: -3 }, 'gapThreshold');
    expectRejected(JourneySchema, { ...journey, gapThreshold: 2.5 }, 'gapThreshold');
    expect(JourneySchema.safeParse({ ...journey, gapThreshold: 1 }).success).toBe(true);
  });

  it('requires finite metric values', () => {
    expectRejected(
      MetricSchema,
      { ...metric, series: [{ at: AT, value: Number.NaN }] },
      'series.0.value',
    );
    expectRejected(
      MetricSchema,
      { ...metric, series: [{ at: AT, value: Number.POSITIVE_INFINITY }] },
      'series.0.value',
    );
    expectRejected(
      MetricSchema,
      { ...metric, series: [{ at: AT, value: Number.NEGATIVE_INFINITY }] },
      'series.0.value',
    );
    expectRejected(
      MetricSchema,
      { ...metric, threshold: { op: '>', value: Number.NaN } },
      'threshold.value',
    );
  });

  it('accepts negative and fractional metric values', () => {
    const series = [
      { at: AT, value: -3 },
      { at: AT, value: 0.25 },
    ];
    expect(MetricSchema.safeParse({ ...metric, series }).success).toBe(true);
  });
});

describe('id lists act as sets', () => {
  const dup = [id(5), id(6), id(5)];

  it('rejects a duplicate in IdSetSchema and accepts an empty or unique list', () => {
    expect(IdSetSchema.safeParse(dup).success).toBe(false);
    expect(IdSetSchema.safeParse([]).success).toBe(true);
    expect(IdSetSchema.safeParse([id(5), id(6)]).success).toBe(true);
  });

  it('rejects a duplicate in metricIds', () => {
    expectRejected(OutcomeSchema, { ...outcome, metricIds: dup }, 'metricIds');
  });

  it('rejects a duplicate in journeyIds, stageIds, laneIds, appliesTo and detailIds', () => {
    expectRejected(ServiceSchema, { ...service, journeyIds: dup }, 'journeyIds');
    expectRejected(JourneySchema, { ...journey, stageIds: dup }, 'stageIds');
    expectRejected(JourneySchema, { ...journey, laneIds: dup }, 'laneIds');
    expectRejected(HardLimitSchema, { ...hardLimit, appliesTo: dup }, 'appliesTo');
    expectRejected(ElementSchema, { ...element, detailIds: dup }, 'detailIds');
  });

  it('does not require the other lists to be sets', () => {
    expect(
      DetailPageSchema.safeParse({ ...detailPage, audienceRoles: ['Nurse', 'Nurse'] }).success,
    ).toBe(true);
  });
});

describe('optional fields', () => {
  it('accept a field that is absent', () => {
    expect(ElementSchema.safeParse(element).success).toBe(true);
    expect(JourneySchema.safeParse(journey).success).toBe(true);
    expect(MetricSchema.safeParse({ ...metric, threshold: undefined }).success).toBe(true);
  });

  it('reject null where the type has no null', () => {
    expectRejected(ElementSchema, { ...element, description: null }, 'description');
    expectRejected(ElementSchema, { ...element, agent: null }, 'agent');
    expectRejected(JourneySchema, { ...journey, officialVersionId: null }, 'officialVersionId');
  });
});

describe('required fields', () => {
  it('rejects an element without a freshness', () => {
    expectRejected(ElementSchema, without(element, 'freshness'), 'freshness');
  });

  it('rejects an invalid enum value', () => {
    expectRejected(ElementSchema, { ...element, type: 'swimlane' }, 'type');
    expectRejected(LaneSchema, { ...lane, kind: 'overhead' }, 'kind');
    expectRejected(LinkSchema, { ...link, kind: 'loop' }, 'kind');
    expectRejected(OutcomeSchema, { ...outcome, level: 'team' }, 'level');
    expectRejected(EvidenceSchema, { ...evidence, strength: 'hunch' }, 'strength');
    expectRejected(AgentBindingSchema, { ...binding, authority: 'rogue' }, 'authority');
    expectRejected(MetricSchema, { ...metric, source: 'api' }, 'source');
    expectRejected(DetailPageSchema, { ...detailPage, kind: 'video' }, 'kind');
  });
});

describe('JourneySnapshot', () => {
  it('parses a snapshot with a stage, a lane, an element, a purpose with a hard limit and a detail page', () => {
    const result = JourneySnapshotSchema.safeParse(snapshot);
    expect(result.success).toBe(true);
    expect(Object.keys(snapshot.stages)).toHaveLength(1);
    expect(Object.keys(snapshot.lanes)).toHaveLength(1);
    expect(Object.keys(snapshot.elements)).toHaveLength(1);
    expect(snapshot.purpose?.hardLimits).toHaveLength(1);
    expect(Object.keys(snapshot.detailPages)).toHaveLength(1);
  });

  it('rejects the same snapshot without detailPages', () => {
    expectRejected(JourneySnapshotSchema, without(snapshot, 'detailPages'), 'detailPages');
  });

  it('accepts a snapshot without a purpose', () => {
    expect(JourneySnapshotSchema.safeParse(without(snapshot, 'purpose')).success).toBe(true);
  });

  it('accepts an empty snapshot', () => {
    const empty: JourneySnapshot = {
      journey: { ...journey, stageIds: [], laneIds: [] },
      stages: {},
      lanes: {},
      elements: {},
      links: {},
      outcomes: {},
      detailPages: {},
    };
    expect(JourneySnapshotSchema.safeParse(empty).success).toBe(true);
  });

  it('rejects an invalid entity inside a record', () => {
    expectRejected(
      JourneySnapshotSchema,
      { ...snapshot, stages: { [stage.id]: { ...stage, name: '  ' } } },
      `stages.${stage.id}.name`,
    );
  });
});

describe('JourneyRecords', () => {
  it('rejects a missing evidence or metrics record', () => {
    expectRejected(JourneyRecordsSchema, { metrics: {} }, 'evidence');
    expectRejected(JourneyRecordsSchema, { evidence: {} }, 'metrics');
  });

  it('accepts empty records', () => {
    expect(JourneyRecordsSchema.safeParse({ evidence: {}, metrics: {} }).success).toBe(true);
  });
});

// --- Sources (D38, CONTEXT-CONTRACT 2.1) --------------------------------------------------------

describe('sources', () => {
  const source: Source = {
    id: id(100),
    label: 'Discharge policy',
    url: 'https://example.org/sharepoint/discharge-policy',
    system: 'SharePoint',
    freshness,
  };
  const bare: Source = { id: id(101), label: 'Frailty register guidance', freshness };
  /** Every line break the one-line rule refuses, the Unicode ones included. */
  const BREAKS = ['\n', '\r', '\r\n', '\v', '\f', '\u0085', '\u2028', '\u2029'];

  it('parses a source with a link and a system, and one with neither, keeping the data as given', () => {
    expect(SourceSchema.parse(source)).toStrictEqual(source);
    expect(SourceSchema.parse(bare)).toStrictEqual(bare);
  });

  it('requires an id, a label and a freshness, and rejects an unknown key', () => {
    expectRejected(SourceSchema, without(source, 'id'), 'id');
    expectRejected(SourceSchema, without(source, 'label'), 'label');
    expectRejected(SourceSchema, without(source, 'freshness'), 'freshness');
    expectRejected(SourceSchema, { ...source, id: 'policy-1' }, 'id');
    expect(issuesOf(SourceSchema, { ...source, owner: 'Ward manager' })).toEqual([
      { path: '', code: 'unrecognized_keys' },
    ]);
    expectRejected(SourceSchema, { ...source, url: null }, 'url');
  });

  it('takes a label of up to 200 characters, a link of up to 2,000 and a system of up to 100', () => {
    expect(MAX_SOURCE_LABEL_LENGTH).toBe(200);
    expect(MAX_SOURCE_URL_LENGTH).toBe(2_000);
    expect(MAX_SOURCE_SYSTEM_LENGTH).toBe(100);
    const longest = {
      ...source,
      label: 'l'.repeat(200),
      url: 'u'.repeat(2_000),
      system: 's'.repeat(100),
    };
    expect(SourceSchema.safeParse(longest).success).toBe(true);
    expectRejected(SourceSchema, { ...source, label: 'l'.repeat(201) }, 'label');
    expectRejected(SourceSchema, { ...source, url: 'u'.repeat(2_001) }, 'url');
    expectRejected(SourceSchema, { ...source, system: 's'.repeat(101) }, 'system');
  });

  it('rejects a blank label, link or system', () => {
    for (const blank of ['', ' ', '\t ']) {
      expectRejected(SourceSchema, { ...source, label: blank }, 'label');
      expectRejected(SourceSchema, { ...source, url: blank }, 'url');
      expectRejected(SourceSchema, { ...source, system: blank }, 'system');
    }
  });

  it('rejects any line break in the label or the system, with a plain message', () => {
    for (const lineBreak of BREAKS) {
      const label = `Discharge${lineBreak}policy`;
      expect(issuesOf(SourceSchema, { ...source, label })).toEqual([
        { path: 'label', code: 'custom' },
      ]);
      expectRejected(SourceSchema, { ...source, system: `Share${lineBreak}Point` }, 'system');
    }
    const result = SourceSchema.safeParse({ ...source, label: 'One\nTwo' });
    expect(result.error?.issues.map((issue) => issue.message)).toEqual([
      'must be on one line, with no line breaks',
    ]);
  });

  it('takes any text as the link, a path or a line break included', () => {
    for (const url of [
      'https://example.org/a?b=c',
      'C:\\Policies\\Discharge.docx',
      'SharePoint > Wards > Discharge',
      'First line\nSecond line',
    ]) {
      expect(SourceSchema.safeParse({ ...source, url }).success, url).toBe(true);
    }
  });

  it('keeps spaces around a label or a system, as the other non-blank fields do', () => {
    // NonBlankSchema never trims, and the one-line rule only refuses line breaks.
    const spaced = { ...source, label: '  Discharge policy ', system: ' SharePoint\t' };
    expect(SourceSchema.parse(spaced)).toStrictEqual(spaced);
    expect(OneLineSchema.safeParse(' a ').success).toBe(true);
    expect(OneLineSchema.safeParse(' ').success).toBe(false);
  });

  it('is optional on an element: an element without sources still parses, and one with them too', () => {
    expect(ElementSchema.safeParse(element).success).toBe(true);
    expect(ElementSchema.safeParse({ ...element, sources: [source, bare] }).success).toBe(true);
    expectRejected(
      ElementSchema,
      { ...element, sources: [{ ...source, label: ' ' }] },
      'sources.0.label',
    );
    expectRejected(ElementSchema, { ...element, sources: source }, 'sources');
  });

  it('leaves an empty list to the invariants, as it does an empty detailIds', () => {
    expect(ElementSchema.safeParse({ ...element, sources: [] }).success).toBe(true);
    expect(ElementSchema.safeParse({ ...element, detailIds: [] }).success).toBe(true);
  });

  it('keeps a snapshot from before sources valid, and accepts one with them', () => {
    expect(JourneySnapshotSchema.safeParse(snapshot).success).toBe(true);
    const sourced: JourneySnapshot = {
      ...snapshot,
      elements: { [element.id]: { ...element, detailIds: [detailPage.id], sources: [source] } },
    };
    expect(JourneySnapshotSchema.parse(sourced)).toStrictEqual(sourced);
  });
});

// --- M8: pictures, feelings, status, touchpoints and the cast (VISUAL-CONTRACT 2.1) -------------

describe('M8 limits', () => {
  it("are the contract's", () => {
    expect([
      MAX_PICTURE_DESCRIPTION_LENGTH,
      MAX_RECIPE_JSON_LENGTH,
      MAX_LOOK_JSON_LENGTH,
      MAX_FEELING_WORD_LENGTH,
      MAX_FEELING_QUOTE_LENGTH,
      MAX_PLANNED_FOR_LENGTH,
      MAX_TOUCHPOINT_NAME_LENGTH,
      MAX_TOUCHPOINT_DESCRIPTION_LENGTH,
      MAX_TOUCHPOINT_OWNER_LENGTH,
      MAX_CAST_NAME_LENGTH,
      MAX_CAST_ROLE_LENGTH,
    ]).toStrictEqual([300, 8_000, 2_000, 40, 280, 40, 80, 300, 100, 60, 100]);
  });
});

describe('pictures', () => {
  const recipe = {
    v: 1,
    setting: { kind: 'kitchen', time: '18:40' },
    people: [{ who: id(140), at: 'table' }],
    props: [{ kind: 'kettle', on: 'counter' }],
  };
  const scene = { kind: 'scene', recipe, description: 'Grace at her kitchen table.' };
  const image = {
    kind: 'image',
    imageId: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    description: 'A photo of the ward.',
  };

  it('parses a scene and an image, keeping the data as given', () => {
    expect(PictureSchema.parse(scene)).toStrictEqual(scene);
    expect(PictureSchema.parse(image)).toStrictEqual(image);
  });

  it('needs a description of 1 to 300 characters, on as many lines as it likes', () => {
    expect(PictureSchema.safeParse({ ...image, description: 'd'.repeat(300) }).success).toBe(true);
    expect(PictureSchema.safeParse({ ...image, description: 'Two\nlines' }).success).toBe(true);
    expectRejected(PictureSchema, { ...image, description: 'd'.repeat(301) }, 'description');
    expectRejected(PictureSchema, { ...image, description: '  ' }, 'description');
    expectRejected(PictureSchema, without(scene, 'description'), 'description');
  });

  it('takes an image id that is a SHA-256 in lower-case hex, and nothing else', () => {
    for (const imageId of ['E3B0'.padEnd(64, '0'), 'e3b0', 'g'.repeat(64), 'a'.repeat(65)]) {
      expectRejected(PictureSchema, { ...image, imageId }, 'imageId');
    }
  });

  it('keeps each kind to its own fields', () => {
    expectRejected(PictureSchema, { ...image, recipe }, '');
    expectRejected(PictureSchema, { ...scene, imageId: image.imageId }, '');
    expectRejected(PictureSchema, { ...scene, kind: 'drawing' }, 'kind');
  });
});

describe('feelings', () => {
  const feeling = { score: -1, word: 'Worried', quote: 'Who do I ring?', basis: 'anecdote' };

  it('parses a feeling with and without a quote', () => {
    expect(FeelingSchema.parse(feeling)).toStrictEqual(feeling);
    expect(FeelingSchema.safeParse(without(feeling, 'quote')).success).toBe(true);
  });

  it('takes the five scores and no other', () => {
    for (const score of [-2, -1, 0, 1, 2]) {
      expect(FeelingSchema.safeParse({ ...feeling, score }).success, String(score)).toBe(true);
    }
    for (const score of [-3, 3, 0.5, '1', null]) {
      expectRejected(FeelingSchema, { ...feeling, score }, 'score');
    }
  });

  it('needs a word on one line of at most 40 characters, and a quote of at most 280', () => {
    expect(FeelingSchema.safeParse({ ...feeling, word: 'w'.repeat(40) }).success).toBe(true);
    expectRejected(FeelingSchema, { ...feeling, word: 'w'.repeat(41) }, 'word');
    expectRejected(FeelingSchema, { ...feeling, word: 'Anxious\nand alone' }, 'word');
    expectRejected(FeelingSchema, { ...feeling, word: ' ' }, 'word');
    expect(FeelingSchema.safeParse({ ...feeling, quote: 'q'.repeat(280) }).success).toBe(true);
    expect(FeelingSchema.safeParse({ ...feeling, quote: 'Line one.\nLine two.' }).success).toBe(
      true,
    );
    expectRejected(FeelingSchema, { ...feeling, quote: 'q'.repeat(281) }, 'quote');
    expectRejected(FeelingSchema, { ...feeling, quote: '' }, 'quote');
  });

  it('rests on an evidence strength', () => {
    expectRejected(FeelingSchema, { ...feeling, basis: 'hunch' }, 'basis');
    expectRejected(FeelingSchema, without(feeling, 'basis'), 'basis');
  });
});

describe('status and plannedFor on an element', () => {
  it('takes the six statuses', () => {
    expect(StepStatusSchema.options).toStrictEqual([
      'proposed',
      'planned',
      'built',
      'live',
      'atRisk',
      'retired',
    ]);
    for (const status of StepStatusSchema.options) {
      expect(ElementSchema.safeParse({ ...element, status }).success, status).toBe(true);
    }
    expectRejected(ElementSchema, { ...element, status: 'at risk' }, 'status');
  });

  it('takes a plannedFor on one line of at most 40 characters', () => {
    const planned = { ...element, status: 'planned' };
    expect(ElementSchema.safeParse({ ...planned, plannedFor: 'Q1 2027' }).success).toBe(true);
    expect(ElementSchema.safeParse({ ...planned, plannedFor: 'p'.repeat(40) }).success).toBe(true);
    expectRejected(ElementSchema, { ...planned, plannedFor: 'p'.repeat(41) }, 'plannedFor');
    expectRejected(ElementSchema, { ...planned, plannedFor: 'Q1\n2027' }, 'plannedFor');
    expectRejected(ElementSchema, { ...planned, plannedFor: ' ' }, 'plannedFor');
  });

  it('leaves the rules across fields to the invariants', () => {
    // plannedFor without status planned, a stored live, and an empty or repeated touchpointIds
    // pass the schema: checkInvariants reports them, and apply refuses commands that make them.
    expect(ElementSchema.safeParse({ ...element, plannedFor: 'Q1 2027' }).success).toBe(true);
    expect(ElementSchema.safeParse({ ...element, touchpointIds: [] }).success).toBe(true);
    expect(ElementSchema.safeParse({ ...element, touchpointIds: [id(1), id(1)] }).success).toBe(
      true,
    );
    expectRejected(ElementSchema, { ...element, touchpointIds: ['phone'] }, 'touchpointIds.0');
  });
});

describe('touchpoints and the cast', () => {
  const touchpoint: Touchpoint = {
    id: id(130),
    name: 'GP phone line',
    kind: 'channel',
    description: 'The surgery line.',
    ownerRole: 'Practice manager',
  };
  const member: CastMember = { id: id(140), name: 'Grace', role: 'Older person', look: {} };

  it('parse as given', () => {
    expect(TouchpointSchema.parse(touchpoint)).toStrictEqual(touchpoint);
    expect(CastMemberSchema.parse(member)).toStrictEqual(member);
  });

  it('take the five touchpoint kinds', () => {
    for (const kind of ['channel', 'system', 'document', 'place', 'device']) {
      expect(TouchpointSchema.safeParse({ ...touchpoint, kind }).success, kind).toBe(true);
    }
    expectRejected(TouchpointSchema, { ...touchpoint, kind: 'phone' }, 'kind');
  });

  it('keep a look to a JSON object of at most 2,000 characters', () => {
    const lookOf = (length: number): Record<string, unknown> => ({
      notes: 'x'.repeat(length - '{"notes":""}'.length),
    });
    expect(CastMemberSchema.safeParse({ ...member, look: lookOf(2_000) }).success).toBe(true);
    expectRejected(CastMemberSchema, { ...member, look: lookOf(2_001) }, 'look');
    expectRejected(CastMemberSchema, { ...member, look: 'tall' }, 'look');
    expectRejected(CastMemberSchema, { ...member, look: { born: new Date(0) } }, 'look');
  });

  it('keep a snapshot from before M8 valid, and accept one with a registry and a cast', () => {
    expect(JourneySnapshotSchema.safeParse(snapshot).success).toBe(true);
    const visual: JourneySnapshot = {
      ...snapshot,
      touchpoints: { [touchpoint.id]: touchpoint },
      cast: { [member.id]: member },
    };
    expect(JourneySnapshotSchema.parse(visual)).toStrictEqual(visual);
    expectRejected(
      JourneySnapshotSchema,
      { ...snapshot, touchpoints: { [touchpoint.id]: { ...touchpoint, name: '' } } },
      `touchpoints.${touchpoint.id}.name`,
    );
  });
});

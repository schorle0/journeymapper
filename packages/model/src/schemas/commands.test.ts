import { describe, expect, expectTypeOf, it } from 'vitest';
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
  Lane,
  Link,
  Metric,
  Outcome,
  Picture,
  SceneRecipe,
  Source,
  Stage,
  Touchpoint,
} from '../types.js';
import {
  AddCastMemberCommandSchema,
  AddDetailPageCommandSchema,
  AddElementCommandSchema,
  AddEvidenceCommandSchema,
  AddHardLimitCommandSchema,
  AddLaneCommandSchema,
  AddMetricCommandSchema,
  AddOutcomeCommandSchema,
  AddSourceCommandSchema,
  AddStageCommandSchema,
  AddTouchpointCommandSchema,
  AnyCommandSchema,
  AttachChildJourneyCommandSchema,
  AttachMetricCommandSchema,
  BindAgentCommandSchema,
  BLUEPRINT_COMMAND_TYPES,
  ClearPurposeCommandSchema,
  CommandSchema,
  CreateJourneyCommandSchema,
  CreateServiceCommandSchema,
  DetachChildJourneyCommandSchema,
  DetachMetricCommandSchema,
  LinkElementsCommandSchema,
  MoveElementCommandSchema,
  MoveLaneCommandSchema,
  MoveStageCommandSchema,
  RECORD_COMMAND_TYPES,
  RecordCommandSchema,
  ReleaseVersionCommandSchema,
  RemoveCastMemberCommandSchema,
  RemoveDetailPageCommandSchema,
  RemoveElementCommandSchema,
  RemoveEvidenceCommandSchema,
  RemoveHardLimitCommandSchema,
  RemoveLaneCommandSchema,
  RemoveMetricCommandSchema,
  RemoveOutcomeCommandSchema,
  RemoveSourceCommandSchema,
  RemoveStageCommandSchema,
  RemoveTouchpointCommandSchema,
  RenameStageCommandSchema,
  SetIntendedOutcomeCommandSchema,
  SetMetricSeriesCommandSchema,
  SetPurposeCommandSchema,
  UnbindAgentCommandSchema,
  UnlinkElementsCommandSchema,
  UpdateCastMemberCommandSchema,
  UpdateDetailPageCommandSchema,
  UpdateElementCommandSchema,
  UpdateSourceCommandSchema,
  UpdateTouchpointCommandSchema,
  VerifyElementCommandSchema,
  WORKSPACE_COMMAND_TYPES,
  WorkspaceCommandSchema,
} from './commands.js';
import type {
  AnyCommand,
  Command,
  CommandOf,
  RecordCommand,
  WorkspaceCommand,
} from './commands.js';

// --- Fixtures ----------------------------------------------------------------------------------

/** A valid ULID: `01HZZZ` plus 20 digits. */
const id = (n: number): string => `01HZZZ${String(n).padStart(20, '0')}`;

const AT = '2026-10-17T12:00:00.000Z';

const person: Actor = { kind: 'person', userId: id(1) };
const freshness: Freshness = { verifiedAt: AT, verifiedBy: person };
const stage: Stage = { id: id(20), name: 'Arrive', intendedOutcome: 'Seen quickly', order: 0 };
const lane: Lane = { id: id(21), kind: 'agent', name: 'Triage agent', order: 1 };
const binding: AgentBinding = {
  agentName: 'Triage assistant',
  authority: 'assistive',
  escalatesTo: 'Charge nurse',
  accountableRole: 'Ward manager',
};
const element: Omit<Element, 'detailIds'> = {
  id: id(30),
  stageId: id(20),
  laneId: id(21),
  slot: 0,
  type: 'agentTask',
  title: 'Sort the queue',
  description: 'Orders arrivals by urgency',
  ownerRole: 'Charge nurse',
  freshness,
  agent: binding,
  childJourneyId: id(12),
};
const link: Link = { id: id(31), from: id(30), to: id(32), kind: 'handoff' };
const outcome: Outcome = {
  id: id(40),
  stageId: id(20),
  level: 'operations',
  statement: 'Queue cleared hourly',
  metricIds: [id(70)],
};
const hardLimit: HardLimit = { id: id(60), text: 'Never skip triage', appliesTo: [id(30), id(20)] };
const metric: Metric = {
  id: id(70),
  name: 'Wait time',
  unit: 'minutes',
  source: 'csv',
  synthetic: true,
  series: [{ at: AT, value: 12.5 }],
  threshold: { op: '<', value: 15 },
};
const evidence: Evidence = {
  id: id(80),
  attachedTo: id(30),
  strength: 'qualitative',
  summary: 'Three interviews agree.',
  source: 'Interview round 2',
  addedBy: { kind: 'assistant', client: 'claude-code' },
  addedAt: AT,
};
const source: Source = {
  id: id(100),
  label: 'Triage policy',
  url: 'https://example.org/triage',
  system: 'SharePoint',
  freshness,
};
// M8
const touchpoint: Touchpoint = {
  id: id(130),
  name: 'GP phone line',
  kind: 'channel',
  description: 'The surgery line, answered from 8am.',
  ownerRole: 'Practice manager',
};
const member: CastMember = {
  id: id(140),
  name: 'Grace',
  role: 'Older person',
  look: { skin: 'tone-4', hair: 'grey bun', glasses: true },
};
const recipe: SceneRecipe = {
  v: 1,
  setting: { kind: 'kitchen', time: '18:40' },
  framing: 'close',
  subject: id(140),
  people: [{ who: id(140), at: 'table', pose: 'sit', holds: 'phone' }],
  props: [{ kind: 'kettle', on: 'counter' }],
};
const scene: Picture = {
  kind: 'scene',
  recipe,
  description: 'Grace sits at her kitchen table with the phone.',
};
const IMAGE_ID = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const image: Picture = { kind: 'image', imageId: IMAGE_ID, description: 'A photo of the ward.' };
const detailPage: DetailPage = {
  id: id(90),
  elementId: id(30),
  kind: 'technical',
  title: 'Queue API',
  body: 'Calls `GET /queue`.',
  audienceRoles: ['Engineer'],
  refs: [{ label: 'Swagger', url: 'https://example.org/api', system: 'Queue service' }],
  freshness,
};

/** One valid example per command. The mapped type makes a missing command a compile error. */
const VALID: { [K in AnyCommand['type']]: CommandOf<K> } = {
  // Structure
  addStage: { type: 'addStage', stage },
  renameStage: { type: 'renameStage', stageId: id(20), name: 'Arrive and register' },
  moveStage: { type: 'moveStage', stageId: id(20), toIndex: 2 },
  removeStage: { type: 'removeStage', stageId: id(20), cascade: true },
  addLane: { type: 'addLane', lane },
  moveLane: { type: 'moveLane', laneId: id(21), toIndex: 0 },
  removeLane: { type: 'removeLane', laneId: id(21) },
  // Elements
  addElement: { type: 'addElement', element },
  updateElement: {
    type: 'updateElement',
    elementId: id(30),
    patch: { type: 'action', title: 'Sort', description: null, ownerRole: 'Sister' },
  },
  moveElement: { type: 'moveElement', elementId: id(30), stageId: id(20), laneId: id(21), slot: 1 },
  removeElement: { type: 'removeElement', elementId: id(30) },
  linkElements: { type: 'linkElements', link },
  unlinkElements: { type: 'unlinkElements', linkId: id(31) },
  // Meaning and purpose
  setIntendedOutcome: { type: 'setIntendedOutcome', stageId: id(20), intendedOutcome: '' },
  addOutcome: { type: 'addOutcome', outcome },
  removeOutcome: { type: 'removeOutcome', outcomeId: id(40) },
  attachMetric: { type: 'attachMetric', outcomeId: id(40), metricId: id(70), index: 0 },
  detachMetric: { type: 'detachMetric', outcomeId: id(40), metricId: id(70) },
  verifyElement: { type: 'verifyElement', elementId: id(30), freshness },
  bindAgent: { type: 'bindAgent', elementId: id(30), binding },
  unbindAgent: { type: 'unbindAgent', elementId: id(30) },
  setPurpose: {
    type: 'setPurpose',
    purpose: {
      id: id(50),
      identity: 'Who we are',
      intent: 'What we want',
      operations: 'How we run',
    },
  },
  clearPurpose: { type: 'clearPurpose' },
  addHardLimit: { type: 'addHardLimit', hardLimit, index: 0 },
  removeHardLimit: { type: 'removeHardLimit', hardLimitId: id(60) },
  // Detail
  addDetailPage: { type: 'addDetailPage', page: detailPage, index: 0 },
  updateDetailPage: {
    type: 'updateDetailPage',
    pageId: id(90),
    patch: {
      kind: 'note',
      title: 'Queue notes',
      body: 'Updated',
      audienceRoles: [],
      refs: [],
      freshness,
    },
  },
  removeDetailPage: { type: 'removeDetailPage', pageId: id(90) },
  // Sources (D38)
  addSource: { type: 'addSource', elementId: id(30), source, index: 0 },
  updateSource: {
    type: 'updateSource',
    sourceId: id(100),
    patch: { label: 'Triage policy v2', url: null, system: 'Notion', freshness },
  },
  removeSource: { type: 'removeSource', sourceId: id(100) },
  attachChildJourney: { type: 'attachChildJourney', elementId: id(30), childJourneyId: id(12) },
  detachChildJourney: { type: 'detachChildJourney', elementId: id(30) },
  // Touchpoints and the cast (M8)
  addTouchpoint: { type: 'addTouchpoint', touchpoint },
  updateTouchpoint: {
    type: 'updateTouchpoint',
    touchpointId: id(130),
    patch: { name: 'GP line', kind: 'system', description: null, ownerRole: 'Receptionist' },
  },
  removeTouchpoint: { type: 'removeTouchpoint', touchpointId: id(130) },
  addCastMember: { type: 'addCastMember', member },
  updateCastMember: {
    type: 'updateCastMember',
    memberId: id(140),
    patch: { name: 'Grace H.', role: 'Older person', look: {} },
  },
  removeCastMember: { type: 'removeCastMember', memberId: id(140) },
  // Records
  addEvidence: { type: 'addEvidence', evidence },
  removeEvidence: { type: 'removeEvidence', evidenceId: id(80) },
  addMetric: { type: 'addMetric', metric },
  removeMetric: { type: 'removeMetric', metricId: id(70) },
  setMetricSeries: { type: 'setMetricSeries', metricId: id(70), series: [{ at: AT, value: -4 }] },
  // Workspace
  createService: {
    type: 'createService',
    service: { id: id(10), name: 'Frailty pathway', audience: 'Older adults' },
  },
  createJourney: {
    type: 'createJourney',
    journey: { id: id(11), serviceId: id(10), name: 'Admission to home', gapThreshold: 4 },
  },
  releaseVersion: {
    type: 'releaseVersion',
    version: { id: id(120), journeyId: id(11), number: 1, note: 'First release', releasedAt: AT },
  },
};

/** Each command's own member schema, by the naming rule `<CommandName>CommandSchema`. */
const MEMBER_SCHEMAS: { [K in AnyCommand['type']]: z.ZodType } = {
  addStage: AddStageCommandSchema,
  renameStage: RenameStageCommandSchema,
  moveStage: MoveStageCommandSchema,
  removeStage: RemoveStageCommandSchema,
  addLane: AddLaneCommandSchema,
  moveLane: MoveLaneCommandSchema,
  removeLane: RemoveLaneCommandSchema,
  addElement: AddElementCommandSchema,
  updateElement: UpdateElementCommandSchema,
  moveElement: MoveElementCommandSchema,
  removeElement: RemoveElementCommandSchema,
  linkElements: LinkElementsCommandSchema,
  unlinkElements: UnlinkElementsCommandSchema,
  setIntendedOutcome: SetIntendedOutcomeCommandSchema,
  addOutcome: AddOutcomeCommandSchema,
  removeOutcome: RemoveOutcomeCommandSchema,
  attachMetric: AttachMetricCommandSchema,
  detachMetric: DetachMetricCommandSchema,
  verifyElement: VerifyElementCommandSchema,
  bindAgent: BindAgentCommandSchema,
  unbindAgent: UnbindAgentCommandSchema,
  setPurpose: SetPurposeCommandSchema,
  clearPurpose: ClearPurposeCommandSchema,
  addHardLimit: AddHardLimitCommandSchema,
  removeHardLimit: RemoveHardLimitCommandSchema,
  addDetailPage: AddDetailPageCommandSchema,
  updateDetailPage: UpdateDetailPageCommandSchema,
  removeDetailPage: RemoveDetailPageCommandSchema,
  addSource: AddSourceCommandSchema,
  updateSource: UpdateSourceCommandSchema,
  removeSource: RemoveSourceCommandSchema,
  attachChildJourney: AttachChildJourneyCommandSchema,
  detachChildJourney: DetachChildJourneyCommandSchema,
  addTouchpoint: AddTouchpointCommandSchema,
  updateTouchpoint: UpdateTouchpointCommandSchema,
  removeTouchpoint: RemoveTouchpointCommandSchema,
  addCastMember: AddCastMemberCommandSchema,
  updateCastMember: UpdateCastMemberCommandSchema,
  removeCastMember: RemoveCastMemberCommandSchema,
  addEvidence: AddEvidenceCommandSchema,
  removeEvidence: RemoveEvidenceCommandSchema,
  addMetric: AddMetricCommandSchema,
  removeMetric: RemoveMetricCommandSchema,
  setMetricSeries: SetMetricSeriesCommandSchema,
  createService: CreateServiceCommandSchema,
  createJourney: CreateJourneyCommandSchema,
  releaseVersion: ReleaseVersionCommandSchema,
};

const ALL_TYPES = [
  ...BLUEPRINT_COMMAND_TYPES,
  ...RECORD_COMMAND_TYPES,
  ...WORKSPACE_COMMAND_TYPES,
] as const;

const ENTRIES = Object.entries(VALID) as [AnyCommand['type'], AnyCommand][];

// --- Helpers -----------------------------------------------------------------------------------

interface Issue {
  path: string;
  code: string;
}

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

// --- The command set ---------------------------------------------------------------------------

describe('the command set', () => {
  it('has exactly the 39 blueprint commands', () => {
    expect([...BLUEPRINT_COMMAND_TYPES]).toEqual([
      'addStage',
      'renameStage',
      'moveStage',
      'removeStage',
      'addLane',
      'moveLane',
      'removeLane',
      'addElement',
      'updateElement',
      'moveElement',
      'removeElement',
      'linkElements',
      'unlinkElements',
      'setIntendedOutcome',
      'addOutcome',
      'removeOutcome',
      'attachMetric',
      'detachMetric',
      'verifyElement',
      'bindAgent',
      'unbindAgent',
      'setPurpose',
      'clearPurpose',
      'addHardLimit',
      'removeHardLimit',
      'addDetailPage',
      'updateDetailPage',
      'removeDetailPage',
      'addSource',
      'updateSource',
      'removeSource',
      'attachChildJourney',
      'detachChildJourney',
      'addTouchpoint',
      'updateTouchpoint',
      'removeTouchpoint',
      'addCastMember',
      'updateCastMember',
      'removeCastMember',
    ]);
    expect(BLUEPRINT_COMMAND_TYPES).toHaveLength(39);
  });

  it('has exactly the 5 record commands', () => {
    expect([...RECORD_COMMAND_TYPES]).toEqual([
      'addEvidence',
      'removeEvidence',
      'addMetric',
      'removeMetric',
      'setMetricSeries',
    ]);
  });

  it('has exactly the 3 workspace commands', () => {
    expect([...WORKSPACE_COMMAND_TYPES]).toEqual([
      'createService',
      'createJourney',
      'releaseVersion',
    ]);
  });

  it('lists no command twice', () => {
    expect(new Set(ALL_TYPES).size).toBe(ALL_TYPES.length);
    expect(ALL_TYPES).toHaveLength(47);
  });

  it('has a union member for every listed type, in order', () => {
    expect(CommandSchema.options.map((option) => option.shape.type.value)).toEqual([
      ...BLUEPRINT_COMMAND_TYPES,
    ]);
    expect(RecordCommandSchema.options.map((option) => option.shape.type.value)).toEqual([
      ...RECORD_COMMAND_TYPES,
    ]);
    expect(WorkspaceCommandSchema.options.map((option) => option.shape.type.value)).toEqual([
      ...WORKSPACE_COMMAND_TYPES,
    ]);
    expect(AnyCommandSchema.options.map((option) => option.shape.type.value)).toEqual([
      ...ALL_TYPES,
    ]);
  });

  it('has a valid example for every command', () => {
    expect(Object.keys(VALID).sort()).toEqual([...ALL_TYPES].sort());
  });

  it('has the type lists and the unions say the same thing', () => {
    expectTypeOf<(typeof BLUEPRINT_COMMAND_TYPES)[number]>().toEqualTypeOf<Command['type']>();
    expectTypeOf<(typeof RECORD_COMMAND_TYPES)[number]>().toEqualTypeOf<RecordCommand['type']>();
    expectTypeOf<(typeof WORKSPACE_COMMAND_TYPES)[number]>().toEqualTypeOf<
      WorkspaceCommand['type']
    >();
    expectTypeOf<AnyCommand>().toEqualTypeOf<Command | RecordCommand | WorkspaceCommand>();
  });

  it('picks a member with CommandOf', () => {
    expectTypeOf<CommandOf<'clearPurpose'>>().toEqualTypeOf<{ type: 'clearPurpose' }>();
    expectTypeOf<CommandOf<'removeStage'>>().toEqualTypeOf<{
      type: 'removeStage';
      stageId: string;
      cascade?: boolean;
    }>();
    expectTypeOf<CommandOf<'addStage'>['stage']>().toEqualTypeOf<Stage>();
    expectTypeOf<CommandOf<'addElement'>['element']>().toEqualTypeOf<Omit<Element, 'detailIds'>>();
    expectTypeOf<CommandOf<'addDetailPage'>['page']>().toEqualTypeOf<DetailPage>();
    expectTypeOf<CommandOf<'addEvidence'>['evidence']>().toEqualTypeOf<Evidence>();
    expectTypeOf<CommandOf<'addMetric'>['metric']>().toEqualTypeOf<Metric>();
    expectTypeOf<CommandOf<'bindAgent'>['binding']>().toEqualTypeOf<AgentBinding>();
    expectTypeOf<CommandOf<'verifyElement'>['freshness']>().toEqualTypeOf<Freshness>();
    // D38
    expectTypeOf<CommandOf<'addSource'>>().toEqualTypeOf<{
      type: 'addSource';
      elementId: string;
      source: Source;
      index?: number;
    }>();
    expectTypeOf<CommandOf<'updateSource'>['patch']>().toEqualTypeOf<{
      label?: string;
      url?: string | null;
      system?: string | null;
      freshness?: Freshness;
    }>();
    expectTypeOf<CommandOf<'removeSource'>>().toEqualTypeOf<{
      type: 'removeSource';
      sourceId: string;
    }>();
  });
});

// --- Valid examples ----------------------------------------------------------------------------

describe.each(ENTRIES)('%s', (type, example) => {
  it('parses with its own schema and keeps the data as given', () => {
    expect(MEMBER_SCHEMAS[type].parse(example)).toStrictEqual(example);
  });

  it('parses with AnyCommandSchema', () => {
    expect(AnyCommandSchema.parse(example)).toStrictEqual(example);
  });

  it('is in exactly one of the three unions', () => {
    const inBlueprint = CommandSchema.safeParse(example).success;
    const inRecord = RecordCommandSchema.safeParse(example).success;
    const inWorkspace = WorkspaceCommandSchema.safeParse(example).success;
    expect({ inBlueprint, inRecord, inWorkspace }).toEqual({
      inBlueprint: (BLUEPRINT_COMMAND_TYPES as readonly string[]).includes(type),
      inRecord: (RECORD_COMMAND_TYPES as readonly string[]).includes(type),
      inWorkspace: (WORKSPACE_COMMAND_TYPES as readonly string[]).includes(type),
    });
  });

  it('rejects an unknown key', () => {
    const issues = issuesOf(MEMBER_SCHEMAS[type], { ...example, unknownKey: true });
    expect(issues?.map((issue) => issue.code)).toContain('unrecognized_keys');
    expect(AnyCommandSchema.safeParse({ ...example, unknownKey: true }).success).toBe(false);
  });
});

describe('the unions', () => {
  it.each(BLUEPRINT_COMMAND_TYPES)(
    'CommandSchema takes %s and RecordCommandSchema does not',
    (type) => {
      expect(CommandSchema.safeParse(VALID[type]).success).toBe(true);
      expect(RecordCommandSchema.safeParse(VALID[type]).success).toBe(false);
      expect(WorkspaceCommandSchema.safeParse(VALID[type]).success).toBe(false);
    },
  );

  it.each(RECORD_COMMAND_TYPES)(
    'RecordCommandSchema takes %s and CommandSchema does not',
    (type) => {
      expect(RecordCommandSchema.safeParse(VALID[type]).success).toBe(true);
      expect(CommandSchema.safeParse(VALID[type]).success).toBe(false);
      expect(WorkspaceCommandSchema.safeParse(VALID[type]).success).toBe(false);
    },
  );

  it.each(WORKSPACE_COMMAND_TYPES)(
    'WorkspaceCommandSchema takes %s and CommandSchema does not',
    (type) => {
      expect(WorkspaceCommandSchema.safeParse(VALID[type]).success).toBe(true);
      expect(CommandSchema.safeParse(VALID[type]).success).toBe(false);
      expect(RecordCommandSchema.safeParse(VALID[type]).success).toBe(false);
    },
  );

  it('rejects an unknown or missing type', () => {
    expectRejected(AnyCommandSchema, { type: 'deleteEverything' });
    expectRejected(AnyCommandSchema, {});
    expectRejected(AnyCommandSchema, null);
    expectRejected(AnyCommandSchema, 'addStage');
    expectRejected(CommandSchema, { type: 'addEvidence', evidence });
  });

  it('rejects a command with a missing payload field', () => {
    expectRejected(AnyCommandSchema, { type: 'addStage' }, 'stage');
    expectRejected(AnyCommandSchema, { type: 'moveStage', stageId: id(20) }, 'toIndex');
    expectRejected(AnyCommandSchema, { type: 'verifyElement', elementId: id(30) }, 'freshness');
  });
});

// --- Rejections --------------------------------------------------------------------------------

describe('ids in commands', () => {
  const bad: [string, string][] = [
    ['lower case', id(20).toLowerCase()],
    ['25 characters', id(20).slice(1)],
    ['starting with 8', `8${id(20).slice(1)}`],
  ];

  it.each(bad)('rejects an id that is %s', (_name, value) => {
    expectRejected(MoveStageCommandSchema, { ...VALID.moveStage, stageId: value }, 'stageId');
    expectRejected(
      AddStageCommandSchema,
      { type: 'addStage', stage: { ...stage, id: value } },
      'stage.id',
    );
    expectRejected(MoveElementCommandSchema, { ...VALID.moveElement, laneId: value }, 'laneId');
    expectRejected(
      CreateJourneyCommandSchema,
      { type: 'createJourney', journey: { id: id(11), serviceId: value, name: 'J' } },
      'journey.serviceId',
    );
  });
});

describe('titles, names and timestamps in commands', () => {
  it.each(['', '   '])('rejects the blank title %j', (blank) => {
    expectRejected(
      AddElementCommandSchema,
      { type: 'addElement', element: { ...element, title: blank } },
      'element.title',
    );
    expectRejected(
      UpdateElementCommandSchema,
      { ...VALID.updateElement, patch: { title: blank } },
      'patch.title',
    );
    expectRejected(RenameStageCommandSchema, { ...VALID.renameStage, name: blank }, 'name');
    expectRejected(
      AddDetailPageCommandSchema,
      { type: 'addDetailPage', page: { ...detailPage, title: blank } },
      'page.title',
    );
    expectRejected(
      UpdateDetailPageCommandSchema,
      { ...VALID.updateDetailPage, patch: { title: blank } },
      'patch.title',
    );
    expectRejected(
      AddHardLimitCommandSchema,
      { type: 'addHardLimit', hardLimit: { ...hardLimit, text: blank } },
      'hardLimit.text',
    );
    expectRejected(
      BindAgentCommandSchema,
      { ...VALID.bindAgent, binding: { ...binding, accountableRole: blank } },
      'binding.accountableRole',
    );
    expectRejected(
      CreateServiceCommandSchema,
      { type: 'createService', service: { id: id(10), name: blank, audience: '' } },
      'service.name',
    );
    expectRejected(
      CreateJourneyCommandSchema,
      { type: 'createJourney', journey: { id: id(11), serviceId: id(10), name: blank } },
      'journey.name',
    );
  });

  it('rejects a datetime without a timezone', () => {
    const naive = '2026-10-17T12:00:00';
    expectRejected(
      VerifyElementCommandSchema,
      { ...VALID.verifyElement, freshness: { ...freshness, verifiedAt: naive } },
      'freshness.verifiedAt',
    );
    expectRejected(
      AddEvidenceCommandSchema,
      { type: 'addEvidence', evidence: { ...evidence, addedAt: naive } },
      'evidence.addedAt',
    );
    expectRejected(
      SetMetricSeriesCommandSchema,
      { ...VALID.setMetricSeries, series: [{ at: naive, value: 1 }] },
      'series.0.at',
    );
  });
});

describe('numbers in commands', () => {
  const bad: [string, number][] = [
    ['negative', -1],
    ['fractional', 1.5],
    ['NaN', Number.NaN],
  ];

  describe.each(bad)('a %s number', (_name, value) => {
    it('is rejected as a position', () => {
      expectRejected(MoveStageCommandSchema, { ...VALID.moveStage, toIndex: value }, 'toIndex');
      expectRejected(MoveLaneCommandSchema, { ...VALID.moveLane, toIndex: value }, 'toIndex');
      expectRejected(MoveElementCommandSchema, { ...VALID.moveElement, slot: value }, 'slot');
      expectRejected(
        AddElementCommandSchema,
        { type: 'addElement', element: { ...element, slot: value } },
        'element.slot',
      );
      expectRejected(
        AddStageCommandSchema,
        { type: 'addStage', stage: { ...stage, order: value } },
        'stage.order',
      );
      expectRejected(AttachMetricCommandSchema, { ...VALID.attachMetric, index: value }, 'index');
      expectRejected(AddHardLimitCommandSchema, { ...VALID.addHardLimit, index: value }, 'index');
      expectRejected(AddDetailPageCommandSchema, { ...VALID.addDetailPage, index: value }, 'index');
    });
  });

  it('rejects a gapThreshold below 1', () => {
    expectRejected(
      CreateJourneyCommandSchema,
      {
        type: 'createJourney',
        journey: { id: id(11), serviceId: id(10), name: 'J', gapThreshold: 0 },
      },
      'journey.gapThreshold',
    );
    expectRejected(
      CreateJourneyCommandSchema,
      {
        type: 'createJourney',
        journey: { id: id(11), serviceId: id(10), name: 'J', gapThreshold: 1.5 },
      },
      'journey.gapThreshold',
    );
  });

  it('rejects a NaN or infinite metric value', () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expectRejected(
        AddMetricCommandSchema,
        { type: 'addMetric', metric: { ...metric, series: [{ at: AT, value }] } },
        'metric.series.0.value',
      );
      expectRejected(
        SetMetricSeriesCommandSchema,
        { ...VALID.setMetricSeries, series: [{ at: AT, value }] },
        'series.0.value',
      );
    }
  });

  it('accepts a position of 0 and an omitted optional index', () => {
    expect(AttachMetricCommandSchema.safeParse({ ...VALID.attachMetric, index: 0 }).success).toBe(
      true,
    );
    expect(
      AttachMetricCommandSchema.safeParse({
        type: 'attachMetric',
        outcomeId: id(40),
        metricId: id(70),
      }).success,
    ).toBe(true);
    expect(AddHardLimitCommandSchema.safeParse({ type: 'addHardLimit', hardLimit }).success).toBe(
      true,
    );
    expect(
      AddDetailPageCommandSchema.safeParse({ type: 'addDetailPage', page: detailPage }).success,
    ).toBe(true);
  });
});

describe('id lists in commands', () => {
  it('rejects a duplicate id in an entity carried by a command', () => {
    expectRejected(
      AddOutcomeCommandSchema,
      { type: 'addOutcome', outcome: { ...outcome, metricIds: [id(70), id(70)] } },
      'outcome.metricIds',
    );
    expectRejected(
      AddHardLimitCommandSchema,
      { type: 'addHardLimit', hardLimit: { ...hardLimit, appliesTo: [id(30), id(30)] } },
      'hardLimit.appliesTo',
    );
  });
});

describe('addElement', () => {
  it('rejects an element that carries detailIds', () => {
    const issues = issuesOf(AddElementCommandSchema, {
      type: 'addElement',
      element: { ...element, detailIds: [id(90)] },
    });
    expect(issues).toEqual([{ path: 'element', code: 'unrecognized_keys' }]);
    expectRejected(CommandSchema, { type: 'addElement', element: { ...element, detailIds: [] } });
    expectRejected(AnyCommandSchema, {
      type: 'addElement',
      element: { ...element, detailIds: [id(90)] },
    });
  });

  it('still takes a child journey and every other element field', () => {
    expect(
      AddElementCommandSchema.safeParse({
        type: 'addElement',
        element: { ...element, childJourneyId: id(12) },
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown key inside the element', () => {
    const issues = issuesOf(AddElementCommandSchema, {
      type: 'addElement',
      element: { ...element, colour: 'red' },
    });
    expect(issues?.map((issue) => issue.code)).toContain('unrecognized_keys');
  });
});

describe('updateElement', () => {
  const base = { type: 'updateElement', elementId: id(30) };

  it('rejects an empty patch', () => {
    expectRejected(UpdateElementCommandSchema, { ...base, patch: {} }, 'patch');
  });

  it('rejects a patch whose keys are all undefined', () => {
    expectRejected(UpdateElementCommandSchema, { ...base, patch: { title: undefined } }, 'patch');
  });

  it('rejects a missing patch', () => {
    expectRejected(UpdateElementCommandSchema, base, 'patch');
  });

  it('rejects title: null and type: null', () => {
    expectRejected(UpdateElementCommandSchema, { ...base, patch: { title: null } }, 'patch.title');
    expectRejected(UpdateElementCommandSchema, { ...base, patch: { type: null } }, 'patch.type');
  });

  it('accepts null for description and ownerRole', () => {
    expect(
      UpdateElementCommandSchema.parse({ ...base, patch: { description: null } }),
    ).toStrictEqual({ ...base, patch: { description: null } });
    expect(UpdateElementCommandSchema.parse({ ...base, patch: { ownerRole: null } })).toStrictEqual(
      { ...base, patch: { ownerRole: null } },
    );
    expect(
      UpdateElementCommandSchema.safeParse({ ...base, patch: { description: '', ownerRole: '' } })
        .success,
    ).toBe(true);
  });

  it('accepts any single field', () => {
    for (const patch of [
      { type: 'decision' },
      { title: 'New' },
      { description: 'x' },
      { ownerRole: 'x' },
    ]) {
      expect(UpdateElementCommandSchema.safeParse({ ...base, patch }).success).toBe(true);
    }
  });

  it('rejects keys that belong to other commands', () => {
    for (const key of [
      'freshness',
      'agent',
      'detailIds',
      'childJourneyId',
      'stageId',
      'slot',
      'id',
    ]) {
      const issues = issuesOf(UpdateElementCommandSchema, {
        ...base,
        patch: { title: 'x', [key]: 'whatever' },
      });
      expect(issues?.map((issue) => issue.code)).toContain('unrecognized_keys');
    }
  });

  it('rejects an invalid element type', () => {
    expectRejected(
      UpdateElementCommandSchema,
      { ...base, patch: { type: 'swimlane' } },
      'patch.type',
    );
  });
});

describe('updateDetailPage', () => {
  const base = { type: 'updateDetailPage', pageId: id(90) };

  it('rejects an empty patch', () => {
    expectRejected(UpdateDetailPageCommandSchema, { ...base, patch: {} }, 'patch');
    expectRejected(UpdateDetailPageCommandSchema, { ...base, patch: { body: undefined } }, 'patch');
  });

  it('accepts any single field', () => {
    for (const patch of [
      { kind: 'manual' },
      { title: 'T' },
      { body: '' },
      { audienceRoles: ['Nurse'] },
      { refs: [{ label: 'L' }] },
      { freshness },
    ]) {
      expect(UpdateDetailPageCommandSchema.safeParse({ ...base, patch }).success).toBe(true);
    }
  });

  it('rejects null and keys that the page does not allow changing', () => {
    expectRejected(
      UpdateDetailPageCommandSchema,
      { ...base, patch: { title: null } },
      'patch.title',
    );
    expectRejected(UpdateDetailPageCommandSchema, { ...base, patch: { body: null } }, 'patch.body');
    for (const key of ['id', 'elementId']) {
      const issues = issuesOf(UpdateDetailPageCommandSchema, {
        ...base,
        patch: { title: 'x', [key]: id(1) },
      });
      expect(issues?.map((issue) => issue.code)).toContain('unrecognized_keys');
    }
  });

  it('rejects an invalid field value', () => {
    expectRejected(
      UpdateDetailPageCommandSchema,
      { ...base, patch: { kind: 'video' } },
      'patch.kind',
    );
    expectRejected(
      UpdateDetailPageCommandSchema,
      { ...base, patch: { freshness: { verifiedAt: '2026-10-17', verifiedBy: person } } },
      'patch.freshness.verifiedAt',
    );
  });
});

// --- Sources (D38, CONTEXT-CONTRACT 2.2) --------------------------------------------------------

describe('addElement with sources', () => {
  it('takes the sources a new element carries', () => {
    const command = { type: 'addElement', element: { ...element, sources: [source] } };
    expect(AddElementCommandSchema.parse(command)).toStrictEqual(command);
  });

  it('rejects an empty list: a new element without sources leaves them out', () => {
    const result = AddElementCommandSchema.safeParse({
      type: 'addElement',
      element: { ...element, sources: [] },
    });
    expect(result.error?.issues.map((issue) => [issue.path.join('.'), issue.message])).toEqual([
      ['element.sources', 'must hold at least one source; leave sources out when there are none'],
    ]);
  });

  it('checks each source it carries', () => {
    expectRejected(
      AddElementCommandSchema,
      { type: 'addElement', element: { ...element, sources: [{ ...source, label: 'A\nB' }] } },
      'element.sources.0.label',
    );
  });
});

describe('addSource', () => {
  const base = { type: 'addSource', elementId: id(30) };

  it('takes an element id, a source and an optional index', () => {
    expect(AddSourceCommandSchema.parse({ ...base, source })).toStrictEqual({ ...base, source });
    expect(AddSourceCommandSchema.safeParse({ ...base, source, index: 3 }).success).toBe(true);
    expectRejected(AddSourceCommandSchema, { ...base, source, index: -1 }, 'index');
    expectRejected(AddSourceCommandSchema, { ...base, source, index: 1.5 }, 'index');
    expectRejected(AddSourceCommandSchema, { type: 'addSource', source }, 'elementId');
    expectRejected(AddSourceCommandSchema, base, 'source');
  });

  it('checks the source: one-line label and system, non-blank, within their lengths', () => {
    expectRejected(
      AddSourceCommandSchema,
      { ...base, source: { ...source, label: 'A\nB' } },
      'source.label',
    );
    expectRejected(
      AddSourceCommandSchema,
      { ...base, source: { ...source, label: '' } },
      'source.label',
    );
    expectRejected(
      AddSourceCommandSchema,
      { ...base, source: { ...source, system: 'Share\rPoint' } },
      'source.system',
    );
    expectRejected(
      AddSourceCommandSchema,
      { ...base, source: { ...source, url: 'x'.repeat(2_001) } },
      'source.url',
    );
    expectRejected(
      AddSourceCommandSchema,
      { ...base, source: { ...source, colour: 'red' } },
      'source',
    );
  });
});

describe('updateSource', () => {
  const base = { type: 'updateSource', sourceId: id(100) };

  it('rejects an empty patch, or one whose keys are all undefined', () => {
    expectRejected(UpdateSourceCommandSchema, { ...base, patch: {} }, 'patch');
    expectRejected(UpdateSourceCommandSchema, { ...base, patch: { label: undefined } }, 'patch');
    expectRejected(UpdateSourceCommandSchema, base, 'patch');
  });

  it('accepts any single field, and null for the link and the system', () => {
    for (const patch of [
      { label: 'Policy' },
      { url: 'https://example.org' },
      { url: null },
      { system: 'Notion' },
      { system: null },
      { freshness },
    ]) {
      expect(UpdateSourceCommandSchema.parse({ ...base, patch })).toStrictEqual({ ...base, patch });
    }
  });

  it('rejects null for the label and the freshness, which a source always has', () => {
    expectRejected(UpdateSourceCommandSchema, { ...base, patch: { label: null } }, 'patch.label');
    expectRejected(
      UpdateSourceCommandSchema,
      { ...base, patch: { freshness: null } },
      'patch.freshness',
    );
  });

  it('checks the values as a source does', () => {
    expectRejected(
      UpdateSourceCommandSchema,
      { ...base, patch: { label: 'A\u2028B' } },
      'patch.label',
    );
    expectRejected(UpdateSourceCommandSchema, { ...base, patch: { label: ' ' } }, 'patch.label');
    expectRejected(UpdateSourceCommandSchema, { ...base, patch: { url: '' } }, 'patch.url');
    expectRejected(
      UpdateSourceCommandSchema,
      { ...base, patch: { system: 's'.repeat(101) } },
      'patch.system',
    );
  });

  it('rejects keys a source does not allow changing', () => {
    for (const key of ['id', 'elementId']) {
      const issues = issuesOf(UpdateSourceCommandSchema, {
        ...base,
        patch: { label: 'x', [key]: id(1) },
      });
      expect(issues?.map((issue) => issue.code)).toContain('unrecognized_keys');
    }
  });
});

describe('removeSource', () => {
  it('takes a source id and nothing else', () => {
    expect(
      RemoveSourceCommandSchema.safeParse({ type: 'removeSource', sourceId: id(100) }).success,
    ).toBe(true);
    expectRejected(RemoveSourceCommandSchema, { type: 'removeSource', sourceId: 'x' }, 'sourceId');
    expectRejected(RemoveSourceCommandSchema, {
      type: 'removeSource',
      sourceId: id(100),
      elementId: id(30),
    });
  });
});

describe('cascade', () => {
  it('is optional and boolean on removeStage and removeLane', () => {
    expect(
      RemoveStageCommandSchema.safeParse({ type: 'removeStage', stageId: id(20) }).success,
    ).toBe(true);
    expect(RemoveLaneCommandSchema.safeParse({ type: 'removeLane', laneId: id(21) }).success).toBe(
      true,
    );
    expect(
      RemoveStageCommandSchema.safeParse({ type: 'removeStage', stageId: id(20), cascade: false })
        .success,
    ).toBe(true);
    expectRejected(
      RemoveStageCommandSchema,
      { type: 'removeStage', stageId: id(20), cascade: 'yes' },
      'cascade',
    );
    expectRejected(
      RemoveLaneCommandSchema,
      { type: 'removeLane', laneId: id(21), cascade: 1 },
      'cascade',
    );
    expectRejected(
      RemoveLaneCommandSchema,
      { type: 'removeLane', laneId: id(21), cascade: null },
      'cascade',
    );
  });
});

describe('setPurpose and clearPurpose', () => {
  const purpose = { id: id(50), identity: 'a', intent: 'b', operations: 'c' };

  it('takes id, identity, intent and operations and nothing else', () => {
    expect(SetPurposeCommandSchema.safeParse({ type: 'setPurpose', purpose }).success).toBe(true);
    const issues = issuesOf(SetPurposeCommandSchema, {
      type: 'setPurpose',
      purpose: { ...purpose, hardLimits: [] },
    });
    expect(issues).toEqual([{ path: 'purpose', code: 'unrecognized_keys' }]);
  });

  it('requires all four fields', () => {
    for (const key of ['id', 'identity', 'intent', 'operations']) {
      const rest = without(purpose, key);
      expectRejected(
        SetPurposeCommandSchema,
        { type: 'setPurpose', purpose: rest },
        `purpose.${key}`,
      );
    }
  });

  it('has no payload on clearPurpose', () => {
    expect(ClearPurposeCommandSchema.parse({ type: 'clearPurpose' })).toStrictEqual({
      type: 'clearPurpose',
    });
    expectRejected(ClearPurposeCommandSchema, { type: 'clearPurpose', purposeId: id(50) });
  });
});

describe('workspace commands', () => {
  it('createService takes id, name and audience only', () => {
    const issues = issuesOf(CreateServiceCommandSchema, {
      type: 'createService',
      service: { id: id(10), name: 'S', audience: '', journeyIds: [] },
    });
    expect(issues).toEqual([{ path: 'service', code: 'unrecognized_keys' }]);
  });

  it('createJourney takes id, serviceId, name and an optional gapThreshold only', () => {
    expect(
      CreateJourneyCommandSchema.safeParse({
        type: 'createJourney',
        journey: { id: id(11), serviceId: id(10), name: 'J' },
      }).success,
    ).toBe(true);
    const issues = issuesOf(CreateJourneyCommandSchema, {
      type: 'createJourney',
      journey: { id: id(11), serviceId: id(10), name: 'J', stageIds: [] },
    });
    expect(issues).toEqual([{ path: 'journey', code: 'unrecognized_keys' }]);
  });

  describe('releaseVersion', () => {
    const release = VALID.releaseVersion;

    it('takes id, journeyId, number, note, releasedAt and an optional decisionId only', () => {
      expect(ReleaseVersionCommandSchema.parse(release)).toStrictEqual(release);
      expect(
        issuesOf(ReleaseVersionCommandSchema, {
          type: 'releaseVersion',
          version: { ...release.version, snapshot: {} },
        }),
      ).toEqual([{ path: 'version', code: 'unrecognized_keys' }]);
      expect(
        issuesOf(ReleaseVersionCommandSchema, {
          type: 'releaseVersion',
          version: { ...release.version, extra: 1 },
        }),
      ).toEqual([{ path: 'version', code: 'unrecognized_keys' }]);
    });

    it('takes the decision that releases a later version, and keeps it as given', () => {
      const later = {
        type: 'releaseVersion',
        version: { ...release.version, number: 2, decisionId: id(105) },
      };
      expect(ReleaseVersionCommandSchema.parse(later)).toStrictEqual(later);
      expect(AnyCommandSchema.parse(later)).toStrictEqual(later);
      expect(WorkspaceCommandSchema.parse(later)).toStrictEqual(later);
    });

    it('rejects a malformed decision id', () => {
      for (const decisionId of [id(105).toLowerCase(), id(105).slice(1), '']) {
        expectRejected(
          ReleaseVersionCommandSchema,
          { type: 'releaseVersion', version: { ...release.version, decisionId } },
          'version.decisionId',
        );
      }
    });

    it.each(['id', 'journeyId', 'number', 'note', 'releasedAt'])('requires %s', (key) => {
      expectRejected(
        ReleaseVersionCommandSchema,
        { type: 'releaseVersion', version: without(release.version, key) },
        `version.${key}`,
      );
    });

    it.each(['', '   '])('rejects the blank note %j', (note) => {
      expectRejected(
        ReleaseVersionCommandSchema,
        { type: 'releaseVersion', version: { ...release.version, note } },
        'version.note',
      );
    });

    it.each([0, -1, 1.5, Number.NaN])('rejects the version number %s', (number) => {
      expectRejected(
        ReleaseVersionCommandSchema,
        { type: 'releaseVersion', version: { ...release.version, number } },
        'version.number',
      );
    });

    it('rejects a malformed id and a datetime without a timezone', () => {
      expectRejected(
        ReleaseVersionCommandSchema,
        { type: 'releaseVersion', version: { ...release.version, id: id(120).toLowerCase() } },
        'version.id',
      );
      expectRejected(
        ReleaseVersionCommandSchema,
        { type: 'releaseVersion', version: { ...release.version, journeyId: 'abc' } },
        'version.journeyId',
      );
      expectRejected(
        ReleaseVersionCommandSchema,
        {
          type: 'releaseVersion',
          version: { ...release.version, releasedAt: '2026-10-17T12:00:00' },
        },
        'version.releasedAt',
      );
    });

    it('is a workspace command: AnyCommandSchema and WorkspaceCommandSchema take it, CommandSchema does not', () => {
      expect(AnyCommandSchema.safeParse(release).success).toBe(true);
      expect(WorkspaceCommandSchema.safeParse(release).success).toBe(true);
      expect(CommandSchema.safeParse(release).success).toBe(false);
      expect(RecordCommandSchema.safeParse(release).success).toBe(false);
    });
  });
});

// --- M8: pictures, feelings, status and touchpoints on a step (VISUAL-CONTRACT 2.1, 2.2) -------

/** A recipe of `length` characters as JSON, padded in a key the kit owns. */
function recipeOfLength(length: number): Record<string, unknown> {
  const base = { v: 1, setting: { kind: 'kitchen' }, people: [], props: [], note: '' };
  const padding = length - JSON.stringify(base).length;
  return { ...base, note: 'x'.repeat(padding) };
}

describe('addElement with the M8 fields', () => {
  const visual = {
    ...element,
    picture: scene,
    feeling: { score: -2, word: 'Anxious', basis: 'anecdote' },
  };

  it('takes a picture, a feeling, a status, plannedFor and touchpoints', () => {
    const full = {
      ...visual,
      status: 'planned',
      plannedFor: 'Q1 2027',
      touchpointIds: [id(130), id(131)],
    };
    expect(issuesOf(AddElementCommandSchema, { type: 'addElement', element: full })).toBeNull();
    expect(
      issuesOf(AddElementCommandSchema, {
        type: 'addElement',
        element: { ...element, picture: image },
      }),
    ).toBeNull();
  });

  it('rejects an empty touchpointIds: a step without touchpoints leaves them out', () => {
    const result = AddElementCommandSchema.safeParse({
      type: 'addElement',
      element: { ...element, touchpointIds: [] },
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      'must hold at least one touchpoint id; leave touchpointIds out, or send null to remove them all',
    );
  });

  it('lets a repeated touchpoint id through, for apply to refuse as INVALID_VALUE', () => {
    const twice = { ...element, touchpointIds: [id(130), id(130)] };
    expect(issuesOf(AddElementCommandSchema, { type: 'addElement', element: twice })).toBeNull();
  });

  it('checks a status, a plannedFor and a touchpoint id', () => {
    const add = (fields: Record<string, unknown>): unknown => ({
      type: 'addElement',
      element: { ...element, ...fields },
    });
    expectRejected(AddElementCommandSchema, add({ status: 'at risk' }), 'element.status');
    expectRejected(AddElementCommandSchema, add({ plannedFor: '  ' }), 'element.plannedFor');
    expectRejected(AddElementCommandSchema, add({ plannedFor: 'Q1\n2027' }), 'element.plannedFor');
    expectRejected(
      AddElementCommandSchema,
      add({ plannedFor: 'x'.repeat(41) }),
      'element.plannedFor',
    );
    expect(issuesOf(AddElementCommandSchema, add({ plannedFor: 'x'.repeat(40) }))).toBeNull();
    expectRejected(
      AddElementCommandSchema,
      add({ touchpointIds: ['phone'] }),
      'element.touchpointIds.0',
    );
  });
});

describe('updateElement with the M8 fields', () => {
  const update = (patch: Record<string, unknown>): unknown => ({
    type: 'updateElement',
    elementId: id(30),
    patch,
  });

  it('accepts each field on its own, and null for each', () => {
    const fields: Record<string, unknown> = {
      picture: scene,
      feeling: { score: 2, word: 'Relieved', quote: 'Home at last.', basis: 'tested' },
      status: 'atRisk',
      plannedFor: 'Spring 2027',
      touchpointIds: [id(130)],
    };
    for (const [key, value] of Object.entries(fields)) {
      expect(issuesOf(UpdateElementCommandSchema, update({ [key]: value })), key).toBeNull();
      expect(issuesOf(UpdateElementCommandSchema, update({ [key]: null })), key).toBeNull();
    }
    expect(issuesOf(UpdateElementCommandSchema, update({ status: 'live' }))).toBeNull();
  });

  it('rejects an empty touchpointIds, which null says better', () => {
    expectRejected(
      UpdateElementCommandSchema,
      update({ touchpointIds: [] }),
      'patch.touchpointIds',
    );
  });

  it('checks the picture and the feeling inside the patch', () => {
    expectRejected(
      UpdateElementCommandSchema,
      update({ picture: { ...scene, description: '' } }),
      'patch.picture.description',
    );
    expectRejected(
      UpdateElementCommandSchema,
      update({ feeling: { score: 3, word: 'Elated', basis: 'tested' } }),
      'patch.feeling.score',
    );
  });
});

describe('the touchpoint commands', () => {
  it('addTouchpoint takes a whole touchpoint and checks it', () => {
    const add = (fields: Record<string, unknown>): unknown => ({
      type: 'addTouchpoint',
      touchpoint: { ...touchpoint, ...fields },
    });
    expect(issuesOf(AddTouchpointCommandSchema, add({}))).toBeNull();
    expect(
      issuesOf(AddTouchpointCommandSchema, {
        type: 'addTouchpoint',
        touchpoint: { id: id(130), name: '111', kind: 'channel' },
      }),
    ).toBeNull();
    expectRejected(AddTouchpointCommandSchema, add({ name: ' ' }), 'touchpoint.name');
    expectRejected(AddTouchpointCommandSchema, add({ name: 'a\nb' }), 'touchpoint.name');
    expectRejected(AddTouchpointCommandSchema, add({ name: 'n'.repeat(81) }), 'touchpoint.name');
    expect(issuesOf(AddTouchpointCommandSchema, add({ name: 'n'.repeat(80) }))).toBeNull();
    expectRejected(AddTouchpointCommandSchema, add({ kind: 'phone' }), 'touchpoint.kind');
    expectRejected(AddTouchpointCommandSchema, add({ description: '' }), 'touchpoint.description');
    expectRejected(
      AddTouchpointCommandSchema,
      add({ description: 'd'.repeat(301) }),
      'touchpoint.description',
    );
    expect(issuesOf(AddTouchpointCommandSchema, add({ description: 'two\nlines' }))).toBeNull();
    expectRejected(AddTouchpointCommandSchema, add({ ownerRole: 'a\nb' }), 'touchpoint.ownerRole');
    expectRejected(
      AddTouchpointCommandSchema,
      add({ ownerRole: 'o'.repeat(101) }),
      'touchpoint.ownerRole',
    );
    expectRejected(AddTouchpointCommandSchema, add({ placed: true }), 'touchpoint');
  });

  it('updateTouchpoint needs one field, and takes null only for the description and owner', () => {
    const update = (patch: Record<string, unknown>): unknown => ({
      type: 'updateTouchpoint',
      touchpointId: id(130),
      patch,
    });
    expectRejected(UpdateTouchpointCommandSchema, update({}), 'patch');
    expectRejected(UpdateTouchpointCommandSchema, update({ name: undefined }), 'patch');
    for (const patch of [
      { name: '111' },
      { kind: 'place' },
      { description: null },
      { ownerRole: null },
    ]) {
      expect(issuesOf(UpdateTouchpointCommandSchema, update(patch))).toBeNull();
    }
    expectRejected(UpdateTouchpointCommandSchema, update({ name: null }), 'patch.name');
    expectRejected(UpdateTouchpointCommandSchema, update({ kind: null }), 'patch.kind');
    expectRejected(UpdateTouchpointCommandSchema, update({ id: id(131) }), 'patch');
  });

  it('removeTouchpoint takes a touchpoint id and nothing else', () => {
    expect(
      issuesOf(RemoveTouchpointCommandSchema, { type: 'removeTouchpoint', touchpointId: id(130) }),
    ).toBeNull();
    expectRejected(
      RemoveTouchpointCommandSchema,
      { type: 'removeTouchpoint', touchpointId: id(130), force: true },
      '',
    );
  });
});

describe('the cast commands', () => {
  it('addCastMember takes a whole member and checks it', () => {
    const add = (fields: Record<string, unknown>): unknown => ({
      type: 'addCastMember',
      member: { ...member, ...fields },
    });
    expect(issuesOf(AddCastMemberCommandSchema, add({}))).toBeNull();
    expect(issuesOf(AddCastMemberCommandSchema, add({ look: {} }))).toBeNull();
    expectRejected(AddCastMemberCommandSchema, add({ name: '' }), 'member.name');
    expectRejected(AddCastMemberCommandSchema, add({ name: 'n'.repeat(61) }), 'member.name');
    expect(issuesOf(AddCastMemberCommandSchema, add({ name: 'n'.repeat(60) }))).toBeNull();
    expectRejected(AddCastMemberCommandSchema, add({ role: 'Older\nperson' }), 'member.role');
    expectRejected(AddCastMemberCommandSchema, add({ role: 'r'.repeat(101) }), 'member.role');
    expectRejected(AddCastMemberCommandSchema, add({ look: undefined }), 'member.look');
    expectRejected(AddCastMemberCommandSchema, add({ look: ['tall'] }), 'member.look');
  });

  it('keeps a look of up to 2,000 characters as JSON, and no more', () => {
    const lookOfLength = (length: number): Record<string, unknown> => ({
      notes: 'x'.repeat(length - '{"notes":""}'.length),
    });
    expect(JSON.stringify(lookOfLength(2_000))).toHaveLength(2_000);
    expect(
      issuesOf(AddCastMemberCommandSchema, {
        type: 'addCastMember',
        member: { ...member, look: lookOfLength(2_000) },
      }),
    ).toBeNull();
    const result = AddCastMemberCommandSchema.safeParse({
      type: 'addCastMember',
      member: { ...member, look: lookOfLength(2_001) },
    });
    expect(
      result.error?.issues.map((issue) => [issue.path.join('.'), issue.message]),
    ).toStrictEqual([
      ['member.look', 'A look must be at most 2,000 characters as JSON, and this one is 2,001'],
    ]);
  });

  it('updateCastMember needs one field and takes no null', () => {
    const update = (patch: Record<string, unknown>): unknown => ({
      type: 'updateCastMember',
      memberId: id(140),
      patch,
    });
    expectRejected(UpdateCastMemberCommandSchema, update({}), 'patch');
    for (const patch of [{ name: 'Sam' }, { role: 'Link worker' }, { look: { hair: 'red' } }]) {
      expect(issuesOf(UpdateCastMemberCommandSchema, update(patch))).toBeNull();
    }
    expectRejected(UpdateCastMemberCommandSchema, update({ name: null }), 'patch.name');
    expectRejected(UpdateCastMemberCommandSchema, update({ look: null }), 'patch.look');
  });

  it('removeCastMember takes a member id and nothing else', () => {
    expect(
      issuesOf(RemoveCastMemberCommandSchema, { type: 'removeCastMember', memberId: id(140) }),
    ).toBeNull();
    expectRejected(RemoveCastMemberCommandSchema, { type: 'removeCastMember' }, 'memberId');
  });
});

describe('a scene recipe, checked for its shape only (B93)', () => {
  const withRecipe = (value: unknown): unknown => ({
    type: 'updateElement',
    elementId: id(30),
    patch: { picture: { kind: 'scene', recipe: value, description: 'A scene.' } },
  });
  const pathsOf = (value: unknown): string[] =>
    issuesOf(UpdateElementCommandSchema, withRecipe(value))?.map((issue) => issue.path) ?? [];

  it('keeps every key the kit owns, at every level, as given', () => {
    const parsed = UpdateElementCommandSchema.parse(withRecipe(recipe));
    expect(parsed.patch.picture).toStrictEqual({ ...scene, description: 'A scene.' });
  });

  it('needs v: 1, a setting with a string kind, people with ids, and a props list', () => {
    const bare = { v: 1, setting: { kind: 'hallway' }, people: [], props: [] };
    expect(pathsOf(bare)).toStrictEqual([]);
    expect(pathsOf({ ...bare, v: 2 })).toStrictEqual(['patch.picture.recipe.v']);
    expect(pathsOf(without(bare, 'v'))).toStrictEqual(['patch.picture.recipe.v']);
    expect(pathsOf({ ...bare, setting: 'hallway' })).toStrictEqual([
      'patch.picture.recipe.setting',
    ]);
    expect(pathsOf({ ...bare, setting: { kind: 3 } })).toStrictEqual([
      'patch.picture.recipe.setting.kind',
    ]);
    expect(pathsOf({ ...bare, setting: {} })).toStrictEqual(['patch.picture.recipe.setting.kind']);
    expect(pathsOf({ ...bare, people: {} })).toStrictEqual(['patch.picture.recipe.people']);
    expect(pathsOf({ ...bare, people: [{ at: 'door' }] })).toStrictEqual([
      'patch.picture.recipe.people.0.who',
    ]);
    expect(pathsOf({ ...bare, people: [{ who: 'grace' }] })).toStrictEqual([
      'patch.picture.recipe.people.0.who',
    ]);
    expect(pathsOf({ ...bare, props: undefined })).toStrictEqual(['patch.picture.recipe.props']);
    expect(pathsOf({ ...bare, props: 'kettle' })).toStrictEqual(['patch.picture.recipe.props']);
  });

  it('knows nothing of the vocabulary: any setting kind, pose or prop passes', () => {
    expect(
      pathsOf({
        v: 1,
        setting: { kind: 'spaceship', gravity: 'low' },
        people: [{ who: id(140), pose: 'float', wears: ['helmet'] }],
        props: [42, 'anything', { kind: 'moon rock', at: 'airlock' }],
      }),
    ).toStrictEqual([]);
  });

  it('keeps a recipe of up to 8,000 characters as JSON, and no more', () => {
    expect(JSON.stringify(recipeOfLength(8_000))).toHaveLength(8_000);
    expect(pathsOf(recipeOfLength(8_000))).toStrictEqual([]);
    const result = UpdateElementCommandSchema.safeParse(withRecipe(recipeOfLength(8_001)));
    expect(result.error?.issues.map((issue) => issue.message)).toStrictEqual([
      'A recipe must be at most 8,000 characters as JSON, and this one is 8,001',
    ]);
  });

  it('must be plain JSON throughout', () => {
    const bare = { v: 1, setting: { kind: 'kitchen' }, people: [], props: [] };
    const messageOf = (value: unknown): string | undefined =>
      UpdateElementCommandSchema.safeParse(withRecipe(value)).error?.issues[0]?.message;
    expect(messageOf({ ...bare, at: new Date(0) })).toBe(
      "must be plain JSON, but it holds an object that isn't plain JSON",
    );
    expect(messageOf({ ...bare, props: [Number.NaN] })).toBe(
      "must be plain JSON, but it holds a number that JSON can't store",
    );
    expect(messageOf({ ...bare, props: [undefined] })).toBe(
      'must be plain JSON, but it holds undefined in a list',
    );
    expect(messageOf({ ...bare, props: [() => 1] })).toBe(
      "must be plain JSON, but it holds a function, which JSON can't store",
    );
    const looped: Record<string, unknown> = { ...bare };
    looped.self = looped;
    expect(messageOf(looped)).toBe('must be plain JSON, but it refers to itself');
    // A key holding undefined counts as absent, as everywhere in the model.
    expect(messageOf({ ...bare, light: undefined })).toBeUndefined();
  });
});

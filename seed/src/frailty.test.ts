import {
  CommandSchema,
  isId,
  LOCAL_USER,
  RecordCommandSchema,
  WorkspaceCommandSchema,
} from '@journeymapper/model';
import type {
  Command,
  Element,
  ElementType,
  EvidenceStrength,
  Id,
  LintRule,
  RecordCommand,
} from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import { buildFrailtySeed } from './frailty.js';
import { seedId } from './ids.js';
import { createSeedContext } from './plan.js';
import type { SeedJourney, SeedPlan } from './plan.js';

const NOW = '2026-10-17T12:00:00.000Z';
const MS_PER_DAY = 86_400_000;

const plan = buildFrailtySeed(createSeedContext(NOW));

// --- Reading a plan ----------------------------------------------------------------------------

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${what}, but there is none.`);
  }
  return value;
}

function journeyOf(seedPlan: SeedPlan, key: string): SeedJourney {
  return must(
    seedPlan.journeys.find((journey) => journey.key === key),
    `a journey with the key "${key}"`,
  );
}

const frailty = journeyOf(plan, 'frailty');
const medicines = journeyOf(plan, 'medicines');

/** The commands of one type, narrowed to that type. */
function ofType<T extends (Command | RecordCommand)['type']>(
  commands: readonly (Command | RecordCommand)[],
  type: T,
): Extract<Command | RecordCommand, { type: T }>[] {
  return commands.filter(
    (command): command is Extract<Command | RecordCommand, { type: T }> => command.type === type,
  );
}

/** What a journey's commands and records create, in the order they appear. */
function contentOf(journey: SeedJourney) {
  return {
    stages: ofType(journey.commands, 'addStage').map((command) => command.stage),
    lanes: ofType(journey.commands, 'addLane').map((command) => command.lane),
    elements: ofType(journey.commands, 'addElement').map((command) => command.element),
    links: ofType(journey.commands, 'linkElements').map((command) => command.link),
    outcomes: ofType(journey.commands, 'addOutcome').map((command) => command.outcome),
    attachments: ofType(journey.commands, 'attachMetric'),
    purposes: ofType(journey.commands, 'setPurpose').map((command) => command.purpose),
    hardLimits: ofType(journey.commands, 'addHardLimit').map((command) => command.hardLimit),
    detailPages: ofType(journey.commands, 'addDetailPage').map((command) => command.page),
    sourceCommands: ofType(journey.commands, 'addSource'),
    sources: ofType(journey.commands, 'addSource').map((command) => command.source),
    childAttachments: ofType(journey.commands, 'attachChildJourney'),
    evidence: ofType(journey.records, 'addEvidence').map((command) => command.evidence),
    metrics: ofType(journey.records, 'addMetric').map((command) => command.metric),
  };
}

const main = contentOf(frailty);
const child = contentOf(medicines);

function createdIds(journey: SeedJourney): Id[] {
  const content = contentOf(journey);
  return [
    journey.journey.id,
    ...content.stages.map((stage) => stage.id),
    ...content.lanes.map((lane) => lane.id),
    ...content.elements.map((element) => element.id),
    ...content.links.map((link) => link.id),
    ...content.outcomes.map((outcome) => outcome.id),
    ...content.purposes.map((purpose) => purpose.id),
    ...content.hardLimits.map((hardLimit) => hardLimit.id),
    ...content.detailPages.map((page) => page.id),
    ...content.sources.map((source) => source.id),
    ...content.evidence.map((evidence) => evidence.id),
    ...content.metrics.map((metric) => metric.id),
  ];
}

function elementTitled(content: ReturnType<typeof contentOf>, title: string): Element {
  return must(
    content.elements.find((element) => element.title === title),
    `an element titled "${title}"`,
  );
}

function daysBeforeNow(timestamp: string): number {
  return (Date.parse(NOW) - Date.parse(timestamp)) / MS_PER_DAY;
}

// --- The lint rules of the contract's section 6, read against a plan ---------------------------
// A cross-check on the content, written apart from the model's lint. The seed loader's own test
// (task M0-13) runs the real lint on the loaded seed.

const NOT_VERIFIED_DAYS = 90;
const STRONG_EVIDENCE: readonly EvidenceStrength[] = ['qualitative', 'quantitative', 'tested'];

function warningsFor(journey: SeedJourney): string[] {
  const content = contentOf(journey);
  const warnings: string[] = [];
  const warn = (rule: LintRule, targetId: Id): void => {
    warnings.push(`${rule} ${targetId}`);
  };

  for (const stage of content.stages) {
    if (stage.intendedOutcome.trim() === '') {
      warn('stage-without-intended-outcome', stage.id);
    }
  }
  for (const element of content.elements) {
    if ((element.ownerRole ?? '').trim() === '') {
      warn('element-without-owner', element.id);
    }
    const hasStrongEvidence = content.evidence.some(
      (evidence) =>
        evidence.attachedTo === element.id && STRONG_EVIDENCE.includes(evidence.strength),
    );
    if (element.type === 'decision' && !hasStrongEvidence) {
      warn('decision-on-weak-evidence', element.id);
    }
    if (daysBeforeNow(element.freshness.verifiedAt) > NOT_VERIFIED_DAYS) {
      warn('element-not-verified', element.id);
    }
    const hasOutgoingLink = content.links.some(
      (link) => link.from === element.id && (link.kind === 'handoff' || link.kind === 'flow'),
    );
    if (element.type === 'handoff' && !hasOutgoingLink) {
      warn('handoff-without-link', element.id);
    }
    if (element.agent !== undefined && element.agent.escalatesTo.trim() === '') {
      warn('agent-without-escalation', element.id);
    }
    if (element.status === 'atRisk') {
      warn('step-at-risk', element.id);
    }
  }
  for (const { elementId, source } of content.sourceCommands) {
    if (daysBeforeNow(source.freshness.verifiedAt) > NOT_VERIFIED_DAYS) {
      warn('source-stale', elementId);
    }
  }
  const attachable = new Set<Id>([
    ...content.elements.map((element) => element.id),
    ...content.stages.map((stage) => stage.id),
  ]);
  for (const hardLimit of content.hardLimits) {
    if (!hardLimit.appliesTo.some((id) => attachable.has(id))) {
      warn('hard-limit-unattached', hardLimit.id);
    }
  }
  return warnings.toSorted();
}

function expectedWarningsFor(seedPlan: SeedPlan, journeyKey: string): string[] {
  return seedPlan.expectedLint
    .filter((expected) => expected.journeyKey === journeyKey)
    .map((expected) => `${expected.rule} ${seedId(expected.targetKey)}`)
    .toSorted();
}

/** Replaces every timestamp, so two plans built at different times can be compared. */
function withoutTimestamps(seedPlan: SeedPlan): string {
  return JSON.stringify(seedPlan).replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '<time>');
}

// --- The commands ------------------------------------------------------------------------------

describe('the frailty seed plan', () => {
  it('has the service and the two journeys', () => {
    expect(plan.service.name).toBe('Frailty pathway (demo)');
    expect(plan.service.audience).toMatch(/older people living with frailty/i);
    expect(plan.service.audience).toMatch(/famil/i);
    expect(plan.service.audience).toMatch(/carers/i);
    expect(plan.journeys.map((journey) => journey.key)).toStrictEqual(['frailty', 'medicines']);
    expect(frailty.journey.name).toMatch(/\(demo\)$/);
    expect(frailty.journey.serviceId).toBe(plan.service.id);
    expect(medicines.journey.serviceId).toBe(plan.service.id);
  });

  it('parses the service and journeys as workspace commands', () => {
    expect(WorkspaceCommandSchema.parse({ type: 'createService', service: plan.service })).toEqual({
      type: 'createService',
      service: plan.service,
    });
    for (const { journey } of plan.journeys) {
      const command = { type: 'createJourney', journey };
      expect(WorkspaceCommandSchema.parse(command)).toStrictEqual(command);
    }
  });

  it('parses every command and every record with the model schemas, unchanged', () => {
    for (const journey of plan.journeys) {
      for (const [index, command] of journey.commands.entries()) {
        const result = CommandSchema.safeParse(command);
        expect(result.success, `${journey.key} command ${index} (${command.type})`).toBe(true);
        expect(result.data).toStrictEqual(command);
      }
      for (const [index, record] of journey.records.entries()) {
        const result = RecordCommandSchema.safeParse(record);
        expect(result.success, `${journey.key} record ${index} (${record.type})`).toBe(true);
        expect(result.data).toStrictEqual(record);
      }
    }
  });

  it('survives a JSON round trip, so no value is undefined and nothing is shared', () => {
    expect(JSON.parse(JSON.stringify(plan))).toStrictEqual(plan);
  });

  it('creates unique ids, all of them valid', () => {
    const ids = [plan.service.id, ...plan.journeys.flatMap((journey) => createdIds(journey))];
    expect(ids.every((id) => isId(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('puts nothing in a command that the apply order would reject', () => {
    for (const journey of plan.journeys) {
      const content = contentOf(journey);
      const stageIds = new Set(content.stages.map((stage) => stage.id));
      const laneIds = new Set(content.lanes.map((lane) => lane.id));
      const elementIds = new Set(content.elements.map((element) => element.id));
      const laneKindById = new Map(content.lanes.map((lane) => [lane.id, lane.kind]));

      // Orders are insertion points: adding in order, each is the current count.
      expect(content.stages.map((stage) => stage.order)).toStrictEqual(
        content.stages.map((_stage, index) => index),
      );
      expect(content.lanes.map((lane) => lane.order)).toStrictEqual(
        content.lanes.map((_lane, index) => index),
      );

      // Slots too: each element goes after the ones already in its cell.
      const countInCell = new Map<string, number>();
      for (const element of content.elements) {
        const cell = `${element.stageId}/${element.laneId}`;
        expect(element.slot).toBe(countInCell.get(cell) ?? 0);
        countInCell.set(cell, element.slot + 1);
        expect(stageIds.has(element.stageId)).toBe(true);
        expect(laneIds.has(element.laneId)).toBe(true);
        if (element.type === 'agentTask') {
          expect(laneKindById.get(element.laneId)).toBe('agent');
          expect(element.agent?.accountableRole.trim()).toBeTruthy();
        }
        expect(element).not.toHaveProperty('detailIds');
        expect(element).not.toHaveProperty('childJourneyId');
      }

      const linkTriples = new Set<string>();
      for (const link of content.links) {
        expect(elementIds.has(link.from)).toBe(true);
        expect(elementIds.has(link.to)).toBe(true);
        expect(link.from).not.toBe(link.to);
        linkTriples.add(`${link.from} ${link.to} ${link.kind}`);
      }
      expect(linkTriples.size).toBe(content.links.length);

      for (const outcome of content.outcomes) {
        expect(stageIds.has(outcome.stageId)).toBe(true);
        expect(outcome.metricIds).toStrictEqual([]);
      }
      for (const page of content.detailPages) {
        expect(elementIds.has(page.elementId)).toBe(true);
      }
      for (const attachment of content.childAttachments) {
        expect(elementIds.has(attachment.elementId)).toBe(true);
      }

      // The purpose comes before its hard limits.
      const purposeIndex = journey.commands.findIndex((command) => command.type === 'setPurpose');
      const firstLimitIndex = journey.commands.findIndex(
        (command) => command.type === 'addHardLimit',
      );
      if (firstLimitIndex !== -1) {
        expect(purposeIndex).toBeGreaterThanOrEqual(0);
        expect(purposeIndex).toBeLessThan(firstLimitIndex);
      }
    }
  });
});

// --- The expected lint warnings ----------------------------------------------------------------

describe('the expected lint warnings', () => {
  it('are exactly five, all in the main journey', () => {
    expect(plan.expectedLint).toHaveLength(5);
    expect(plan.expectedLint.map((expected) => expected.journeyKey)).toStrictEqual([
      'frailty',
      'frailty',
      'frailty',
      'frailty',
      'frailty',
    ]);
    expect(plan.expectedLint.map((expected) => expected.rule).toSorted()).toStrictEqual([
      'decision-on-weak-evidence',
      'element-not-verified',
      'handoff-without-link',
      'source-stale',
      'step-at-risk',
    ]);
  });

  it('point at elements created in the journey they name', () => {
    for (const expected of plan.expectedLint) {
      const content = contentOf(journeyOf(plan, expected.journeyKey));
      const element = content.elements.find((item) => item.id === seedId(expected.targetKey));
      expect(element, expected.targetKey).toBeDefined();
    }
  });

  it('name the right kind of element', () => {
    const target = (rule: LintRule): Element => {
      const expected = must(
        plan.expectedLint.find((item) => item.rule === rule),
        `an expected ${rule} warning`,
      );
      return must(
        main.elements.find((element) => element.id === seedId(expected.targetKey)),
        `the element for ${rule}`,
      );
    };
    expect(target('decision-on-weak-evidence').type).toBe('decision');
    expect(target('handoff-without-link').type).toBe('handoff');
    expect(target('step-at-risk').title).toBe('Visit the same day');
    expect(target('step-at-risk').status).toBe('atRisk');
    expect(daysBeforeNow(target('element-not-verified').freshness.verifiedAt)).toBe(120);
    // The stale source sits on a step whose own freshness is recent, so only the source warns.
    const staleSource = must(
      main.sourceCommands.find(
        (command) => daysBeforeNow(command.source.freshness.verifiedAt) > NOT_VERIFIED_DAYS,
      ),
      'a stale source',
    );
    expect(target('source-stale').id).toBe(staleSource.elementId);
    expect(daysBeforeNow(target('source-stale').freshness.verifiedAt)).toBeLessThanOrEqual(60);
  });

  it('are the only warnings the contract’s lint rules find in either journey', () => {
    expect(warningsFor(frailty)).toStrictEqual(expectedWarningsFor(plan, 'frailty'));
    expect(warningsFor(medicines)).toStrictEqual([]);
    expect(warningsFor(frailty)).toHaveLength(5);
  });

  it('leave the other decisions and handoffs clean', () => {
    const decisions = main.elements.filter((element) => element.type === 'decision');
    expect(decisions).toHaveLength(2);
    const handoffs = main.elements.filter((element) => element.type === 'handoff');
    expect(handoffs).toHaveLength(3);
    const handoffLinks = main.links.filter((link) => link.kind === 'handoff');
    expect(handoffLinks).toHaveLength(2);
    for (const link of handoffLinks) {
      expect(handoffs.map((handoff) => handoff.id)).toContain(link.from);
    }
  });
});

// --- The main journey --------------------------------------------------------------------------

describe('the main journey: purpose', () => {
  it('has a purpose with three short parts', () => {
    expect(main.purposes).toHaveLength(1);
    const purpose = must(main.purposes[0], 'a purpose');
    for (const text of [purpose.identity, purpose.intent, purpose.operations]) {
      expect(text.trim()).not.toBe('');
      const sentences = text.split(/(?<=\.)\s+/).filter((sentence) => sentence.trim() !== '');
      expect(sentences.length).toBeGreaterThanOrEqual(1);
      expect(sentences.length).toBeLessThanOrEqual(2);
    }
  });

  it('has exactly three hard limits, one of them about clinical decisions', () => {
    expect(main.hardLimits).toHaveLength(3);
    expect(main.hardLimits.map((hardLimit) => hardLimit.text)).toContain(
      'An agent never makes a clinical decision',
    );
  });

  it('applies every hard limit to an element or stage that exists', () => {
    const attachable = new Set<Id>([
      ...main.elements.map((element) => element.id),
      ...main.stages.map((stage) => stage.id),
    ]);
    for (const hardLimit of main.hardLimits) {
      expect(hardLimit.appliesTo.length).toBeGreaterThanOrEqual(1);
      for (const id of hardLimit.appliesTo) {
        expect(attachable.has(id), hardLimit.text).toBe(true);
      }
    }
  });
});

describe('the main journey: stages and lanes', () => {
  it('has the five stages, in order, each with an intended outcome', () => {
    expect(main.stages.map((stage) => stage.name)).toStrictEqual([
      'Stay well',
      'Access care',
      'Cared for',
      'Manage change',
      'Return home',
    ]);
    for (const stage of main.stages) {
      expect(stage.intendedOutcome.trim(), stage.name).not.toBe('');
    }
  });

  it('has the six lanes, in order', () => {
    expect(main.lanes.map((lane) => [lane.name, lane.kind])).toStrictEqual([
      ['Person', 'person'],
      ['Frontstage', 'frontstage'],
      ['Backstage', 'backstage'],
      ['Support', 'support'],
      ['Data', 'data'],
      ['AI agents', 'agent'],
    ]);
  });
});

describe('the main journey: elements', () => {
  it('has 24 to 28, each with a title, an owner and a one-line description', () => {
    expect(main.elements.length).toBeGreaterThanOrEqual(24);
    expect(main.elements.length).toBeLessThanOrEqual(28);
    for (const element of main.elements) {
      expect(element.ownerRole?.trim(), element.title).toBeTruthy();
      expect(element.description?.trim(), element.title).toBeTruthy();
      expect(element.description?.split(/(?<=\.)\s+/), element.title).toHaveLength(1);
    }
  });

  it('covers every element type, stage and lane', () => {
    const types = new Set<ElementType>(main.elements.map((element) => element.type));
    expect([...types].toSorted()).toStrictEqual(
      ['action', 'agentTask', 'decision', 'handoff', 'system', 'touchpoint'].toSorted(),
    );
    expect(new Set(main.elements.map((element) => element.stageId))).toStrictEqual(
      new Set(main.stages.map((stage) => stage.id)),
    );
    expect(new Set(main.elements.map((element) => element.laneId))).toStrictEqual(
      new Set(main.lanes.map((lane) => lane.id)),
    );
  });

  it('gives exactly two elements an agent binding, both agent tasks in the AI agents lane', () => {
    const agentLaneId = must(
      main.lanes.find((lane) => lane.kind === 'agent'),
      'an agent lane',
    ).id;
    const bound = main.elements.filter((element) => element.agent !== undefined);
    expect(bound).toHaveLength(2);
    for (const element of bound) {
      expect(element.type).toBe('agentTask');
      expect(element.laneId).toBe(agentLaneId);
      expect(element.agent?.escalatesTo.trim()).toBeTruthy();
      expect(element.agent?.accountableRole.trim()).toBeTruthy();
    }
    expect(bound.map((element) => element.agent?.authority).toSorted()).toStrictEqual([
      'assistive',
      'collaborative',
    ]);
    const agentTasks = main.elements.filter((element) => element.type === 'agentTask');
    expect(agentTasks.map((element) => element.id)).toStrictEqual(bound.map((e) => e.id));
  });

  it('writes titles in sentence case', () => {
    for (const journey of [main, child]) {
      for (const named of [...journey.elements, ...journey.stages]) {
        const text = 'title' in named ? named.title : named.name;
        expect(text, text).toBe(text.charAt(0).toUpperCase() + text.slice(1).toLowerCase());
      }
    }
  });

  it('verifies every element 5 to 60 days ago, bar the one meant to go stale', () => {
    const stale: string[] = [];
    for (const element of main.elements) {
      const days = daysBeforeNow(element.freshness.verifiedAt);
      if (days === 120) {
        stale.push(element.title);
      } else {
        expect(days, element.title).toBeGreaterThanOrEqual(5);
        expect(days, element.title).toBeLessThanOrEqual(60);
      }
    }
    expect(stale).toHaveLength(1);
  });

  it('verifies elements by the local user, or the demo feed in the Data lane', () => {
    const dataLaneId = must(
      main.lanes.find((lane) => lane.kind === 'data'),
      'a data lane',
    ).id;
    for (const element of main.elements) {
      const { verifiedBy } = element.freshness;
      if (verifiedBy.kind === 'feed') {
        expect(element.laneId, element.title).toBe(dataLaneId);
        expect(verifiedBy.source).toBe('Demo CSV feed');
      } else {
        expect(verifiedBy, element.title).toStrictEqual(LOCAL_USER);
      }
    }
  });
});

describe('the main journey: links', () => {
  it('traces the person’s path through all five stages with flow links', () => {
    const personLaneId = must(
      main.lanes.find((lane) => lane.kind === 'person'),
      'a person lane',
    ).id;
    const stageOrder = new Map(main.stages.map((stage) => [stage.id, stage.order]));
    const path = main.elements
      .filter((element) => element.laneId === personLaneId)
      .toSorted(
        (a, b) =>
          (stageOrder.get(a.stageId) ?? 0) - (stageOrder.get(b.stageId) ?? 0) || a.slot - b.slot,
      );
    expect(new Set(path.map((element) => element.stageId)).size).toBe(5);
    for (const [index, element] of path.entries()) {
      const next = path[index + 1];
      if (next !== undefined) {
        const joined = main.links.some(
          (link) => link.kind === 'flow' && link.from === element.id && link.to === next.id,
        );
        expect(joined, `${element.title} to ${next.title}`).toBe(true);
      }
    }
  });

  it('hands off from handoff elements only', () => {
    const handoffIds = new Set(
      main.elements.filter((element) => element.type === 'handoff').map((element) => element.id),
    );
    for (const link of main.links.filter((item) => item.kind === 'handoff')) {
      expect(handoffIds.has(link.from)).toBe(true);
      expect(handoffIds.has(link.to)).toBe(false);
    }
  });

  it('escalates once from each agent task, to the element its escalation role owns', () => {
    const escalations = main.links.filter((link) => link.kind === 'escalation');
    const agentTasks = main.elements.filter((element) => element.type === 'agentTask');
    expect(escalations).toHaveLength(agentTasks.length);
    for (const task of agentTasks) {
      const own = escalations.filter((link) => link.from === task.id);
      expect(own, task.title).toHaveLength(1);
      const receiver = must(
        main.elements.find((element) => element.id === own[0]?.to),
        `the receiver for ${task.title}`,
      );
      expect(receiver.ownerRole).toBe(task.agent?.escalatesTo);
    }
  });
});

describe('the main journey: outcomes and metrics', () => {
  it('has six outcomes, two at each level, across at least four stages', () => {
    expect(main.outcomes).toHaveLength(6);
    for (const level of ['person', 'business', 'operations']) {
      expect(main.outcomes.filter((outcome) => outcome.level === level)).toHaveLength(2);
    }
    expect(new Set(main.outcomes.map((outcome) => outcome.stageId)).size).toBeGreaterThanOrEqual(4);
    for (const outcome of main.outcomes) {
      expect(outcome.statement.trim()).not.toBe('');
    }
  });

  it('has four synthetic CSV metrics with a threshold and twelve monthly points', () => {
    expect(main.metrics).toHaveLength(4);
    for (const metric of main.metrics) {
      expect(metric.source).toBe('csv');
      expect(metric.synthetic).toBe(true);
      expect(metric.unit.trim(), metric.name).not.toBe('');
      expect(metric.threshold, metric.name).toBeDefined();
      expect(metric.series, metric.name).toHaveLength(12);
      for (const [index, point] of metric.series.entries()) {
        const monthsBack = 11 - index;
        expect(point.at).toBe(
          new Date(Date.parse(NOW) - 30 * monthsBack * MS_PER_DAY).toISOString(),
        );
        expect(Number.isFinite(point.value)).toBe(true);
      }
    }
  });

  it('attaches every metric to at least one outcome', () => {
    const outcomeIds = new Set(main.outcomes.map((outcome) => outcome.id));
    for (const metric of main.metrics) {
      const attached = main.attachments.filter((command) => command.metricId === metric.id);
      expect(attached.length, metric.name).toBeGreaterThanOrEqual(1);
      for (const command of attached) {
        expect(outcomeIds.has(command.outcomeId)).toBe(true);
      }
    }
    for (const command of main.attachments) {
      expect(main.metrics.map((metric) => metric.id)).toContain(command.metricId);
    }
  });
});

describe('the main journey: evidence', () => {
  it('has at least eight items, all from placeholder sources, on elements that exist', () => {
    expect(main.evidence.length).toBeGreaterThanOrEqual(8);
    const elementIds = new Set(main.elements.map((element) => element.id));
    for (const evidence of main.evidence) {
      expect(evidence.source.startsWith('Demo placeholder:'), evidence.source).toBe(true);
      expect(evidence.addedBy).toStrictEqual(LOCAL_USER);
      expect(evidence.summary.trim()).not.toBe('');
      expect(elementIds.has(evidence.attachedTo)).toBe(true);
    }
  });

  it('uses at least four of the five strengths', () => {
    const strengths = new Set(main.evidence.map((evidence) => evidence.strength));
    expect(strengths.size).toBeGreaterThanOrEqual(4);
  });

  it('backs the weak decision with one anecdote and no other evidence', () => {
    const decision = elementTitled(main, 'Decide if they are ready to go home');
    const backing = main.evidence.filter((evidence) => evidence.attachedTo === decision.id);
    expect(backing.map((evidence) => evidence.strength)).toStrictEqual(['anecdote']);
  });
});

describe('the main journey: sources', () => {
  // Written by hand: each step with sources, in stage order, and what its sources say. A missing
  // key means the source has no system or no location.
  const EXPECTED: readonly {
    stage: string;
    title: string;
    sources: readonly { label: string; system?: string; url?: string }[];
  }[] = [
    {
      stage: 'Stay well',
      title: 'Review who is at risk',
      sources: [
        {
          label: 'Frailty register guidance for practices',
          system: 'Frailty register',
          url: 'https://example.org/frailty-register/guidance',
        },
      ],
    },
    {
      stage: 'Access care',
      title: 'Take the first call',
      sources: [
        {
          label: 'Call-handling guide',
          system: 'SharePoint',
          url: 'https://example.org/sharepoint/care-navigation/call-handling-guide',
        },
        { label: 'Prompt card for the first call', system: 'Shared drive' },
      ],
    },
    {
      stage: 'Access care',
      title: 'Decide how urgent it is',
      sources: [{ label: 'Duty nurses’ own triage rules of thumb' }],
    },
    {
      stage: 'Cared for',
      title: 'Reconcile the medicines list',
      sources: [
        {
          label: 'Medicines reconciliation standard operating procedure',
          system: 'SharePoint',
          url: 'https://example.org/sharepoint/pharmacy/medicines-reconciliation-sop',
        },
      ],
    },
    {
      stage: 'Cared for',
      title: 'Pass the plan to the community team',
      sources: [
        {
          label: 'Information-sharing agreement',
          url: 'Shared care record > Governance > Agreement v3',
        },
      ],
    },
    {
      stage: 'Return home',
      title: 'Decide if they are ready to go home',
      sources: [
        {
          label: 'Local hospital discharge policy',
          system: 'SharePoint',
          url: 'https://example.org/sharepoint/discharge/discharge-policy',
        },
      ],
    },
  ];

  const stageName = new Map(main.stages.map((stage) => [stage.id, stage.name]));

  /** The sources the plan adds to each step, in the order the commands add them. */
  function sourcesByStep(): Map<Id, { label: string; system?: string; url?: string }[]> {
    const byStep = new Map<Id, { label: string; system?: string; url?: string }[]>();
    for (const { elementId, source } of main.sourceCommands) {
      const { label, system, url } = source;
      byStep.set(elementId, [
        ...(byStep.get(elementId) ?? []),
        {
          label,
          ...(system === undefined ? {} : { system }),
          ...(url === undefined ? {} : { url }),
        },
      ]);
    }
    return byStep;
  }

  it('gives six steps in four stages their sources, as written by hand', () => {
    const byStep = sourcesByStep();
    expect(byStep.size).toBe(6);
    expect(main.sources).toHaveLength(7);
    for (const expected of EXPECTED) {
      const step = elementTitled(main, expected.title);
      expect(stageName.get(step.stageId), expected.title).toBe(expected.stage);
      expect(byStep.get(step.id), expected.title).toStrictEqual(expected.sources);
    }
    expect(new Set(EXPECTED.map((expected) => expected.stage)).size).toBe(4);
    // Manage change has none, so its brief shows the line for no sources.
    expect(EXPECTED.map((expected) => expected.stage)).not.toContain('Manage change');
  });

  it('adds each source after its step is created, at the end of its list, and none to the child journey', () => {
    for (const [index, command] of frailty.commands.entries()) {
      if (command.type !== 'addSource') {
        continue;
      }
      const stepIndex = frailty.commands.findIndex(
        (other) => other.type === 'addElement' && other.element.id === command.elementId,
      );
      expect(stepIndex, command.source.label).toBeGreaterThanOrEqual(0);
      expect(stepIndex, command.source.label).toBeLessThan(index);
      expect(command).not.toHaveProperty('index');
    }
    expect(new Set(main.sources.map((source) => source.id)).size).toBe(main.sources.length);
    expect(child.sources).toHaveLength(0);
  });

  it('shows every way a source can be written: system and location, either alone, or neither', () => {
    const shapes = new Set(
      main.sources.map(
        (source) =>
          `${source.system === undefined ? 'no system' : 'system'}, ${source.url === undefined ? 'no location' : 'location'}`,
      ),
    );
    expect([...shapes].toSorted()).toStrictEqual([
      'no system, location',
      'no system, no location',
      'system, location',
      'system, no location',
    ]);
    expect(
      main.sources.filter((source) => source.url?.startsWith('https://example.org/')),
    ).not.toHaveLength(0);
    expect(
      main.sources.some(
        (source) => source.url === 'Shared care record > Governance > Agreement v3',
      ),
    ).toBe(true);
  });

  it('keeps exactly one source stale, and checks the rest 5 to 60 days ago', () => {
    const stale = main.sources.filter(
      (source) => daysBeforeNow(source.freshness.verifiedAt) > NOT_VERIFIED_DAYS,
    );
    expect(stale.map((source) => source.label)).toStrictEqual(['Local hospital discharge policy']);
    expect(daysBeforeNow(must(stale[0], 'a stale source').freshness.verifiedAt)).toBe(150);
    for (const source of main.sources.filter((item) => !stale.includes(item))) {
      expect(daysBeforeNow(source.freshness.verifiedAt), source.label).toBeGreaterThanOrEqual(5);
      expect(daysBeforeNow(source.freshness.verifiedAt), source.label).toBeLessThanOrEqual(60);
    }
  });

  it('is checked by the local user, in a label and a system of one line, sentence case', () => {
    for (const source of main.sources) {
      expect(source.freshness.verifiedBy, source.label).toStrictEqual(LOCAL_USER);
      expect(source.label, source.label).toBe(
        source.label.charAt(0).toUpperCase() + source.label.slice(1).toLowerCase(),
      );
      for (const text of [source.label, source.system ?? '-', source.url ?? '-']) {
        expect(text, text).not.toMatch(/\n/);
      }
    }
  });

  it('leaves the Digital lead’s step without sources, which that manual’s oracle expects', () => {
    const step = elementTitled(main, 'Open the shared care record');
    expect(main.sourceCommands.some((command) => command.elementId === step.id)).toBe(false);
  });

  it('builds the same source ids at another time, and changes only when each was checked', () => {
    const later = contentOf(
      journeyOf(buildFrailtySeed(createSeedContext('2027-03-02T08:30:00.000Z')), 'frailty'),
    );
    expect(later.sources.map((source) => source.id)).toStrictEqual(
      main.sources.map((source) => source.id),
    );
    expect(later.sources.map((source) => source.label)).toStrictEqual(
      main.sources.map((source) => source.label),
    );
    expect(later.sources.map((source) => source.freshness.verifiedAt)).not.toStrictEqual(
      main.sources.map((source) => source.freshness.verifiedAt),
    );
  });
});

describe('the main journey: detail', () => {
  it('has one technical detail page with a paragraph, a list and no URLs', () => {
    expect(main.detailPages).toHaveLength(1);
    const page = must(main.detailPages[0], 'a detail page');
    expect(page.kind).toBe('technical');
    expect(page.title.trim()).not.toBe('');
    expect(page.body).toMatch(/^[^-\n].+\n\n- .+/s);
    expect(page.body).not.toMatch(/https?:|www\./i);
    expect(page.audienceRoles.length).toBeGreaterThanOrEqual(1);
    for (const role of page.audienceRoles) {
      expect(role.trim()).not.toBe('');
    }
    expect(page.refs.some((ref) => ref.system?.includes('(demo)') === true)).toBe(true);
    for (const ref of page.refs) {
      expect(ref).not.toHaveProperty('url');
    }
    expect(daysBeforeNow(page.freshness.verifiedAt)).toBeGreaterThanOrEqual(5);
    expect(page.freshness.verifiedBy).toStrictEqual(LOCAL_USER);
  });

  it('attaches the medicines journey to a backstage element about medicines', () => {
    expect(main.childAttachments).toHaveLength(1);
    const attachment = must(main.childAttachments[0], 'a child journey attachment');
    expect(attachment.childJourneyId).toBe(medicines.journey.id);
    const element = must(
      main.elements.find((item) => item.id === attachment.elementId),
      'the element the child journey hangs from',
    );
    expect(element.title).toMatch(/medicines/i);
    const lane = must(
      main.lanes.find((item) => item.id === element.laneId),
      'its lane',
    );
    expect(lane.kind).toBe('backstage');
  });
});

describe('the demo content', () => {
  it('shows numbers only in the metric series and thresholds', () => {
    for (const journey of plan.journeys) {
      const content = contentOf(journey);
      const texts = [
        plan.service.audience,
        ...content.stages.flatMap((stage) => [stage.name, stage.intendedOutcome]),
        ...content.lanes.map((lane) => lane.name),
        ...content.elements.flatMap((element) => [
          element.title,
          element.description ?? '',
          element.ownerRole ?? '',
        ]),
        ...content.outcomes.map((outcome) => outcome.statement),
        ...content.evidence.flatMap((evidence) => [evidence.summary, evidence.source]),
        ...content.purposes.flatMap((purpose) => [
          purpose.identity,
          purpose.intent,
          purpose.operations,
        ]),
        ...content.hardLimits.map((hardLimit) => hardLimit.text),
        ...content.detailPages.flatMap((page) => [page.title, page.body]),
        // Not the locations: one names the version of an agreement.
        ...content.sources.flatMap((source) => [source.label, source.system ?? '']),
      ];
      for (const text of texts) {
        expect(text, text).not.toMatch(/\d/);
      }
    }
  });

  it('carries no real web address: the only ones are on example.org', () => {
    const text = JSON.stringify(plan);
    expect(text).not.toMatch(/www\./i);
    const addresses = text.match(/https?:[^"\s]*/gi) ?? [];
    expect(addresses.length).toBeGreaterThan(0);
    for (const address of addresses) {
      expect(address.startsWith('https://example.org/'), address).toBe(true);
    }
  });
});

// --- The child journey -------------------------------------------------------------------------

describe('the child journey', () => {
  it('is medication reconciliation, in the same service, with no purpose', () => {
    expect(medicines.journey.name).toBe('Medication reconciliation (demo)');
    expect(child.purposes).toHaveLength(0);
    expect(child.hardLimits).toHaveLength(0);
  });

  it('has three stages with intended outcomes', () => {
    expect(child.stages).toHaveLength(3);
    for (const stage of child.stages) {
      expect(stage.intendedOutcome.trim(), stage.name).not.toBe('');
    }
  });

  it('has three or four lanes and no agent lane', () => {
    expect(child.lanes.length).toBeGreaterThanOrEqual(3);
    expect(child.lanes.length).toBeLessThanOrEqual(4);
    expect(child.lanes.some((lane) => lane.kind === 'agent')).toBe(false);
    expect(child.elements.some((element) => element.agent !== undefined)).toBe(false);
  });

  it('has five to eight owned elements, all verified recently', () => {
    expect(child.elements.length).toBeGreaterThanOrEqual(5);
    expect(child.elements.length).toBeLessThanOrEqual(8);
    for (const element of child.elements) {
      expect(element.ownerRole?.trim(), element.title).toBeTruthy();
      expect(daysBeforeNow(element.freshness.verifiedAt), element.title).toBeGreaterThanOrEqual(0);
      expect(daysBeforeNow(element.freshness.verifiedAt), element.title).toBeLessThanOrEqual(30);
    }
  });

  it('links its elements with flow links, and every handoff has a link out', () => {
    expect(child.links.filter((link) => link.kind === 'flow').length).toBeGreaterThanOrEqual(3);
    const linked = new Set(child.links.flatMap((link) => [link.from, link.to]));
    for (const element of child.elements) {
      expect(linked.has(element.id), element.title).toBe(true);
    }
    for (const handoff of child.elements.filter((element) => element.type === 'handoff')) {
      expect(child.links.some((link) => link.from === handoff.id)).toBe(true);
    }
  });

  it('backs its decision with evidence of at least qualitative strength', () => {
    const decision = elementTitled(child, 'Decide what stays');
    const strengths = child.evidence
      .filter((evidence) => evidence.attachedTo === decision.id)
      .map((evidence) => evidence.strength);
    expect(strengths.some((strength) => STRONG_EVIDENCE.includes(strength))).toBe(true);
    expect(child.metrics).toHaveLength(0);
  });

  it('shares no id with the main journey', () => {
    const mainIds = new Set(createdIds(frailty));
    for (const id of createdIds(medicines)) {
      expect(mainIds.has(id)).toBe(false);
    }
  });
});

// --- Determinism -------------------------------------------------------------------------------

describe('determinism', () => {
  it('builds the same plan twice from the same time', () => {
    const again = buildFrailtySeed(createSeedContext(NOW));
    expect(again).toStrictEqual(plan);
  });

  it('keeps the same ids and changes only the timestamps when built at another time', () => {
    const later = buildFrailtySeed(createSeedContext('2027-03-02T08:30:00.000Z'));
    expect(later).not.toStrictEqual(plan);
    expect(withoutTimestamps(later)).toBe(withoutTimestamps(plan));
    expect(createdIds(journeyOf(later, 'frailty'))).toStrictEqual(createdIds(frailty));
    expect(createdIds(journeyOf(later, 'medicines'))).toStrictEqual(createdIds(medicines));
    expect(later.service).toStrictEqual(plan.service);
  });

  it('builds the same ids from readable keys', () => {
    expect(plan.service.id).toBe(seedId('service.frailty'));
    expect(frailty.journey.id).toBe(seedId('journey.frailty'));
    expect(medicines.journey.id).toBe(seedId('journey.medicines'));
    expect(main.stages.map((stage) => stage.id)).toContain(seedId('stage.access-care'));
    expect(main.elements.map((element) => element.id)).toContain(seedId('element.call-the-family'));
  });
});

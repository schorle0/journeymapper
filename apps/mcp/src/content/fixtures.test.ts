import { readFileSync } from 'node:fs';

import {
  checkInvariants,
  createIdFactory,
  describeCommands,
  emptySnapshot,
  IdSchema,
  resolveDraft,
} from '@journeymapper/model';
import type { Id, JourneySnapshot, ResolveContext } from '@journeymapper/model';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { SEED_NOW, startSeededServer } from '../testing.js';
import type { SeededServer } from '../testing.js';
import { MODELLING_GUIDE } from './guide.js';

// The sample documents and accounts, and the draft commands a careful model would write for them
// (MCP-CONTRACT 7.8). Each is checked with `resolveDraft` against the seed's state, as
// `suggest_changes` would check it, and its summary lines are snapshotted so a reader can see what
// a person would be asked to accept. The guide's worked example and its error example get the
// same treatment, so the guide can't show Claude something the server would refuse.

let local: SeededServer;

beforeAll(async () => {
  local = await startSeededServer();
});

afterAll(async () => {
  await local.close();
});

function readFixture(name: string): string {
  return readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), 'utf8');
}

function wordCount(text: string): number {
  return text.split(/\s+/u).filter((word) => word !== '').length;
}

/** Fresh ULIDs in a fixed order, so every run resolves to the same ids. */
function resolveContext(): ResolveContext {
  let counter = 0;
  const newId = createIdFactory({
    now: () => Date.parse(SEED_NOW),
    random: (count) => {
      counter += 1;
      const bytes = new Uint8Array(count);
      new DataView(bytes.buffer).setUint32(count - 4, counter);
      return bytes;
    },
  });
  return { newId, now: SEED_NOW, actor: { kind: 'assistant', client: 'claude-code' } };
}

/** The id of the new journey in the tests: not one `resolveContext` hands out. */
const NEW_JOURNEY_ID = `7${'Z'.repeat(25)}`;

/** The base a new journey's suggestion is checked against: an empty journey in the service. */
function newJourneyBase(serviceId: Id, name: string): JourneySnapshot {
  return emptySnapshot({
    id: NEW_JOURNEY_ID,
    serviceId,
    name,
    stageIds: [],
    laneIds: [],
    gapThreshold: 3,
  });
}

/** `resolveDraft`, failing the test with every issue's message when the commands don't resolve. */
function resolveOk(base: JourneySnapshot, commands: unknown[]) {
  const result = resolveDraft(base, commands, resolveContext());
  if (!result.ok) {
    throw new Error(result.issues.map((issue) => issue.message).join('\n'));
  }
  return result;
}

/** The summary lines as a file: one line per command. */
function summaryOf(
  base: JourneySnapshot,
  commands: Parameters<typeof describeCommands>[1],
): string {
  return `${describeCommands(base, commands).join('\n')}\n`;
}

const NewJourneyCallSchema = z.strictObject({
  newJourney: z.strictObject({ serviceId: IdSchema, name: z.string().min(1) }),
  commands: z.array(z.unknown()),
});

const ExistingJourneyCallSchema = z.strictObject({
  journeyId: IdSchema,
  commands: z.array(z.unknown()),
});

function seedDraft(journeyId: Id): JourneySnapshot {
  const journey = local.store.getJourney(journeyId);
  if (journey === undefined) {
    throw new Error(`The seed has no journey ${journeyId}.`);
  }
  return journey.draft;
}

describe('the discharge fixture', () => {
  const document = readFixture('discharge-document.md');
  const call = NewJourneyCallSchema.parse(JSON.parse(readFixture('discharge-commands.json')));

  it('is a short description, invented, naming the roles and the pieces to model', () => {
    expect(wordCount(document)).toBeGreaterThanOrEqual(300);
    expect(wordCount(document)).toBeLessThanOrEqual(500);
    expect(document.split('\n').slice(0, 3).join(' ')).toContain(
      'invented for the journeymapper demo',
    );
    for (const role of [
      'ward nurse',
      'discharge coordinator',
      'pharmacist',
      'home care worker',
      'GP',
      'shared care record',
      'AI assistant',
    ]) {
      expect(document, role).toContain(role);
    }
  });

  it("names the seed's frailty service and a new journey in it", () => {
    expect(call.newJourney.serviceId).toBe(local.seed.serviceId);
    expect(local.store.state().services[call.newJourney.serviceId]?.name).toBe(
      'Frailty pathway (demo)',
    );
    expect(call.newJourney.name).toBe('Leaving hospital');
  });

  it('resolves on an empty journey and builds what the brief asks for', () => {
    const base = newJourneyBase(call.newJourney.serviceId, call.newJourney.name);
    const { after, commands, ids } = resolveOk(base, call.commands);

    expect(checkInvariants(after)).toStrictEqual([]);
    expect(commands).toHaveLength(call.commands.length);

    const stages = Object.values(after.stages);
    const lanes = Object.values(after.lanes);
    const elements = Object.values(after.elements);
    const links = Object.values(after.links);
    const outcomes = Object.values(after.outcomes);

    expect(stages.length).toBeGreaterThanOrEqual(4);
    expect(lanes.length).toBeGreaterThanOrEqual(4);
    expect(lanes.map((lane) => lane.kind)).toContain('agent');
    expect(elements.length).toBeGreaterThanOrEqual(15);

    const types = new Set(elements.map((element) => element.type));
    expect(types.size).toBeGreaterThanOrEqual(4);
    for (const type of ['decision', 'handoff', 'system', 'agentTask'] as const) {
      expect(types.has(type), type).toBe(true);
    }
    expect(
      elements.filter((element) => (element.ownerRole ?? '').trim() !== '').length,
    ).toBeGreaterThanOrEqual(12);

    const agentLaneIds = new Set(
      lanes.filter((lane) => lane.kind === 'agent').map((lane) => lane.id),
    );
    const agentTasks = elements.filter((element) => element.type === 'agentTask');
    expect(agentTasks.length).toBeGreaterThanOrEqual(1);
    for (const task of agentTasks) {
      expect(agentLaneIds.has(task.laneId)).toBe(true);
      expect(task.agent?.accountableRole.trim()).toBeTruthy();
      expect(task.agent?.authority).toBe('assistive');
    }

    expect(links.length).toBeGreaterThanOrEqual(10);
    expect(links.filter((link) => link.kind === 'handoff').length).toBeGreaterThanOrEqual(1);
    expect(outcomes).toHaveLength(2);

    expect(Object.keys(ids).length).toBeGreaterThanOrEqual(
      stages.length + lanes.length + elements.length,
    );
  });

  it('has the summary lines a person would be asked to accept', async () => {
    const base = newJourneyBase(call.newJourney.serviceId, call.newJourney.name);
    const { commands } = resolveOk(base, call.commands);
    await expect(summaryOf(base, commands)).toMatchFileSnapshot(
      './__snapshots__/discharge-summary.txt',
    );
  });
});

describe('the nurse account fixture', () => {
  const account = readFixture('account-nurse.md');
  const call = ExistingJourneyCallSchema.parse(JSON.parse(readFixture('account-commands.json')));

  it('is a short, invented account that differs from the seed journey', () => {
    expect(wordCount(account)).toBeGreaterThanOrEqual(100);
    expect(wordCount(account)).toBeLessThanOrEqual(200);
    expect(account.split('\n').slice(0, 3).join(' ')).toContain(
      'invented for the journeymapper demo',
    );
    for (const phrase of ['phone', 'last check', 'later']) {
      expect(account, phrase).toContain(phrase);
    }
  });

  it("files on the seed's main journey", () => {
    expect(call.journeyId).toBe(local.seed.journeyIds.frailty);
  });

  it('resolves on the seed journey, using its real ids and placeholders for new things', () => {
    expect(call.commands.length).toBeGreaterThanOrEqual(3);
    expect(call.commands.length).toBeLessThanOrEqual(6);

    const base = seedDraft(call.journeyId);
    const { after, commands, ids } = resolveOk(base, call.commands);

    expect(checkInvariants(after)).toStrictEqual([]);
    expect(commands).toHaveLength(call.commands.length);
    expect(Object.keys(ids)).toStrictEqual(['$last-check']);
    expect(Object.keys(after.elements)).toHaveLength(Object.keys(base.elements).length + 1);
    expect(Object.keys(after.links)).toHaveLength(Object.keys(base.links).length + 2);
    expect(after).not.toStrictEqual(base);
    expect(commands.map((command) => command.type)).toStrictEqual([
      'addElement',
      'linkElements',
      'updateElement',
      'updateElement',
      'linkElements',
    ]);
  });

  it('has the summary lines a person would be asked to accept', async () => {
    const base = seedDraft(call.journeyId);
    const { commands } = resolveOk(base, call.commands);
    await expect(summaryOf(base, commands)).toMatchFileSnapshot(
      './__snapshots__/account-summary.txt',
    );
  });
});

/** The first fenced block under a heading of the guide, opened by `opening`. */
function guideBlock(heading: string, opening: string): string {
  const start = MODELLING_GUIDE.indexOf(`\n${heading}\n`);
  expect(start, heading).toBeGreaterThan(-1);
  const open = MODELLING_GUIDE.indexOf(`\n${opening}\n`, start);
  expect(open, `${opening} under ${heading}`).toBeGreaterThan(start);
  const bodyStart = open + opening.length + 2;
  const close = MODELLING_GUIDE.indexOf('\n```\n', bodyStart);
  expect(close).toBeGreaterThan(bodyStart);
  return MODELLING_GUIDE.slice(bodyStart, close);
}

const WorkedExampleSchema = z.strictObject({
  // A stand-in: the guide cannot know a real service's id.
  newJourney: z.strictObject({ serviceId: z.string(), name: z.string().min(1) }),
  commands: z.array(z.unknown()),
});

describe("the guide's worked example", () => {
  const example = WorkedExampleSchema.parse(
    JSON.parse(guideBlock('## 12. Worked example', '```json')),
  );

  it('is a suggest_changes call for a new journey with the shape the guide describes', () => {
    expect(Object.keys(example)).toStrictEqual(['newJourney', 'commands']);
    expect(IdSchema.safeParse(example.newJourney.serviceId).success).toBe(false);
    expect(example.commands).toHaveLength(12);
  });

  it('resolves, and builds two stages, three lanes, five elements, a handoff link and an outcome', () => {
    const base = newJourneyBase(local.seed.serviceId, example.newJourney.name);
    const { after, ids } = resolveOk(base, example.commands);

    expect(checkInvariants(after)).toStrictEqual([]);
    expect(Object.keys(after.stages)).toHaveLength(2);
    expect(Object.keys(after.lanes)).toHaveLength(3);
    expect(Object.keys(after.elements)).toHaveLength(5);
    expect(Object.values(after.links).map((link) => link.kind)).toStrictEqual(['handoff']);
    expect(Object.values(after.outcomes).map((outcome) => outcome.level)).toStrictEqual(['person']);
    expect(Object.keys(ids)).toStrictEqual([
      '$ask',
      '$receive',
      '$person',
      '$front',
      '$back',
      '$request',
      '$take',
      '$pass',
      '$dispense',
      '$collect',
    ]);
  });

  it('has the summary lines a person would be asked to accept', async () => {
    const base = newJourneyBase(local.seed.serviceId, example.newJourney.name);
    const { commands } = resolveOk(base, example.commands);
    await expect(summaryOf(base, commands)).toMatchFileSnapshot(
      './__snapshots__/guide-example-summary.txt',
    );
  });

  it('shows the errors that resolveDraft gives for the two slips the guide describes', () => {
    const slips = structuredClone(example.commands) as {
      element?: { stageId: string };
      link?: { to: string };
    }[];
    const element = slips[5]?.element;
    const link = slips[10]?.link;
    if (element === undefined || link === undefined) {
      throw new Error('The example has no command 6 or command 11 of the expected kind.');
    }
    element.stageId = '$arrive';
    link.to = '$receive';

    const base = newJourneyBase(local.seed.serviceId, example.newJourney.name);
    const result = resolveDraft(base, slips, resolveContext());
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.issues.map((issue) => issue.code)).toStrictEqual([
      'UNKNOWN_PLACEHOLDER',
      'WRONG_PLACEHOLDER_KIND',
    ]);

    // What suggest_changes answers: the server's sentence, then each issue on its own line.
    const shown = [
      `The suggestion has ${result.issues.length} problems, so nothing was filed. Fix them and send it again.`,
      ...result.issues.map((issue) => issue.message),
    ].join('\n');
    expect(guideBlock('## 13. Reading an error', '```')).toBe(shown);
  });
});

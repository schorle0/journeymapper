import { readFileSync } from 'node:fs';

import {
  applyAll,
  checkInvariants,
  computeImpact,
  createIdFactory,
  describeCommands,
  diffSnapshots,
  emptySnapshot,
  IdSchema,
  lint,
  officialVersion,
  resolveDraft,
} from '@journeymapper/model';
import type { Id, JourneySnapshot, ResolveContext } from '@journeymapper/model';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { recipeProblems } from '../tools/recipe-check.js';
import { SEED_NOW, startSeededServer } from '../testing.js';
import type { SeededServer } from '../testing.js';
import { MODELLING_GUIDE } from './guide.js';

// The sample documents and accounts, and the draft commands a careful model would write for them
// (MCP-CONTRACT 7.8). Each is checked with `resolveDraft` against the seed's state, as
// `suggest_changes` would check it, and its summary lines are snapshotted so a reader can see what
// a person would be asked to accept. The guide's worked example, its error example and its branch
// example get the same treatment, so the guide can't show Claude something the server would
// refuse. The nurse's account is also checked as a branch (BRANCH-CONTRACT 5): draft commands
// against version 1 of the seed's main journey. The pharmacy proposal (DECISION-CONTRACT 5.4)
// combines what the seed's three shared branches agree on, and the guide's proposal example must
// carry exactly its commands.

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

/**
 * Fresh ULIDs in a fixed order, so every run resolves to the same ids. `skip` starts the order
 * later, for a second resolve on top of a snapshot that an earlier one built, so the two don't
 * mint the same id.
 */
function resolveContext(skip = 0): ResolveContext {
  let counter = skip;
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
function resolveOk(base: JourneySnapshot, commands: unknown[], skip = 0) {
  const result = resolveDraft(base, commands, resolveContext(skip));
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

const BranchCallSchema = z.strictObject({
  journeyId: IdSchema,
  authorRole: z.string().min(1),
  commands: z.array(z.unknown()),
});

/**
 * Version 1 of a seed journey, the official version (D27 releases it straight from the draft).
 * Until the seed loader releases it, the draft the seed's commands build is what version 1 holds.
 */
function seedVersionOne(journeyId: Id): JourneySnapshot {
  return officialVersion(local.store.state(), journeyId)?.snapshot ?? seedDraft(journeyId);
}

describe('the nurse account as a branch', () => {
  const account = readFixture('account-nurse.md');
  const call = BranchCallSchema.parse(JSON.parse(readFixture('account-branch-commands.json')));

  it("records on the seed's main journey, for the ward nurse who gave the account", () => {
    expect(call.journeyId).toBe(local.seed.journeyIds.frailty);
    expect(call.authorRole).toBe('Ward nurse');
    expect(account).toContain("I'm a ward nurse");
  });

  it('resolves against version 1 with no issues, using its real ids and placeholders for new things', () => {
    expect(call.commands.length).toBeGreaterThanOrEqual(3);
    expect(call.commands.length).toBeLessThanOrEqual(6);

    const base = seedVersionOne(call.journeyId);
    const result = resolveDraft(base, call.commands, resolveContext());
    expect(result.ok).toBe(true);
    expect('issues' in result).toBe(false);
    const { after, commands, ids } = resolveOk(base, call.commands);

    expect(checkInvariants(after)).toStrictEqual([]);
    expect(commands).toHaveLength(call.commands.length);
    expect(Object.keys(ids)).toStrictEqual(['$last-check']);
    expect(commands.map((command) => command.type)).toStrictEqual([
      'addElement',
      'linkElements',
      'updateElement',
      'updateElement',
      'linkElements',
    ]);
  });

  it('holds only differences: one new step, two changed steps, two new links, nothing removed or moved', () => {
    const base = seedVersionOne(call.journeyId);
    const { after } = resolveOk(base, call.commands);
    const diff = diffSnapshots(base, after);

    expect(diff.elements.added.map((element) => element.title)).toStrictEqual([
      'Do a last check before the decision',
    ]);
    expect(diff.elements.changed.map((changed) => changed.after.title).sort()).toStrictEqual([
      'Call the family',
      'Hand over to home care',
    ]);
    expect(diff.links.added.map((link) => link.kind).sort()).toStrictEqual(['flow', 'handoff']);
    expect(diff.elements.removed).toStrictEqual([]);
    expect(diff.elements.moved).toStrictEqual([]);
    expect(diff.links.removed).toStrictEqual([]);
    expect(diff.links.changed).toStrictEqual([]);
    for (const part of [diff.stages, diff.lanes]) {
      expect(part.added).toStrictEqual([]);
      expect(part.removed).toStrictEqual([]);
      expect(part.changed).toStrictEqual([]);
      expect(part.moved).toStrictEqual([]);
    }
  });

  it('has the summary lines the author would see', async () => {
    const base = seedVersionOne(call.journeyId);
    const { commands } = resolveOk(base, call.commands);
    await expect(summaryOf(base, commands)).toMatchFileSnapshot(
      './__snapshots__/account-branch-summary.txt',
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

/** The branch example's ids start after the ones that built the official version it follows. */
const AFTER_THE_OFFICIAL_VERSION = 1_000;

const BranchExampleSchema = z.strictObject({
  branchId: z.string(),
  commands: z.array(z.unknown()),
});

/** A stand-in for the id of something in the official version, such as `<id of the stage 'Ask'>`. */
const STAND_IN = /^<id of the (stage|lane|element) '(.+)'>$/u;

/** `value` with each stand-in replaced by the id of the one thing it names in `official`. */
function withIdsFrom(official: JourneySnapshot, value: unknown): unknown {
  if (typeof value === 'string') {
    const [, kind, name] = STAND_IN.exec(value) ?? [];
    if (kind === undefined || name === undefined) {
      return value;
    }
    const found =
      kind === 'stage'
        ? Object.values(official.stages).filter((stage) => stage.name === name)
        : kind === 'lane'
          ? Object.values(official.lanes).filter((lane) => lane.name === name)
          : Object.values(official.elements).filter((element) => element.title === name);
    expect(found, value).toHaveLength(1);
    return found[0]?.id;
  }
  if (Array.isArray(value)) {
    return value.map((item) => withIdsFrom(official, item));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, withIdsFrom(official, item)]),
    );
  }
  return value;
}

describe("the guide's branch example", () => {
  const example = BranchExampleSchema.parse(JSON.parse(guideBlock('## Branches', '```json')));

  /**
   * The official version the example carries on from: the journey that the worked example of
   * section 12 builds, taken as released.
   */
  function officialRepeatPrescription(): JourneySnapshot {
    const worked = WorkedExampleSchema.parse(
      JSON.parse(guideBlock('## 12. Worked example', '```json')),
    );
    return resolveOk(newJourneyBase(local.seed.serviceId, worked.newJourney.name), worked.commands)
      .after;
  }

  /** The example's commands with real ids for its stand-ins. */
  function exampleCommands(official: JourneySnapshot): unknown[] {
    const commands = withIdsFrom(official, example.commands);
    if (!Array.isArray(commands)) {
      throw new Error('The example has no list of commands.');
    }
    return commands;
  }

  it('is a record_branch call for a pending account: a branchId and the commands', () => {
    expect(Object.keys(example)).toStrictEqual(['branchId', 'commands']);
    expect(IdSchema.safeParse(example.branchId).success).toBe(false);
    expect(example.commands).toHaveLength(6);
  });

  it('resolves against the official version it carries on from, with no issues', () => {
    const official = officialRepeatPrescription();
    const commands = exampleCommands(official);
    const result = resolveDraft(official, commands, resolveContext(AFTER_THE_OFFICIAL_VERSION));
    expect(result.ok).toBe(true);
    expect('issues' in result).toBe(false);
    const { after, ids } = resolveOk(official, commands, AFTER_THE_OFFICIAL_VERSION);

    expect(checkInvariants(after)).toStrictEqual([]);
    expect(Object.keys(ids)).toStrictEqual(['$check', '$text']);
    expect(Object.keys(after.elements)).toHaveLength(Object.keys(official.elements).length + 2);
    expect(Object.keys(after.links)).toHaveLength(Object.keys(official.links).length + 3);
  });

  it('holds only differences: two new steps, one changed step, three new links, nothing removed', () => {
    const official = officialRepeatPrescription();
    const { after } = resolveOk(official, exampleCommands(official), AFTER_THE_OFFICIAL_VERSION);
    const diff = diffSnapshots(official, after);

    expect(diff.elements.added.map((element) => element.title).sort()).toStrictEqual([
      'Check name and date of birth',
      'Text the person when it is ready',
    ]);
    expect(diff.elements.changed.map((changed) => changed.after.title)).toStrictEqual([
      "Put the order on the dispenser's screen",
    ]);
    expect(diff.links.added).toHaveLength(3);
    expect(diff.elements.removed).toStrictEqual([]);
    expect(diff.elements.moved).toStrictEqual([]);
    expect(diff.links.removed).toStrictEqual([]);
    expect(diff.stages.added).toStrictEqual([]);
    expect(diff.lanes.added).toStrictEqual([]);
  });

  it('has the summary lines the author would see', async () => {
    const official = officialRepeatPrescription();
    const { commands } = resolveOk(official, exampleCommands(official), AFTER_THE_OFFICIAL_VERSION);
    await expect(summaryOf(official, commands)).toMatchFileSnapshot(
      './__snapshots__/guide-branch-example-summary.txt',
    );
  });
});

// --- The proposal the three shared branches make -----------------------------------------------

const ProposalCallSchema = z.strictObject({
  journeyId: IdSchema,
  commands: z.array(z.unknown()),
});

/** The roles of the seed's three shared branches, in the order the seed lists them. */
const SHARED_ROLES = ['Community nurse', 'Home care worker', 'GP'] as const;

const ACTOR = { kind: 'assistant', client: 'claude-code' } as const;

/** The one element a branch adds to Return home's backstage cell, and the link out of it. */
function pharmacyStep(base: JourneySnapshot, after: JourneySnapshot) {
  const returnHome = Object.values(base.stages).find((stage) => stage.name === 'Return home');
  const backstage = Object.values(base.lanes).find((lane) => lane.kind === 'backstage');
  const startVisits = Object.values(base.elements).find(
    (element) => element.title === 'Start the home care visits',
  );
  expect(returnHome).toBeDefined();
  expect(backstage).toBeDefined();
  expect(startVisits).toBeDefined();
  const added = diffSnapshots(base, after).elements.added.filter(
    (element) => element.stageId === returnHome?.id && element.laneId === backstage?.id,
  );
  expect(added).toHaveLength(1);
  const [element] = added;
  const links = Object.values(after.links).filter((link) => link.from === element?.id);
  return { element, links, startVisitsId: startVisits?.id };
}

describe('the pharmacy proposal fixture', () => {
  const call = ProposalCallSchema.parse(JSON.parse(readFixture('proposal-pharmacy-commands.json')));

  it("is for the seed's main journey, with one step and its link, and a placeholder for what it creates", () => {
    expect(call.journeyId).toBe(local.seed.journeyIds.frailty);
    expect(call.commands).toHaveLength(2);

    const base = seedVersionOne(call.journeyId);
    const { after, commands, ids } = resolveOk(base, call.commands);

    expect(checkInvariants(after)).toStrictEqual([]);
    expect(commands.map((command) => command.type)).toStrictEqual(['addElement', 'linkElements']);
    expect(Object.keys(ids)).toStrictEqual(['$call-pharmacy']);
    expect(Object.keys(after.elements)).toHaveLength(Object.keys(base.elements).length + 1);
    expect(Object.keys(after.links)).toHaveLength(Object.keys(base.links).length + 1);
  });

  it('adds the step where all three branches put it: the end of Return home, backstage, as an action, with a flow into the home care visits', () => {
    const base = seedVersionOne(call.journeyId);
    const { after, ids } = resolveOk(base, call.commands);
    const { element, links, startVisitsId } = pharmacyStep(base, after);

    expect(element?.id).toBe(ids['$call-pharmacy']);
    expect(element).toMatchObject({
      title: 'Call the pharmacy about medicines',
      type: 'action',
      ownerRole: 'Community nurse',
    });
    // No slot was given, so the step goes after the two steps that are there: slot 2, as in each branch.
    expect(element?.slot).toBe(2);
    expect(links.map((link) => [link.kind, link.to])).toStrictEqual([['flow', startVisitsId]]);
  });

  it('holds only what the branches agree on: nothing is removed, moved or changed', () => {
    const base = seedVersionOne(call.journeyId);
    const { after } = resolveOk(base, call.commands);
    const diff = diffSnapshots(base, after);

    expect(diff.elements.added).toHaveLength(1);
    expect(diff.links.added.map((link) => link.kind)).toStrictEqual(['flow']);
    expect(diff.elements.removed).toStrictEqual([]);
    expect(diff.elements.moved).toStrictEqual([]);
    expect(diff.elements.changed).toStrictEqual([]);
    expect(diff.links.removed).toStrictEqual([]);
    expect(diff.links.changed).toStrictEqual([]);
    for (const part of [diff.stages, diff.lanes]) {
      expect(part.added).toStrictEqual([]);
      expect(part.removed).toStrictEqual([]);
      expect(part.changed).toStrictEqual([]);
      expect(part.moved).toStrictEqual([]);
    }
  });

  it("is what each of the seed's three shared branches adds, in the same cell and with the same link", () => {
    const base = seedVersionOne(call.journeyId);
    const proposal = pharmacyStep(base, resolveOk(base, call.commands).after);

    const shared = local.store.listBranches({ journeyId: call.journeyId, status: 'shared' });
    const roles = SHARED_ROLES.map((role) => shared.filter((branch) => branch.authorRole === role));
    for (const [index, branches] of roles.entries()) {
      expect(branches, SHARED_ROLES[index]).toHaveLength(1);
    }
    expect(SHARED_ROLES as readonly string[]).toContain(proposal.element?.ownerRole);

    for (const [branch] of roles) {
      if (branch === undefined) {
        continue;
      }
      const applied = applyAll(base, branch.commands, branch.author);
      expect(applied.ok, branch.authorRole).toBe(true);
      if (!applied.ok) {
        continue;
      }
      const theirs = pharmacyStep(base, applied.snapshot);
      expect(theirs.element, branch.authorRole).toMatchObject({
        stageId: proposal.element?.stageId,
        laneId: proposal.element?.laneId,
        type: proposal.element?.type,
        slot: proposal.element?.slot,
      });
      expect(theirs.links.map((link) => [link.kind, link.to])).toStrictEqual(
        proposal.links.map((link) => [link.kind, link.to]),
      );
    }
  });

  it('applies to the draft as well as to version 1, with no conflicts and no new lint warnings', () => {
    const base = seedVersionOne(call.journeyId);
    const draft = seedDraft(call.journeyId);
    const { after, commands } = resolveOk(base, call.commands);

    for (const onto of [base, draft]) {
      const applied = applyAll(onto, commands, ACTOR);
      expect(applied.ok).toBe(true);
      expect(applied.ok ? applied.snapshot : undefined).toStrictEqual(after);
    }

    const records = local.store.state().journeys[call.journeyId]?.records;
    const evidence = records?.evidence ?? {};
    const impact = computeImpact({ draft, base, commands, evidence, now: SEED_NOW });
    expect(impact.summary.conflicts).toStrictEqual([]);
    expect(impact.after).toStrictEqual(after);
    expect(impact.summary.lintAfter).toHaveLength(lint(draft, { evidence, now: SEED_NOW }).length);
  });

  it('has the summary lines a person would be asked to decide on', async () => {
    const base = seedVersionOne(call.journeyId);
    const { commands } = resolveOk(base, call.commands);
    await expect(summaryOf(base, commands)).toMatchFileSnapshot(
      './__snapshots__/proposal-pharmacy-summary.txt',
    );
  });
});

const ProposalExampleSchema = z.strictObject({
  journeyId: z.string(),
  title: z.string().min(1),
  rationale: z.string().min(1),
  source: z.strictObject({ kind: z.literal('branches'), branchIds: z.array(z.string()) }),
  commands: z.array(z.unknown()),
});

describe("the guide's proposal example", () => {
  const example = ProposalExampleSchema.parse(
    JSON.parse(guideBlock('## Proposals and decisions', '```json')),
  );
  const fixture = ProposalCallSchema.parse(
    JSON.parse(readFixture('proposal-pharmacy-commands.json')),
  );

  /** The example's commands with real ids for its stand-ins, from version 1 of the seed journey. */
  function exampleCommands(base: JourneySnapshot): unknown[] {
    const commands = withIdsFrom(base, example.commands);
    if (!Array.isArray(commands)) {
      throw new Error('The example has no list of commands.');
    }
    return commands;
  }

  it('is a propose_change call from three shared branches, with stand-ins for the ids a real call gets from the tools', () => {
    expect(Object.keys(example)).toStrictEqual([
      'journeyId',
      'title',
      'rationale',
      'source',
      'commands',
    ]);
    expect(IdSchema.safeParse(example.journeyId).success).toBe(false);
    expect(example.source.branchIds).toHaveLength(3);
    for (const id of example.source.branchIds) {
      expect(IdSchema.safeParse(id).success, id).toBe(false);
    }
    expect(example.title.length).toBeLessThanOrEqual(120);
    expect(example.rationale.length).toBeLessThanOrEqual(20_000);
  });

  it('cites the three roles in its rationale, and no name', () => {
    for (const role of ['community nurse', 'home care worker', 'GP']) {
      expect(example.rationale, role).toContain(role);
    }
    expect(example.rationale).toContain('The accounts differ on who rings');
  });

  it("has exactly the commands of the fixture, once its stand-ins are replaced with the seed's ids", () => {
    const base = seedVersionOne(fixture.journeyId);
    expect(exampleCommands(base)).toStrictEqual(fixture.commands);
  });

  it('resolves against version 1 of the seed journey, with no issues', () => {
    const base = seedVersionOne(fixture.journeyId);
    const commands = exampleCommands(base);
    const result = resolveDraft(base, commands, resolveContext());
    expect(result.ok).toBe(true);
    expect('issues' in result).toBe(false);
    const { after, ids } = resolveOk(base, commands);
    expect(checkInvariants(after)).toStrictEqual([]);
    expect(Object.keys(ids)).toStrictEqual(['$call-pharmacy']);
  });
});

// --- The guide's picture example ---------------------------------------------------------------

const PictureExampleSchema = z.strictObject({
  journeyId: z.string(),
  commands: z.array(z.unknown()),
});

describe("the guide's picture example", () => {
  const example = PictureExampleSchema.parse(
    JSON.parse(guideBlock('## Pictures and recipes', '```json')),
  );

  /** The journey the worked example of section 12 builds, taken as the one the picture is added to. */
  function repeatPrescription(): JourneySnapshot {
    const worked = WorkedExampleSchema.parse(
      JSON.parse(guideBlock('## 12. Worked example', '```json')),
    );
    return resolveOk(newJourneyBase(local.seed.serviceId, worked.newJourney.name), worked.commands)
      .after;
  }

  /** The example's commands with real ids for its stand-ins. */
  function exampleCommands(journey: JourneySnapshot): unknown[] {
    const commands = withIdsFrom(journey, example.commands);
    if (!Array.isArray(commands)) {
      throw new Error('The example has no list of commands.');
    }
    return commands;
  }

  it('is a suggest_changes call on a journey that adds a cast member and then gives a step a scene', () => {
    expect(Object.keys(example)).toStrictEqual(['journeyId', 'commands']);
    expect(IdSchema.safeParse(example.journeyId).success).toBe(false);
    const types = example.commands.map((command) =>
      typeof command === 'object' && command !== null && 'type' in command ? command.type : '',
    );
    expect(types).toStrictEqual(['addCastMember', 'updateElement']);
  });

  it('is a recipe the picture kit can draw, with the person it names added in the same call and no expression of its own', () => {
    const journey = repeatPrescription();
    const commands = exampleCommands(journey);
    // The cast is empty, so the only person the recipe can name is the one the call adds.
    expect(journey.cast).toBeUndefined();
    expect(recipeProblems(commands, [])).toStrictEqual([]);
    expect(JSON.stringify(commands)).not.toContain('"expression"');
  });

  it('resolves against the journey it carries on from, with no issues', () => {
    const journey = repeatPrescription();
    const result = resolveDraft(journey, exampleCommands(journey), resolveContext(1_000));
    expect(result.ok).toBe(true);
    expect('issues' in result).toBe(false);
    const { after, ids } = resolveOk(journey, exampleCommands(journey), 1_000);

    expect(checkInvariants(after)).toStrictEqual([]);
    expect(Object.keys(ids)).toStrictEqual(['$maya']);
    const members = Object.values(after.cast ?? {});
    expect(members.map((member) => member.name)).toStrictEqual(['Maya']);
    const step = Object.values(after.elements).find((found) => found.title === 'Ask for a repeat');
    expect(step?.picture?.kind).toBe('scene');
    const [maya] = members;
    if (step?.picture?.kind !== 'scene') {
      throw new Error('The step has no scene.');
    }
    expect(step.picture.recipe.subject).toBe(maya?.id);
    expect(step.picture.recipe.people.map((person) => person.who)).toStrictEqual([maya?.id]);
    expect(step.picture.description.length).toBeLessThanOrEqual(300);
  });

  it('has the summary lines a person would be asked to accept', async () => {
    const journey = repeatPrescription();
    const { commands } = resolveOk(journey, exampleCommands(journey), 1_000);
    await expect(summaryOf(journey, commands)).toMatchFileSnapshot(
      './__snapshots__/guide-picture-example-summary.txt',
    );
  });

  it('would be refused, with the kit’s own words, if the recipe named a place the setting lacks', () => {
    const journey = repeatPrescription();
    const commands = structuredClone(exampleCommands(journey)) as {
      patch?: { picture?: { recipe?: { people?: { at: string }[] } } };
    }[];
    const person = commands[1]?.patch?.picture?.recipe?.people?.[0];
    if (person === undefined) {
      throw new Error('The example has no person in its recipe.');
    }
    person.at = 'the-moon';

    const problems = recipeProblems(commands, []);
    expect(problems).toHaveLength(1);
    expect(problems[0]?.message).toContain(
      'Command 2 (updateElement), patch.picture.recipe.people[0].at: Maya is at "the-moon", which the kitchen setting doesn\'t have',
    );
  });
});

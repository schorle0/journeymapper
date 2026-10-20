import {
  applyAll,
  BranchSchema,
  diffSnapshots,
  emptySnapshot,
  isId,
  LOCAL_USER,
} from '@journeymapper/model';
import type { Command, Gap, Id, JourneySnapshot, Link, RecordCommand } from '@journeymapper/model';
import { describe, expect, it } from 'vitest';

import { buildFrailtySeed } from './frailty.js';
import { seedId } from './ids.js';
import { createSeedContext } from './plan.js';
import type { SeedBranch, SeedBranchDiff, SeedJourney, SeedPlan } from './plan.js';

const NOW = '2026-10-17T12:00:00.000Z';
const MS_PER_DAY = 86_400_000;
const GAP_THRESHOLD = 3;

const plan = buildFrailtySeed(createSeedContext(NOW));

// --- Reading a plan ----------------------------------------------------------------------------

function must<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new Error(`Expected ${what}, but there is none.`);
  }
  return value;
}

function compareText(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
}

function journeyOf(seedPlan: SeedPlan, key: string): SeedJourney {
  return must(
    seedPlan.journeys.find((journey) => journey.key === key),
    `a journey with the key "${key}"`,
  );
}

function branchOf(seedPlan: SeedPlan, key: string): SeedBranch {
  return must(
    seedPlan.branches.find((branch) => branch.key === key),
    `a branch with the key "${key}"`,
  );
}

const frailty = journeyOf(plan, 'frailty');
const sharedBranches = plan.branches.filter((entry) => entry.branch.status === 'shared');
const pendingBranches = plan.branches.filter((entry) => entry.branch.status === 'pending');

/** The main journey's draft after all its seed commands: what the loader releases as version 1. */
function draftOf(journey: SeedJourney): JourneySnapshot {
  const start = emptySnapshot({
    id: journey.journey.id,
    serviceId: journey.journey.serviceId,
    name: journey.journey.name,
    stageIds: [],
    laneIds: [],
    gapThreshold: journey.journey.gapThreshold ?? GAP_THRESHOLD,
  });
  const result = applyAll(start, journey.commands, LOCAL_USER);
  if (!result.ok) {
    throw new Error(`Command ${result.index} of "${journey.key}" failed: ${result.error.message}`);
  }
  return result.snapshot;
}

const version1 = draftOf(frailty);

/** The state of a branch: version 1 with the branch's commands applied. */
function stateOf(entry: SeedBranch): JourneySnapshot {
  const result = applyAll(version1, entry.branch.commands, entry.branch.author);
  if (!result.ok) {
    throw new Error(
      `Command ${result.index} of the "${entry.key}" branch failed: ${result.error.message}`,
    );
  }
  return result.snapshot;
}

/** Branch order, as the contract's 2.6 defines it: by `createdAt`, then id. */
function inBranchOrder(entries: readonly SeedBranch[]): SeedBranch[] {
  return [...entries].sort(
    (a, b) =>
      compareText(a.branch.createdAt, b.branch.createdAt) || compareText(a.branch.id, b.branch.id),
  );
}

function daysBeforeNow(timestamp: string): number {
  return (Date.parse(NOW) - Date.parse(timestamp)) / MS_PER_DAY;
}

function sentencesIn(text: string): string[] {
  return text.split(/(?<=[.!?])\s+/);
}

/** Replaces every timestamp, so two plans built at different times can be compared. */
function withoutTimestamps(seedPlan: SeedPlan): string {
  return JSON.stringify(seedPlan).replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '<time>');
}

// --- The title similarity of BRANCH-CONTRACT 2.6, written apart from the model -----------------

const IGNORED_WORDS: ReadonlySet<string> = new Set(
  'a an the to of and or for with at in on by from about their them they it is'.split(' '),
);
const LONGEST_WORD_KEPT_WHOLE = 3;
const SIMILAR_FROM = 0.5;

/** Lower case; anything outside a-z and 0-9 is a space; drop small words; strip a trailing s. */
function titleWords(title: string): Set<string> {
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ')
    .split(' ')
    .filter((word) => word !== '' && !IGNORED_WORDS.has(word))
    .map((word) =>
      word.length > LONGEST_WORD_KEPT_WHOLE && word.endsWith('s') ? word.slice(0, -1) : word,
    );
  return new Set(words);
}

function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) {
    return 1;
  }
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared / new Set([...a, ...b]).size;
}

function similarTitles(a: string, b: string): boolean {
  return jaccard(titleWords(a), titleWords(b)) >= SIMILAR_FROM;
}

// --- The gap rules of BRANCH-CONTRACT 2.6, applied to the real diffs ---------------------------
// A cross-check on the hand-written `expectedGaps`. The loader's own test (task M3-10) runs the
// model's real `computeGaps` against them.

const DIFFERS_FIELDS: ReadonlySet<string> = new Set([
  'type',
  'title',
  'description',
  'ownerRole',
  'agent',
  'childJourneyId',
]);

interface FoundGap {
  kind: Gap['kind'];
  stageId: Id;
  elementId?: Id;
  branchIds: Id[];
}

function addedInCreationOrder(entry: SeedBranch): Id[] {
  return entry.branch.commands.flatMap((command: Command) =>
    command.type === 'addElement' ? [command.element.id] : [],
  );
}

function gapsFound(entries: readonly SeedBranch[]): FoundGap[] {
  const found = new Map<string, FoundGap>();
  const clusters: { key: string; stageId: Id; firstTitle: string }[] = [];

  for (const entry of inBranchOrder(entries)) {
    const branchId = entry.branch.id;
    const after = stateOf(entry);
    const diff = diffSnapshots(version1, after);
    const note = (key: string, gap: Omit<FoundGap, 'branchIds'>): void => {
      const existing = found.get(key);
      if (existing === undefined) {
        found.set(key, { ...gap, branchIds: [branchId] });
      } else if (!existing.branchIds.includes(branchId)) {
        existing.branchIds.push(branchId);
      }
    };

    for (const element of diff.elements.removed) {
      note(`missing:${element.id}`, {
        kind: 'missing',
        stageId: element.stageId,
        elementId: element.id,
      });
    }
    for (const move of diff.elements.moved) {
      note(`moved:${move.id}`, { kind: 'moved', stageId: move.from.stageId, elementId: move.id });
    }
    for (const change of diff.elements.changed) {
      if (change.fields.some((field) => DIFFERS_FIELDS.has(field.field))) {
        note(`differs:${change.id}`, {
          kind: 'differs',
          stageId: change.before.stageId,
          elementId: change.id,
        });
      }
    }
    // A link makes a gap only when both its ends are in version 1 and still in the branch.
    const survives = (link: Link): boolean =>
      [link.from, link.to].every(
        (end) => version1.elements[end] !== undefined && after.elements[end] !== undefined,
      );
    const touchedLinks = [
      ...diff.links.added,
      ...diff.links.removed,
      ...diff.links.changed.flatMap((change) => [change.before, change.after]),
    ].filter(survives);
    for (const link of touchedLinks) {
      const from = must(version1.elements[link.from], 'the start of a link');
      note(`differs:${from.id}`, { kind: 'differs', stageId: from.stageId, elementId: from.id });
    }

    const added = new Set(diff.elements.added.map((element) => element.id));
    for (const id of addedInCreationOrder(entry).filter((elementId) => added.has(elementId))) {
      const element = must(after.elements[id], 'an element the branch adds');
      expect(version1.stages[element.stageId], 'an extra step in an official stage').toBeDefined();
      let cluster = clusters.find(
        (candidate) =>
          candidate.stageId === element.stageId &&
          similarTitles(candidate.firstTitle, element.title),
      );
      if (cluster === undefined) {
        cluster = {
          key: `extra:${element.stageId}:${element.id}`,
          stageId: element.stageId,
          firstTitle: element.title,
        };
        clusters.push(cluster);
      }
      note(cluster.key, { kind: 'extra', stageId: element.stageId });
    }
  }
  return [...found.values()];
}

/** A gap as one line, so lists of gaps compare in any order. */
function gapLine(gap: FoundGap): string {
  return [gap.kind, gap.stageId, gap.elementId ?? '', gap.branchIds.join(',')].join('|');
}

function expectedGapsAsFound(seedPlan: SeedPlan): FoundGap[] {
  return seedPlan.expectedGaps.map((gap) => ({
    kind: gap.kind,
    stageId: seedId(gap.stageKey),
    ...(gap.elementKey === undefined ? {} : { elementId: seedId(gap.elementKey) }),
    branchIds: gap.branchKeys.map((key) => branchOf(seedPlan, key).branch.id),
  }));
}

/** Branch count (most first), then the official stage order, then the element's place on the grid. */
function compareGaps(a: FoundGap, b: FoundGap): number {
  const place = (gap: FoundGap): number[] => {
    const stage = must(version1.stages[gap.stageId], 'the gap’s stage').order;
    const element = gap.elementId === undefined ? undefined : version1.elements[gap.elementId];
    const lane = element === undefined ? 0 : must(version1.lanes[element.laneId], 'its lane').order;
    return [stage, lane, element?.slot ?? 0];
  };
  const [aStage = 0, aLane = 0, aSlot = 0] = place(a);
  const [bStage = 0, bLane = 0, bSlot = 0] = place(b);
  return (
    b.branchIds.length - a.branchIds.length || aStage - bStage || aLane - bLane || aSlot - bSlot
  );
}

// --- The oracle: what the diff reports, as ids -------------------------------------------------

/** What `diffSnapshots` reports about elements and links, in the oracle's four lists. */
function reportedDiff(before: JourneySnapshot, after: JourneySnapshot): Record<string, Id[]> {
  const diff = diffSnapshots(before, after);
  return {
    added: [...diff.elements.added, ...diff.links.added].map((entity) => entity.id).toSorted(),
    removed: [...diff.elements.removed, ...diff.links.removed]
      .map((entity) => entity.id)
      .toSorted(),
    changed: diff.elements.changed
      .filter((change) => change.fields.some((field) => field.field !== 'freshness'))
      .map((change) => change.id)
      .toSorted(),
    moved: diff.elements.moved.map((move) => move.id).toSorted(),
  };
}

function expectedIds(diff: SeedBranchDiff): Record<string, Id[]> {
  const ids = (keys: readonly string[]): Id[] => keys.map((key) => seedId(key)).toSorted();
  return {
    added: ids(diff.added),
    removed: ids(diff.removed),
    changed: ids(diff.changed),
    moved: ids(diff.moved),
  };
}

// --- Every id the plan creates -----------------------------------------------------------------

function createdBy(command: Command | RecordCommand): Id[] {
  switch (command.type) {
    case 'addStage':
      return [command.stage.id];
    case 'addLane':
      return [command.lane.id];
    case 'addElement':
      return [command.element.id];
    case 'linkElements':
      return [command.link.id];
    case 'addOutcome':
      return [command.outcome.id];
    case 'setPurpose':
      return [command.purpose.id];
    case 'addHardLimit':
      return [command.hardLimit.id];
    case 'addDetailPage':
      return [command.page.id];
    case 'addEvidence':
      return [command.evidence.id];
    case 'addMetric':
      return [command.metric.id];
    default:
      return [];
  }
}

function everyIdIn(seedPlan: SeedPlan): Id[] {
  return [
    seedPlan.service.id,
    ...seedPlan.journeys.flatMap((journey) => [
      journey.journey.id,
      ...journey.records.flatMap(createdBy),
      ...journey.commands.flatMap(createdBy),
    ]),
    ...seedPlan.versions.map((version) => version.id),
    ...seedPlan.branches.flatMap((entry) => [
      entry.branch.id,
      ...entry.branch.commands.flatMap(createdBy),
    ]),
    // The people behind the shared branches. The local user is a fixed id, not the seed's.
    ...seedPlan.branches.flatMap((entry) =>
      entry.branch.author.kind === 'person' && entry.branch.author.userId !== LOCAL_USER.userId
        ? [entry.branch.author.userId]
        : [],
    ),
  ];
}

// --- The versions ------------------------------------------------------------------------------

describe('the versions', () => {
  it('has version 1 for each journey, with a readable key and the demo note', () => {
    expect(plan.versions).toStrictEqual(
      plan.journeys.map((journey) => ({
        journeyKey: journey.key,
        id: seedId(`version.${journey.key}.1`),
        note: 'Version 1 (demo)',
      })),
    );
  });

  it('gives every branch the frailty journey’s version 1 as its base', () => {
    const version = must(
      plan.versions.find((entry) => entry.journeyKey === 'frailty'),
      'a version for the frailty journey',
    );
    for (const entry of plan.branches) {
      expect(entry.journeyKey).toBe('frailty');
      expect(entry.branch.journeyId).toBe(frailty.journey.id);
      expect(entry.branch.baseVersionId).toBe(version.id);
    }
  });
});

// --- The shared branches -----------------------------------------------------------------------

describe('the shared branches', () => {
  it('are three, from a community nurse, a home care worker and a GP', () => {
    expect(sharedBranches.map((entry) => entry.key)).toStrictEqual([
      'nurse',
      'home-care-worker',
      'gp',
    ]);
    expect(sharedBranches.map((entry) => entry.branch.authorRole)).toStrictEqual([
      'Community nurse',
      'Home care worker',
      'GP',
    ]);
  });

  it('parse with the model’s branch schema, unchanged', () => {
    for (const entry of plan.branches) {
      const result = BranchSchema.safeParse(entry.branch);
      expect(result.success, entry.key).toBe(true);
      expect(result.data, entry.key).toStrictEqual(entry.branch);
    }
  });

  it('are shared, by three different people, with no name shown', () => {
    const authors = sharedBranches.map((entry) => entry.branch.author);
    for (const entry of sharedBranches) {
      expect(entry.branch.status).toBe('shared');
      expect(entry.branch.showName).toBe(false);
      expect(entry.branch.author).toStrictEqual({
        kind: 'person',
        userId: seedId(`person.${entry.key}`),
      });
      expect(entry.branch.id).toBe(seedId(`branch.${entry.key}`));
    }
    expect(new Set(authors.map((author) => JSON.stringify(author))).size).toBe(3);
  });

  it('use roles the seed already uses', () => {
    const roles = new Set(
      plan.journeys.flatMap((journey) =>
        journey.commands.flatMap((command) =>
          command.type === 'addElement' ? [command.element.ownerRole ?? ''] : [],
        ),
      ),
    );
    for (const entry of plan.branches) {
      expect(roles.has(entry.branch.authorRole), entry.branch.authorRole).toBe(true);
    }
  });

  it('were written 3 to 20 days ago, on different days, in a different order from the plan', () => {
    const ages = sharedBranches.map((entry) => daysBeforeNow(entry.branch.createdAt));
    for (const age of ages) {
      expect(age).toBeGreaterThanOrEqual(3);
      expect(age).toBeLessThanOrEqual(20);
    }
    expect(new Set(ages).size).toBe(3);
    expect(inBranchOrder(sharedBranches).map((entry) => entry.key)).not.toStrictEqual(
      sharedBranches.map((entry) => entry.key),
    );
  });

  it('each tell a first-person account of 3 to 6 sentences about a stage of version 1', () => {
    for (const entry of sharedBranches) {
      const { text, stageId } = entry.branch.account;
      expect(sentencesIn(text).length, entry.key).toBeGreaterThanOrEqual(3);
      expect(sentencesIn(text).length, entry.key).toBeLessThanOrEqual(6);
      expect(text, entry.key).toMatch(/\bI\b/);
      expect(version1.stages[must(stageId, 'the stage the account is about')]).toBeDefined();
    }
    const stages = sharedBranches.map((entry) => entry.branch.account.stageId);
    expect(new Set(stages).size).toBe(3);
  });

  it('keep every account free of numbers and web addresses', () => {
    for (const entry of plan.branches) {
      expect(entry.branch.account.text, entry.key).not.toMatch(/\d|%|https?:|www\./i);
    }
  });

  it('each hold 3 to 6 commands that apply to version 1', () => {
    for (const entry of sharedBranches) {
      expect(entry.branch.commands.length, entry.key).toBeGreaterThanOrEqual(3);
      expect(entry.branch.commands.length, entry.key).toBeLessThanOrEqual(6);
      const result = applyAll(version1, entry.branch.commands, entry.branch.author);
      expect(result.ok, entry.key).toBe(true);
    }
  });

  it('leave stages, lanes, outcomes, detail, purpose and hard limits as they were', () => {
    for (const entry of sharedBranches) {
      const diff = diffSnapshots(version1, stateOf(entry));
      const nothing = { added: [], removed: [], changed: [], moved: [] };
      expect(diff.journey, entry.key).toBeNull();
      expect(diff.stages, entry.key).toStrictEqual(nothing);
      expect(diff.lanes, entry.key).toStrictEqual(nothing);
      expect(diff.links.changed, entry.key).toStrictEqual([]);
      expect(diff.outcomes, entry.key).toStrictEqual({ added: [], removed: [], changed: [] });
      expect(diff.detailPages, entry.key).toStrictEqual({ added: [], removed: [], changed: [] });
      expect(diff.purpose, entry.key).toStrictEqual({});
      expect(diff.hardLimits, entry.key).toStrictEqual(nothing);
    }
  });

  it('each stamp what they add with their author and their own date', () => {
    for (const entry of sharedBranches) {
      const added = entry.branch.commands.filter((command) => command.type === 'addElement');
      expect(added.length, entry.key).toBeGreaterThan(0);
      for (const command of added) {
        expect(command.element.freshness.verifiedBy).toStrictEqual(entry.branch.author);
        expect(command.element.freshness.verifiedAt).toBe(entry.branch.createdAt);
      }
    }
  });
});

// --- The oracle --------------------------------------------------------------------------------

describe('the expected diffs', () => {
  it('equal what the diff reports for each shared branch, with freshness-only changes left out', () => {
    for (const entry of sharedBranches) {
      const oracle = must(entry.expectedDiff, `an expected diff for the "${entry.key}" branch`);
      expect(reportedDiff(version1, stateOf(entry)), entry.key).toStrictEqual(expectedIds(oracle));
    }
  });

  it('count a removed element’s links as removed, and a new link as added', () => {
    const nurse = must(branchOf(plan, 'nurse').expectedDiff, 'the nurse’s expected diff');
    expect(nurse.removed).toContain(
      'link.flow.decide-how-urgent-it-is.book-transport-to-the-clinic',
    );
    const careWorker = must(
      branchOf(plan, 'home-care-worker').expectedDiff,
      'the home care worker’s expected diff',
    );
    expect(careWorker.added).toContain(
      'branch.home-care-worker.link.handoff.hand-over-to-home-care.start-the-home-care-visits',
    );
  });

  it('give every branch something to add, remove, change or move, and every kind somewhere', () => {
    const all = sharedBranches.map((entry) =>
      must(entry.expectedDiff, `an expected diff for the "${entry.key}" branch`),
    );
    for (const diff of all) {
      expect(
        diff.added.length + diff.removed.length + diff.changed.length + diff.moved.length,
      ).toBeGreaterThan(0);
    }
    expect(all.some((diff) => diff.added.length > 0)).toBe(true);
    expect(all.some((diff) => diff.removed.length > 0)).toBe(true);
    expect(all.some((diff) => diff.changed.length > 0)).toBe(true);
    expect(all.some((diff) => diff.moved.length > 0)).toBe(true);
  });
});

// --- The overlap: how the branches make gaps ---------------------------------------------------

describe('the expected gaps', () => {
  const ordered = inBranchOrder(sharedBranches);
  const expected = expectedGapsAsFound(plan);

  it('are the gaps the contract’s rules find in the three shared branches', () => {
    expect(expected.map(gapLine).toSorted()).toStrictEqual(
      gapsFound(sharedBranches).map(gapLine).toSorted(),
    );
  });

  it('list their branches in branch order, by date', () => {
    const order = ordered.map((entry) => entry.key);
    expect(order).toStrictEqual(['gp', 'nurse', 'home-care-worker']);
    for (const gap of plan.expectedGaps) {
      const places = gap.branchKeys.map((key) => order.indexOf(key));
      expect(places.every((place) => place >= 0)).toBe(true);
      expect(places, gap.stageKey).toStrictEqual(places.toSorted((a, b) => a - b));
    }
  });

  it('come in the contract’s order: most branches first, then stage, then place on the grid', () => {
    expect(expected).toStrictEqual(expected.toSorted(compareGaps));
  });

  it('name an element for every gap but an extra step, and only ones that exist', () => {
    for (const gap of plan.expectedGaps) {
      if (gap.kind === 'extra') {
        expect(gap).not.toHaveProperty('elementKey');
      } else {
        const elementId = seedId(must(gap.elementKey, 'an element key'));
        expect(version1.elements[elementId], gap.elementKey).toBeDefined();
      }
      expect(version1.stages[seedId(gap.stageKey)], gap.stageKey).toBeDefined();
    }
  });

  it('cluster: one extra step from all three branches, which reaches the threshold alone', () => {
    const reaching = plan.expectedGaps.filter((gap) => gap.branchKeys.length >= GAP_THRESHOLD);
    expect(reaching).toStrictEqual([
      {
        kind: 'extra',
        stageKey: 'stage.return-home',
        branchKeys: ['gp', 'nurse', 'home-care-worker'],
      },
    ]);
    expect(frailty.journey.gapThreshold ?? GAP_THRESHOLD).toBe(GAP_THRESHOLD);
  });

  it('give the extra step similar titles: each is at least half alike to the first branch’s', () => {
    const titles = ordered.map((entry) => {
      const added = addedInCreationOrder(entry);
      expect(added, entry.key).toHaveLength(1);
      const element = must(stateOf(entry).elements[must(added[0], 'a new step')], 'its element');
      expect(element.stageId).toBe(seedId('stage.return-home'));
      return element.title;
    });
    const [first = '', ...others] = titles;
    expect(first).toBe('Call the pharmacy about medicines');
    for (const title of others) {
      expect(jaccard(titleWords(first), titleWords(title)), title).toBeGreaterThanOrEqual(
        SIMILAR_FROM,
      );
    }
  });

  it('include at least two other gaps with exactly two branches each', () => {
    const pairs = plan.expectedGaps.filter((gap) => gap.branchKeys.length === 2);
    expect(pairs.length).toBeGreaterThanOrEqual(2);
    expect(pairs.every((gap) => gap.kind !== 'extra')).toBe(true);
  });

  it('cover every kind of gap at least once', () => {
    const kinds = new Set(plan.expectedGaps.map((gap) => gap.kind));
    expect([...kinds].toSorted()).toStrictEqual(['differs', 'extra', 'missing', 'moved']);
  });
});

describe('the title similarity helper', () => {
  it('follows the contract’s steps', () => {
    expect([...titleWords('Call the pharmacy about new medicines')].toSorted()).toStrictEqual([
      'call',
      'medicine',
      'new',
      'pharmacy',
    ]);
    expect([...titleWords('Is it ON the bus?!')]).toStrictEqual(['bus']);
    expect(similarTitles('Call the pharmacy', 'Call the pharmacy first')).toBe(true);
    expect(similarTitles('Call the pharmacy', 'Fit equipment at home')).toBe(false);
    expect(similarTitles('The', 'of it')).toBe(true);
  });
});

// --- The pending account -----------------------------------------------------------------------

describe('the pending account', () => {
  const entry = must(pendingBranches[0], 'a pending account');

  it('is the only one, by the local user, with no commands and no oracle', () => {
    expect(pendingBranches).toHaveLength(1);
    expect(plan.branches).toHaveLength(4);
    expect(entry.branch.status).toBe('pending');
    expect(entry.branch.author).toStrictEqual(LOCAL_USER);
    expect(entry.branch.showName).toBe(false);
    expect(entry.branch.commands).toStrictEqual([]);
    expect(entry).not.toHaveProperty('expectedDiff');
  });

  it('names a role the seed uses and a stage of version 1', () => {
    expect(entry.branch.authorRole).toBe('Carer support worker');
    const stageId = must(entry.branch.account.stageId, 'the stage the account is about');
    expect(must(version1.stages[stageId], 'that stage').name).toBe('Manage change');
  });

  it('tells a first-person account of 3 to 5 sentences', () => {
    const { text } = entry.branch.account;
    expect(sentencesIn(text).length).toBeGreaterThanOrEqual(3);
    expect(sentencesIn(text).length).toBeLessThanOrEqual(5);
    expect(text).toMatch(/\bI\b/);
  });

  it('was saved a day ago', () => {
    expect(daysBeforeNow(entry.branch.createdAt)).toBe(1);
  });
});

// --- The whole plan ----------------------------------------------------------------------------

describe('the plan with branches', () => {
  it('creates unique ids, all of them valid, across the whole plan', () => {
    const ids = everyIdIn(plan);
    expect(ids.every((id) => isId(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('builds the same plan twice from the same time', () => {
    expect(buildFrailtySeed(createSeedContext(NOW))).toStrictEqual(plan);
  });

  it('keeps the same ids and changes only the timestamps when built at another time', () => {
    const later = buildFrailtySeed(createSeedContext('2027-03-02T08:30:00.000Z'));
    expect(withoutTimestamps(later)).toBe(withoutTimestamps(plan));
    expect(everyIdIn(later)).toStrictEqual(everyIdIn(plan));
    expect(later.branches.map((entry) => entry.branch.createdAt)).not.toStrictEqual(
      plan.branches.map((entry) => entry.branch.createdAt),
    );
  });

  it('survives a JSON round trip, so no value is undefined and nothing is shared', () => {
    const trip = JSON.parse(JSON.stringify(plan)) as SeedPlan;
    expect(trip.versions).toStrictEqual(plan.versions);
    expect(trip.branches).toStrictEqual(plan.branches);
    expect(trip.expectedGaps).toStrictEqual(plan.expectedGaps);
  });

  it('carries no real data: no web address, no number in the accounts or the new steps', () => {
    const texts = plan.branches.flatMap((entry) => [
      entry.branch.account.text,
      ...entry.branch.commands.flatMap((command) =>
        command.type === 'addElement'
          ? [command.element.title, command.element.description ?? '']
          : [],
      ),
    ]);
    for (const text of texts) {
      expect(text).not.toMatch(/\d|https?:|www\./i);
    }
  });
});

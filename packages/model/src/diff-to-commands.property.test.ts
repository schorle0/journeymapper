import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { apply, applyAll } from './apply/index.js';
import type { SnapshotDiff } from './diff.js';
import { diffSnapshots } from './diff.js';
import { diffToCommands } from './diff-to-commands.js';
import { findById, findSource, foldName, snapshotIds, sourcesIn } from './snapshot.js';
import {
  arbIntent,
  arbIntents,
  deepFreeze,
  detailedJourneySnapshot,
  emptyJourneySnapshot,
  fixedActor,
  intentToCommand,
  richJourneySnapshot,
  runIntents,
  smallJourneySnapshot,
  visualJourneySnapshot,
} from './testing/index.js';
import type { Intent } from './testing/index.js';
import type { Command, EntityKind, Id, JourneySnapshot } from './types.js';

// Property tests for diff to commands (contract section 8): diffing a branch against its base
// and replaying the diff on the base gives the branch back, and the other way round.
//
// From each fixture, a base is built by applying random intents, then a branch by applying more
// random intents to the base. Failed steps leave the snapshot as it was, so only the successful
// ones count. Every snapshot is deep-frozen, so `diffToCommands` would throw if it changed its
// inputs.

const RUNS = 300;
/** Reuse runs in all, across the fixtures: the same total as before M8 added a fifth. */
const REUSE_RUNS = 1_000;
const SIZE_RUNS = 1000;
const BASE_INTENTS = 30;
const BRANCH_INTENTS = 30;
/** A reuse branch starts with up to this many removals, then up to this many additions. */
const REMOVING_INTENTS = 8;
const CREATING_INTENTS = 8;
/** Each property must finish within 30 seconds, like the other property suites. */
const TIMEOUT_MS = 30_000;
/**
 * Added to the branch's intent seeds so the branch never makes an id the base already made.
 * Without it, a branch could remove a lane and add a new one under the same id with another
 * name, which no command list can express (the reuse property below covers that case).
 */
const BRANCH_SEED_OFFSET = 10_000;
/** The brief's limit for a branch made by one command. */
const MAX_SINGLE_COMMAND_SIZE = 12;

const FIXTURES: readonly (readonly [string, JourneySnapshot])[] = [
  ['the empty journey', emptyJourneySnapshot],
  ['the small journey', smallJourneySnapshot],
  ['the detailed journey', detailedJourneySnapshot],
  ['the rich journey', richJourneySnapshot],
  ['the visual journey', visualJourneySnapshot],
];

/** Applies the intents in order; failed ones change nothing. */
function build(start: JourneySnapshot, intents: readonly Intent[]): JourneySnapshot {
  return runIntents(start, intents, fixedActor).at(-1)?.after ?? start;
}

/** The intents with seeds `first`, `first + 1`, ...: distinct seeds make distinct new ids. */
function reseed(intents: readonly Intent[], first: number): Intent[] {
  return intents.map((intent, index) => ({ ...intent, seed: first + index }));
}

// --- Branches that reuse ids -------------------------------------------------------------------

/** The kind of entity a command creates, or `undefined` for a command that creates none. */
function createdKind(command: Command): EntityKind | undefined {
  switch (command.type) {
    case 'addStage':
      return 'stage';
    case 'addLane':
      return 'lane';
    case 'addElement':
      return 'element';
    case 'linkElements':
      return 'link';
    case 'addOutcome':
      return 'outcome';
    case 'addDetailPage':
      return 'detailPage';
    case 'addHardLimit':
      return 'hardLimit';
    case 'setPurpose':
      return 'purpose';
    case 'addTouchpoint':
      return 'touchpoint';
    case 'addCastMember':
      return 'castMember';
    default:
      return undefined;
  }
}

/** The command with `id` as the id of the entity it creates. */
function withNewId(command: Command, id: Id): Command {
  switch (command.type) {
    case 'addStage':
      return { ...command, stage: { ...command.stage, id } };
    case 'addLane':
      return { ...command, lane: { ...command.lane, id } };
    case 'addElement':
      return { ...command, element: { ...command.element, id } };
    case 'linkElements':
      return { ...command, link: { ...command.link, id } };
    case 'addOutcome':
      return { ...command, outcome: { ...command.outcome, id } };
    case 'addDetailPage':
      return { ...command, page: { ...command.page, id } };
    case 'addHardLimit':
      return { ...command, hardLimit: { ...command.hardLimit, id } };
    case 'setPurpose':
      return { ...command, purpose: { ...command.purpose, id } };
    case 'addTouchpoint':
      return { ...command, touchpoint: { ...command.touchpoint, id } };
    case 'addCastMember':
      return { ...command, member: { ...command.member, id } };
    default:
      return command;
  }
}

/** The removing commands: a reuse branch starts with a few of them, to free ids to reuse. */
const REMOVING_TYPES = [
  'removeStage',
  'removeLane',
  'removeElement',
  'unlinkElements',
  'removeOutcome',
  'removeDetailPage',
  'removeHardLimit',
  'clearPurpose',
  'removeSource',
  'removeTouchpoint',
  'removeCastMember',
] as const;

/** The commands that create an entity: the ones that can take a freed id. */
const CREATING_TYPES = [
  'addStage',
  'addLane',
  'addElement',
  'linkElements',
  'addOutcome',
  'addDetailPage',
  'addHardLimit',
  'setPurpose',
  'addSource',
  'addTouchpoint',
  'addCastMember',
] as const;

/**
 * D38: the command with a source id the base had and `current` no longer has, by `pick`: three
 * times in four for `addSource`, and one time in three for the first source a new element
 * carries. Source ids are unique among sources only, so they are reused apart from the others.
 */
function withFreedSourceId(
  command: Command,
  base: JourneySnapshot,
  current: JourneySnapshot,
  pick: number,
): Command {
  const freed = sourcesIn(base)
    .map(({ source }) => source.id)
    .filter((id) => findSource(current, id) === undefined);
  const reused = freed[Math.floor(pick / 4) % Math.max(freed.length, 1)];
  if (reused === undefined) {
    return command;
  }
  if (command.type === 'addSource' && pick % 4 < 3) {
    return { ...command, source: { ...command.source, id: reused } };
  }
  const [first, ...rest] = command.type === 'addElement' ? (command.element.sources ?? []) : [];
  if (command.type === 'addElement' && first !== undefined && pick % 3 === 0) {
    return {
      ...command,
      element: { ...command.element, sources: [{ ...first, id: reused }, ...rest] },
    };
  }
  return command;
}

/**
 * Applies the intents from `start` like `runIntents`, but a command that creates something may
 * take an id the base had and the branch has since removed. By `pick`: half the time an id of
 * the same kind (a link, outcome, page or hard limit re-created with other fields, an element
 * somewhere else, a lane with another name), a quarter of the time an id of any kind, and
 * otherwise the intent's own new id.
 */
function buildReusingIds(
  base: JourneySnapshot,
  start: JourneySnapshot,
  intents: readonly Intent[],
  picks: readonly number[],
): JourneySnapshot {
  const baseIds = snapshotIds(base);
  let current = start;
  intents.forEach((intent, index) => {
    let command = intentToCommand(current, intent);
    const kind = createdKind(command);
    const pick = picks[index] ?? 0;
    const freed = baseIds.filter((id) => findById(current, id) === undefined);
    const sameKind = freed.filter((id) => findById(base, id)?.kind === kind);
    const choices = pick % 4 < 2 ? sameKind : pick % 4 === 2 ? freed : [];
    const reused = choices[Math.floor(pick / 4) % Math.max(choices.length, 1)];
    if (kind !== undefined && reused !== undefined) {
      command = withNewId(command, reused);
    }
    command = withFreedSourceId(command, base, current, pick);
    const result = apply(current, deepFreeze(command), fixedActor);
    if (result.ok) {
      current = deepFreeze(result.snapshot);
    }
  });
  return current;
}

/** How often the reuse property re-created each kind of entity under an old id. */
const reuseSeen = {
  runs: 0,
  laneChanged: 0,
  linkChanged: 0,
  outcomeRecreated: 0,
  pageMovedToOtherElement: 0,
  hardLimitChanged: 0,
  idChangedKind: 0,
  sourceRecreated: 0,
  sourceOnNewElement: 0,
  // M8
  registryIdChangedKind: 0,
  touchpointNameReused: 0,
};

function countReuse(diff: SnapshotDiff, base: JourneySnapshot, branch: JourneySnapshot): void {
  reuseSeen.runs += 1;
  const changedField = (fields: { field: string }[], field: string): boolean =>
    fields.some((change) => change.field === field);
  if (diff.lanes.changed.length > 0) {
    reuseSeen.laneChanged += 1;
  }
  if (diff.links.changed.length > 0) {
    reuseSeen.linkChanged += 1;
  }
  if (diff.outcomes.changed.some(({ fields }) => fields.some((f) => f.field !== 'metricIds'))) {
    reuseSeen.outcomeRecreated += 1;
  }
  if (diff.detailPages.changed.some(({ fields }) => changedField(fields, 'elementId'))) {
    reuseSeen.pageMovedToOtherElement += 1;
  }
  if (diff.hardLimits.changed.length > 0) {
    reuseSeen.hardLimitChanged += 1;
  }
  if (
    snapshotIds(base).some((id) => {
      const after = findById(branch, id);
      return after !== undefined && after.kind !== findById(base, id)?.kind;
    })
  ) {
    reuseSeen.idChangedKind += 1;
  }
  // D38: a source the base had, back on another element or with other fields.
  const reusedSources = sourcesIn(base).flatMap(({ element, source }) => {
    const after = findSource(branch, source.id);
    return after === undefined ? [] : [{ before: { element, source }, after }];
  });
  if (
    reusedSources.some(
      ({ before, after }) =>
        before.element.id !== after.element.id ||
        JSON.stringify(before.source) !== JSON.stringify(after.source),
    )
  ) {
    reuseSeen.sourceRecreated += 1;
  }
  if (reusedSources.some(({ after }) => base.elements[after.element.id] === undefined)) {
    reuseSeen.sourceOnNewElement += 1;
  }
  // M8: a touchpoint's or cast member's id now something else, or the other way round.
  const registry = new Set(['touchpoint', 'castMember']);
  if (
    snapshotIds(base).some((id) => {
      const [was, now] = [findById(base, id)?.kind, findById(branch, id)?.kind];
      return now !== undefined && now !== was && (registry.has(was ?? '') || registry.has(now));
    })
  ) {
    reuseSeen.registryIdChangedKind += 1;
  }
  // M8: a touchpoint that went, whose name (ignoring case) a new touchpoint took.
  const gone = Object.values(base.touchpoints ?? {}).filter(
    ({ id }) => branch.touchpoints?.[id] === undefined,
  );
  const newNames = new Set(
    Object.values(branch.touchpoints ?? {})
      .filter(({ id }) => base.touchpoints?.[id] === undefined)
      .map(({ name }) => foldName(name)),
  );
  if (gone.some(({ name }) => newNames.has(foldName(name)))) {
    reuseSeen.touchpointNameReused += 1;
  }
}

/** Diffs `from` against `to`, replays the commands on `from`, and expects exactly `to`. */
function expectRoundTrip(from: JourneySnapshot, to: JourneySnapshot): Command[] {
  const commands = diffToCommands(from, to);
  const replayed = applyAll(from, commands, fixedActor);
  if (!replayed.ok) {
    expect.fail(
      `Command ${replayed.index} of ${commands.length} failed: ${replayed.error.code}. ` +
        `${replayed.error.message}\n${JSON.stringify(commands[replayed.index])}`,
    );
  }
  expect(replayed.snapshot).toStrictEqual(to);
  return commands;
}

/** The longest lists the size property saw, by the type of the branch's one command. */
const largest = { forward: new Map<string, number>(), backward: new Map<string, number>() };

function noteSize(sizes: Map<string, number>, type: string, size: number): void {
  sizes.set(type, Math.max(sizes.get(type) ?? 0, size));
}

/** The largest size, and every command type that reached it. */
function describeLargest(sizes: ReadonlyMap<string, number>): string {
  const top = Math.max(0, ...sizes.values());
  const types = [...sizes].filter(([, size]) => size === top).map(([type]) => type);
  return `${top}, from ${types.sort().join(', ')}`;
}

/** The model package compiles without Node or DOM types, so reach the console through globalThis. */
function report(text: string): void {
  (globalThis as unknown as { console: { info: (line: string) => void } }).console.info(text);
}

describe('diffToCommands, as a property', () => {
  for (const [name, start] of FIXTURES) {
    it(
      `rebuilds a random branch from its base and the base from the branch, from ${name}`,
      { timeout: TIMEOUT_MS },
      () => {
        fc.assert(
          fc.property(
            arbIntents({ maxLength: BASE_INTENTS }),
            arbIntents({ maxLength: BRANCH_INTENTS }),
            (baseIntents, branchIntents) => {
              const base = build(start, baseIntents);
              const branch = build(base, reseed(branchIntents, BRANCH_SEED_OFFSET));

              const forward = expectRoundTrip(base, branch);
              expectRoundTrip(branch, base);

              // Equal snapshots give no commands, and the same input gives the same list.
              expect(diffToCommands(base, base)).toStrictEqual([]);
              expect(diffToCommands(branch, branch)).toStrictEqual([]);
              expect(diffToCommands(base, branch)).toStrictEqual(forward);
            },
          ),
          { numRuns: RUNS },
        );
      },
    );
  }

  it(
    'rebuilds branches that reuse ids the base had, or names the lane it cannot rebuild',
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(
          fc.constantFrom(...FIXTURES.map(([, snapshot]) => snapshot)),
          arbIntents({ maxLength: BASE_INTENTS }),
          arbIntents({ maxLength: REMOVING_INTENTS, types: REMOVING_TYPES }),
          arbIntents({ maxLength: CREATING_INTENTS, types: CREATING_TYPES }),
          arbIntents({ maxLength: BRANCH_INTENTS }),
          fc.array(fc.nat({ max: 999 }), {
            minLength: CREATING_INTENTS + BRANCH_INTENTS,
            maxLength: CREATING_INTENTS + BRANCH_INTENTS,
          }),
          (start, baseIntents, removingIntents, creatingIntents, branchIntents, picks) => {
            // The branch removes a few things, adds a few under ids it freed, then goes on
            // with any commands, still reusing freed ids now and then.
            const base = build(start, baseIntents);
            const branch = buildReusingIds(
              base,
              build(base, reseed(removingIntents, BRANCH_SEED_OFFSET)),
              reseed([...creatingIntents, ...branchIntents], BRANCH_SEED_OFFSET + REMOVING_INTENTS),
              picks,
            );
            const diff = diffSnapshots(base, branch);
            countReuse(diff, base, branch);
            if (diff.lanes.changed.length > 0) {
              // A lane re-created under its old id with another name or kind: no command
              // renames a lane or changes its kind, so there is no list either way.
              const message = /No command (renames a lane|changes a lane's kind)/;
              expect(() => diffToCommands(base, branch)).toThrow(message);
              expect(() => diffToCommands(branch, base)).toThrow(message);
              return;
            }
            expectRoundTrip(base, branch);
            expectRoundTrip(branch, base);
          },
        ),
        { numRuns: REUSE_RUNS },
      );
      report(`Id reuse, branches that re-created under an old id: ${JSON.stringify(reuseSeen)}`);
      // The generator must keep reaching every re-creation path.
      for (const [what, count] of Object.entries(reuseSeen)) {
        expect(count, `no branch had ${what}`).toBeGreaterThan(0);
      }
    },
  );

  it(
    `keeps a branch made by one command to at most ${MAX_SINGLE_COMMAND_SIZE} commands`,
    { timeout: TIMEOUT_MS },
    () => {
      fc.assert(
        fc.property(
          fc.constantFrom(...FIXTURES.map(([, snapshot]) => snapshot)),
          arbIntents({ maxLength: BASE_INTENTS }),
          arbIntent,
          (start, baseIntents, intent) => {
            const base = build(start, baseIntents);
            const [step] = runIntents(base, [{ ...intent, seed: BRANCH_SEED_OFFSET }], fixedActor);
            if (step === undefined) {
              return;
            }
            const forward = expectRoundTrip(base, step.after);
            const backward = expectRoundTrip(step.after, base);
            if (!step.result.ok) {
              // A rejected command leaves the branch equal to its base.
              expect(forward).toStrictEqual([]);
              expect(backward).toStrictEqual([]);
              return;
            }
            noteSize(largest.forward, step.command.type, forward.length);
            noteSize(largest.backward, step.command.type, backward.length);

            expect(forward.length).toBeLessThanOrEqual(MAX_SINGLE_COMMAND_SIZE);
            // Tighter in fact: one command's change comes back as at most one command.
            expect(forward.length).toBeLessThanOrEqual(1);
            // Going back takes no more commands than the command's own exact inverse.
            expect(backward.length).toBeLessThanOrEqual(step.result.inverse.length);
          },
        ),
        { numRuns: SIZE_RUNS },
      );
      report(
        [
          `Single-command branches: ${largest.forward.size} command types seen.`,
          `  Largest list from base to branch: ${describeLargest(largest.forward)}.`,
          `  Largest list from branch to base: ${describeLargest(largest.backward)}.`,
        ].join('\n'),
      );
    },
  );
});

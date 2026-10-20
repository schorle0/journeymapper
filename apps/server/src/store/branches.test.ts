import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  applyAll,
  BLUEPRINT_COMMAND_TYPES,
  LOCAL_USER,
  MAX_ACCOUNT_LENGTH,
  resolveDraft,
} from '@journeymapper/model';
import type {
  Actor,
  Branch,
  Command,
  Id,
  JourneySnapshot,
  LogEntry,
  WorkspaceState,
} from '@journeymapper/model';
import {
  fixedActor,
  fixedFreshness,
  fixtureId,
  IDS,
  smallJourneyCommands,
} from '@journeymapper/model/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BlueprintStore } from './index.js';
import type {
  AccountInput,
  BranchAtRev,
  DiscardedBranch,
  RecordBranchInput,
  StoreResult,
} from './index.js';

// Unit tests for the store's branches (BRANCH-CONTRACT 3.2): saving an account, recording
// Claude's draft commands against the official version, appending and undoing by hand, saving
// and sharing, discarding, inserting for the seed, listing and the rev, every rejection in the
// contract's table, reopening and another connection (B17), and the rule that no branch method
// touches the log or the state.

const PERSON = fixedActor;
const OTHER: Actor = { kind: 'person', userId: fixtureId(900) };
const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };
/** Builds structure in tests, so the people's undo stacks start empty. */
const SETUP: Actor = { kind: 'assistant', client: 'test-setup' };

const SERVICE = IDS.service;
const JOURNEY = IDS.journey;
/** A journey with no official version. */
const J2 = fixtureId(3);
const { arrive, assess, goHome } = IDS.stages;
const { patient, ward } = IDS.lanes;

const V1 = fixtureId(200);
const V2 = fixtureId(201);
/** An element in version 1 that the draft removed after the release. */
const CALL = fixtureId(70);
/** A stage the draft added after the release, so version 1 doesn't have it. */
const LATE = fixtureId(13);
const EXTRA = fixtureId(80);
const LINK = fixtureId(81);

const B1 = fixtureId(301);
const B2 = fixtureId(302);
const B3 = fixtureId(303);
const B4 = fixtureId(304);
const B5 = fixtureId(305);

const NO_VERSION_MESSAGE = '"Medication" has no official version yet. Release version 1 first.';
const ONLY_THE_AUTHOR = 'Only the author can change a branch.';
const SHARED_BRANCH = "A shared branch can't change.";

/** A distinct, valid time for each step of a test. */
function time(n: number): string {
  return new Date(Date.UTC(2026, 9, 20, 12, 0, 0) + n * 1000).toISOString();
}

function must<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

function addElement(id: Id, title: string, stageId: Id, laneId: Id, slot = 0): Command {
  return {
    type: 'addElement',
    element: { id, stageId, laneId, slot, type: 'action', title, freshness: fixedFreshness },
  };
}

/** Fresh ids from a counter, and every id handed out, in order. */
function idSource(start: number): { newId: () => Id; drawn: Id[] } {
  const drawn: Id[] = [];
  let next = start;
  return {
    newId: () => {
      const id = fixtureId(next);
      next += 1;
      drawn.push(id);
      return id;
    },
    drawn,
  };
}

/** The stages and lanes of the small journey, without its elements and links. */
const structureCommands: Command[] = smallJourneyCommands.filter(
  (cmd) => cmd.type === 'addStage' || cmd.type === 'addLane',
);

/**
 * A store with the service, the journey "Discharge" released as version 1 with the element
 * CALL in it, and "Medication" with no version. After the release the draft moved on: CALL is
 * gone and the stage LATE is new, so the draft and the official version differ.
 */
function released(path = ':memory:'): BlueprintStore {
  const store = BlueprintStore.open(path);
  must(
    store.execute(
      null,
      [
        {
          type: 'createService',
          service: { id: SERVICE, name: 'Frailty pathway', audience: 'Older people' },
        },
        { type: 'createJourney', journey: { id: JOURNEY, serviceId: SERVICE, name: 'Discharge' } },
        { type: 'createJourney', journey: { id: J2, serviceId: SERVICE, name: 'Medication' } },
      ],
      SETUP,
      time(0),
    ),
  );
  must(store.execute(JOURNEY, structureCommands, SETUP, time(1)));
  must(store.execute(JOURNEY, [addElement(CALL, 'Call the family', arrive, ward)], SETUP, time(2)));
  must(
    store.execute(
      null,
      [
        {
          type: 'releaseVersion',
          version: {
            id: V1,
            journeyId: JOURNEY,
            number: 1,
            note: 'Version 1',
            releasedAt: time(3),
          },
        },
      ],
      SETUP,
      time(3),
    ),
  );
  must(
    store.execute(
      JOURNEY,
      [
        { type: 'removeElement', elementId: CALL },
        {
          type: 'addStage',
          stage: { id: LATE, name: 'Follow up', intendedOutcome: '', order: 3 },
        },
      ],
      SETUP,
      time(4),
    ),
  );
  return store;
}

function versionSnapshot(store: BlueprintStore, id: Id = V1): JourneySnapshot {
  const version = store.getVersion(id);
  if (version === undefined) {
    throw new Error(`Expected the store to hold the version ${id}.`);
  }
  return version.snapshot;
}

/** A branch's state: its version's snapshot with its commands applied. */
function branchState(store: BlueprintStore, branch: Branch): JourneySnapshot {
  const applied = applyAll(versionSnapshot(store, branch.baseVersionId), branch.commands, PERSON);
  if (!applied.ok) {
    throw new Error(`The branch's commands should apply: ${applied.error.message}`);
  }
  return applied.snapshot;
}

const ACCOUNT_TEXT = 'We ring the family before anything else, and only then book the ride.';

function accountInput(overrides: Partial<AccountInput> = {}): AccountInput {
  return {
    journeyId: JOURNEY,
    authorRole: 'Ward nurse',
    text: ACCOUNT_TEXT,
    stageId: arrive,
    ...overrides,
  };
}

/** Saves an account as PERSON (or `actor`) and returns the pending branch. */
function saved(store: BlueprintStore, id: Id, at = time(10), actor: Actor = PERSON): Branch {
  return must(store.saveAccount(accountInput(), actor, at, id));
}

/** Draft commands against version 1: a new element, linked to CALL, which only the version has. */
const draftCommands: unknown[] = [
  {
    type: 'addElement',
    element: { id: '$phone', stageId: arrive, laneId: ward, type: 'action', title: 'Phone home' },
  },
  { type: 'linkElements', link: { from: '$phone', to: CALL, kind: 'flow' } },
];

/** A draft branch: B1 saved by PERSON, then recorded by Claude with `draftCommands`. */
function recorded(store: BlueprintStore, id: Id = B1): Branch {
  saved(store, id);
  return must(
    store.recordBranch(
      { branchId: id, commands: draftCommands },
      CLAUDE,
      time(11),
      idSource(1000).newId,
    ),
  ).branch;
}

/** Everything a branch call that's refused must leave as it was. */
function everything(store: BlueprintStore): {
  log: LogEntry[];
  state: WorkspaceState;
  branches: BranchAtRev[];
  discards: DiscardedBranch[];
  rev: number;
} {
  return {
    log: store.readLog(),
    state: store.state(),
    branches: store.branchesSince(0),
    discards: store.discardedBranchesSince(0),
    rev: store.branchesRev(),
  };
}

/** Calls `call`, checks it was refused and changed nothing, and returns the failure. */
function refused(
  store: BlueprintStore,
  call: () => StoreResult<unknown>,
): Extract<StoreResult<unknown>, { ok: false }> {
  const before = everything(store);
  const result = call();
  expect(everything(store)).toStrictEqual(before);
  if (result.ok) {
    throw new Error('Expected the call to be refused.');
  }
  return result;
}

describe('BlueprintStore: saving an account', () => {
  it('saves a pending branch on the official version, by the actor, writing nothing else', () => {
    const store = released();
    try {
      const log = store.readLog();
      const state = store.state();
      expect(store.branchesRev()).toBe(0);

      const branch = must(store.saveAccount(accountInput(), PERSON, time(10), B1));
      const expected: Branch = {
        id: B1,
        journeyId: JOURNEY,
        baseVersionId: V1,
        author: PERSON,
        authorRole: 'Ward nurse',
        showName: false,
        account: { text: ACCOUNT_TEXT, stageId: arrive },
        commands: [],
        status: 'pending',
        createdAt: time(10),
      };
      expect(branch).toStrictEqual(expected);
      expect(store.getBranch(B1)).toStrictEqual(expected);
      expect(store.branchesRev()).toBe(1);
      expect(store.branchesSince(0)).toStrictEqual([{ rev: 1, branch: expected }]);
      expect(store.listBranches()).toStrictEqual([expected]);

      expect(store.readLog()).toStrictEqual(log);
      expect(store.state()).toBe(state);
    } finally {
      store.close();
    }
  });

  it('leaves the stage out when the account names none, and keeps the text as written', () => {
    const store = released();
    try {
      const text = `  ${'x'.repeat(MAX_ACCOUNT_LENGTH - 2)}`;
      const branch = must(
        store.saveAccount(accountInput({ stageId: undefined, text }), OTHER, time(10), B1),
      );
      expect(Object.hasOwn(branch.account, 'stageId')).toBe(false);
      expect(branch.account.text).toBe(text);
      expect(branch.author).toStrictEqual(OTHER);
      expect(store.getBranch(B1)).toStrictEqual(branch);
    } finally {
      store.close();
    }
  });

  it.each([
    [
      'a journey that does not exist',
      accountInput({ journeyId: fixtureId(99) }),
      'NOT_FOUND',
      `There is no journey with the id ${fixtureId(99)}. Check the id and try again.`,
    ],
    [
      'a journey with no official version',
      accountInput({ journeyId: J2, stageId: undefined }),
      'NO_VERSION',
      NO_VERSION_MESSAGE,
    ],
    [
      'a stage only the draft has',
      accountInput({ stageId: LATE }),
      'NOT_FOUND',
      `There is no stage with the id ${LATE} in version 1 of "Discharge". Choose a stage of the official version.`,
    ],
    [
      'a blank role',
      accountInput({ authorRole: '   ' }),
      'INVALID_COMMAND',
      'The role is blank. Say whose account this is by their role, for example "Community nurse".',
    ],
    [
      'a blank account',
      accountInput({ text: ' \n ' }),
      'INVALID_COMMAND',
      'The account is blank. Write how the work really goes, then send it again.',
    ],
    [
      'an account that is too long',
      accountInput({ text: 'x'.repeat(MAX_ACCOUNT_LENGTH + 1) }),
      'INVALID_COMMAND',
      'The account has 20,001 characters, and the most is 20,000. Shorten it, then send it again.',
    ],
  ] as const)('refuses %s and writes nothing', (_, input, code, message) => {
    const store = released();
    try {
      expect(
        refused(store, () => store.saveAccount({ ...input }, PERSON, time(10), B1)),
      ).toStrictEqual({ ok: false, error: { code, message } });
      expect(store.getBranch(B1)).toBeUndefined();
    } finally {
      store.close();
    }
  });

  it('refuses an id that is not a ULID, an invalid actor or time, and a used id', () => {
    const store = released();
    try {
      const robot = { kind: 'robot' } as unknown as Actor;
      const notAnId = refused(store, () =>
        store.saveAccount(accountInput(), PERSON, time(10), 'B1'),
      );
      expect(notAnId.error.code).toBe('INVALID_COMMAND');
      expect(notAnId.error.message).toMatch(/^The branch isn't valid\. id: /);
      expect(
        refused(store, () => store.saveAccount(accountInput(), robot, time(10), B1)).error.code,
      ).toBe('INVALID_COMMAND');
      expect(
        refused(store, () => store.saveAccount(accountInput(), PERSON, 'today', B1)).error.code,
      ).toBe('INVALID_COMMAND');

      const first = saved(store, B1);
      expect(
        refused(store, () => store.saveAccount(accountInput(), PERSON, time(11), B1)),
      ).toStrictEqual({
        ok: false,
        error: {
          code: 'DUPLICATE_ID',
          message: `The id ${B1} is already used by another branch. Give the branch a new id.`,
        },
      });
      expect(store.getBranch(B1)).toStrictEqual(first);
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: recording a branch', () => {
  it('records a pending branch as a draft, resolved against the official version', () => {
    const store = released();
    try {
      const pending = saved(store, B1);
      const log = store.readLog();
      const state = store.state();

      const ids = idSource(1000);
      const { branch, ids: placeholders } = must(
        store.recordBranch({ branchId: B1, commands: draftCommands }, CLAUDE, time(11), ids.newId),
      );
      // The model, as the oracle: the same draft against version 1 with the same ids.
      const oracle = resolveDraft(versionSnapshot(store), draftCommands, {
        newId: idSource(1000).newId,
        now: time(11),
        actor: CLAUDE,
        subject: 'branch',
      });
      if (!oracle.ok) {
        throw new Error('The draft commands should resolve against version 1.');
      }
      expect(branch).toStrictEqual({ ...pending, commands: oracle.commands, status: 'draft' });
      expect(placeholders).toStrictEqual({ $phone: fixtureId(1000) });
      expect(ids.drawn).toStrictEqual([fixtureId(1000), fixtureId(1001)]);
      // The author stays the person; Claude only structured it, so freshness says Claude.
      expect(branch.author).toStrictEqual(PERSON);
      expect(branch.commands[0]).toMatchObject({
        element: { id: fixtureId(1000), freshness: { verifiedAt: time(11), verifiedBy: CLAUDE } },
      });
      expect(branchState(store, branch).links[fixtureId(1001)]).toStrictEqual({
        id: fixtureId(1001),
        from: fixtureId(1000),
        to: CALL,
        kind: 'flow',
      });
      expect(store.getBranch(B1)).toStrictEqual(branch);
      expect(store.branchesSince(1)).toStrictEqual([{ rev: 2, branch }]);

      expect(store.readLog()).toStrictEqual(log);
      expect(store.state()).toBe(state);
    } finally {
      store.close();
    }
  });

  it('re-records a draft, replacing its commands, and keeps its account and creation time', () => {
    const store = released();
    try {
      const first = recorded(store);
      const again = must(
        store.recordBranch(
          {
            branchId: B1,
            commands: [{ type: 'renameStage', stageId: goHome, name: 'Go home safely' }],
          },
          CLAUDE,
          time(12),
          idSource(2000).newId,
        ),
      );
      expect(again.ids).toStrictEqual({});
      expect(again.branch).toStrictEqual({
        ...first,
        commands: [{ type: 'renameStage', stageId: goHome, name: 'Go home safely' }],
      });
      expect(store.branchesRev()).toBe(3);
    } finally {
      store.close();
    }
  });

  it('records a new branch for a journey, by the local user, with a fresh id', () => {
    const store = released();
    try {
      const log = store.readLog();
      const state = store.state();
      const ids = idSource(3000);
      const input: RecordBranchInput = {
        journeyId: JOURNEY,
        authorRole: 'Home care worker',
        account: { text: 'I phone the family on the way.', stageId: goHome },
        commands: draftCommands,
      };
      const { branch, ids: placeholders } = must(
        store.recordBranch(input, CLAUDE, time(11), ids.newId),
      );
      // The two commands' ids first, then the branch's, once the commands resolved.
      expect(ids.drawn).toStrictEqual([fixtureId(3000), fixtureId(3001), fixtureId(3002)]);
      expect(placeholders).toStrictEqual({ $phone: fixtureId(3000) });
      expect(branch).toStrictEqual({
        id: fixtureId(3002),
        journeyId: JOURNEY,
        baseVersionId: V1,
        author: LOCAL_USER,
        authorRole: 'Home care worker',
        showName: false,
        account: { text: 'I phone the family on the way.', stageId: goHome },
        commands: branch.commands,
        status: 'draft',
        createdAt: time(11),
      });
      expect(branch.commands).toHaveLength(2);
      expect(store.getBranch(branch.id)).toStrictEqual(branch);
      expect(store.readLog()).toStrictEqual(log);
      expect(store.state()).toBe(state);

      // The local user is its author, so the person can go on with it.
      must(store.setBranchStatus(branch.id, 'shared', PERSON));
    } finally {
      store.close();
    }
  });

  it('refuses draft commands that do not resolve, with every issue, and writes nothing', () => {
    const store = released();
    try {
      saved(store, B1);
      const bad: unknown[] = [
        {
          type: 'addElement',
          element: { stageId: '$nowhere', laneId: ward, type: 'action', title: 'Phone home' },
        },
        { type: 'linkElements', link: { from: '$ghost', to: CALL, kind: 'flow' } },
      ];
      const oracle = resolveDraft(versionSnapshot(store), bad, {
        newId: idSource(1000).newId,
        now: time(11),
        actor: CLAUDE,
        subject: 'branch',
      });
      if (oracle.ok) {
        throw new Error('The bad draft should not resolve.');
      }
      expect(oracle.issues.map((issue) => issue.code)).toStrictEqual([
        'UNKNOWN_PLACEHOLDER',
        'UNKNOWN_PLACEHOLDER',
      ]);

      const result = refused(store, () =>
        store.recordBranch({ branchId: B1, commands: bad }, CLAUDE, time(11), idSource(1000).newId),
      );
      expect(result).toStrictEqual({
        ok: false,
        error: {
          code: 'INVALID_BRANCH',
          message:
            'The branch has 2 problems, so nothing was recorded. Fix them and send it again.',
        },
        issues: oracle.issues,
      });
      expect(store.getBranch(B1)?.status).toBe('pending');

      const one = refused(store, () =>
        store.recordBranch(
          { ...accountInput(), account: { text: ACCOUNT_TEXT }, commands: bad.slice(1) },
          CLAUDE,
          time(11),
          idSource(1000).newId,
        ),
      );
      expect(one.error).toStrictEqual({
        code: 'INVALID_BRANCH',
        message: 'The branch has 1 problem, so nothing was recorded. Fix it and send it again.',
      });
      expect(one.issues).toHaveLength(1);
      expect(one.issues?.[0]?.message).toContain('"$ghost"');
    } finally {
      store.close();
    }
  });

  describe.each([
    ['a pending branch', { branchId: B1 }],
    [
      'a new branch',
      { journeyId: JOURNEY, authorRole: 'Ward nurse', account: { text: ACCOUNT_TEXT } },
    ],
  ] as const)('names a branch, not a suggestion, in what it refuses on %s', (_, target) => {
    const TYPES = BLUEPRINT_COMMAND_TYPES.join(', ');

    it.each([
      [
        'no commands',
        [],
        'EMPTY',
        'The branch has no commands. Send a list of 1 to 500 draft commands.',
      ],
      [
        'too many commands',
        Array.from({ length: 501 }, () => null),
        'TOO_MANY',
        'The branch has 501 commands, and one branch can hold at most 500. Split the work into several branches.',
      ],
      [
        'a record command',
        [{ type: 'addEvidence', evidence: {} }],
        'NOT_ALLOWED',
        `Command 1 (addEvidence): evidence can't go in a branch. A branch holds blueprint commands only: ${TYPES}.`,
      ],
      [
        'a workspace command, without the hint for a suggestion',
        [{ type: 'createJourney' }],
        'NOT_ALLOWED',
        `Command 1 (createJourney): a new journey can't go in a branch. A branch holds blueprint commands only: ${TYPES}.`,
      ],
      [
        'a placeholder where a metric goes',
        [{ type: 'attachMetric', outcomeId: fixtureId(504), metricId: '$m' }],
        'UNKNOWN_PLACEHOLDER',
        'Command 1 (attachMetric), metricId: "$m" is a placeholder, but metricId needs the id of an existing metric, and no command in a branch creates metrics. ' +
          "Use an existing metric's id from get_blueprint_context.",
      ],
    ] as const)('for %s', (_what, commands, code, message) => {
      const store = released();
      try {
        if ('branchId' in target) {
          saved(store, target.branchId);
        }
        const result = refused(store, () =>
          store.recordBranch(
            { ...target, commands: [...commands] },
            CLAUDE,
            time(11),
            idSource(1000).newId,
          ),
        );
        expect(result.error).toStrictEqual({
          code: 'INVALID_BRANCH',
          message: 'The branch has 1 problem, so nothing was recorded. Fix it and send it again.',
        });
        expect(result.issues).toHaveLength(1);
        expect(result.issues?.[0]?.code).toBe(code);
        expect(result.issues?.[0]?.message).toBe(message);
      } finally {
        store.close();
      }
    });
  });

  it('resolves against the version, not the draft: a stage only the draft has is an issue', () => {
    const store = released();
    try {
      saved(store, B1);
      const result = refused(store, () =>
        store.recordBranch(
          { branchId: B1, commands: [addElement(EXTRA, 'Check in', LATE, ward)] },
          CLAUDE,
          time(11),
          idSource(1000).newId,
        ),
      );
      expect(result.error.code).toBe('INVALID_BRANCH');
      expect(result.issues?.map(({ index, code }) => ({ index, code }))).toStrictEqual([
        { index: 0, code: 'NOT_FOUND' },
      ]);
    } finally {
      store.close();
    }
  });

  it.each(['private', 'shared'] as const)('refuses a %s branch with WRONG_STATUS', (status) => {
    const store = released();
    try {
      recorded(store);
      must(store.setBranchStatus(B1, status, PERSON));
      expect(
        refused(store, () =>
          store.recordBranch(
            { branchId: B1, commands: draftCommands },
            CLAUDE,
            time(12),
            idSource(1000).newId,
          ),
        ),
      ).toStrictEqual({
        ok: false,
        error: {
          code: 'WRONG_STATUS',
          message: `Only a pending or draft branch can be recorded, and this one is ${status}.`,
        },
      });
    } finally {
      store.close();
    }
  });

  it('refuses a branch or journey that does not exist, a journey with no version, and a blank role', () => {
    const store = released();
    try {
      const record = (input: RecordBranchInput): StoreResult<unknown> =>
        store.recordBranch(input, CLAUDE, time(11), idSource(1000).newId);
      expect(refused(store, () => record({ branchId: B5, commands: draftCommands }))).toStrictEqual(
        {
          ok: false,
          error: {
            code: 'NOT_FOUND',
            message: `There is no branch with the id ${B5}. Check the id and try again.`,
          },
        },
      );
      const newBranch = {
        authorRole: 'GP',
        account: { text: ACCOUNT_TEXT },
        commands: draftCommands,
      };
      expect(
        refused(store, () => record({ ...newBranch, journeyId: fixtureId(99) })).error.code,
      ).toBe('NOT_FOUND');
      expect(refused(store, () => record({ ...newBranch, journeyId: J2 })).error).toStrictEqual({
        code: 'NO_VERSION',
        message: NO_VERSION_MESSAGE,
      });
      expect(
        refused(store, () =>
          record({
            ...newBranch,
            journeyId: JOURNEY,
            account: { text: ACCOUNT_TEXT, stageId: LATE },
          }),
        ).error.code,
      ).toBe('NOT_FOUND');
      expect(
        refused(store, () => record({ ...newBranch, journeyId: JOURNEY, authorRole: '' })).error
          .code,
      ).toBe('INVALID_COMMAND');
      expect(
        refused(store, () => record({ commands: draftCommands } as unknown as RecordBranchInput))
          .error.code,
      ).toBe('INVALID_COMMAND');
      expect(
        refused(store, () =>
          store.recordBranch(
            { branchId: B1, commands: draftCommands },
            CLAUDE,
            'now',
            idSource(1).newId,
          ),
        ).error.code,
      ).toBe('INVALID_COMMAND');
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: changing a branch by hand', () => {
  it('appends to a pending branch, which becomes a draft', () => {
    const store = released();
    try {
      saved(store, B1);
      const commands = [addElement(EXTRA, 'Check the notes', assess, patient)];
      const branch = must(store.appendBranchCommands(B1, commands, PERSON));
      expect(branch.status).toBe('draft');
      expect(branch.commands).toStrictEqual(commands);
      expect(store.getBranch(B1)).toStrictEqual(branch);
      expect(store.branchesRev()).toBe(2);
    } finally {
      store.close();
    }
  });

  it("applies against the branch's current state, and a private branch stays private", () => {
    const store = released();
    try {
      const draft = recorded(store);
      must(store.setBranchStatus(B1, 'private', PERSON));
      must(
        store.appendBranchCommands(
          B1,
          [addElement(EXTRA, 'Check the notes', assess, patient)],
          PERSON,
        ),
      );
      // EXTRA exists only in the branch, and CALL only in the version: both ends are there.
      const linked = must(
        store.appendBranchCommands(
          B1,
          [{ type: 'linkElements', link: { id: LINK, from: EXTRA, to: CALL, kind: 'flow' } }],
          PERSON,
        ),
      );
      expect(linked.status).toBe('private');
      expect(linked.commands).toHaveLength(draft.commands.length + 2);
      expect(branchState(store, linked).links[LINK]).toStrictEqual({
        id: LINK,
        from: EXTRA,
        to: CALL,
        kind: 'flow',
      });
      // The draft has neither, and the log never heard of them.
      expect(store.getJourney(JOURNEY)?.draft.elements[EXTRA]).toBeUndefined();
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it('stores an optional field sent as undefined as absent', () => {
    const store = released();
    try {
      saved(store, B1);
      const command = {
        type: 'updateElement',
        elementId: CALL,
        patch: { title: 'Phone the family', description: undefined },
      } as Command;
      const branch = must(store.appendBranchCommands(B1, [command], PERSON));
      expect(branch.commands).toStrictEqual([
        { type: 'updateElement', elementId: CALL, patch: { title: 'Phone the family' } },
      ]);
      expect(store.getBranch(B1)).toStrictEqual(branch);
    } finally {
      store.close();
    }
  });

  it("refuses commands that don't apply, with the model's error and index, and writes nothing", () => {
    const store = released();
    try {
      saved(store, B1);
      const missing = fixtureId(98);
      const result = refused(store, () =>
        store.appendBranchCommands(
          B1,
          [
            addElement(EXTRA, 'Check the notes', assess, patient),
            { type: 'removeElement', elementId: missing },
          ],
          PERSON,
        ),
      );
      expect(result).toStrictEqual({
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: `There is no element with the id ${missing}. Check the id and send the command again.`,
        },
        index: 1,
      });
      // A stage only the draft has isn't in the branch.
      expect(
        refused(store, () =>
          store.appendBranchCommands(B1, [addElement(EXTRA, 'Late', LATE, ward)], PERSON),
        ),
      ).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' }, index: 0 });
      // Only blueprint commands go in a branch.
      const release = {
        type: 'releaseVersion',
        version: { id: V2, journeyId: J2, number: 1, note: 'Version 1', releasedAt: time(3) },
      } as unknown as Command;
      expect(refused(store, () => store.appendBranchCommands(B1, [release], PERSON))).toMatchObject(
        {
          ok: false,
          error: { code: 'WRONG_SCOPE' },
          index: 0,
        },
      );
      expect(refused(store, () => store.appendBranchCommands(B1, [], PERSON)).error).toStrictEqual({
        code: 'INVALID_COMMAND',
        message: 'There are no commands to add. Send at least one.',
      });
      expect(store.getBranch(B1)?.status).toBe('pending');
    } finally {
      store.close();
    }
  });

  it('undoes down to no commands, and then has nothing to undo', () => {
    const store = released();
    try {
      const draft = recorded(store);
      expect(draft.commands).toHaveLength(2);
      const once = must(store.undoBranchCommand(B1, PERSON));
      expect(once.commands).toStrictEqual(draft.commands.slice(0, 1));
      const twice = must(store.undoBranchCommand(B1, PERSON));
      expect(twice).toStrictEqual({ ...draft, commands: [] });
      expect(store.branchesRev()).toBe(4);
      expect(refused(store, () => store.undoBranchCommand(B1, PERSON))).toStrictEqual({
        ok: false,
        error: { code: 'NOT_FOUND', message: 'There is nothing to undo in this branch.' },
      });
    } finally {
      store.close();
    }
  });

  it('refuses anyone but the author, and a branch that was shared', () => {
    const store = released();
    try {
      recorded(store);
      const command = [addElement(EXTRA, 'Check the notes', assess, patient)];
      for (const actor of [OTHER, CLAUDE]) {
        const author = { ok: false, error: { code: 'WRONG_STATUS', message: ONLY_THE_AUTHOR } };
        expect(refused(store, () => store.appendBranchCommands(B1, command, actor))).toStrictEqual(
          author,
        );
        expect(refused(store, () => store.undoBranchCommand(B1, actor))).toStrictEqual(author);
        expect(refused(store, () => store.setBranchStatus(B1, 'shared', actor))).toStrictEqual(
          author,
        );
        expect(refused(store, () => store.discardBranch(B1, actor))).toStrictEqual(author);
      }

      must(store.setBranchStatus(B1, 'shared', PERSON));
      const shared = { ok: false, error: { code: 'WRONG_STATUS', message: SHARED_BRANCH } };
      expect(refused(store, () => store.appendBranchCommands(B1, command, PERSON))).toStrictEqual(
        shared,
      );
      expect(refused(store, () => store.undoBranchCommand(B1, PERSON))).toStrictEqual(shared);
      // The author check comes first.
      expect(refused(store, () => store.undoBranchCommand(B1, OTHER)).error.message).toBe(
        ONLY_THE_AUTHOR,
      );
      expect(refused(store, () => store.undoBranchCommand(fixtureId(99), PERSON)).error.code).toBe(
        'NOT_FOUND',
      );
      const robot = { kind: 'robot' } as unknown as Actor;
      expect(refused(store, () => store.undoBranchCommand(B1, robot)).error.code).toBe(
        'INVALID_COMMAND',
      );
    } finally {
      store.close();
    }
  });

  it.each(['proposed', 'merged', 'declined'] as const)(
    'treats a %s branch as shared: it no longer changes',
    (status) => {
      const store = released();
      try {
        const branch = must(
          store.insertBranch({ ...saved(store, B1), id: B2, status, createdAt: time(12) }),
        );
        expect(branch.status).toBe(status);
        const shared = { ok: false, error: { code: 'WRONG_STATUS', message: SHARED_BRANCH } };
        expect(
          refused(store, () =>
            store.appendBranchCommands(B2, [addElement(EXTRA, 'Check', assess, patient)], PERSON),
          ),
        ).toStrictEqual(shared);
        expect(refused(store, () => store.setBranchStatus(B2, 'shared', PERSON))).toStrictEqual(
          shared,
        );
        expect(refused(store, () => store.discardBranch(B2, PERSON)).error).toStrictEqual({
          code: 'WRONG_STATUS',
          message: "A shared branch can't be discarded.",
        });
      } finally {
        store.close();
      }
    },
  );
});

describe('BlueprintStore: saving and sharing a branch', () => {
  it('saves a draft privately, then shares it', () => {
    const store = released();
    try {
      const draft = recorded(store);
      const log = store.readLog();
      const state = store.state();
      const kept = must(store.setBranchStatus(B1, 'private', PERSON));
      expect(kept).toStrictEqual({ ...draft, status: 'private' });
      const shared = must(store.setBranchStatus(B1, 'shared', PERSON));
      expect(shared).toStrictEqual({ ...draft, status: 'shared' });
      expect(store.getBranch(B1)).toStrictEqual(shared);
      expect(store.branchesSince(2)).toStrictEqual([{ rev: 4, branch: shared }]);
      expect(store.readLog()).toStrictEqual(log);
      expect(store.state()).toBe(state);
    } finally {
      store.close();
    }
  });

  it('shares a draft straight away', () => {
    const store = released();
    try {
      const draft = recorded(store);
      expect(must(store.setBranchStatus(B1, 'shared', PERSON))).toStrictEqual({
        ...draft,
        status: 'shared',
      });
    } finally {
      store.close();
    }
  });

  it.each([
    [
      'saving a pending branch',
      'pending',
      'private',
      'This branch is still an account waiting for Claude to structure it, so there is nothing to save yet.',
    ],
    [
      'sharing a pending branch',
      'pending',
      'shared',
      'This branch is still an account waiting for Claude to structure it, so there is nothing to share yet.',
    ],
    [
      'saving a private branch again',
      'private',
      'private',
      'This branch is already saved privately.',
    ],
    ['saving a shared branch', 'shared', 'private', SHARED_BRANCH],
    ['sharing a shared branch again', 'shared', 'shared', 'This branch is already shared.'],
  ] as const)('refuses %s with WRONG_STATUS', (_, from, to, message) => {
    const store = released();
    try {
      if (from === 'pending') {
        saved(store, B1);
      } else {
        recorded(store);
        must(store.setBranchStatus(B1, from, PERSON));
      }
      expect(refused(store, () => store.setBranchStatus(B1, to, PERSON))).toStrictEqual({
        ok: false,
        error: { code: 'WRONG_STATUS', message },
      });
    } finally {
      store.close();
    }
  });

  it('refuses a status other than private or shared', () => {
    const store = released();
    try {
      recorded(store);
      const result = refused(store, () =>
        store.setBranchStatus(B1, 'merged' as unknown as 'shared', PERSON),
      );
      expect(result.error).toStrictEqual({
        code: 'INVALID_COMMAND',
        message: `A branch can't be set to "merged". Send "private" to save it privately, or "shared" to share it.`,
      });
      expect(
        refused(store, () => store.setBranchStatus(B1, 'toString' as 'shared', PERSON)).error.code,
      ).toBe('INVALID_COMMAND');
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: discarding a branch', () => {
  it.each(['pending', 'draft', 'private'] as const)(
    'discards a %s branch: its row goes, and the discard has its own rev',
    (status) => {
      const store = released();
      try {
        if (status === 'pending') {
          saved(store, B1);
        } else {
          recorded(store);
          if (status === 'private') {
            must(store.setBranchStatus(B1, 'private', PERSON));
          }
        }
        const log = store.readLog();
        const state = store.state();
        const rev = store.branchesRev();

        expect(must(store.discardBranch(B1, PERSON))).toBeNull();
        expect(store.getBranch(B1)).toBeUndefined();
        expect(store.listBranches()).toStrictEqual([]);
        expect(store.branchesSince(0)).toStrictEqual([]);
        expect(store.branchesRev()).toBe(rev + 1);
        expect(store.discardedBranchesSince(0)).toStrictEqual([
          { rev: rev + 1, id: B1, journeyId: JOURNEY },
        ]);
        expect(store.discardedBranchesSince(rev + 1)).toStrictEqual([]);
        expect(store.readLog()).toStrictEqual(log);
        expect(store.state()).toBe(state);

        // Gone means gone: a second discard finds nothing, and its id can't come back.
        expect(refused(store, () => store.discardBranch(B1, PERSON)).error.code).toBe('NOT_FOUND');
        expect(
          refused(store, () => store.saveAccount(accountInput(), PERSON, time(20), B1)),
        ).toStrictEqual({
          ok: false,
          error: {
            code: 'DUPLICATE_ID',
            message: `The id ${B1} was used by a branch that was discarded. Give the branch a new id.`,
          },
        });
      } finally {
        store.close();
      }
    },
  );

  it('refuses a shared branch', () => {
    const store = released();
    try {
      recorded(store);
      must(store.setBranchStatus(B1, 'shared', PERSON));
      expect(refused(store, () => store.discardBranch(B1, PERSON))).toStrictEqual({
        ok: false,
        error: { code: 'WRONG_STATUS', message: "A shared branch can't be discarded." },
      });
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: listing branches and the rev', () => {
  it('orders every write by rev, discards included, and the rev never goes back', () => {
    const store = released();
    try {
      saved(store, B1, time(10)); // rev 1
      saved(store, B2, time(11)); // rev 2
      must(
        store.recordBranch(
          { branchId: B1, commands: draftCommands },
          CLAUDE,
          time(12),
          idSource(1000).newId,
        ),
      ); // rev 3
      saved(store, B3, time(13)); // rev 4
      // B3 holds the highest rev; discarding it must not let the rev go back to 3.
      must(store.discardBranch(B3, PERSON)); // rev 5
      expect(store.branchesRev()).toBe(5);
      must(store.setBranchStatus(B1, 'private', PERSON)); // rev 6
      must(store.discardBranch(B2, PERSON)); // rev 7
      saved(store, B4, time(14)); // rev 8

      const b1 = store.getBranch(B1);
      const b4 = store.getBranch(B4);
      if (b1 === undefined || b4 === undefined) {
        throw new Error('B1 and B4 should still be there.');
      }
      expect(store.branchesRev()).toBe(8);
      expect(store.branchesSince(0)).toStrictEqual([
        { rev: 6, branch: b1 },
        { rev: 8, branch: b4 },
      ]);
      expect(store.discardedBranchesSince(0)).toStrictEqual([
        { rev: 5, id: B3, journeyId: JOURNEY },
        { rev: 7, id: B2, journeyId: JOURNEY },
      ]);
      expect(store.branchesSince(6)).toStrictEqual([{ rev: 8, branch: b4 }]);
      expect(store.discardedBranchesSince(5)).toStrictEqual([
        { rev: 7, id: B2, journeyId: JOURNEY },
      ]);
      expect(store.branchesSince(8)).toStrictEqual([]);
      expect(store.discardedBranchesSince(8)).toStrictEqual([]);

      // A refusal takes no rev.
      expect(store.undoBranchCommand(B4, PERSON).ok).toBe(false);
      expect(store.branchesRev()).toBe(8);
      expect(
        must(store.appendBranchCommands(B4, [addElement(EXTRA, 'Check', assess, patient)], PERSON))
          .status,
      ).toBe('draft');
      expect(store.branchesSince(8).map(({ rev, branch }) => [rev, branch.id])).toStrictEqual([
        [9, B4],
      ]);
    } finally {
      store.close();
    }
  });

  it('lists newest first, by creation time then id, and filters by journey and status', () => {
    const store = released();
    try {
      must(
        store.execute(
          null,
          [
            {
              type: 'releaseVersion',
              version: { id: V2, journeyId: J2, number: 1, note: 'Version 1', releasedAt: time(5) },
            },
          ],
          SETUP,
          time(5),
        ),
      );
      saved(store, B1, time(10));
      saved(store, B3, time(12));
      saved(store, B2, time(12));
      const other = must(
        store.saveAccount(
          accountInput({ journeyId: J2, stageId: undefined }),
          PERSON,
          time(11),
          B4,
        ),
      );
      must(
        store.recordBranch(
          { branchId: B1, commands: draftCommands },
          CLAUDE,
          time(13),
          idSource(1000).newId,
        ),
      );
      must(store.setBranchStatus(B1, 'shared', PERSON));

      // B3 and B2 were made at the same time: the higher id comes first.
      expect(store.listBranches().map((b) => b.id)).toStrictEqual([B3, B2, B4, B1]);
      expect(store.listBranches({}).map((b) => b.id)).toStrictEqual([B3, B2, B4, B1]);
      expect(store.listBranches({ journeyId: JOURNEY }).map((b) => b.id)).toStrictEqual([
        B3,
        B2,
        B1,
      ]);
      expect(store.listBranches({ journeyId: J2 })).toStrictEqual([other]);
      expect(store.listBranches({ status: 'pending' }).map((b) => b.id)).toStrictEqual([
        B3,
        B2,
        B4,
      ]);
      expect(store.listBranches({ status: 'shared' }).map((b) => b.id)).toStrictEqual([B1]);
      expect(store.listBranches({ status: 'pending', journeyId: J2 })).toStrictEqual([other]);
      expect(store.listBranches({ status: 'draft' })).toStrictEqual([]);
      expect(store.listBranches({ journeyId: fixtureId(99) })).toStrictEqual([]);
    } finally {
      store.close();
    }
  });

  it('sorts by the time, not the text, of the creation time', () => {
    const store = released();
    try {
      // As text, '…00Z' sorts after '…00.500Z', though it's half a second earlier.
      const times: [Id, string][] = [
        [B1, '2026-10-20T12:00:00.500Z'],
        [B2, '2026-10-20T12:00:00Z'],
        [B3, '2026-10-20T12:00:00.000Z'],
      ];
      for (const [id, at] of times) {
        saved(store, id, at);
      }
      expect(store.listBranches().map((b) => b.id)).toStrictEqual([B1, B3, B2]);
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: inserting a branch for the seed', () => {
  function sharedBranch(store: BlueprintStore, overrides: Partial<Branch> = {}): Branch {
    return {
      id: B1,
      journeyId: JOURNEY,
      baseVersionId: V1,
      author: OTHER,
      authorRole: 'GP',
      showName: false,
      account: { text: 'I see them after they get home.', stageId: goHome },
      commands: [
        addElement(EXTRA, 'Home visit', goHome, ward),
        { type: 'linkElements', link: { id: LINK, from: CALL, to: EXTRA, kind: 'flow' } },
      ],
      status: 'shared',
      createdAt: time(9),
      ...overrides,
    };
  }

  it('inserts a whole branch in any status, with the next rev, writing nothing else', () => {
    const store = released();
    try {
      const log = store.readLog();
      const state = store.state();
      const branch = sharedBranch(store);
      expect(must(store.insertBranch(branch))).toStrictEqual(branch);
      expect(store.getBranch(B1)).toStrictEqual(branch);
      expect(store.branchesSince(0)).toStrictEqual([{ rev: 1, branch }]);
      expect(branchState(store, branch).links[LINK]).toBeDefined();
      expect(store.readLog()).toStrictEqual(log);
      expect(store.state()).toBe(state);
    } finally {
      store.close();
    }
  });

  it.each([
    [
      'a branch the schema rejects',
      (store: BlueprintStore) => sharedBranch(store, { authorRole: ' ' }),
      'INVALID_BRANCH',
      /^The branch isn't valid\. authorRole: must not be blank$/,
    ],
    [
      'an unknown key',
      (store: BlueprintStore) => ({ ...sharedBranch(store), extra: 1 }) as unknown as Branch,
      'INVALID_BRANCH',
      /^The branch isn't valid\. \(branch\): /,
    ],
    [
      'a journey that does not exist',
      (store: BlueprintStore) => sharedBranch(store, { journeyId: fixtureId(99) }),
      'NOT_FOUND',
      /^There is no journey with the id /,
    ],
    [
      'a base that is not a version',
      (store: BlueprintStore) => sharedBranch(store, { baseVersionId: fixtureId(99) }),
      'NO_VERSION',
      /^The branch is based on the version .*, which isn't a version of the journey /,
    ],
    [
      "another journey's version",
      (store: BlueprintStore) => sharedBranch(store, { journeyId: J2, account: { text: 'Hello' } }),
      'NO_VERSION',
      /isn't a version of the journey/,
    ],
    [
      'a stage only the draft has',
      (store: BlueprintStore) => sharedBranch(store, { account: { text: 'Hello', stageId: LATE } }),
      'NOT_FOUND',
      /^There is no stage with the id .* in version 1 of "Discharge"\./,
    ],
    [
      "commands that don't apply to the version",
      (store: BlueprintStore) =>
        sharedBranch(store, { commands: [addElement(EXTRA, 'Late', LATE, ward)] }),
      'NOT_FOUND',
      /^There is no stage with the id /,
    ],
  ])('refuses %s and writes nothing', (_, build, code, message) => {
    const store = released();
    try {
      const result = refused(store, () => store.insertBranch(build(store)));
      expect(result.error.code).toBe(code);
      expect(result.error.message).toMatch(message);
    } finally {
      store.close();
    }
  });

  it('refuses an id a branch has, and names the failing command', () => {
    const store = released();
    try {
      must(store.insertBranch(sharedBranch(store)));
      expect(
        refused(store, () => store.insertBranch(sharedBranch(store, { status: 'pending' }))).error
          .code,
      ).toBe('DUPLICATE_ID');
      const broken = sharedBranch(store, {
        id: B2,
        commands: [
          addElement(EXTRA, 'Home visit', goHome, ward),
          { type: 'removeElement', elementId: fixtureId(98) },
        ],
      });
      expect(refused(store, () => store.insertBranch(broken))).toMatchObject({
        ok: false,
        error: { code: 'NOT_FOUND' },
        index: 1,
      });
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: branches on disk', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-branches-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps branches, discards and the rev across closing and reopening', () => {
    const path = join(dir, 'blueprint.sqlite');
    const store = released(path);
    recorded(store, B1);
    must(store.setBranchStatus(B1, 'shared', PERSON));
    saved(store, B2, time(12));
    saved(store, B3, time(13));
    must(store.appendBranchCommands(B3, [addElement(EXTRA, 'Check', assess, patient)], PERSON));
    must(store.discardBranch(B3, PERSON));
    const branches = store.listBranches();
    const since = store.branchesSince(0);
    const discards = store.discardedBranchesSince(0);
    const rev = store.branchesRev();
    const state = store.state();
    store.close();

    const reopened = BlueprintStore.open(path);
    try {
      expect(reopened.listBranches()).toStrictEqual(branches);
      expect(reopened.branchesSince(0)).toStrictEqual(since);
      expect(reopened.discardedBranchesSince(0)).toStrictEqual(discards);
      expect(reopened.branchesRev()).toBe(rev);
      expect(reopened.getBranch(B1)?.status).toBe('shared');
      expect(reopened.getBranch(B3)).toBeUndefined();
      expect(reopened.state()).toStrictEqual(state);
      expect(reopened.rebuild()).toStrictEqual(reopened.state());
      // The next write takes the next rev, after the discard.
      const next = must(
        reopened.appendBranchCommands(B2, [addElement(EXTRA, 'Check', assess, patient)], PERSON),
      );
      expect(reopened.branchesSince(rev)).toStrictEqual([{ rev: rev + 1, branch: next }]);
    } finally {
      reopened.close();
    }
  });

  it("sees another connection's branch writes at once, and works on them", () => {
    const path = join(dir, 'blueprint.sqlite');
    const first = released(path);
    const second = BlueprintStore.open(path);
    try {
      const pending = saved(second, B1);
      expect(first.getBranch(B1)).toStrictEqual(pending);
      expect(first.branchesRev()).toBe(1);
      expect(first.listBranches()).toStrictEqual([pending]);

      const draft = must(
        first.recordBranch(
          { branchId: B1, commands: draftCommands },
          CLAUDE,
          time(11),
          idSource(1000).newId,
        ),
      );
      expect(second.getBranch(B1)).toStrictEqual(draft.branch);
      must(second.discardBranch(B1, PERSON));
      expect(first.getBranch(B1)).toBeUndefined();
      expect(first.discardedBranchesSince(0)).toStrictEqual([
        { rev: 3, id: B1, journeyId: JOURNEY },
      ]);
      expect(first.branchesRev()).toBe(3);
      expect(first.state()).toStrictEqual(second.state());
    } finally {
      second.close();
      first.close();
    }
  });

  it('fails loudly on a corrupt branches row', () => {
    const path = join(dir, 'blueprint.sqlite');
    const store = released(path);
    const branch = recorded(store);
    store.close();

    const raw = new DatabaseSync(path);
    raw.exec(`UPDATE branches SET data = '{"id":"${B1}"}'`);
    raw.close();
    const reopened = BlueprintStore.open(path);
    try {
      expect(() => reopened.getBranch(B1)).toThrow(/^The branches row .* is corrupt: /);
      expect(() => reopened.listBranches()).toThrow(/branches row .* is corrupt/);
    } finally {
      reopened.close();
    }

    const raw2 = new DatabaseSync(path);
    raw2.prepare("UPDATE branches SET data = ?, status = 'shared'").run(JSON.stringify(branch));
    raw2.close();
    const again = BlueprintStore.open(path);
    try {
      expect(() => again.branchesSince(0)).toThrow(
        /branches row .* is corrupt: the column status doesn't match its data\./,
      );
    } finally {
      again.close();
    }
  });
});

describe('BlueprintStore: no branch method touches the log or the state', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-branches-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** Every row of every table but the branches', exactly as SQLite holds them. */
  function otherTables(path: string): Record<string, unknown[]> {
    const raw = new DatabaseSync(path, { readOnly: true });
    try {
      const all = (table: string): unknown[] =>
        raw
          .prepare(`SELECT * FROM ${table} ORDER BY rowid`)
          .all()
          .map((row) => ({ ...row }));
      return Object.fromEntries(
        ['meta', 'command_log', 'services', 'journeys', 'versions', 'suggestions'].map((table) => [
          table,
          all(table),
        ]),
      );
    } finally {
      raw.close();
    }
  }

  it('leaves the log, the state and the state tables exactly as they were, call after call', () => {
    const path = join(dir, 'blueprint.sqlite');
    const store = released(path);
    try {
      const log = store.readLog();
      const state = store.state();
      const tables = otherTables(path);
      const fresh = idSource(4000).newId;
      const calls: [string, () => StoreResult<unknown>][] = [
        ['saveAccount', () => store.saveAccount(accountInput(), PERSON, time(10), B1)],
        [
          'saveAccount, refused',
          () => store.saveAccount(accountInput({ journeyId: J2 }), PERSON, time(10), B2),
        ],
        [
          'recordBranch',
          () =>
            store.recordBranch({ branchId: B1, commands: draftCommands }, CLAUDE, time(11), fresh),
        ],
        [
          'recordBranch, new',
          () =>
            store.recordBranch(
              {
                journeyId: JOURNEY,
                authorRole: 'GP',
                account: { text: 'Hello' },
                commands: draftCommands,
              },
              CLAUDE,
              time(11),
              fresh,
            ),
        ],
        [
          'recordBranch, refused',
          () => store.recordBranch({ branchId: B1, commands: [] }, CLAUDE, time(11), fresh),
        ],
        [
          'appendBranchCommands',
          () =>
            store.appendBranchCommands(B1, [addElement(EXTRA, 'Check', assess, patient)], PERSON),
        ],
        [
          'appendBranchCommands, refused',
          () =>
            store.appendBranchCommands(B1, [addElement(EXTRA, 'Again', assess, patient)], PERSON),
        ],
        ['undoBranchCommand', () => store.undoBranchCommand(B1, PERSON)],
        ['setBranchStatus, private', () => store.setBranchStatus(B1, 'private', PERSON)],
        ['setBranchStatus, shared', () => store.setBranchStatus(B1, 'shared', PERSON)],
        ['setBranchStatus, refused', () => store.setBranchStatus(B1, 'private', PERSON)],
        ['saveAccount, another', () => store.saveAccount(accountInput(), OTHER, time(12), B2)],
        ['discardBranch', () => store.discardBranch(B2, OTHER)],
        ['discardBranch, refused', () => store.discardBranch(B1, PERSON)],
        [
          'insertBranch',
          () =>
            store.insertBranch({
              ...must(store.saveAccount(accountInput(), PERSON, time(13), B3)),
              id: B4,
              status: 'shared',
            }),
        ],
      ];
      const outcomes: string[] = [];
      for (const [name, call] of calls) {
        const result = call();
        outcomes.push(`${name}: ${result.ok ? 'OK' : result.error.code}`);
        expect(store.readLog(), name).toStrictEqual(log);
        expect(store.state(), name).toBe(state);
        expect(store.rebuild(), name).toStrictEqual(state);
        expect(otherTables(path), name).toStrictEqual(tables);
      }
      // Each call did what its name says, so the check above covers successes and refusals.
      expect(outcomes).toStrictEqual([
        'saveAccount: OK',
        'saveAccount, refused: NO_VERSION',
        'recordBranch: OK',
        'recordBranch, new: OK',
        'recordBranch, refused: INVALID_BRANCH',
        'appendBranchCommands: OK',
        'appendBranchCommands, refused: DUPLICATE_ID',
        'undoBranchCommand: OK',
        'setBranchStatus, private: OK',
        'setBranchStatus, shared: OK',
        'setBranchStatus, refused: WRONG_STATUS',
        'saveAccount, another: OK',
        'discardBranch: OK',
        'discardBranch, refused: WRONG_STATUS',
        'insertBranch: OK',
      ]);
      // A fresh connection reads the same state from the tables.
      const reopened = BlueprintStore.open(path);
      try {
        expect(reopened.state()).toStrictEqual(state);
      } finally {
        reopened.close();
      }
    } finally {
      store.close();
    }
  });
});

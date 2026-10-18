import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { apply, applyAll, describeCommands, emptySnapshot } from '@journeymapper/model';
import type {
  Actor,
  AnyCommand,
  Command,
  Id,
  JourneySnapshot,
  LogEntry,
  Suggestion,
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
import type { StoreResult, SuggestionAtRev } from './index.js';

// Unit tests for the store's suggestions (MCP contract 4.2): filing, reading, listing, the rev,
// accepting all lines, some lines and a new journey, every refusal, rejecting, the log's
// `source` (D25), undo of an accepted entry, and another connection's writes (B17).

const PERSON = fixedActor;
const OTHER: Actor = { kind: 'person', userId: fixtureId(900) };
const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };
/** Builds structure in tests, so the people's undo stacks start empty. */
const SETUP: Actor = { kind: 'assistant', client: 'test-setup' };

const SERVICE = IDS.service;
const JOURNEY = IDS.journey;
const NEW_JOURNEY = fixtureId(3);
const { arrive, goHome } = IDS.stages;
const { ward } = IDS.lanes;

const CALL = fixtureId(70);
const RIDE = fixtureId(71);
const LINK = fixtureId(72);
const NEW_STAGE = fixtureId(80);
const NEW_LANE = fixtureId(81);
const NEW_ELEMENT = fixtureId(82);

/** A distinct, valid time for each step of a test. */
function time(n: number): string {
  return new Date(Date.UTC(2026, 9, 18, 12, 0, 0) + n * 1000).toISOString();
}

function must<T>(result: StoreResult<T>): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

function codeOf(result: StoreResult<unknown>): string {
  return result.ok ? 'OK' : result.error.code;
}

function addElement(id: Id, title: string, stageId: Id, laneId: Id, slot = 0): Command {
  return {
    type: 'addElement',
    element: { id, stageId, laneId, slot, type: 'action', title, freshness: fixedFreshness },
  };
}

/** The stages and lanes of the small journey, without its elements and links. */
const structureCommands: Command[] = smallJourneyCommands.filter(
  (cmd) => cmd.type === 'addStage' || cmd.type === 'addLane',
);

/** An in-memory store, or one at `path`, with the service, the journey and its stages and lanes. */
function seeded(path = ':memory:'): BlueprintStore {
  const store = BlueprintStore.open(path);
  const workspace: AnyCommand[] = [
    {
      type: 'createService',
      service: { id: SERVICE, name: 'Frailty pathway', audience: 'Older people' },
    },
    { type: 'createJourney', journey: { id: JOURNEY, serviceId: SERVICE, name: 'Discharge' } },
  ];
  must(store.execute(null, workspace, SETUP, time(0)));
  must(store.execute(JOURNEY, structureCommands, SETUP, time(1)));
  return store;
}

function draftOf(store: BlueprintStore, journeyId: Id = JOURNEY): JourneySnapshot {
  const journey = store.getJourney(journeyId);
  if (journey === undefined) {
    throw new Error(`Expected the store to hold the journey ${journeyId}.`);
  }
  return journey.draft;
}

/** Four lines: two elements, a link from the first to the second, and a stage renamed. */
const fourLines: Command[] = [
  addElement(CALL, 'Call the family', arrive, ward),
  addElement(RIDE, 'Book a ride', goHome, ward),
  { type: 'linkElements', link: { id: LINK, from: CALL, to: RIDE, kind: 'flow' } },
  { type: 'renameStage', stageId: arrive, name: 'Arrive on the ward' },
];

const newJourneyTarget = {
  kind: 'newJourney',
  serviceId: SERVICE,
  name: 'Medication review',
} as const;

/** A new journey's three lines: a stage, a lane, and an element in them. */
const newJourneyLines: Command[] = [
  { type: 'addStage', stage: { id: NEW_STAGE, name: 'Review', intendedOutcome: '', order: 0 } },
  { type: 'addLane', lane: { id: NEW_LANE, kind: 'backstage', name: 'Pharmacy', order: 0 } },
  addElement(NEW_ELEMENT, 'Check the medicines', NEW_STAGE, NEW_LANE),
];

function newJourneyBase(journeyId: Id = NEW_JOURNEY): JourneySnapshot {
  return emptySnapshot({
    id: journeyId,
    serviceId: SERVICE,
    name: newJourneyTarget.name,
    stageIds: [],
    laneIds: [],
    gapThreshold: 3,
  });
}

/**
 * A pending suggestion from Claude, with the server's summary lines written against the
 * journey's draft as it is now (or an empty one for a new journey). `overrides` replace fields.
 */
function suggestionFor(
  store: BlueprintStore,
  id: Id,
  commands: Command[],
  overrides: Partial<Suggestion> = {},
): Suggestion {
  const target = overrides.target ?? { kind: 'draft' };
  const journeyId = overrides.journeyId ?? JOURNEY;
  const base =
    target.kind === 'newJourney' ? newJourneyBase(journeyId) : store.getJourney(journeyId)?.draft;
  return {
    id,
    journeyId,
    target,
    commands,
    summary:
      base === undefined ? commands.map((cmd) => cmd.type) : describeCommands(base, commands),
    source: CLAUDE,
    status: 'pending',
    createdAt: time(10),
    ...overrides,
  };
}

/** Everything a refused call must leave as it was. */
function everything(store: BlueprintStore): {
  log: LogEntry[];
  state: unknown;
  suggestions: SuggestionAtRev[];
  rev: number;
} {
  return {
    log: store.readLog(),
    state: store.state(),
    suggestions: store.suggestionsSince(0),
    rev: store.suggestionsRev(),
  };
}

const S1 = fixtureId(101);
const S2 = fixtureId(102);
const S3 = fixtureId(103);

describe('BlueprintStore: filing suggestions', () => {
  it('files a pending suggestion with rev 1, and writes nothing else', () => {
    const store = seeded();
    try {
      const log = store.readLog();
      const state = store.state();
      expect(store.suggestionsRev()).toBe(0);
      expect(store.listSuggestions()).toStrictEqual([]);

      const suggestion = suggestionFor(store, S1, fourLines, {
        sourceText: 'Notes from the ward.',
      });
      const filed = must(store.fileSuggestion(suggestion));
      expect(filed).toStrictEqual(suggestion);
      expect(store.getSuggestion(S1)).toStrictEqual(suggestion);
      expect(store.suggestionsRev()).toBe(1);
      expect(store.suggestionsSince(0)).toStrictEqual([{ rev: 1, suggestion }]);

      expect(store.readLog()).toStrictEqual(log);
      expect(store.state()).toBe(state);
      expect(store.rebuild()).toStrictEqual(state);
    } finally {
      store.close();
    }
  });

  it('stores an optional field sent as undefined as absent', () => {
    const store = seeded();
    try {
      const filed = must(
        store.fileSuggestion(suggestionFor(store, S1, fourLines, { sourceText: undefined })),
      );
      expect(Object.hasOwn(filed, 'sourceText')).toBe(false);
      expect(store.getSuggestion(S1)).toStrictEqual(filed);
    } finally {
      store.close();
    }
  });

  const refusals: [string, (store: BlueprintStore) => Suggestion, string, RegExp][] = [
    [
      'a command the schema rejects',
      (store) =>
        suggestionFor(store, S1, [
          { type: 'renameStage', stageId: arrive, name: '' },
        ] as unknown as Command[]),
      'INVALID_SUGGESTION',
      /^The suggestion isn't valid\. commands\.0\.name: must not be blank$/,
    ],
    [
      'an unknown key',
      (store) => ({ ...suggestionFor(store, S1, fourLines), extra: true }) as unknown as Suggestion,
      'INVALID_SUGGESTION',
      /^The suggestion isn't valid\. \(suggestion\): /,
    ],
    [
      'a blank new journey name',
      (store) =>
        suggestionFor(store, S1, newJourneyLines, {
          journeyId: NEW_JOURNEY,
          target: { ...newJourneyTarget, name: '   ' },
        }),
      'INVALID_SUGGESTION',
      /target\.name: must not be blank/,
    ],
    [
      'a creation time that is not an ISO datetime',
      (store) => suggestionFor(store, S1, fourLines, { createdAt: 'yesterday' }),
      'INVALID_SUGGESTION',
      /createdAt: /,
    ],
    [
      'an accepted suggestion',
      (store) => suggestionFor(store, S1, fourLines, { status: 'accepted' }),
      'NOT_PENDING',
      /^A suggestion is filed as pending, but this one's status is "accepted"\. File it as pending\.$/,
    ],
    [
      'a partly accepted suggestion',
      (store) => suggestionFor(store, S1, fourLines, { status: 'partly' }),
      'NOT_PENDING',
      /status is "partly"/,
    ],
  ];

  it.each(refusals)('refuses %s and writes nothing', (_, build, code, message) => {
    const store = seeded();
    try {
      const before = everything(store);
      const result = store.fileSuggestion(build(store));
      expect(codeOf(result)).toBe(code);
      expect(result.ok ? '' : result.error.message).toMatch(message);
      expect(everything(store)).toStrictEqual(before);
      expect(store.getSuggestion(S1)).toBeUndefined();
    } finally {
      store.close();
    }
  });

  it('refuses a duplicate id and keeps the first suggestion as it was', () => {
    const store = seeded();
    try {
      const first = must(store.fileSuggestion(suggestionFor(store, S1, fourLines)));
      const before = everything(store);
      const result = store.fileSuggestion(
        suggestionFor(store, S1, fourLines.slice(0, 1), { createdAt: time(11) }),
      );
      expect(result).toStrictEqual({
        ok: false,
        error: {
          code: 'DUPLICATE_ID',
          message: `The id ${S1} is already used by another suggestion. Give the suggestion a new id.`,
        },
      });
      expect(everything(store)).toStrictEqual(before);
      expect(store.getSuggestion(S1)).toStrictEqual(first);
    } finally {
      store.close();
    }
  });

  it('fails loudly on a corrupt suggestions row', () => {
    const dir = mkdtempSync(join(tmpdir(), 'journeymapper-suggestions-'));
    try {
      const path = join(dir, 'blueprint.sqlite');
      const store = seeded(path);
      const filed = must(store.fileSuggestion(suggestionFor(store, S1, fourLines)));
      store.close();

      const raw = new DatabaseSync(path);
      raw.exec(`UPDATE suggestions SET data = '{"id":"${S1}"}'`);
      raw.close();
      const reopened = BlueprintStore.open(path);
      expect(() => reopened.getSuggestion(S1)).toThrow(/^The suggestions row .* is corrupt: /);
      expect(() => reopened.listSuggestions()).toThrow(/suggestions row .* is corrupt/);
      reopened.close();

      const raw2 = new DatabaseSync(path);
      raw2
        .prepare("UPDATE suggestions SET data = ?, status = 'rejected'")
        .run(JSON.stringify(filed));
      raw2.close();
      const again = BlueprintStore.open(path);
      expect(() => again.suggestionsSince(0)).toThrow(
        /suggestions row .* is corrupt: the column status doesn't match its data\./,
      );
      again.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('BlueprintStore: reading and listing suggestions', () => {
  it('lists newest first, by creation time then id, and filters by status and journey', () => {
    const store = seeded();
    try {
      must(
        store.execute(
          null,
          [
            {
              type: 'createJourney',
              journey: { id: NEW_JOURNEY, serviceId: SERVICE, name: 'Meds' },
            },
          ],
          SETUP,
          time(2),
        ),
      );
      const s1 = must(
        store.fileSuggestion(suggestionFor(store, S1, fourLines, { createdAt: time(5) })),
      );
      const s3 = must(
        store.fileSuggestion(suggestionFor(store, S3, fourLines, { createdAt: time(7) })),
      );
      const s2 = must(
        store.fileSuggestion(
          suggestionFor(store, S2, [{ type: 'renameStage', stageId: NEW_STAGE, name: 'X' }], {
            journeyId: NEW_JOURNEY,
            createdAt: time(7),
          }),
        ),
      );
      // S3 and S2 were made at the same time: the higher id comes first.
      expect(store.listSuggestions().map((s) => s.id)).toStrictEqual([S3, S2, S1]);
      expect(store.listSuggestions({}).map((s) => s.id)).toStrictEqual([S3, S2, S1]);

      const rejected = must(store.rejectSuggestion(S3, PERSON, time(8)));
      expect(store.listSuggestions({ status: 'pending' })).toStrictEqual([s2, s1]);
      expect(store.listSuggestions({ status: 'rejected' })).toStrictEqual([rejected]);
      expect(store.listSuggestions({ status: 'accepted' })).toStrictEqual([]);
      expect(store.listSuggestions({ journeyId: JOURNEY }).map((s) => s.id)).toStrictEqual([
        S3,
        S1,
      ]);
      expect(store.listSuggestions({ journeyId: NEW_JOURNEY })).toStrictEqual([s2]);
      expect(store.listSuggestions({ status: 'pending', journeyId: JOURNEY })).toStrictEqual([s1]);
      expect(store.listSuggestions({ journeyId: fixtureId(99) })).toStrictEqual([]);
      expect(s3.status).toBe('pending');

      expect(store.getSuggestion(S2)).toStrictEqual(s2);
      expect(store.getSuggestion(fixtureId(99))).toBeUndefined();
    } finally {
      store.close();
    }
  });

  it('sorts by the time, not the text, of the creation time', () => {
    const store = seeded();
    try {
      // As text, '…00Z' sorts after '…00.500Z', though it's half a second earlier. S2 and S3
      // are the same instant written two ways, so the higher id comes first.
      const times: [Id, string][] = [
        [S1, '2026-10-18T12:00:00.500Z'],
        [S2, '2026-10-18T12:00:00Z'],
        [S3, '2026-10-18T12:00:00.000Z'],
      ];
      for (const [id, createdAt] of times) {
        must(store.fileSuggestion(suggestionFor(store, id, fourLines, { createdAt })));
      }
      expect(store.listSuggestions().map((s) => s.id)).toStrictEqual([S1, S3, S2]);
    } finally {
      store.close();
    }
  });

  it('lists what changed since a rev, in rev order, with status changes at their new rev', () => {
    const store = seeded();
    try {
      expect(store.suggestionsSince(0)).toStrictEqual([]);
      const s1 = must(store.fileSuggestion(suggestionFor(store, S1, fourLines)));
      const s2 = must(store.fileSuggestion(suggestionFor(store, S2, fourLines)));
      const s3 = must(store.fileSuggestion(suggestionFor(store, S3, fourLines.slice(3))));
      expect(store.suggestionsSince(0)).toStrictEqual([
        { rev: 1, suggestion: s1 },
        { rev: 2, suggestion: s2 },
        { rev: 3, suggestion: s3 },
      ]);
      expect(store.suggestionsRev()).toBe(3);

      const rejected = must(store.rejectSuggestion(S1, PERSON, time(20)));
      expect(store.suggestionsRev()).toBe(4);
      expect(store.suggestionsSince(0)).toStrictEqual([
        { rev: 2, suggestion: s2 },
        { rev: 3, suggestion: s3 },
        { rev: 4, suggestion: rejected },
      ]);
      expect(store.suggestionsSince(3)).toStrictEqual([{ rev: 4, suggestion: rejected }]);

      const accepted = must(store.acceptSuggestion(S3, [0], PERSON, time(21))).suggestion;
      expect(accepted.status).toBe('accepted');
      expect(store.suggestionsSince(3)).toStrictEqual([
        { rev: 4, suggestion: rejected },
        { rev: 5, suggestion: accepted },
      ]);
      expect(store.suggestionsSince(5)).toStrictEqual([]);
      expect(store.suggestionsRev()).toBe(5);

      // A refusal bumps nothing.
      expect(codeOf(store.acceptSuggestion(S3, [0], PERSON, time(22)))).toBe('NOT_PENDING');
      expect(store.suggestionsRev()).toBe(5);
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: accepting suggestions', () => {
  it('accepts every line as one do entry from the person, with the suggestion as its source', () => {
    const store = seeded();
    try {
      const draftBefore = draftOf(store);
      const seqBefore = store.readLog().length;
      const filed = must(store.fileSuggestion(suggestionFor(store, S1, fourLines)));

      // The order of the lines doesn't matter.
      const { suggestion, writes } = must(
        store.acceptSuggestion(S1, [3, 0, 2, 1], PERSON, time(20)),
      );
      expect(suggestion).toStrictEqual({ ...filed, status: 'accepted' });
      expect(store.getSuggestion(S1)).toStrictEqual(suggestion);

      const expected = applyAll(draftBefore, fourLines, PERSON);
      if (!expected.ok) {
        throw new Error('The four lines should apply.');
      }
      expect(draftOf(store)).toStrictEqual(expected.snapshot);

      const log = store.readLog();
      expect(log).toHaveLength(seqBefore + 1);
      expect(writes).toHaveLength(1);
      expect(writes[0]?.entry).toStrictEqual(log.at(-1));
      expect(writes[0]?.events).toStrictEqual(expected.events);
      expect(log.at(-1)).toStrictEqual({
        seq: seqBefore + 1,
        at: time(20),
        actor: PERSON,
        journeyId: JOURNEY,
        kind: 'do',
        targetSeq: null,
        commands: fourLines,
        inverse: expected.inverse,
        source: { kind: 'suggestion', suggestionId: S1 },
      });
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it('accepts some lines, in order and with positions clamped, as partly accepted', () => {
    const store = seeded();
    try {
      const draftBefore = draftOf(store);
      // Two elements in one cell; accepting only the second puts it at slot 0.
      const lines: Command[] = [
        addElement(CALL, 'Call the family', arrive, ward, 0),
        addElement(RIDE, 'Book a ride', arrive, ward, 1),
        { type: 'renameStage', stageId: arrive, name: 'Arrive on the ward' },
      ];
      must(store.fileSuggestion(suggestionFor(store, S1, lines)));

      const { suggestion, writes } = must(store.acceptSuggestion(S1, [2, 1], PERSON, time(20)));
      expect(suggestion.status).toBe('partly');
      const clamped = addElement(RIDE, 'Book a ride', arrive, ward, 0);
      expect(writes.map((write) => write.entry.commands)).toStrictEqual([[clamped, lines[2]]]);

      const expected = applyAll(draftBefore, [clamped, lines[2] as Command], PERSON);
      if (!expected.ok) {
        throw new Error('The clamped lines should apply.');
      }
      expect(draftOf(store)).toStrictEqual(expected.snapshot);
      expect(draftOf(store).elements[CALL]).toBeUndefined();
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it('creates a new journey, then applies the accepted lines to it, in two entries', () => {
    const store = seeded();
    try {
      const seqBefore = store.readLog().length;
      const filed = must(
        store.fileSuggestion(
          suggestionFor(store, S1, newJourneyLines, {
            journeyId: NEW_JOURNEY,
            target: newJourneyTarget,
          }),
        ),
      );
      expect(store.getJourney(NEW_JOURNEY)).toBeUndefined();

      const { suggestion, writes } = must(store.acceptSuggestion(S1, [0, 1, 2], PERSON, time(20)));
      expect(suggestion).toStrictEqual({ ...filed, status: 'accepted' });

      const source = { kind: 'suggestion', suggestionId: S1 };
      const log = store.readLog();
      expect(log).toHaveLength(seqBefore + 2);
      expect(writes.map((write) => write.entry)).toStrictEqual(log.slice(-2));
      expect(log.at(-2)).toStrictEqual({
        seq: seqBefore + 1,
        at: time(20),
        actor: PERSON,
        journeyId: null,
        kind: 'do',
        targetSeq: null,
        commands: [
          {
            type: 'createJourney',
            journey: { id: NEW_JOURNEY, serviceId: SERVICE, name: 'Medication review' },
          },
        ],
        inverse: [],
        source,
      });
      expect(writes[0]?.events).toStrictEqual([
        { type: 'added', entity: 'journey', id: NEW_JOURNEY },
      ]);
      expect(log.at(-1)).toMatchObject({
        seq: seqBefore + 2,
        journeyId: NEW_JOURNEY,
        kind: 'do',
        actor: PERSON,
        commands: newJourneyLines,
        source,
      });

      const expected = applyAll(newJourneyBase(), newJourneyLines, PERSON);
      if (!expected.ok) {
        throw new Error('The new journey lines should apply.');
      }
      expect(draftOf(store, NEW_JOURNEY)).toStrictEqual(expected.snapshot);
      expect(draftOf(store, NEW_JOURNEY).journey.gapThreshold).toBe(3);
      expect(store.getService(SERVICE)?.journeyIds).toStrictEqual([JOURNEY, NEW_JOURNEY]);
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it('creates a new journey with only some of its lines, as partly accepted', () => {
    const store = seeded();
    try {
      must(
        store.fileSuggestion(
          suggestionFor(store, S1, newJourneyLines, {
            journeyId: NEW_JOURNEY,
            target: newJourneyTarget,
          }),
        ),
      );
      const { suggestion, writes } = must(store.acceptSuggestion(S1, [1, 0], PERSON, time(20)));
      expect(suggestion.status).toBe('partly');
      expect(writes).toHaveLength(2);
      const draft = draftOf(store, NEW_JOURNEY);
      expect(draft.journey.stageIds).toStrictEqual([NEW_STAGE]);
      expect(draft.journey.laneIds).toStrictEqual([NEW_LANE]);
      expect(draft.elements).toStrictEqual({});
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: accept refusals write nothing', () => {
  /** A store with S1 (the four lines) filed, ready for a refused accept. */
  function withFourLines(): BlueprintStore {
    const store = seeded();
    must(store.fileSuggestion(suggestionFor(store, S1, fourLines)));
    return store;
  }

  function refused(
    store: BlueprintStore,
    accept: () => StoreResult<unknown>,
  ): Extract<StoreResult<unknown>, { ok: false }> {
    const before = everything(store);
    const result = accept();
    expect(everything(store)).toStrictEqual(before);
    if (result.ok) {
      throw new Error('Expected the accept to be refused.');
    }
    return result;
  }

  it('refuses a suggestion that does not exist', () => {
    const store = withFourLines();
    try {
      const missing = fixtureId(199);
      expect(
        refused(store, () => store.acceptSuggestion(missing, [0], PERSON, time(20))),
      ).toStrictEqual({
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: `There is no suggestion with the id ${missing}. Check the id and try again.`,
        },
      });
    } finally {
      store.close();
    }
  });

  it.each([
    ['accepted', [0, 1, 2, 3], 'This suggestion was already accepted.'],
    ['partly accepted', [0], 'This suggestion was already partly accepted.'],
    ['rejected', null, 'This suggestion was already rejected.'],
  ] as const)('refuses a suggestion that was already %s', (_, lines, message) => {
    const store = withFourLines();
    try {
      if (lines === null) {
        must(store.rejectSuggestion(S1, PERSON, time(19)));
      } else {
        must(store.acceptSuggestion(S1, [...lines], PERSON, time(19)));
      }
      const error = { code: 'NOT_PENDING', message };
      expect(refused(store, () => store.acceptSuggestion(S1, [0], PERSON, time(20)))).toStrictEqual(
        {
          ok: false,
          error,
        },
      );
      expect(refused(store, () => store.rejectSuggestion(S1, PERSON, time(20)))).toStrictEqual({
        ok: false,
        error,
      });
    } finally {
      store.close();
    }
  });

  it.each([
    [
      'no lines',
      [],
      /^Choose at least one line to accept\. To turn the whole suggestion down, reject it instead\.$/,
    ],
    ['a line that is not an array', 'all', /^Choose at least one line/],
    [
      'a fraction',
      [0, 1.5],
      /^lines\[1\] is 1\.5, but this suggestion's lines are 0 to 3\. Send each line's 0-based position\.$/,
    ],
    ['a negative line', [-1], /^lines\[0\] is -1, but/],
    ['a line past the end', [4], /^lines\[0\] is 4, but this suggestion's lines are 0 to 3\./],
    ['a line that is not a number', ['1'], /^lines\[0\] is "1", but/],
    ['a repeated line', [2, 0, 2], /^lines\[2\] repeats the line 2\. List each line once\.$/],
  ])('refuses %s', (_, lines, message) => {
    const store = withFourLines();
    try {
      const result = refused(store, () =>
        store.acceptSuggestion(S1, lines as unknown as number[], PERSON, time(20)),
      );
      expect(result.error.code).toBe('INVALID_COMMAND');
      expect(result.error.message).toMatch(message);
      expect(Object.hasOwn(result, 'index')).toBe(false);
    } finally {
      store.close();
    }
  });

  it('refuses an invalid actor or time', () => {
    const store = withFourLines();
    try {
      const robot = { kind: 'robot' } as unknown as Actor;
      expect(
        refused(store, () => store.acceptSuggestion(S1, [0], robot, time(20))).error.code,
      ).toBe('INVALID_COMMAND');
      expect(refused(store, () => store.acceptSuggestion(S1, [0], PERSON, 'soon')).error.code).toBe(
        'INVALID_COMMAND',
      );
      expect(refused(store, () => store.rejectSuggestion(S1, robot, time(20))).error.code).toBe(
        'INVALID_COMMAND',
      );
    } finally {
      store.close();
    }
  });

  it("refuses a draft suggestion whose journey doesn't exist", () => {
    const store = seeded();
    try {
      const gone = fixtureId(98);
      must(store.fileSuggestion(suggestionFor(store, S1, fourLines.slice(3), { journeyId: gone })));
      expect(refused(store, () => store.acceptSuggestion(S1, [0], PERSON, time(20)))).toStrictEqual(
        {
          ok: false,
          error: {
            code: 'NOT_FOUND',
            message: `There is no journey with the id ${gone} any more, so this suggestion can't be accepted. Reject it instead.`,
          },
        },
      );
    } finally {
      store.close();
    }
  });

  it("refuses a new journey whose service doesn't exist", () => {
    const store = seeded();
    try {
      const gone = fixtureId(97);
      must(
        store.fileSuggestion(
          suggestionFor(store, S1, newJourneyLines, {
            journeyId: NEW_JOURNEY,
            target: { ...newJourneyTarget, serviceId: gone },
          }),
        ),
      );
      expect(refused(store, () => store.acceptSuggestion(S1, [0], PERSON, time(20)))).toStrictEqual(
        {
          ok: false,
          error: {
            code: 'NOT_FOUND',
            message: `There is no service with the id ${gone} any more, so the new journey "Medication review" can't be created. Reject this suggestion instead.`,
          },
        },
      );
    } finally {
      store.close();
    }
  });

  it('refuses a new journey whose id a journey already has', () => {
    const store = seeded();
    try {
      must(
        store.fileSuggestion(
          suggestionFor(store, S1, newJourneyLines, {
            journeyId: JOURNEY,
            target: newJourneyTarget,
          }),
        ),
      );
      expect(refused(store, () => store.acceptSuggestion(S1, [0], PERSON, time(20)))).toStrictEqual(
        {
          ok: false,
          error: {
            code: 'DUPLICATE_ID',
            message: `The id ${JOURNEY} is already used by the journey "Discharge", so the new journey "Medication review" can't be created. Reject this suggestion instead.`,
          },
        },
      );
    } finally {
      store.close();
    }
  });

  it("refuses a new journey that the workspace can't create, naming no line", () => {
    const store = seeded();
    try {
      // No journey has the service's id, but the workspace won't give it to a journey.
      must(
        store.fileSuggestion(
          suggestionFor(store, S1, newJourneyLines, {
            journeyId: SERVICE,
            target: newJourneyTarget,
          }),
        ),
      );
      const result = refused(store, () => store.acceptSuggestion(S1, [0], PERSON, time(20)));
      expect(result.error.code).toBe('DUPLICATE_ID');
      expect(result.error.message).toMatch(/is already used by the service "Frailty pathway"/);
      expect(Object.hasOwn(result, 'index')).toBe(false);
    } finally {
      store.close();
    }
  });

  it('refuses a branch target', () => {
    const store = seeded();
    try {
      must(
        store.fileSuggestion(
          suggestionFor(store, S1, fourLines, {
            target: { kind: 'branch', branchId: fixtureId(96) },
          }),
        ),
      );
      expect(refused(store, () => store.acceptSuggestion(S1, [0], PERSON, time(20)))).toStrictEqual(
        {
          ok: false,
          error: {
            code: 'INVALID_COMMAND',
            message:
              "This suggestion is for a branch, and suggestions for branches can't be accepted yet. Reject it instead.",
          },
        },
      );
    } finally {
      store.close();
    }
  });

  it("refuses a ticked line that can't apply, with its reason and its index", () => {
    const store = withFourLines();
    try {
      // The link needs both elements, and only the second is ticked.
      const draft = draftOf(store);
      const withRide = apply(draft, fourLines[1] as Command, PERSON);
      if (!withRide.ok) {
        throw new Error('The second line should apply.');
      }
      const reason = apply(withRide.snapshot, fourLines[2] as Command, PERSON);
      if (reason.ok) {
        throw new Error('The link should fail without its first element.');
      }
      expect(reason.error.message).toBe(
        `There is no element with the id ${CALL}. Check the id and send the command again.`,
      );

      expect(
        refused(store, () => store.acceptSuggestion(S1, [1, 2, 3], PERSON, time(20))),
      ).toStrictEqual({
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message:
            "Line 3 ('Link 'Call the family' to 'Book a ride'') can't be applied now: " +
            `There is no element with the id ${CALL}. Check the id and send the command again. ` +
            'Untick it, or tick the lines it needs.',
        },
        index: 2,
      });
      expect(store.getSuggestion(S1)?.status).toBe('pending');
    } finally {
      store.close();
    }
  });

  it('refuses a line that the draft has moved past since it was filed', () => {
    const store = withFourLines();
    try {
      must(
        store.execute(
          JOURNEY,
          [{ type: 'renameStage', stageId: arrive, name: 'Come in' }],
          OTHER,
          time(15),
        ),
      );
      // Someone else added the first element's id in the meantime.
      must(store.execute(JOURNEY, [addElement(CALL, 'Taken', goHome, ward)], OTHER, time(16)));
      const result = refused(store, () => store.acceptSuggestion(S1, [0], PERSON, time(20)));
      expect(result.error.code).toBe('DUPLICATE_ID');
      expect(result.error.message).toMatch(
        /^Line 1 \('Add 'Call the family' in .*'\) can't be applied now: /,
      );
      expect(result.error.message).toMatch(/ Untick it, or tick the lines it needs\.$/);
      expect(result.index).toBe(0);
    } finally {
      store.close();
    }
  });

  it("blames the line when a workspace rule fails: a child journey that doesn't exist", () => {
    const store = withFourLines();
    try {
      const missing = fixtureId(95);
      must(
        store.fileSuggestion(
          suggestionFor(store, S2, [
            addElement(CALL, 'Call the family', arrive, ward),
            { type: 'renameStage', stageId: arrive, name: 'Arrive on the ward' },
            { type: 'attachChildJourney', elementId: CALL, childJourneyId: missing },
          ]),
        ),
      );
      const result = refused(store, () => store.acceptSuggestion(S2, [0, 2], PERSON, time(20)));
      expect(result).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' }, index: 2 });
      expect(result.error.message).toMatch(/^Line 3 \('.*'\) can't be applied now: /);
      expect(result.error.message).toMatch(
        new RegExp(`child journey ${missing}, which doesn't exist`),
      );
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: rejecting suggestions', () => {
  it('sets the status to rejected and bumps the rev, writing nothing else', () => {
    const store = seeded();
    try {
      const filed = must(store.fileSuggestion(suggestionFor(store, S1, fourLines)));
      const log = store.readLog();
      const state = store.state();

      const rejected = must(store.rejectSuggestion(S1, PERSON, time(20)));
      expect(rejected).toStrictEqual({ ...filed, status: 'rejected' });
      expect(store.getSuggestion(S1)).toStrictEqual(rejected);
      expect(store.suggestionsSince(1)).toStrictEqual([{ rev: 2, suggestion: rejected }]);
      expect(store.readLog()).toStrictEqual(log);
      expect(store.state()).toBe(state);
    } finally {
      store.close();
    }
  });

  it('refuses a suggestion that does not exist', () => {
    const store = seeded();
    try {
      const missing = fixtureId(199);
      expect(store.rejectSuggestion(missing, PERSON, time(20))).toStrictEqual({
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: `There is no suggestion with the id ${missing}. Check the id and try again.`,
        },
      });
      expect(store.suggestionsRev()).toBe(0);
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: the source of accepted entries, and undo', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'journeymapper-suggestions-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('keeps the source of accepted entries after reopening, and no source on others', () => {
    const path = join(dir, 'blueprint.sqlite');
    const store = seeded(path);
    must(store.fileSuggestion(suggestionFor(store, S1, fourLines)));
    must(store.acceptSuggestion(S1, [0, 1], PERSON, time(20)));
    must(
      store.fileSuggestion(
        suggestionFor(store, S2, newJourneyLines, {
          journeyId: NEW_JOURNEY,
          target: newJourneyTarget,
        }),
      ),
    );
    must(store.acceptSuggestion(S2, [0, 1, 2], PERSON, time(21)));
    must(store.undo(JOURNEY, PERSON, time(22)));
    const log = store.readLog();
    const state = store.state();
    store.close();

    const reopened = BlueprintStore.open(path);
    try {
      expect(reopened.readLog()).toStrictEqual(log);
      expect(reopened.state()).toStrictEqual(state);
      expect(reopened.rebuild()).toStrictEqual(reopened.state());

      const sources = reopened
        .readLog()
        .map((entry) => (Object.hasOwn(entry, 'source') ? entry.source : 'none'));
      const S1_SOURCE = { kind: 'suggestion', suggestionId: S1 };
      const S2_SOURCE = { kind: 'suggestion', suggestionId: S2 };
      // The setup's two entries, S1's one, S2's two, and the undo.
      expect(sources).toStrictEqual(['none', 'none', S1_SOURCE, S2_SOURCE, S2_SOURCE, 'none']);

      const raw = new DatabaseSync(path);
      const nulls = raw
        .prepare('SELECT seq FROM command_log WHERE source IS NULL ORDER BY seq')
        .all();
      raw.close();
      expect(nulls.map((row) => row.seq)).toStrictEqual([1, 2, 6]);
    } finally {
      reopened.close();
    }
  });

  it("undoes an accepted entry like any of the person's own, and the status stays", () => {
    const store = seeded();
    try {
      const draftBefore = draftOf(store);
      must(store.fileSuggestion(suggestionFor(store, S1, fourLines)));
      const { writes } = must(store.acceptSuggestion(S1, [0, 1, 2], PERSON, time(20)));
      const draftAfter = draftOf(store);
      expect(store.rebuild()).toStrictEqual(store.state());

      // Only the person who accepted it can undo it.
      expect(store.canUndo(JOURNEY, OTHER)).toBe(false);
      expect(store.canUndo(JOURNEY, CLAUDE)).toBe(false);
      expect(store.canUndo(JOURNEY, PERSON)).toBe(true);

      const undone = must(store.undo(JOURNEY, PERSON, time(21)));
      expect(undone.entry.targetSeq).toBe(writes[0]?.entry.seq);
      expect(Object.hasOwn(undone.entry, 'source')).toBe(false);
      expect(draftOf(store)).toStrictEqual(draftBefore);
      expect(store.getSuggestion(S1)?.status).toBe('partly');
      expect(store.rebuild()).toStrictEqual(store.state());

      must(store.redo(JOURNEY, PERSON, time(22)));
      expect(draftOf(store)).toStrictEqual(draftAfter);
      expect(store.getSuggestion(S1)?.status).toBe('partly');
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it('undoing an accepted new journey leaves the journey, empty', () => {
    const store = seeded();
    try {
      must(
        store.fileSuggestion(
          suggestionFor(store, S1, newJourneyLines, {
            journeyId: NEW_JOURNEY,
            target: newJourneyTarget,
          }),
        ),
      );
      must(store.acceptSuggestion(S1, [0, 1, 2], PERSON, time(20)));
      must(store.undo(NEW_JOURNEY, PERSON, time(21)));
      expect(draftOf(store, NEW_JOURNEY)).toStrictEqual(newJourneyBase());
      expect(store.canUndo(NEW_JOURNEY, PERSON)).toBe(false);
      expect(store.getSuggestion(S1)?.status).toBe('accepted');
      expect(store.rebuild()).toStrictEqual(store.state());
    } finally {
      store.close();
    }
  });

  it("sees suggestions another connection filed, and decides on them from that connection's state", () => {
    const path = join(dir, 'blueprint.sqlite');
    const first = seeded(path);
    const second = BlueprintStore.open(path);
    try {
      expect(first.suggestionsRev()).toBe(0);
      const filed = must(second.fileSuggestion(suggestionFor(second, S1, fourLines)));
      expect(first.listSuggestions()).toStrictEqual([filed]);
      expect(first.suggestionsRev()).toBe(1);
      expect(first.getSuggestion(S1)).toStrictEqual(filed);
      expect(first.suggestionsSince(0)).toStrictEqual([{ rev: 1, suggestion: filed }]);

      // The second connection changes the draft; the first accepts on top of that change.
      must(
        second.execute(
          JOURNEY,
          [{ type: 'renameStage', stageId: goHome, name: 'Leave' }],
          OTHER,
          time(15),
        ),
      );
      const accepted = must(first.acceptSuggestion(S1, [0, 1, 2, 3], PERSON, time(20)));
      expect(accepted.suggestion.status).toBe('accepted');
      expect(draftOf(first).stages[goHome]?.name).toBe('Leave');
      expect(draftOf(first).links[LINK]).toBeDefined();

      expect(second.getSuggestion(S1)?.status).toBe('accepted');
      expect(second.suggestionsRev()).toBe(2);
      expect(second.state()).toStrictEqual(first.state());
      expect(first.rebuild()).toStrictEqual(first.state());
    } finally {
      second.close();
      first.close();
    }
  });
});

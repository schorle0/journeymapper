import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import type { AnyCommand, LogEntry } from '../types.js';
import { LogEntrySchema } from './log.js';

// --- Fixtures ----------------------------------------------------------------------------------

/** A valid ULID: `01HZZZ` plus 20 digits. */
const id = (n: number): string => `01HZZZ${String(n).padStart(20, '0')}`;

const AT = '2026-10-17T12:00:00.000Z';

const rename: AnyCommand = { type: 'renameStage', stageId: id(20), name: 'Arrive and register' };
const renameBack: AnyCommand = { type: 'renameStage', stageId: id(20), name: 'Arrive' };
const createService: AnyCommand = {
  type: 'createService',
  service: { id: id(10), name: 'Frailty pathway', audience: 'Older adults' },
};
const removeEvidence: AnyCommand = { type: 'removeEvidence', evidenceId: id(80) };

const entry: LogEntry = {
  seq: 1,
  at: AT,
  actor: { kind: 'person', userId: id(1) },
  journeyId: id(11),
  kind: 'do',
  targetSeq: null,
  commands: [rename],
  inverse: [renameBack],
};

// --- Helpers -----------------------------------------------------------------------------------

function issuesOf(schema: z.ZodType, value: unknown): { path: string; code: string }[] | null {
  const result = schema.safeParse(value);
  if (result.success) return null;
  return result.error.issues.map((issue) => ({ path: issue.path.join('.'), code: issue.code }));
}

/** A copy of an object without one key. */
function without(value: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
}

function expectRejected(value: unknown, path?: string): void {
  const issues = issuesOf(LogEntrySchema, value);
  expect(issues).not.toBeNull();
  if (path !== undefined) {
    expect(issues?.map((issue) => issue.path)).toContain(path);
  }
}

// --- Tests -------------------------------------------------------------------------------------

describe('LogEntrySchema', () => {
  it('parses a blueprint entry and keeps it as given', () => {
    expect(LogEntrySchema.parse(entry)).toStrictEqual(entry);
  });

  it('parses a workspace entry with no journey and an empty inverse', () => {
    const workspaceEntry: LogEntry = {
      ...entry,
      seq: 2,
      journeyId: null,
      commands: [createService],
      inverse: [],
    };
    expect(LogEntrySchema.parse(workspaceEntry)).toStrictEqual(workspaceEntry);
  });

  it('parses an entry that mixes blueprint and record commands', () => {
    const mixed: LogEntry = {
      ...entry,
      commands: [rename, removeEvidence],
      inverse: [removeEvidence, renameBack],
    };
    expect(LogEntrySchema.safeParse(mixed).success).toBe(true);
  });

  it('parses undo and redo entries that point at another entry', () => {
    const undo: LogEntry = {
      ...entry,
      seq: 3,
      kind: 'undo',
      targetSeq: 1,
      actor: { kind: 'assistant', client: 'claude-code' },
      commands: [renameBack],
      inverse: [rename],
    };
    const redo: LogEntry = {
      ...undo,
      seq: 4,
      kind: 'redo',
      targetSeq: 3,
      commands: [rename],
      inverse: [renameBack],
    };
    expect(LogEntrySchema.safeParse(undo).success).toBe(true);
    expect(LogEntrySchema.safeParse(redo).success).toBe(true);
  });

  it('parses an empty command list', () => {
    expect(LogEntrySchema.safeParse({ ...entry, commands: [], inverse: [] }).success).toBe(true);
  });

  it('survives a JSON round trip, as the SQLite store writes it', () => {
    const json = JSON.stringify(entry);
    expect(LogEntrySchema.parse(JSON.parse(json))).toStrictEqual(entry);
  });

  it('rejects an unknown key', () => {
    const issues = issuesOf(LogEntrySchema, { ...entry, note: 'hi' });
    expect(issues?.map((issue) => issue.code)).toContain('unrecognized_keys');
  });

  it.each([0, -1, 1.5, Number.NaN])('rejects the seq %s', (seq) => {
    expectRejected({ ...entry, seq }, 'seq');
  });

  it.each([0, 1.5])('rejects the targetSeq %s', (targetSeq) => {
    expectRejected({ ...entry, kind: 'undo', targetSeq }, 'targetSeq');
  });

  it('rejects a datetime without a timezone', () => {
    expectRejected({ ...entry, at: '2026-10-17T12:00:00' }, 'at');
  });

  it('rejects a malformed journey id', () => {
    expectRejected({ ...entry, journeyId: id(11).toLowerCase() }, 'journeyId');
    expectRejected({ ...entry, journeyId: id(11).slice(1) }, 'journeyId');
    expectRejected({ ...entry, journeyId: undefined }, 'journeyId');
  });

  it('rejects an unknown kind or actor', () => {
    expectRejected({ ...entry, kind: 'replay' }, 'kind');
    expectRejected({ ...entry, actor: { kind: 'robot' } }, 'actor.kind');
    expectRejected({ ...entry, actor: undefined }, 'actor');
  });

  it('rejects an invalid command in commands or inverse', () => {
    expectRejected(
      { ...entry, commands: [{ type: 'renameStage', stageId: id(20) }] },
      'commands.0.name',
    );
    expectRejected({ ...entry, commands: [{ type: 'nope' }] }, 'commands.0.type');
    expectRejected({ ...entry, inverse: [{ ...renameBack, extra: true }] }, 'inverse.0');
    expectRejected(
      { ...entry, inverse: [{ type: 'moveStage', stageId: id(20), toIndex: -1 }] },
      'inverse.0.toIndex',
    );
  });

  it('rejects missing fields', () => {
    for (const key of [
      'seq',
      'at',
      'actor',
      'journeyId',
      'kind',
      'targetSeq',
      'commands',
      'inverse',
    ]) {
      expectRejected(without(entry, key), key);
    }
  });
});

describe('source of an applied suggestion (D25)', () => {
  const source: NonNullable<LogEntry['source']> = { kind: 'suggestion', suggestionId: id(100) };

  it('parses an entry that applies a suggestion and keeps it as given', () => {
    const sourced: LogEntry = { ...entry, source };
    expect(LogEntrySchema.parse(sourced)).toStrictEqual(sourced);
  });

  it('rejects a source of another kind', () => {
    expectRejected({ ...entry, source: { ...source, kind: 'branch' } }, 'source.kind');
  });

  it('rejects an unknown key in source', () => {
    expectRejected({ ...entry, source: { ...source, extra: 1 } }, 'source');
  });

  it('rejects a malformed suggestion id in source', () => {
    expectRejected(
      { ...entry, source: { ...source, suggestionId: id(100).toLowerCase() } },
      'source.suggestionId',
    );
  });
});

describe('source of a merge (D32)', () => {
  const source: NonNullable<LogEntry['source']> = { kind: 'decision', decisionId: id(105) };
  const suggestionSource: NonNullable<LogEntry['source']> = {
    kind: 'suggestion',
    suggestionId: id(100),
  };

  it('parses an entry a decision wrote and keeps it as given', () => {
    const sourced: LogEntry = { ...entry, source };
    expect(LogEntrySchema.parse(sourced)).toStrictEqual(sourced);
  });

  it('still parses an entry with no source, and one that applies a suggestion', () => {
    // M3's entries have no source; M2's and M3's suggestion entries have the first kind.
    expect(LogEntrySchema.parse(entry)).toStrictEqual(entry);
    expect(Object.hasOwn(LogEntrySchema.parse(entry), 'source')).toBe(false);
    const sourced: LogEntry = { ...entry, source: suggestionSource };
    expect(LogEntrySchema.parse(sourced)).toStrictEqual(sourced);
  });

  it('rejects a malformed decision id in source', () => {
    expectRejected(
      { ...entry, source: { ...source, decisionId: id(105).toLowerCase() } },
      'source.decisionId',
    );
    expectRejected({ ...entry, source: { kind: 'decision' } }, 'source.decisionId');
  });

  it('rejects an unknown key in a decision source', () => {
    expectRejected({ ...entry, source: { ...source, extra: 1 } }, 'source');
  });

  it('rejects a source that mixes the two kinds', () => {
    expectRejected({ ...entry, source: { ...source, suggestionId: id(100) } }, 'source');
    expectRejected({ ...entry, source: { ...suggestionSource, decisionId: id(105) } }, 'source');
    expectRejected({ ...entry, source: { kind: 'suggestion', decisionId: id(105) } }, 'source');
  });
});

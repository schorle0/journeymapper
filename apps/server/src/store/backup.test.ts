import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { StatementSync } from 'node:sqlite';

import { LOCAL_USER } from '@journeymapper/model';
import type { Actor, AnyCommand, Command, Id, Suggestion } from '@journeymapper/model';
import { fixtureId, IDS, smallJourneyCommands } from '@journeymapper/model/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { jpegBytes, pngBytes, webpBytes } from '../http/testing.js';
import { loadSeed } from '../seed/load.js';
import type { LoadedSeed } from '../seed/load.js';
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BlueprintStore,
  restoreBackup,
  SCHEMA_VERSION,
} from './index.js';
import type { Backup, RestoreSummary } from './index.js';
import { TABLES } from './schema.js';

// Tests for the JSON backup (PACKAGING-CONTRACT 3.1, 3.2 and 7, VISUAL-CONTRACT 4.3): what
// `exportBackup` writes, against the rows read by hand; round trips through `restoreBackup` for
// an empty database, the seed, and the seed after every kind of write, pictures included; a
// backup at schema 3 and one at schema 4 (format 1, no pictures) that restore and migrate; the
// pictures table's bytes as base64 and the drawings left out; and every refusal, each of which
// leaves no file behind.

const NOW = '2026-10-17T12:00:00.000Z';
const EXPORTED_AT = '2026-10-21T08:00:00.000Z';
const LATER = '2026-10-22T08:00:00.000Z';

const CLAUDE: Actor = { kind: 'assistant', client: 'claude-code' };
/** Builds structure in tests, so the person's undo stack starts empty. */
const SETUP: Actor = { kind: 'assistant', client: 'test-setup' };

const DOESNT_REPLAY =
  "The backup's command log doesn't give the state it holds, so nothing was restored.";

/** The contract's tables, in its order (3.1). */
const CONTRACT_TABLES = [
  'meta',
  'command_log',
  'services',
  'journeys',
  'suggestions',
  'versions',
  'branches',
  'branch_discards',
  'proposals',
  'decisions',
  'investigations',
  'board_narratives',
  'gap_labels',
  'pictures',
];

/** The columns that hold JSON text, as the contract lists them: these, and every table's `data`. */
const JSON_COLUMNS: Record<string, string[] | undefined> = {
  command_log: ['actor', 'commands', 'inverse', 'source'],
  journeys: ['draft', 'records'],
};

function isJsonColumn(table: string, column: string): boolean {
  return column === 'data' || (JSON_COLUMNS[table] ?? []).includes(column);
}

/**
 * A board summary in characters JSON and SQLite treat specially: quotes, a backslash, a line
 * break, a tab, NUL, accents, an emoji and a lone surrogate, which JSON writes as an escape.
 */
const AWKWARD_TEXT = 'Version 2 is "out" \\ for Zoë\n\tand 🚑, NUL \u0000, half \ud83d.';

/** An independent SHA-256 of the bytes, to name the pictures by hand. */
function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The images `busyStore` adds: one of each type, with every byte value among them. */
const BUSY_PICTURES = [
  { mime: 'image/png', bytes: pngBytes(2000) },
  { mime: 'image/jpeg', bytes: jpegBytes(900) },
  { mime: 'image/webp', bytes: webpBytes(700) },
] as const;

/** The key of the drawing `busyStore` caches, which no backup holds. */
const BUSY_RENDER_KEY = '0123456789abcdef'.repeat(4);

/** A distinct, valid time for each step of a test, after everything the seed writes. */
function time(n: number): string {
  return new Date(Date.UTC(2026, 9, 21, 9, 0, 0) + n * 1000).toISOString();
}

/** The value of a store call or a restore that must succeed. */
function must<T>(
  result: { ok: true; value: T } | { ok: false; error: { code: string; message: string } },
): T {
  if (!result.ok) {
    throw new Error(`Expected success, got ${result.error.code}: ${result.error.message}`);
  }
  return result.value;
}

/** Fresh ids from a counter. */
function idSource(start: number): () => Id {
  let next = start;
  return () => {
    const id = fixtureId(next);
    next += 1;
    return id;
  };
}

function describedAs(elementId: Id, description: string): Command {
  return { type: 'updateElement', elementId, patch: { description } };
}

function keyOf(seeded: LoadedSeed, record: 'journeyIds' | 'versionIds', key: string): Id {
  const id = seeded[record][key];
  if (id === undefined) {
    throw new Error(`Expected the seed to have ${record}.${key}.`);
  }
  return id;
}

/** The store loaded with the demo seed. */
function seededStore(path: string): { store: BlueprintStore; seeded: LoadedSeed } {
  const store = BlueprintStore.open(path);
  return { store, seeded: must(loadSeed(store, { now: NOW })) };
}

/**
 * The seed after every kind of write the store has: undo and redo, suggestions accepted (one for
 * a new journey), partly accepted, rejected and pending, branches recorded, saved, shared and
 * discarded, a gap label, the seed's open proposal merged into version 2 with its decision, a
 * declined proposal, one sent to an investigation, one edited and left open, an investigation
 * moved on, and board summaries written and cleared.
 */
function busyStore(path: string): BlueprintStore {
  const { store, seeded } = seededStore(path);
  const frailty = keyOf(seeded, 'journeyIds', 'frailty');
  const medicines = keyOf(seeded, 'journeyIds', 'medicines');
  const version = store.getVersion(keyOf(seeded, 'versionIds', 'frailty'));
  if (version === undefined) {
    throw new Error('Expected the seed to release version 1 of the frailty journey.');
  }
  const elements = Object.keys(version.snapshot.elements).sort();
  const element = (index: number): Id => {
    const id = elements[index];
    if (id === undefined) {
      throw new Error(`Expected version 1 to have at least ${index + 1} elements.`);
    }
    return id;
  };

  // Undo and redo, leaving one change that can be redone.
  must(store.execute(frailty, [describedAs(element(0), 'Ring home first.')], LOCAL_USER, time(1)));
  must(store.undo(frailty, LOCAL_USER, time(2)));
  must(store.redo(frailty, LOCAL_USER, time(3)));
  must(store.execute(frailty, [describedAs(element(1), 'Ask the family.')], LOCAL_USER, time(4)));
  must(store.undo(frailty, LOCAL_USER, time(5)));

  // Suggestions: accepted, partly accepted, for a new journey, rejected and pending.
  const suggestion = (
    id: Id,
    commands: Command[],
    createdAt: string,
    target: Suggestion['target'] = { kind: 'draft' },
    journeyId: Id = frailty,
  ): Suggestion => ({
    id,
    journeyId,
    target,
    commands,
    summary: commands.map((_, index) => `Line ${index + 1}`),
    source: CLAUDE,
    sourceText: 'From the ward huddle notes.',
    status: 'pending',
    createdAt,
  });
  const [accepted, partly, newJourney, rejected, pending] = [1, 2, 3, 4, 5].map((n) =>
    fixtureId(8000 + n),
  ) as [Id, Id, Id, Id, Id];
  must(
    store.fileSuggestion(
      suggestion(
        accepted,
        [describedAs(element(2), 'Check twice.'), describedAs(element(3), 'Write it down.')],
        time(10),
      ),
    ),
  );
  must(store.acceptSuggestion(accepted, [0, 1], LOCAL_USER, time(11)));
  must(
    store.fileSuggestion(
      suggestion(
        partly,
        [describedAs(element(4), 'Call ahead.'), describedAs(element(5), 'Book transport.')],
        time(12),
      ),
    ),
  );
  must(store.acceptSuggestion(partly, [1], LOCAL_USER, time(13)));
  const structure = smallJourneyCommands.filter(
    (cmd) => cmd.type === 'addStage' || cmd.type === 'addLane',
  );
  must(
    store.fileSuggestion(
      suggestion(
        newJourney,
        structure,
        time(14),
        { kind: 'newJourney', serviceId: seeded.serviceId, name: 'Transport home' },
        fixtureId(8100),
      ),
    ),
  );
  must(store.acceptSuggestion(newJourney, [...structure.keys()], LOCAL_USER, time(15)));
  must(store.fileSuggestion(suggestion(rejected, [describedAs(element(6), 'No.')], time(16))));
  must(store.rejectSuggestion(rejected, LOCAL_USER, time(17)));
  must(store.fileSuggestion(suggestion(pending, [describedAs(element(7), 'Maybe.')], time(18))));

  // Branches: recorded and saved privately, shared, discarded, and a new one recorded by Claude.
  const [porter, driver, cleaner] = [1, 2, 3].map((n) => fixtureId(8200 + n)) as [Id, Id, Id];
  const account = (authorRole: string): { journeyId: Id; authorRole: string; text: string } => ({
    journeyId: frailty,
    authorRole,
    text: `How the work goes for the ${authorRole.toLowerCase()}.`,
  });
  must(store.saveAccount(account('Porter'), LOCAL_USER, time(20), porter));
  must(
    store.recordBranch(
      { branchId: porter, commands: [describedAs(element(6), 'The porter waits.')] },
      CLAUDE,
      time(21),
      idSource(8300),
    ),
  );
  must(store.setBranchStatus(porter, 'private', LOCAL_USER));
  must(store.saveAccount(account('Driver'), LOCAL_USER, time(22), driver));
  must(store.appendBranchCommands(driver, [describedAs(element(7), 'Book the car.')], LOCAL_USER));
  must(store.setBranchStatus(driver, 'shared', LOCAL_USER));
  must(store.saveAccount(account('Cleaner'), LOCAL_USER, time(23), cleaner));
  must(store.discardBranch(cleaner, LOCAL_USER));
  must(
    store.recordBranch(
      {
        journeyId: frailty,
        authorRole: 'Receptionist',
        account: { text: 'I book the follow-up.' },
        commands: [describedAs(element(8), 'Book the follow-up.')],
      },
      CLAUDE,
      time(24),
      idSource(8310),
    ),
  );

  // The decision flow: a gap label, then the seed's open proposal merged into version 2.
  const investigation = store.getInvestigation(seeded.flow.investigationId);
  if (investigation?.gapId === undefined) {
    throw new Error("Expected the seed's investigation to be on a gap.");
  }
  must(
    store.labelGaps(
      frailty,
      [{ gapId: investigation.gapId, label: 'Who checks the medicines' }],
      CLAUDE,
      time(30),
    ),
  );
  must(
    store.decideProposal(
      seeded.flow.proposalIds.open,
      { outcome: 'merge', rationale: 'The accounts agree.', loop: 'double', note: 'Merged.' },
      LOCAL_USER,
      time(31),
      idSource(8400),
    ),
  );
  const file = (title: string, elementId: Id, at: string, start: number): Id =>
    must(
      store.fileProposal(
        {
          journeyId: frailty,
          title,
          rationale: `Because ${title.toLowerCase()}.`,
          source: { kind: 'assistant' },
          commands: [describedAs(elementId, title)],
          evidenceIds: [],
        },
        CLAUDE,
        at,
        idSource(start),
      ),
    ).proposal.id;
  const declined = file('Ring the pharmacy', element(9), time(32), 8500);
  must(
    store.decideProposal(
      declined,
      { outcome: 'decline', rationale: 'The pharmacy rings us.', loop: 'single' },
      LOCAL_USER,
      time(33),
      idSource(8510),
    ),
  );
  const investigated = file('Ring the GP', element(10), time(34), 8520);
  must(
    store.decideProposal(
      investigated,
      {
        outcome: 'investigate',
        rationale: 'We need to know first.',
        loop: 'double',
        investigation: { hypothesis: 'The GP already rings.', ownerRole: 'GP' },
      },
      LOCAL_USER,
      time(35),
      idSource(8530),
    ),
  );
  const edited = file('Ring the carers', element(11), time(36), 8540);
  must(store.editProposal(edited, { title: 'Ring the home carers' }, time(37)));
  must(store.setInvestigationStatus(seeded.flow.investigationId, 'reporting'));
  must(store.setNarrative(frailty, AWKWARD_TEXT, CLAUDE, time(38)));
  must(store.setNarrative(medicines, 'Nothing new.', CLAUDE, time(39)));
  must(store.clearNarrative(medicines));

  // Pictures: an image of each type, and a drawing, which a backup leaves out.
  for (const [index, picture] of BUSY_PICTURES.entries()) {
    store.putPicture(picture.mime, picture.bytes, time(40 + index));
  }
  store.putRender(BUSY_RENDER_KEY, pngBytes(500, 9), '1', time(43));
  return store;
}

/** Everything the store holds, as its own reads give it, revs included. */
function everything(store: BlueprintStore): unknown {
  const state = store.state();
  return {
    log: store.readLog(),
    state,
    suggestions: store.suggestionsSince(0),
    suggestionsRev: store.suggestionsRev(),
    branches: store.branchesSince(0),
    discards: store.discardedBranchesSince(0),
    branchesRev: store.branchesRev(),
    proposals: store.listProposals(),
    decisions: store.listDecisions(),
    investigations: store.listInvestigations(),
    narratives: store.listNarratives(),
    labels: store.listGapLabels(),
    flowRev: store.flowRev(),
    pictures: BUSY_PICTURES.map((picture) => store.getPicture(sha256(picture.bytes))),
    undo: Object.keys(state.journeys).map((id) => [
      store.canUndo(id, LOCAL_USER),
      store.canRedo(id, LOCAL_USER),
    ]),
  };
}

/** What a restore of this store's backup should report, counted from the store's own reads. */
function countsOf(store: BlueprintStore): RestoreSummary['counts'] {
  const state = store.state();
  return {
    journeys: Object.keys(state.journeys).length,
    versions: Object.keys(state.versions).length,
    branches: store.listBranches().length,
    suggestions: store.listSuggestions().length,
    proposals: store.listProposals().length,
    decisions: store.listDecisions().length,
    investigations: store.listInvestigations().length,
  };
}

/**
 * A backup read by hand from the file at `path`: every table it has, in the contract's order,
 * each row by primary key, with the contract's JSON columns parsed and the bytes in base64.
 * `renders` is not a contract table, so it is never read.
 */
function backupByHand(
  path: string,
  schemaVersion: number,
  exportedAt: string,
  formatVersion: number,
): unknown {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const present = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => row.name),
    );
    const tables: Record<string, unknown[]> = {};
    for (const table of CONTRACT_TABLES.filter((name) => present.has(name))) {
      const key = db
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .find((column) => column.pk === 1)?.name;
      if (typeof key !== 'string') {
        throw new Error(`Expected the table ${table} to have a primary key.`);
      }
      tables[table] = db
        .prepare(`SELECT * FROM ${table} ORDER BY ${key}`)
        .all()
        .map((row) =>
          Object.fromEntries(
            Object.entries(row).map(([column, value]) => [
              column,
              typeof value === 'string' && isJsonColumn(table, column)
                ? (JSON.parse(value) as unknown)
                : value instanceof Uint8Array
                  ? Buffer.from(value).toString('base64')
                  : value,
            ]),
          ),
        );
    }
    return { format: 'journeymapper-backup', formatVersion, schemaVersion, exportedAt, tables };
  } finally {
    db.close();
  }
}

/** The file text the route and the app save: two-space indentation and a final newline. */
function fileText(backup: unknown): string {
  return `${JSON.stringify(backup, null, 2)}\n`;
}

/** The `meta` rows of the file at `path`, read by hand. */
function metaOf(path: string): unknown[] {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db
      .prepare('SELECT key, value FROM meta ORDER BY key')
      .all()
      .map((row) => ({ ...row }));
  } finally {
    db.close();
  }
}

/** How many rows the table of the file at `path` holds, counted by hand. */
function countRows(path: string, table: string): number {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return Number(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count);
  } finally {
    db.close();
  }
}

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'journeymapper-backup-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

// --- Exporting ---------------------------------------------------------------------------------

describe('BlueprintStore: exportBackup', () => {
  it('lists every table the schema creates, in the contract order', () => {
    expect(TABLES.map((table) => table.name)).toStrictEqual(CONTRACT_TABLES);
    const path = join(dir, 'blueprint.sqlite');
    BlueprintStore.open(path).close();
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const created = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .all()
        .map((row) => row.name);
      // The drawings' cache is created, but it is not a table of the backup.
      expect(created).toStrictEqual([...CONTRACT_TABLES, 'renders'].sort());
      expect(CONTRACT_TABLES).not.toContain('renders');
      // The JSON columns the store reads and writes are the contract's, and they exist.
      for (const table of TABLES) {
        const info = db.prepare(`PRAGMA table_info(${table.name})`).all();
        const columns = info.map((column) => String(column.name));
        expect(Object.keys(table.json).sort(), table.name).toStrictEqual(
          columns.filter((column) => isJsonColumn(table.name, column)).sort(),
        );
        // The columns that hold bytes are the ones the backup writes as base64.
        expect(table.base64 ?? [], table.name).toStrictEqual(
          info.filter((column) => column.type === 'BLOB').map((column) => String(column.name)),
        );
        expect(columns, table.name).toContain(table.key);
      }
    } finally {
      db.close();
    }
  });

  it('holds exactly the rows SQLite holds, read by hand, for the busy seed', () => {
    const path = join(dir, 'blueprint.sqlite');
    const store = busyStore(path);
    try {
      const backup = store.exportBackup(EXPORTED_AT);
      expect(backup).toStrictEqual(
        backupByHand(path, SCHEMA_VERSION, EXPORTED_AT, BACKUP_FORMAT_VERSION),
      );
      expect(backup.format).toBe(BACKUP_FORMAT);
      expect(backup.formatVersion).toBe(BACKUP_FORMAT_VERSION);
      expect(BACKUP_FORMAT_VERSION).toBe(2);
      expect(Object.keys(backup)).toStrictEqual([
        'format',
        'formatVersion',
        'schemaVersion',
        'exportedAt',
        'tables',
      ]);
      expect(Object.keys(backup.tables)).toStrictEqual(CONTRACT_TABLES);
      // Something in every table, so the round trip below covers each one.
      for (const table of CONTRACT_TABLES) {
        expect(backup.tables[table as keyof Backup['tables']].length, table).toBeGreaterThan(0);
      }
      expect(backup.tables.meta).toStrictEqual([
        { key: 'flow_rev', value: String(store.flowRev()) },
        { key: 'schema_version', value: String(SCHEMA_VERSION) },
      ]);
    } finally {
      store.close();
    }
  });

  it('parses the JSON columns, keeps NULL as null and lists rows in primary key order', () => {
    const store = busyStore(':memory:');
    try {
      const backup = store.exportBackup(EXPORTED_AT);
      const first = backup.tables.command_log[0];
      expect(Array.isArray(first?.commands)).toBe(true);
      expect(first?.commands).toStrictEqual(store.readLog()[0]?.commands);
      expect(first?.source).toBeNull();
      expect(backup.tables.command_log.some((row) => row.source !== null)).toBe(true);
      expect(backup.tables.command_log.some((row) => row.journey_id === null)).toBe(true);
      for (const table of TABLES) {
        const rows: Record<string, unknown>[] = backup.tables[table.name];
        for (const row of rows) {
          for (const [column, kind] of Object.entries(table.json)) {
            const value = row[column];
            if (value !== null) {
              expect(kind === 'array' ? Array.isArray(value) : typeof value, column).toBe(
                kind === 'array' ? true : 'object',
              );
            }
          }
        }
        const keys = rows.map((row) => row[table.key]);
        const sorted = [...keys].sort((left, right) =>
          typeof left === 'number' && typeof right === 'number'
            ? left - right
            : String(left) < String(right)
              ? -1
              : 1,
        );
        expect(keys, table.name).toStrictEqual(sorted);
        expect(new Set(keys).size, table.name).toBe(keys.length);
      }
      expect(backup.tables.command_log.map((row) => row.seq)).toStrictEqual(
        store.readLog().map((entry) => entry.seq),
      );
    } finally {
      store.close();
    }
  });

  it('is deterministic, and the file text parses back to an equal object', () => {
    const store = busyStore(':memory:');
    try {
      const backup = store.exportBackup(EXPORTED_AT);
      const text = fileText(backup);
      expect(text.endsWith('}\n')).toBe(true);
      expect(text.split('\n')[1]).toBe('  "format": "journeymapper-backup",');
      expect(JSON.parse(text)).toStrictEqual(backup);
      expect(fileText(store.exportBackup(EXPORTED_AT))).toBe(text);
    } finally {
      store.close();
    }
  });

  it('refuses a time that is not an ISO datetime', () => {
    const store = BlueprintStore.open(':memory:');
    try {
      expect(() => store.exportBackup('yesterday')).toThrow(
        'The time "yesterday" isn\'t valid. Send an ISO 8601 datetime in UTC, ' +
          'for example 2026-10-17T12:00:00.000Z.',
      );
    } finally {
      store.close();
    }
  });

  it('reads every table in one transaction, so no other write can commit halfway', () => {
    const path = join(dir, 'blueprint.sqlite');
    const { store } = seededStore(path);
    // Another connection with no busy timeout: a commit it can't make fails at once.
    const other = new DatabaseSync(path);
    const attempts: string[] = [];
    const prepare = Object.getOwnPropertyDescriptor(DatabaseSync.prototype, 'prepare')?.value as (
      this: DatabaseSync,
      sql: string,
    ) => StatementSync;
    const spy = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (
      this: DatabaseSync,
      sql: string,
    ) {
      // Halfway: the log has been read, the services are next.
      if (this !== other && sql.startsWith('SELECT * FROM services')) {
        try {
          other.exec("INSERT INTO meta (key, value) VALUES ('halfway', 'yes')");
          attempts.push('committed');
        } catch (error) {
          attempts.push(error instanceof Error ? error.message : String(error));
        }
      }
      return prepare.call(this, sql);
    });
    try {
      const backup = store.exportBackup(EXPORTED_AT);
      expect(attempts).toStrictEqual(['database is locked']);
      expect(backup.tables.meta.map((each) => each.key)).not.toContain('halfway');
      spy.mockRestore();
      // Once the backup is written, the same write goes through.
      other.exec("INSERT INTO meta (key, value) VALUES ('after', 'yes')");
      expect(store.exportBackup(LATER).tables.meta.map((each) => each.key)).toContain('after');
    } finally {
      spy.mockRestore();
      other.close();
      store.close();
    }
  });

  it('fails with a plain error on a corrupt row, and leaves no transaction open', () => {
    const path = join(dir, 'blueprint.sqlite');
    const { store, seeded } = seededStore(path);
    const frailty = keyOf(seeded, 'journeyIds', 'frailty');
    const other = BlueprintStore.open(path);
    try {
      const raw = new DatabaseSync(path);
      raw.prepare("UPDATE command_log SET commands = 'not json' WHERE seq = 2").run();
      raw.close();
      expect(() => store.exportBackup(EXPORTED_AT)).toThrow(
        "The command_log row 2 is corrupt: the column commands doesn't hold valid JSON.",
      );
      // The read transaction was rolled back, so its lock is gone: another connection writes,
      // and so does this one.
      must(other.setNarrative(frailty, 'From the other connection.', CLAUDE, time(1)));
      must(store.setNarrative(frailty, 'From this one.', CLAUDE, time(2)));
      expect(other.getNarrative(frailty)?.text).toBe('From this one.');
    } finally {
      other.close();
      store.close();
    }
  });
});

// --- Round trips -------------------------------------------------------------------------------

/**
 * Backs the store up, writes the file text and parses it back, restores that into a new file,
 * and checks the contract's round trip: the restored store's backup is the same document apart
 * from `exportedAt`, and every read of the store gives what the original's does.
 */
function roundTrip(store: BlueprintStore): Backup {
  const first = store.exportBackup(EXPORTED_AT);
  const path = join(dir, 'restored', 'blueprint.sqlite');
  const result = restoreBackup(JSON.parse(fileText(first)) as unknown, path);
  expect(result).toStrictEqual({ ok: true, value: { path, counts: countsOf(store) } });
  // Only the restored file is left: no temporary file, no journal.
  expect(readdirSync(join(dir, 'restored'))).toStrictEqual(['blueprint.sqlite']);

  const restored = BlueprintStore.open(path);
  try {
    const second = restored.exportBackup(LATER);
    expect(second.exportedAt).toBe(LATER);
    expect({ ...second, exportedAt: EXPORTED_AT }).toStrictEqual(first);
    expect(everything(restored)).toStrictEqual(everything(store));
    expect(restored.rebuild()).toStrictEqual(restored.state());
    // The drawings are a cache the backup leaves out, so a restore starts with none.
    expect(restored.getRender(BUSY_RENDER_KEY)).toBeUndefined();
  } finally {
    restored.close();
  }
  expect(countRows(path, 'renders')).toBe(0);
  expect(metaOf(path)).toStrictEqual(first.tables.meta);
  return first;
}

describe('restoreBackup: round trips', () => {
  it('restores an empty database', () => {
    const store = BlueprintStore.open(':memory:');
    try {
      const backup = roundTrip(store);
      expect(backup.tables.meta).toStrictEqual([
        { key: 'schema_version', value: String(SCHEMA_VERSION) },
      ]);
      expect(Object.values(backup.tables).slice(1)).toStrictEqual(
        CONTRACT_TABLES.slice(1).map(() => []),
      );
    } finally {
      store.close();
    }
  });

  it('restores the seed', () => {
    const { store } = seededStore(':memory:');
    try {
      roundTrip(store);
      expect(countsOf(store)).toStrictEqual({
        journeys: 2,
        versions: 3,
        branches: 4,
        suggestions: 0,
        proposals: 2,
        decisions: 1,
        investigations: 1,
      });
    } finally {
      store.close();
    }
  });

  it('restores the seed after every kind of write, flow revs and discards included', () => {
    const store = busyStore(':memory:');
    try {
      const backup = roundTrip(store);
      expect(backup.tables.branch_discards).toHaveLength(1);
      expect(
        backup.tables.board_narratives.map((each) => (each.data as { text: string }).text),
      ).toStrictEqual([AWKWARD_TEXT]);
      expect(backup.tables.meta.find((row) => row.key === 'flow_rev')?.value).toBe(
        String(store.flowRev()),
      );
      expect(countsOf(store)).toStrictEqual({
        journeys: 3,
        versions: 4,
        branches: 7,
        suggestions: 5,
        proposals: 5,
        decisions: 4,
        investigations: 2,
      });
      expect(
        store
          .listSuggestions()
          .map((each) => each.status)
          .sort(),
      ).toStrictEqual(['accepted', 'accepted', 'partly', 'pending', 'rejected']);
    } finally {
      store.close();
    }
  });

  it('restores into a folder that does not exist yet, and the restored store takes writes', () => {
    const { store, seeded } = seededStore(':memory:');
    try {
      const path = join(dir, 'a', 'b', 'blueprint.sqlite');
      must(restoreBackup(store.exportBackup(EXPORTED_AT), path));
      const restored = BlueprintStore.open(path);
      try {
        const frailty = keyOf(seeded, 'journeyIds', 'frailty');
        must(restored.setNarrative(frailty, 'After the restore.', CLAUDE, time(1)));
        expect(restored.flowRev()).toBe(store.flowRev() + 1);
        expect(restored.canUndo(frailty, LOCAL_USER)).toBe(true);
        must(restored.undo(frailty, LOCAL_USER, time(2)));
        expect(restored.rebuild()).toStrictEqual(restored.state());
      } finally {
        restored.close();
      }
    } finally {
      store.close();
    }
  });
});

// --- Pictures in the backup (VISUAL-CONTRACT 4.3) ----------------------------------------------

describe('the backup and the pictures', () => {
  it('holds each image once, in primary key order, with its bytes in base64', () => {
    const store = busyStore(':memory:');
    try {
      const { pictures } = store.exportBackup(EXPORTED_AT).tables;
      const expected = BUSY_PICTURES.map((picture, index) => ({
        id: sha256(picture.bytes),
        mime: picture.mime,
        bytes: picture.bytes.toString('base64'),
        created_at: time(40 + index),
      })).sort((left, right) => (left.id < right.id ? -1 : 1));
      expect(pictures).toStrictEqual(expected);
      // The columns are the table's own, in its order, and the id names the bytes.
      expect(Object.keys(pictures[0] ?? {})).toStrictEqual(['id', 'mime', 'bytes', 'created_at']);
      for (const row of pictures) {
        expect(row.id).toBe(sha256(Buffer.from(row.bytes as string, 'base64')));
      }
    } finally {
      store.close();
    }
  });

  it('leaves the drawings out, as a table and as text', () => {
    const store = busyStore(':memory:');
    try {
      expect(store.getRender(BUSY_RENDER_KEY)?.kitVersion).toBe('1');
      const backup = store.exportBackup(EXPORTED_AT);
      const text = fileText(backup);
      expect(Object.keys(backup.tables)).not.toContain('renders');
      expect(text).not.toContain(BUSY_RENDER_KEY);
      expect(text).not.toContain(pngBytes(500, 9).toString('base64'));
      expect(text).not.toContain('kit_version');
    } finally {
      store.close();
    }
  });

  it('has an empty pictures list for a database with none', () => {
    const store = BlueprintStore.open(':memory:');
    try {
      expect(store.exportBackup(EXPORTED_AT).tables.pictures).toStrictEqual([]);
    } finally {
      store.close();
    }
  });

  it('restores every byte of every image with its type and time, and no drawing', () => {
    const store = busyStore(':memory:');
    try {
      const path = join(dir, 'restored.sqlite');
      must(restoreBackup(JSON.parse(fileText(store.exportBackup(EXPORTED_AT))) as unknown, path));
      expect(countRows(path, 'pictures')).toBe(3);
      expect(countRows(path, 'renders')).toBe(0);
      const restored = BlueprintStore.open(path);
      try {
        for (const [index, picture] of BUSY_PICTURES.entries()) {
          const got = restored.getPicture(sha256(picture.bytes));
          expect(got?.mime).toBe(picture.mime);
          expect(got?.createdAt).toBe(time(40 + index));
          expect(Buffer.from(got?.bytes ?? []).equals(picture.bytes)).toBe(true);
        }
        expect(restored.getRender(BUSY_RENDER_KEY)).toBeUndefined();
        // The restored store takes a drawing again.
        restored.putRender(BUSY_RENDER_KEY, pngBytes(500, 9), '1', time(60));
        expect(restored.getRender(BUSY_RENDER_KEY)?.createdAt).toBe(time(60));
      } finally {
        restored.close();
      }
    } finally {
      store.close();
    }
  });
});

// --- A backup from schema 4 --------------------------------------------------------------------

/**
 * A file as schema 4 left it: the busy store's file without the two tables schema 5 adds, and
 * at version 4. Schema 5 only adds tables, so what is left is exactly what schema 4 wrote.
 */
function writeVersion4File(sourcePath: string, path: string): void {
  copyFileSync(sourcePath, path);
  const db = new DatabaseSync(path);
  try {
    db.exec('DROP TABLE pictures; DROP TABLE renders;');
    db.exec("UPDATE meta SET value = '4' WHERE key = 'schema_version'");
  } finally {
    db.close();
  }
}

describe('restoreBackup: a backup from schema 4 (format 1, no pictures)', () => {
  it('restores, migrates to the current schema and starts with no pictures and no drawings', () => {
    const sourcePath = join(dir, 'source.sqlite');
    busyStore(sourcePath).close();
    const v4Path = join(dir, 'v4.sqlite');
    writeVersion4File(sourcePath, v4Path);

    // The schema 4 file backed up by hand, as format 1 wrote it: every table but pictures.
    const backup = backupByHand(v4Path, 4, EXPORTED_AT, 1) as Backup;
    expect(backup.formatVersion).toBe(1);
    expect(backup.schemaVersion).toBe(4);
    expect(Object.keys(backup.tables)).toStrictEqual(
      CONTRACT_TABLES.filter((name) => name !== 'pictures'),
    );
    expect(backup.tables.meta.find((row) => row.key === 'schema_version')?.value).toBe('4');

    const original = BlueprintStore.open(sourcePath);
    const path = join(dir, 'restored.sqlite');
    try {
      const result = restoreBackup(JSON.parse(fileText(backup)) as unknown, path);
      expect(result).toStrictEqual({ ok: true, value: { path, counts: countsOf(original) } });
      expect(readdirSync(dir).sort()).toStrictEqual([
        'restored.sqlite',
        'source.sqlite',
        'v4.sqlite',
      ]);
      expect(metaOf(path)).toStrictEqual(
        backup.tables.meta.map((row) =>
          row.key === 'schema_version' ? { ...row, value: String(SCHEMA_VERSION) } : row,
        ),
      );
      expect(countRows(path, 'pictures')).toBe(0);
      expect(countRows(path, 'renders')).toBe(0);

      // Everything the old backup held is back; the pictures the busy store added are not.
      const restored = BlueprintStore.open(path);
      try {
        expect(everything(restored)).toStrictEqual({
          ...(everything(original) as Record<string, unknown>),
          pictures: BUSY_PICTURES.map(() => undefined),
        });
        const again = restored.exportBackup(LATER);
        expect(again.formatVersion).toBe(BACKUP_FORMAT_VERSION);
        expect(again.schemaVersion).toBe(SCHEMA_VERSION);
        expect(again.tables.pictures).toStrictEqual([]);
        // The migrated tables work, and the next backup round trips.
        restored.putPicture('image/png', pngBytes(40), time(70));
        restored.putRender(BUSY_RENDER_KEY, pngBytes(40), '1', time(71));
        roundTrip(restored);
      } finally {
        restored.close();
      }
    } finally {
      original.close();
    }
  });

  it('takes the pictures table listed with no rows, and refuses it with rows', () => {
    const sourcePath = join(dir, 'source.sqlite');
    busyStore(sourcePath).close();
    const v4Path = join(dir, 'v4.sqlite');
    writeVersion4File(sourcePath, v4Path);
    const backup = backupByHand(v4Path, 4, EXPORTED_AT, 1) as Backup;

    const listed = { ...backup, tables: { ...backup.tables, pictures: [] } };
    must(restoreBackup(listed, join(dir, 'listed.sqlite')));

    const withRows = {
      ...backup,
      tables: { ...backup.tables, pictures: [{ id: 'x' }] },
    };
    const before = readdirSync(dir).sort();
    expect(restoreBackup(withRows, join(dir, 'refused.sqlite'))).toStrictEqual({
      ok: false,
      error: {
        code: 'BAD_BACKUP',
        message:
          "This file isn't a journeymapper backup: tables.pictures has rows, but schema 4 " +
          'has no pictures.',
      },
    });
    expect(readdirSync(dir).sort()).toStrictEqual(before);
  });

  it('restores a format 2 backup of the seed, which has no pictures, as the same database', () => {
    const { store } = seededStore(':memory:');
    try {
      const backup = roundTrip(store);
      expect(backup.formatVersion).toBe(2);
      expect(backup.tables.pictures).toStrictEqual([]);
    } finally {
      store.close();
    }
  });
});

// --- A backup from schema 3 --------------------------------------------------------------------

/**
 * Schema version 3 exactly as M3 created it, copied here rather than taken from schema.ts, so
 * the test keeps restoring what an M3 database held even if the code changes.
 */
const VERSION_3_SCHEMA = `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE command_log (
    seq INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    journey_id TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('do', 'undo', 'redo')),
    target_seq INTEGER,
    commands TEXT NOT NULL,
    inverse TEXT NOT NULL
  );
  CREATE TABLE services (id TEXT PRIMARY KEY, data TEXT NOT NULL);
  CREATE TABLE journeys (id TEXT PRIMARY KEY, draft TEXT NOT NULL, records TEXT NOT NULL);
  ALTER TABLE command_log ADD COLUMN source TEXT;
  CREATE TABLE suggestions (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'partly', 'rejected')),
    created_at TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE,
    data TEXT NOT NULL
  );
  CREATE TABLE versions (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    number INTEGER NOT NULL,
    data TEXT NOT NULL,
    UNIQUE (journey_id, number)
  );
  CREATE TABLE branches (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    status TEXT NOT NULL CHECK (
      status IN ('pending', 'draft', 'private', 'shared', 'proposed', 'merged', 'declined')
    ),
    created_at TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE,
    data TEXT NOT NULL
  );
  CREATE TABLE branch_discards (
    id TEXT PRIMARY KEY,
    journey_id TEXT NOT NULL,
    rev INTEGER NOT NULL UNIQUE
  );
`;

const VERSION_3_TABLES = [
  'command_log',
  'services',
  'journeys',
  'suggestions',
  'versions',
  'branches',
  'branch_discards',
];

/**
 * A store with something in every M3 table, written as M3 could: the small fixture journey
 * released as version 1, an undo, an accepted and a pending suggestion, a shared branch and a
 * discarded one. No decision flow.
 */
function m3Store(path: string): BlueprintStore {
  const store = BlueprintStore.open(path);
  const { journey: journeyId, service: serviceId } = IDS;
  const { admissionCheck, assessFrailty } = IDS.elements;
  const setup: AnyCommand[] = [
    { type: 'createService', service: { id: serviceId, name: 'Frailty pathway', audience: 'All' } },
    { type: 'createJourney', journey: { id: journeyId, serviceId, name: 'Discharge' } },
  ];
  must(store.execute(null, setup, SETUP, time(0)));
  must(store.execute(journeyId, [...smallJourneyCommands], SETUP, time(1)));
  const versionId = fixtureId(200);
  must(
    store.execute(
      null,
      [
        {
          type: 'releaseVersion',
          version: { id: versionId, journeyId, number: 1, note: 'Version 1', releasedAt: time(2) },
        },
      ],
      SETUP,
      time(2),
    ),
  );
  must(store.execute(journeyId, [describedAs(admissionCheck, 'Ring first.')], LOCAL_USER, time(3)));
  must(store.undo(journeyId, LOCAL_USER, time(4)));
  const suggestion = (id: Id, createdAt: string): Suggestion => ({
    id,
    journeyId,
    target: { kind: 'draft' },
    commands: [describedAs(assessFrailty, `Suggested at ${createdAt}.`)],
    summary: ['Change the assessment'],
    source: CLAUDE,
    status: 'pending',
    createdAt,
  });
  must(store.fileSuggestion(suggestion(fixtureId(700), time(5))));
  must(store.acceptSuggestion(fixtureId(700), [0], LOCAL_USER, time(6)));
  must(store.fileSuggestion(suggestion(fixtureId(701), time(7))));
  must(
    store.insertBranch({
      id: fixtureId(301),
      journeyId,
      baseVersionId: versionId,
      author: CLAUDE,
      authorRole: 'GP',
      showName: false,
      account: { text: 'I ring the family first.' },
      commands: [describedAs(admissionCheck, 'Ring the family first.')],
      status: 'shared',
      createdAt: time(8),
    }),
  );
  must(
    store.saveAccount(
      { journeyId, authorRole: 'Porter', text: 'I wait.' },
      LOCAL_USER,
      time(9),
      fixtureId(302),
    ),
  );
  must(store.discardBranch(fixtureId(302), LOCAL_USER));
  return store;
}

/** Copies every M3 row of the store at `sourcePath` into a new file with the version 3 schema. */
function writeVersion3File(sourcePath: string, path: string): void {
  const db = new DatabaseSync(path);
  try {
    db.exec(VERSION_3_SCHEMA);
    db.exec("INSERT INTO meta (key, value) VALUES ('schema_version', '3')");
    db.prepare('ATTACH DATABASE ? AS source').run(sourcePath);
    for (const table of VERSION_3_TABLES) {
      db.exec(`INSERT INTO ${table} SELECT * FROM source.${table}`);
    }
    db.exec('DETACH DATABASE source');
  } finally {
    db.close();
  }
}

describe('restoreBackup: a backup from schema 3', () => {
  it('restores, migrates to the current schema and keeps every row', () => {
    const sourcePath = join(dir, 'source.sqlite');
    const source = m3Store(sourcePath);
    source.close();
    const m3Path = join(dir, 'm3.sqlite');
    writeVersion3File(sourcePath, m3Path);

    // The schema 3 file backed up by hand: its eight tables and nothing of the decision flow.
    const backup = backupByHand(m3Path, 3, EXPORTED_AT, 1) as Backup;
    expect(Object.keys(backup.tables)).toStrictEqual(['meta', ...VERSION_3_TABLES]);
    expect(backup.tables.meta).toStrictEqual([{ key: 'schema_version', value: '3' }]);
    expect(backup.tables.branch_discards).toHaveLength(1);
    expect(backup.tables.command_log.some((row) => row.source !== null)).toBe(true);

    const path = join(dir, 'restored.sqlite');
    const result = restoreBackup(JSON.parse(fileText(backup)) as unknown, path);
    expect(result).toStrictEqual({
      ok: true,
      value: {
        path,
        counts: {
          journeys: 1,
          versions: 1,
          branches: 1,
          suggestions: 2,
          proposals: 0,
          decisions: 0,
          investigations: 0,
        },
      },
    });
    expect(readdirSync(dir).sort()).toStrictEqual([
      'm3.sqlite',
      'restored.sqlite',
      'source.sqlite',
    ]);
    expect(metaOf(path)).toStrictEqual([{ key: 'schema_version', value: String(SCHEMA_VERSION) }]);

    // The restored file holds exactly what the store the M3 file came from holds.
    const original = BlueprintStore.open(sourcePath);
    const restored = BlueprintStore.open(path);
    try {
      expect(everything(restored)).toStrictEqual(everything(original));
      expect({ ...restored.exportBackup(LATER), exportedAt: EXPORTED_AT }).toStrictEqual(
        original.exportBackup(EXPORTED_AT),
      );
      // Accepting the suggestion was the person's latest change, so it is what undo takes back.
      expect(restored.canUndo(IDS.journey, LOCAL_USER)).toBe(true);
      expect(restored.flowRev()).toBe(0);
    } finally {
      restored.close();
      original.close();
    }
  });

  it('takes the decision flow tables listed with no rows, and refuses them with rows', () => {
    const sourcePath = join(dir, 'source.sqlite');
    m3Store(sourcePath).close();
    const m3Path = join(dir, 'm3.sqlite');
    writeVersion3File(sourcePath, m3Path);
    const backup = backupByHand(m3Path, 3, EXPORTED_AT, 1) as Backup;

    const listed = { ...backup, tables: { ...backup.tables, proposals: [], gap_labels: [] } };
    must(restoreBackup(listed, join(dir, 'listed.sqlite')));

    const withRows = {
      ...backup,
      tables: { ...backup.tables, gap_labels: [{ gap_id: 'x' }] },
    };
    const path = join(dir, 'refused.sqlite');
    expect(restoreBackup(withRows, path)).toStrictEqual({
      ok: false,
      error: {
        code: 'BAD_BACKUP',
        message:
          "This file isn't a journeymapper backup: tables.gap_labels has rows, but schema 3 " +
          'has no gap_labels.',
      },
    });
    expect(readdirSync(dir).sort()).toStrictEqual(['listed.sqlite', 'm3.sqlite', 'source.sqlite']);
  });
});

// --- Refusals ----------------------------------------------------------------------------------

describe('restoreBackup: refusals', () => {
  /** A backup of the seed, made once; each test changes a copy of it. */
  let seedBackup: Backup;
  let seedService: Id;

  beforeAll(() => {
    const { store, seeded } = seededStore(':memory:');
    try {
      seedBackup = store.exportBackup(EXPORTED_AT);
      seedService = seeded.serviceId;
    } finally {
      store.close();
    }
  });

  function copy(): Backup {
    return structuredClone(seedBackup);
  }

  /** A copy of the record without one of its fields. */
  function without(record: object, key: string): Record<string, unknown> {
    return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
  }

  function row(rows: Record<string, unknown>[], index = 0): Record<string, unknown> {
    const found = rows[index];
    if (found === undefined) {
      throw new Error(`Expected a row at ${index}.`);
    }
    return found;
  }

  /** Restores `backup`, checks the refusal, and that nothing was left in the folder. */
  function refused(
    backup: unknown,
    code: 'BAD_BACKUP' | 'EXISTS',
    message: string,
    path = join(dir, 'restored.sqlite'),
  ): void {
    const before = readdirSync(dir).sort();
    expect(restoreBackup(backup, path)).toStrictEqual({ ok: false, error: { code, message } });
    expect(readdirSync(dir).sort()).toStrictEqual(before);
  }

  const notABackup = (what: string): string => `This file isn't a journeymapper backup: ${what}.`;
  const newer = (schema: number): string =>
    `This backup comes from a newer journeymapper (schema ${schema}). ` +
    'Update journeymapper, then restore it.';

  it('refuses what is not an object', () => {
    for (const value of ['a backup', 42, null, [seedBackup], undefined]) {
      refused(value, 'BAD_BACKUP', notABackup("it isn't a JSON object"));
    }
  });

  it('refuses a wrong or missing format', () => {
    refused(
      { ...copy(), format: 'journeymapper-export' },
      'BAD_BACKUP',
      notABackup('its format is "journeymapper-export", not "journeymapper-backup"'),
    );
    refused(without(copy(), 'format'), 'BAD_BACKUP', notABackup('it has no format'));
  });

  it('refuses a newer format or schema as from a newer journeymapper', () => {
    refused({ ...copy(), formatVersion: 3 }, 'BAD_BACKUP', newer(SCHEMA_VERSION));
    refused({ ...copy(), schemaVersion: 6 }, 'BAD_BACKUP', newer(6));
    // A newer format is named as one even when its other fields aren't what this one knows.
    refused(
      { format: BACKUP_FORMAT, formatVersion: 4, tables: 'elsewhere' },
      'BAD_BACKUP',
      'This backup comes from a newer journeymapper. Update journeymapper, then restore it.',
    );
  });

  it('refuses versions and times that are not what the format says', () => {
    refused(
      { ...copy(), formatVersion: '1' },
      'BAD_BACKUP',
      notABackup('its formatVersion is "1", not a whole number from 1'),
    );
    refused(
      { ...copy(), formatVersion: 0 },
      'BAD_BACKUP',
      notABackup('its formatVersion is 0, not a whole number from 1'),
    );
    refused(
      { ...copy(), schemaVersion: 0 },
      'BAD_BACKUP',
      notABackup('its schemaVersion is 0, not a whole number from 1'),
    );
    refused(
      { ...copy(), schemaVersion: 3.5 },
      'BAD_BACKUP',
      notABackup('its schemaVersion is 3.5, not a whole number from 1'),
    );
    refused(
      { ...copy(), exportedAt: 'yesterday' },
      'BAD_BACKUP',
      notABackup('its exportedAt is "yesterday", not an ISO 8601 datetime in UTC'),
    );
    refused(without(copy(), 'tables'), 'BAD_BACKUP', notABackup('it has no tables'));
    refused({ ...copy(), tables: [] }, 'BAD_BACKUP', notABackup('its tables are not an object'));
  });

  it('refuses a missing table, an unknown one, and one that is not an array', () => {
    refused(
      { ...copy(), tables: without(copy().tables, 'gap_labels') },
      'BAD_BACKUP',
      notABackup('tables.gap_labels is missing'),
    );
    refused(
      { ...copy(), tables: { ...copy().tables, notes: [] } },
      'BAD_BACKUP',
      notABackup('tables.notes is not a journeymapper table'),
    );
    refused(
      { ...copy(), tables: { ...copy().tables, services: {} } },
      'BAD_BACKUP',
      notABackup('tables.services is not an array'),
    );
  });

  it('refuses a row with a missing column, an extra one, or a value of the wrong type', () => {
    const missingColumn = copy();
    delete row(missingColumn.tables.services).data;
    refused(missingColumn, 'BAD_BACKUP', notABackup('tables.services[0].data is missing'));

    const extraColumn = copy();
    row(extraColumn.tables.services).note = 'hello';
    refused(
      extraColumn,
      'BAD_BACKUP',
      notABackup('tables.services[0].note is not a column of the services table'),
    );

    const unparsed = copy();
    const entry = row(unparsed.tables.command_log);
    entry.commands = JSON.stringify(entry.commands);
    refused(unparsed, 'BAD_BACKUP', notABackup('tables.command_log[0].commands is not an array'));

    const textData = copy();
    row(textData.tables.services).data = '{}';
    refused(textData, 'BAD_BACKUP', notABackup('tables.services[0].data is not an object'));

    const badNumber = copy();
    row(badNumber.tables.versions, 2).number = 'two';
    refused(badNumber, 'BAD_BACKUP', notABackup('tables.versions[2].number is not a number'));

    const fraction = copy();
    row(fraction.tables.command_log, 1).seq = 1.5;
    refused(fraction, 'BAD_BACKUP', notABackup('tables.command_log[1].seq is not a whole number'));

    const nullKey = copy();
    row(nullKey.tables.journeys).id = null;
    refused(nullKey, 'BAD_BACKUP', notABackup('tables.journeys[0].id is null'));

    const numberText = copy();
    row(numberText.tables.meta).value = 4;
    refused(numberText, 'BAD_BACKUP', notABackup('tables.meta[0].value is not text'));

    const notARow = copy();
    (notARow.tables.decisions as unknown[])[0] = 'a decision';
    refused(notARow, 'BAD_BACKUP', notABackup('tables.decisions[0] is not an object'));
  });

  it("refuses meta rows that don't hold the backup's schema version", () => {
    const missing = copy();
    missing.tables.meta = missing.tables.meta.filter((each) => each.key !== 'schema_version');
    refused(missing, 'BAD_BACKUP', notABackup('tables.meta has no schema_version'));

    const other = copy();
    other.tables.meta = other.tables.meta.map((each) =>
      each.key === 'schema_version' ? { ...each, value: '3' } : each,
    );
    refused(
      other,
      'BAD_BACKUP',
      notABackup(
        `tables.meta holds the schema version "3", but its schemaVersion is ${SCHEMA_VERSION}`,
      ),
    );
  });

  it('never restores over an existing file, leaving it as it was', () => {
    const path = join(dir, 'blueprint.sqlite');
    writeFileSync(path, 'my own data');
    refused(
      copy(),
      'EXISTS',
      `${path} already exists. A restore never overwrites a file: restore into a new one, ` +
        'or move or rename that one first.',
      path,
    );
    expect(readFileSync(path, 'utf8')).toBe('my own data');
    // The document is checked first.
    refused({ ...copy(), format: 'other' }, 'BAD_BACKUP', expect.any(String) as string, path);
    expect(readFileSync(path, 'utf8')).toBe('my own data');
    // Then the path, before anything is built: a backup that would fail later is still EXISTS.
    const tampered = copy();
    (row(tampered.tables.journeys).draft as { journey: { name: string } }).journey.name = 'Other';
    refused(tampered, 'EXISTS', expect.stringMatching(/ already exists\. /) as string, path);
    expect(readFileSync(path, 'utf8')).toBe('my own data');
  });

  it('never overwrites a file that appears while the restore runs', () => {
    const path = join(dir, 'blueprint.sqlite');
    const prepare = Object.getOwnPropertyDescriptor(DatabaseSync.prototype, 'prepare')?.value as (
      this: DatabaseSync,
      sql: string,
    ) => StatementSync;
    const spy = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (
      this: DatabaseSync,
      sql: string,
    ) {
      if (sql.startsWith('INSERT INTO services')) {
        writeFileSync(path, 'arrived meanwhile');
      }
      return prepare.call(this, sql);
    });
    try {
      expect(restoreBackup(copy(), path)).toStrictEqual({
        ok: false,
        error: {
          code: 'EXISTS',
          message:
            `${path} already exists. A restore never overwrites a file: restore into a new ` +
            'one, or move or rename that one first.',
        },
      });
    } finally {
      spy.mockRestore();
    }
    // The file that arrived is as it was, and what the restore built is gone.
    expect(readFileSync(path, 'utf8')).toBe('arrived meanwhile');
    expect(readdirSync(dir)).toStrictEqual(['blueprint.sqlite']);
  });

  it("refuses a backup whose log doesn't give the state its tables hold", () => {
    const tampered = copy();
    const journey = row(tampered.tables.journeys);
    const draft = journey.draft as { journey: { name: string } };
    draft.journey.name = 'Tampered';
    refused(tampered, 'BAD_BACKUP', DOESNT_REPLAY);

    // A log entry taken out: replaying what is left fails, or gives another state.
    const shortened = copy();
    shortened.tables.command_log = shortened.tables.command_log.filter((each) => each.seq !== 5);
    refused(shortened, 'BAD_BACKUP', DOESNT_REPLAY);
  });

  it('refuses rows a table refuses, mid-write, leaving no file', () => {
    const repeated = copy();
    const [service] = repeated.tables.services;
    if (service === undefined) {
      throw new Error('Expected the seed to have a service.');
    }
    repeated.tables.services.push({ ...service });
    refused(
      repeated,
      'BAD_BACKUP',
      notABackup("tables.services[1] can't be written (UNIQUE constraint failed: services.id)"),
    );

    const status = copy();
    row(status.tables.branches).status = 'lost';
    refused(
      status,
      'BAD_BACKUP',
      notABackup(
        "tables.branches[0] can't be written (CHECK constraint failed: status IN " +
          "('pending', 'draft', 'private', 'shared', 'proposed', 'merged', 'declined'))",
      ),
    );
  });

  it("refuses rows the store can't read, leaving no file", () => {
    const corrupt = copy();
    row(corrupt.tables.services).data = { id: seedService };
    refused(
      corrupt,
      'BAD_BACKUP',
      expect.stringMatching(
        /^This file isn't a journeymapper backup: its rows can't be read \(The services row .* is corrupt: .*\)\.$/,
      ) as string,
    );

    const flowRev = copy();
    flowRev.tables.meta = flowRev.tables.meta.map((each) =>
      each.key === 'flow_rev' ? { ...each, value: 'many' } : each,
    );
    refused(
      flowRev,
      'BAD_BACKUP',
      notABackup(
        'its rows can\'t be read (The meta row flow_rev is corrupt: it holds "many", not a ' +
          'whole number from 1)',
      ),
    );
  });

  it('removes a temporary file an earlier restore in this process left behind', () => {
    const path = join(dir, 'blueprint.sqlite');
    const stale = `${path}.restoring-${process.pid}`;
    writeFileSync(stale, 'half a database');
    writeFileSync(`${stale}-journal`, 'its journal');
    must(restoreBackup(copy(), path));
    expect(readdirSync(dir)).toStrictEqual(['blueprint.sqlite']);
  });
});

// --- Refusals about pictures -------------------------------------------------------------------

describe('restoreBackup: refusals about pictures', () => {
  const PNG = pngBytes(300);

  /** A backup holding one image, made once; each test changes a copy of it. */
  let withPicture: Backup;

  beforeAll(() => {
    const store = BlueprintStore.open(':memory:');
    try {
      store.putPicture('image/png', PNG, NOW);
      withPicture = store.exportBackup(EXPORTED_AT);
    } finally {
      store.close();
    }
  });

  function copy(): Backup {
    return structuredClone(withPicture);
  }

  function picture(backup: Backup): Backup['tables']['pictures'][number] {
    const row = backup.tables.pictures[0];
    if (row === undefined) {
      throw new Error('Expected the backup to hold a picture.');
    }
    return row;
  }

  /** Restores `backup`, checks the refusal, and that nothing was left in the folder. */
  function refused(backup: unknown, message: string): void {
    const before = readdirSync(dir).sort();
    expect(restoreBackup(backup, join(dir, 'restored.sqlite'))).toStrictEqual({
      ok: false,
      error: { code: 'BAD_BACKUP', message },
    });
    expect(readdirSync(dir).sort()).toStrictEqual(before);
  }

  const notABackup = (what: string): string => `This file isn't a journeymapper backup: ${what}.`;

  it('restores the backup it starts from', () => {
    must(restoreBackup(copy(), join(dir, 'restored.sqlite')));
  });

  it('refuses bytes that are not base64 exactly as Buffer writes it', () => {
    // 301 bytes, so the base64 ends in "==" and holds + and /: each spelling below is a way to
    // write it that Buffer would still decode, but not the way Buffer writes it.
    const odd = pngBytes(301);
    const good = odd.toString('base64');
    expect(good).toMatch(/==$/);
    expect(good).toMatch(/\+/);
    expect(good).toMatch(/\//);
    const spellings = [
      'not base64!',
      `${good}\n`,
      good.replace(/=+$/, ''),
      good.replaceAll('+', '-').replaceAll('/', '_'),
      `${good.slice(0, 40)} ${good.slice(40)}`,
      `${good}A`,
    ];
    for (const bytes of spellings) {
      const backup = copy();
      Object.assign(picture(backup), { id: sha256(odd), bytes });
      refused(backup, notABackup('tables.pictures[0].bytes is not base64 text'));
    }
    // The real spelling goes through.
    const fine = copy();
    Object.assign(picture(fine), { id: sha256(odd), bytes: good });
    must(restoreBackup(fine, join(dir, 'fine.sqlite')));
  });

  it('takes hex digits for what they are, base64 text, and refuses them for their id', () => {
    const backup = copy();
    picture(backup).bytes = PNG.toString('hex');
    refused(
      backup,
      notABackup(
        `its rows can't be read (The pictures row ${sha256(PNG)} is corrupt: ` +
          'its id is not the SHA-256 of its bytes)',
      ),
    );
  });

  it('refuses a row with bytes that are not text, a missing column or one it does not have', () => {
    const numbers = copy();
    picture(numbers).bytes = [...PNG];
    refused(numbers, notABackup('tables.pictures[0].bytes is not text'));

    const nothing = copy();
    picture(nothing).bytes = null;
    refused(nothing, notABackup('tables.pictures[0].bytes is null'));

    const noTime = copy();
    delete picture(noTime).created_at;
    refused(noTime, notABackup('tables.pictures[0].created_at is missing'));

    // The columns are snake_case, like every other table's.
    const camel = copy();
    picture(camel).createdAt = NOW;
    refused(
      camel,
      notABackup('tables.pictures[0].createdAt is not a column of the pictures table'),
    );
  });

  it('refuses an id that is not the SHA-256 of the bytes', () => {
    const backup = copy();
    const id = 'f'.repeat(64);
    picture(backup).id = id;
    refused(
      backup,
      notABackup(
        `its rows can't be read (The pictures row ${id} is corrupt: ` +
          'its id is not the SHA-256 of its bytes)',
      ),
    );
  });

  it('refuses bytes that are not the type the row says, or not an image at all', () => {
    const jpeg = copy();
    picture(jpeg).mime = 'image/jpeg';
    refused(
      jpeg,
      notABackup(
        `its rows can't be read (The pictures row ${sha256(PNG)} is corrupt: ` +
          'its bytes are image/png, not image/jpeg)',
      ),
    );

    const empty = copy();
    Object.assign(picture(empty), { id: sha256(Buffer.alloc(0)), bytes: '' });
    refused(
      empty,
      notABackup(
        `its rows can't be read (The pictures row ${sha256(Buffer.alloc(0))} is corrupt: ` +
          'its bytes are not a PNG, JPEG or WebP image, not image/png)',
      ),
    );
  });

  it('refuses an image over 5 MiB', () => {
    const big = pngBytes(5 * 1024 * 1024 + 1);
    const backup = copy();
    Object.assign(picture(backup), { id: sha256(big), bytes: big.toString('base64') });
    refused(
      backup,
      notABackup(
        `its rows can't be read (The pictures row ${sha256(big)} is corrupt: ` +
          'it is larger than 5242880 bytes)',
      ),
    );
    // Exactly 5 MiB is fine.
    const limit = pngBytes(5 * 1024 * 1024);
    const fine = copy();
    Object.assign(picture(fine), { id: sha256(limit), bytes: limit.toString('base64') });
    must(restoreBackup(fine, join(dir, 'limit.sqlite')));
  });

  it('refuses a type the table does not allow, and an id that appears twice', () => {
    const gif = copy();
    picture(gif).mime = 'image/gif';
    refused(
      gif,
      notABackup(
        "tables.pictures[0] can't be written (CHECK constraint failed: mime IN " +
          "('image/png', 'image/jpeg', 'image/webp'))",
      ),
    );

    const twice = copy();
    twice.tables.pictures.push({ ...picture(twice) });
    refused(
      twice,
      notABackup("tables.pictures[1] can't be written (UNIQUE constraint failed: pictures.id)"),
    );
  });

  it('refuses the drawings: they are not part of a backup', () => {
    const backup = { ...copy(), tables: { ...copy().tables, renders: [] } };
    refused(backup, notABackup('tables.renders is not a journeymapper table'));
  });

  it('refuses a missing pictures table in a backup of the current schema', () => {
    const backup = copy();
    const rest = Object.fromEntries(
      Object.entries(backup.tables).filter(([name]) => name !== 'pictures'),
    );
    refused({ ...backup, tables: rest }, notABackup('tables.pictures is missing'));
  });
});

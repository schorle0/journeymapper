import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { jpegBytes, pngBytes, webpBytes } from '../http/testing.js';
import { loadSeed } from '../seed/load.js';
import { BlueprintStore, SCHEMA_VERSION } from './index.js';
import {
  imageMimeOf,
  isHash,
  isPictureMime,
  isPng,
  kitVersionProblem,
  MAX_KIT_VERSION_LENGTH,
  MAX_PICTURE_BYTES,
  MAX_RENDER_BYTES,
  PICTURE_MIMES,
  pictureIdOf,
} from './pictures.js';

// The stored pictures (VISUAL-CONTRACT 4.1, B90): the checks on what may be stored, the two tables
// and the store's methods over them, each against rows read by hand, and the migration that adds
// them to a file at schema 4. The routes are in `http/pictures.test.ts`, the backup in
// `backup.test.ts`.

const NOW = '2026-10-25T09:00:00.000Z';
const LATER = '2026-10-25T10:30:00.000Z';
const KEY = 'abcdef0123456789'.repeat(4);
const OTHER_KEY = '0123456789abcdef'.repeat(4);

/** An independent SHA-256, so the id is not checked against the code that makes it. */
function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

let dir: string;
let path: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'journeymapper-pictures-'));
  path = join(dir, 'blueprint.sqlite');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

/** The rows of a table of the file at `path`, read by hand, each as a plain object. */
function rowsOf(table: string, file = path): Record<string, unknown>[] {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db
      .prepare(`SELECT * FROM ${table}`)
      .all()
      .map((row) => ({ ...row }));
  } finally {
    db.close();
  }
}

/** Runs SQL by hand on the file at `path`. */
function sql(statement: string, ...values: (string | Uint8Array)[]): void {
  const db = new DatabaseSync(path);
  try {
    db.prepare(statement).run(...values);
  } finally {
    db.close();
  }
}

// --- The checks --------------------------------------------------------------------------------

describe('imageMimeOf and isPng', () => {
  it('name a PNG, a JPEG and a WebP by their magic numbers', () => {
    expect(imageMimeOf(pngBytes())).toBe('image/png');
    expect(imageMimeOf(jpegBytes())).toBe('image/jpeg');
    expect(imageMimeOf(webpBytes())).toBe('image/webp');
    expect(isPng(pngBytes())).toBe(true);
    expect(isPng(jpegBytes())).toBe(false);
    expect(isPng(webpBytes())).toBe(false);
  });

  it('take the magic numbers alone, whatever follows, down to the shortest file that has them', () => {
    expect(imageMimeOf(pngBytes(8))).toBe('image/png');
    expect(imageMimeOf(jpegBytes(3))).toBe('image/jpeg');
    expect(imageMimeOf(Buffer.from([0xff, 0xd8, 0xff]))).toBe('image/jpeg');
    expect(
      imageMimeOf(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')])),
    ).toBe('image/webp');
  });

  it('refuse anything that only looks like one', () => {
    const png = pngBytes();
    const nearMisses: [string, Uint8Array][] = [
      ['nothing', Buffer.alloc(0)],
      ['one byte of a PNG', png.subarray(0, 1)],
      ['a PNG without its last magic byte', png.subarray(0, 7)],
      [
        'a PNG with a wrong magic byte',
        Buffer.from(png.map((byte, index) => (index === 3 ? 0x00 : byte))),
      ],
      ['a PNG that starts a byte late', Buffer.concat([Buffer.from([0]), png])],
      ['two bytes of a JPEG', Buffer.from([0xff, 0xd8])],
      ['a JPEG that starts FF D9', Buffer.from([0xff, 0xd9, 0xff, 0xe0, 0])],
      [
        'RIFF without WEBP (a WAVE file)',
        Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')]),
      ],
      [
        'RIFF with WEBP four bytes early',
        Buffer.concat([Buffer.from('RIFF'), Buffer.from('WEBP'), Buffer.alloc(4)]),
      ],
      [
        'a WebP cut short',
        Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEB')]),
      ],
      [
        'WEBP without RIFF',
        Buffer.concat([Buffer.from('RIFX'), Buffer.alloc(4), Buffer.from('WEBP')]),
      ],
      ['a GIF', Buffer.from('GIF89a......')],
      ['an SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')],
      ['text', Buffer.from('PNG')],
    ];
    for (const [what, bytes] of nearMisses) {
      expect(imageMimeOf(bytes), what).toBeUndefined();
      expect(isPng(bytes), what).toBe(false);
    }
  });
});

describe('isPictureMime', () => {
  it('is true for the three image types, spelled as the table spells them, and nothing else', () => {
    expect(PICTURE_MIMES).toStrictEqual(['image/png', 'image/jpeg', 'image/webp']);
    for (const mime of PICTURE_MIMES) {
      expect(isPictureMime(mime), mime).toBe(true);
    }
    for (const mime of [
      '',
      'image/gif',
      'image/svg+xml',
      'IMAGE/PNG',
      'image/png ',
      'png',
      'application/json',
    ]) {
      expect(isPictureMime(mime), mime).toBe(false);
    }
  });
});

describe('isHash', () => {
  it('is true for exactly 64 lower-case hex characters', () => {
    expect(isHash(KEY)).toBe(true);
    expect(isHash('0'.repeat(64))).toBe(true);
    expect(isHash('f'.repeat(64))).toBe(true);
    expect(isHash(sha256(pngBytes()))).toBe(true);
  });

  it('is false for anything else: length, case, characters and line breaks', () => {
    for (const value of [
      '',
      '0'.repeat(63),
      '0'.repeat(65),
      'A'.repeat(64),
      `${'a'.repeat(63)}A`,
      `${'a'.repeat(63)}g`,
      `${'a'.repeat(63)}-`,
      ` ${'a'.repeat(64)}`,
      `${'a'.repeat(64)}\n`,
      `${'a'.repeat(32)}\n${'a'.repeat(32)}`,
      `0x${'a'.repeat(62)}`,
      '../'.repeat(22),
    ]) {
      expect(isHash(value), JSON.stringify(value)).toBe(false);
    }
  });
});

describe('kitVersionProblem', () => {
  it('accepts a version that is not blank and has at most 20 characters', () => {
    expect(MAX_KIT_VERSION_LENGTH).toBe(20);
    for (const version of ['1', '0.1.0', 'a'.repeat(20), ' 1 ', '1,2']) {
      expect(kitVersionProblem(version), version).toBeUndefined();
    }
  });

  it('says why a blank one or one of 21 characters or more cannot be stored', () => {
    for (const blank of ['', ' ', '   ', '\t']) {
      expect(kitVersionProblem(blank), JSON.stringify(blank)).toBe('is blank');
    }
    expect(kitVersionProblem('a'.repeat(21))).toBe('is longer than 20 characters');
    expect(kitVersionProblem('a'.repeat(200))).toBe('is longer than 20 characters');
  });
});

describe('pictureIdOf', () => {
  it('is the SHA-256 of the bytes in lower-case hex', () => {
    expect(pictureIdOf(Buffer.alloc(0))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(pictureIdOf(Buffer.from('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    for (const bytes of [pngBytes(), jpegBytes(40), webpBytes(5000)]) {
      expect(pictureIdOf(bytes)).toBe(sha256(bytes));
    }
  });
});

// --- The tables --------------------------------------------------------------------------------

describe('schema 5: the pictures and renders tables', () => {
  it('creates the two tables with exactly these columns, types and keys', () => {
    BlueprintStore.open(path).close();
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const columns = (table: string): unknown[] =>
        db
          .prepare(`PRAGMA table_info(${table})`)
          .all()
          .map((column) => [column.name, column.type, column.notnull, column.pk]);
      expect(columns('pictures')).toStrictEqual([
        ['id', 'TEXT', 0, 1],
        ['mime', 'TEXT', 1, 0],
        ['bytes', 'BLOB', 1, 0],
        ['created_at', 'TEXT', 1, 0],
      ]);
      expect(columns('renders')).toStrictEqual([
        ['key', 'TEXT', 0, 1],
        ['png', 'BLOB', 1, 0],
        ['kit_version', 'TEXT', 1, 0],
        ['created_at', 'TEXT', 1, 0],
      ]);
    } finally {
      db.close();
    }
    expect(SCHEMA_VERSION).toBe(5);
  });

  it('lets the pictures table hold only the three image types', () => {
    BlueprintStore.open(path).close();
    for (const mime of PICTURE_MIMES) {
      sql(
        'INSERT INTO pictures (id, mime, bytes, created_at) VALUES (?, ?, ?, ?)',
        mime,
        mime,
        Buffer.alloc(1),
        NOW,
      );
    }
    expect(() => {
      sql(
        'INSERT INTO pictures (id, mime, bytes, created_at) VALUES (?, ?, ?, ?)',
        'gif',
        'image/gif',
        Buffer.alloc(1),
        NOW,
      );
    }).toThrow(/CHECK constraint failed/);
  });

  it('migrates a file at schema 4, keeping every row and adding the tables empty', () => {
    const seededPath = join(dir, 'seeded.sqlite');
    const seeded = BlueprintStore.open(seededPath);
    const loaded = loadSeed(seeded, { now: NOW });
    if (!loaded.ok) {
      throw new Error(loaded.error.message);
    }
    const before = seeded.exportBackup(LATER);
    seeded.close();

    // Schema 5 only adds tables, so a v5 file without them, at version 4, is what v4 wrote.
    copyFileSync(seededPath, path);
    sql('DROP TABLE pictures');
    sql('DROP TABLE renders');
    sql("UPDATE meta SET value = '4' WHERE key = 'schema_version'");
    expect(rowsOf('meta').find((row) => row.key === 'schema_version')?.value).toBe('4');

    const migrated = BlueprintStore.open(path);
    try {
      expect(migrated.exportBackup(LATER)).toStrictEqual(before);
      expect(rowsOf('meta').find((row) => row.key === 'schema_version')?.value).toBe('5');
      expect(rowsOf('pictures')).toStrictEqual([]);
      expect(rowsOf('renders')).toStrictEqual([]);
      // The new tables work.
      const id = migrated.putPicture('image/png', pngBytes(), LATER);
      migrated.putRender(KEY, pngBytes(), '1', LATER);
      expect(migrated.getPicture(id)?.mime).toBe('image/png');
      expect(migrated.getRender(KEY)?.kitVersion).toBe('1');
      expect(migrated.rebuild()).toStrictEqual(migrated.state());
    } finally {
      migrated.close();
    }
  });
});

describe('BlueprintStore: putPicture and getPicture', () => {
  it('stores an image under the SHA-256 of its bytes, with its type and the time', () => {
    const store = BlueprintStore.open(path);
    try {
      const bytes = pngBytes(1000);
      const id = store.putPicture('image/png', bytes, NOW);
      expect(id).toBe(sha256(bytes));
      expect(id).toMatch(/^[0-9a-f]{64}$/);
      const rows = rowsOf('pictures');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toStrictEqual({
        id,
        mime: 'image/png',
        bytes: new Uint8Array(bytes),
        created_at: NOW,
      });
    } finally {
      store.close();
    }
  });

  it('stores an image of each type, every byte value kept', () => {
    const store = BlueprintStore.open(path);
    try {
      const images = [
        ['image/png', pngBytes(2000)],
        ['image/jpeg', jpegBytes(2000)],
        ['image/webp', webpBytes(2000)],
      ] as const;
      for (const [mime, bytes] of images) {
        const id = store.putPicture(mime, bytes, NOW);
        const got = store.getPicture(id);
        expect(got?.id).toBe(id);
        expect(got?.mime).toBe(mime);
        expect(got?.createdAt).toBe(NOW);
        expect(Buffer.from(got?.bytes ?? []).equals(bytes)).toBe(true);
      }
      expect(rowsOf('pictures')).toHaveLength(3);
      // 2000 bytes after the magic numbers count through all 256 values.
      expect(new Set(pngBytes(2000)).size).toBe(256);
    } finally {
      store.close();
    }
  });

  it('gives the same id for the same bytes and keeps one row, the first', () => {
    const store = BlueprintStore.open(path);
    try {
      const bytes = jpegBytes(400);
      const first = store.putPicture('image/jpeg', bytes, NOW);
      const again = store.putPicture('image/jpeg', Buffer.from(bytes), LATER);
      expect(again).toBe(first);
      expect(rowsOf('pictures')).toHaveLength(1);
      expect(store.getPicture(first)?.createdAt).toBe(NOW);
    } finally {
      store.close();
    }
  });

  it('keeps images that differ by a single byte apart', () => {
    const store = BlueprintStore.open(path);
    try {
      const one = pngBytes(400, 0);
      const other = Buffer.from(one);
      other[399] = (other[399] ?? 0) ^ 1;
      const ids = [
        store.putPicture('image/png', one, NOW),
        store.putPicture('image/png', other, NOW),
      ];
      expect(new Set(ids).size).toBe(2);
      expect(rowsOf('pictures')).toHaveLength(2);
    } finally {
      store.close();
    }
  });

  it('answers undefined for an id with no image, and for what is not an id', () => {
    const store = BlueprintStore.open(path);
    try {
      store.putPicture('image/png', pngBytes(), NOW);
      for (const id of [
        '0'.repeat(64),
        'nope',
        '',
        "' OR 1=1 --",
        sha256(pngBytes()).toUpperCase(),
      ]) {
        expect(store.getPicture(id), id).toBeUndefined();
      }
    } finally {
      store.close();
    }
  });

  it('refuses what cannot be stored with a plain error, and writes nothing', () => {
    const store = BlueprintStore.open(path);
    try {
      const png = pngBytes();
      const cases: [string, () => string, RegExp][] = [
        [
          'a type that is not an image type',
          () => store.putPicture('image/gif', png, NOW),
          /^The picture can't be stored: the type "image\/gif" is not image\/png, image\/jpeg, image\/webp\.$/,
        ],
        [
          'a type in upper case',
          () => store.putPicture('IMAGE/PNG', png, NOW),
          /the type "IMAGE\/PNG" is not/,
        ],
        [
          'a PNG named a JPEG',
          () => store.putPicture('image/jpeg', png, NOW),
          /^The picture can't be stored: its bytes are image\/png, not image\/jpeg\.$/,
        ],
        [
          'a JPEG named a WebP',
          () => store.putPicture('image/webp', jpegBytes(), NOW),
          /its bytes are image\/jpeg, not image\/webp/,
        ],
        [
          'bytes that are no image',
          () => store.putPicture('image/png', Buffer.from('hello'), NOW),
          /^The picture can't be stored: its bytes are not a PNG, JPEG or WebP image, not image\/png\.$/,
        ],
        [
          'no bytes',
          () => store.putPicture('image/png', Buffer.alloc(0), NOW),
          /not a PNG, JPEG or WebP image/,
        ],
        [
          'an image over 5 MiB',
          () => store.putPicture('image/png', pngBytes(MAX_PICTURE_BYTES + 1), NOW),
          /^The picture can't be stored: it is larger than 5242880 bytes\.$/,
        ],
        [
          'a time that is not a time',
          () => store.putPicture('image/png', png, 'yesterday'),
          /The time "yesterday" isn't valid/,
        ],
      ];
      for (const [what, put, message] of cases) {
        expect(put, what).toThrow(message);
      }
      expect(rowsOf('pictures')).toStrictEqual([]);
    } finally {
      store.close();
    }
  });

  it('takes an image of exactly 5 MiB', () => {
    const store = BlueprintStore.open(path);
    try {
      expect(MAX_PICTURE_BYTES).toBe(5 * 1024 * 1024);
      const bytes = jpegBytes(MAX_PICTURE_BYTES);
      const id = store.putPicture('image/jpeg', bytes, NOW);
      expect(Buffer.from(store.getPicture(id)?.bytes ?? []).equals(bytes)).toBe(true);
    } finally {
      store.close();
    }
  });

  it('keeps its images when the file is opened again, and another connection sees them', () => {
    const store = BlueprintStore.open(path);
    const bytes = webpBytes(900);
    const id = store.putPicture('image/webp', bytes, NOW);
    const other = BlueprintStore.open(path);
    try {
      expect(Buffer.from(other.getPicture(id)?.bytes ?? []).equals(bytes)).toBe(true);
    } finally {
      other.close();
      store.close();
    }
    const reopened = BlueprintStore.open(path);
    try {
      expect(reopened.getPicture(id)?.createdAt).toBe(NOW);
    } finally {
      reopened.close();
    }
  });

  it('writes nothing to the command log or the state', () => {
    const store = BlueprintStore.open(path);
    try {
      const loaded = loadSeed(store, { now: NOW });
      if (!loaded.ok) {
        throw new Error(loaded.error.message);
      }
      const log = store.readLog();
      const state = store.state();
      const flowRev = store.flowRev();
      store.putPicture('image/png', pngBytes(), LATER);
      store.putRender(KEY, pngBytes(), '1', LATER);
      expect(store.readLog()).toStrictEqual(log);
      expect(store.state()).toStrictEqual(state);
      expect(store.flowRev()).toBe(flowRev);
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: hasPicture', () => {
  it('is false for an id nothing was stored under, and true for one that was', () => {
    const store = BlueprintStore.open(path);
    try {
      const bytes = pngBytes(500);
      expect(store.hasPicture(sha256(bytes))).toBe(false);
      const id = store.putPicture('image/png', bytes, NOW);
      expect(store.hasPicture(id)).toBe(true);
      expect(store.hasPicture(sha256(pngBytes(500, 1)))).toBe(false);
    } finally {
      store.close();
    }
  });

  it('answers for each type of image, and the same for bytes added twice', () => {
    const store = BlueprintStore.open(path);
    try {
      const ids = [
        store.putPicture('image/png', pngBytes(300), NOW),
        store.putPicture('image/jpeg', jpegBytes(300), NOW),
        store.putPicture('image/webp', webpBytes(300), NOW),
        store.putPicture('image/png', pngBytes(300), LATER),
      ];
      for (const id of ids) {
        expect(store.hasPicture(id)).toBe(true);
      }
    } finally {
      store.close();
    }
  });

  it('is false for text that is not an id, and for the key of a drawing', () => {
    const store = BlueprintStore.open(path);
    try {
      store.putPicture('image/png', pngBytes(), NOW);
      store.putRender(KEY, pngBytes(), '1', NOW);
      for (const value of ['', 'not-a-hash', KEY, sha256(pngBytes()).toUpperCase()]) {
        expect(store.hasPicture(value), value).toBe(false);
      }
    } finally {
      store.close();
    }
  });

  it('reads the table on every call, so an image another connection stored is found', () => {
    const store = BlueprintStore.open(path);
    const other = BlueprintStore.open(path);
    try {
      const bytes = pngBytes(700);
      expect(store.hasPicture(sha256(bytes))).toBe(false);
      other.putPicture('image/png', bytes, NOW);
      expect(store.hasPicture(sha256(bytes))).toBe(true);
    } finally {
      other.close();
      store.close();
    }
  });

  it('reads no bytes and changes nothing', () => {
    const store = BlueprintStore.open(path);
    try {
      const id = store.putPicture('image/png', pngBytes(900), NOW);
      const rows = rowsOf('pictures');
      store.hasPicture(id);
      store.hasPicture(sha256(pngBytes(901)));
      expect(rowsOf('pictures')).toStrictEqual(rows);
      expect(rowsOf('renders')).toStrictEqual([]);
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: checkPictures', () => {
  it('passes for the images the store wrote, and for none', () => {
    const store = BlueprintStore.open(path);
    try {
      expect(() => {
        store.checkPictures();
      }).not.toThrow();
      store.putPicture('image/png', pngBytes(), NOW);
      store.putPicture('image/jpeg', jpegBytes(), NOW);
      store.putPicture('image/webp', webpBytes(), NOW);
      expect(() => {
        store.checkPictures();
      }).not.toThrow();
    } finally {
      store.close();
    }
  });

  it('names the picture whose id is not the SHA-256 of its bytes', () => {
    const store = BlueprintStore.open(path);
    try {
      const id = 'e'.repeat(64);
      sql(
        'INSERT INTO pictures (id, mime, bytes, created_at) VALUES (?, ?, ?, ?)',
        id,
        'image/png',
        pngBytes(),
        NOW,
      );
      expect(() => {
        store.checkPictures();
      }).toThrow(`The pictures row ${id} is corrupt: its id is not the SHA-256 of its bytes.`);
    } finally {
      store.close();
    }
  });

  it('names a picture whose bytes are not its type, or are over 5 MiB', () => {
    const store = BlueprintStore.open(path);
    try {
      const png = pngBytes();
      sql(
        'INSERT INTO pictures (id, mime, bytes, created_at) VALUES (?, ?, ?, ?)',
        sha256(png),
        'image/jpeg',
        png,
        NOW,
      );
      expect(() => {
        store.checkPictures();
      }).toThrow(
        `The pictures row ${sha256(png)} is corrupt: its bytes are image/png, not image/jpeg.`,
      );

      sql('DELETE FROM pictures WHERE id = ?', sha256(png));
      const big = pngBytes(MAX_PICTURE_BYTES + 1);
      sql(
        'INSERT INTO pictures (id, mime, bytes, created_at) VALUES (?, ?, ?, ?)',
        sha256(big),
        'image/png',
        big,
        NOW,
      );
      expect(() => {
        store.checkPictures();
      }).toThrow(`The pictures row ${sha256(big)} is corrupt: it is larger than 5242880 bytes.`);
    } finally {
      store.close();
    }
  });

  it('names a picture whose bytes column holds text, and getPicture says so too', () => {
    const store = BlueprintStore.open(path);
    try {
      const id = sha256(pngBytes());
      sql(
        'INSERT INTO pictures (id, mime, bytes, created_at) VALUES (?, ?, ?, ?)',
        id,
        'image/png',
        'not bytes',
        NOW,
      );
      const message = `The pictures row ${id} is corrupt: the column bytes doesn't hold bytes.`;
      expect(() => store.getPicture(id)).toThrow(message);
      expect(() => {
        store.checkPictures();
      }).toThrow(message);
    } finally {
      store.close();
    }
  });
});

describe('BlueprintStore: putRender and getRender', () => {
  it('stores a drawing under its key, with its kit version and the time', () => {
    const store = BlueprintStore.open(path);
    try {
      const png = pngBytes(1200);
      store.putRender(KEY, png, '0.7.1', NOW);
      expect(rowsOf('renders')).toStrictEqual([
        { key: KEY, png: new Uint8Array(png), kit_version: '0.7.1', created_at: NOW },
      ]);
      const got = store.getRender(KEY);
      expect(got?.key).toBe(KEY);
      expect(got?.kitVersion).toBe('0.7.1');
      expect(got?.createdAt).toBe(NOW);
      expect(Buffer.from(got?.png ?? []).equals(png)).toBe(true);
    } finally {
      store.close();
    }
  });

  it('replaces the drawing under a key that is there, keeping one row', () => {
    const store = BlueprintStore.open(path);
    try {
      store.putRender(KEY, pngBytes(300, 0), '1', NOW);
      store.putRender(OTHER_KEY, pngBytes(300, 5), '1', NOW);
      const newer = pngBytes(500, 3);
      store.putRender(KEY, newer, '2', LATER);
      expect(rowsOf('renders')).toHaveLength(2);
      const got = store.getRender(KEY);
      expect(got?.kitVersion).toBe('2');
      expect(got?.createdAt).toBe(LATER);
      expect(Buffer.from(got?.png ?? []).equals(newer)).toBe(true);
      // The other key is as it was.
      expect(store.getRender(OTHER_KEY)?.createdAt).toBe(NOW);
    } finally {
      store.close();
    }
  });

  it('takes a kit version of 1 to 20 characters and a drawing of exactly 2 MiB', () => {
    const store = BlueprintStore.open(path);
    try {
      expect(MAX_RENDER_BYTES).toBe(2 * 1024 * 1024);
      store.putRender(KEY, pngBytes(MAX_RENDER_BYTES), 'a'.repeat(20), NOW);
      expect(store.getRender(KEY)?.kitVersion).toBe('a'.repeat(20));
      expect(store.getRender(KEY)?.png.length).toBe(MAX_RENDER_BYTES);
      store.putRender(OTHER_KEY, pngBytes(), '1', NOW);
      expect(store.getRender(OTHER_KEY)?.kitVersion).toBe('1');
    } finally {
      store.close();
    }
  });

  it('refuses what cannot be stored with a plain error, writes nothing and keeps what was there', () => {
    const store = BlueprintStore.open(path);
    try {
      const kept = pngBytes(200);
      store.putRender(KEY, kept, '1', NOW);
      const png = pngBytes();
      const key = (value: string, expected: RegExp): [string, () => void, RegExp] => [
        `the key ${JSON.stringify(value)}`,
        () => {
          store.putRender(value, png, '1', LATER);
        },
        expected,
      ];
      const notAKey = /^The drawing can't be stored: .* is not a render key\.$/;
      const cases: [string, () => void, RegExp][] = [
        key('', notAKey),
        key('a'.repeat(63), notAKey),
        key('a'.repeat(65), notAKey),
        key('A'.repeat(64), notAKey),
        key(`${'a'.repeat(63)}g`, notAKey),
        key(`${'a'.repeat(64)}\n`, notAKey),
        key('../'.repeat(22), notAKey),
        [
          'a JPEG',
          () => {
            store.putRender(KEY, jpegBytes(), '1', LATER);
          },
          /^The drawing can't be stored: it must be a PNG of at most 2097152 bytes\.$/,
        ],
        [
          'no bytes',
          () => {
            store.putRender(KEY, Buffer.alloc(0), '1', LATER);
          },
          /must be a PNG/,
        ],
        [
          'a PNG over 2 MiB',
          () => {
            store.putRender(KEY, pngBytes(MAX_RENDER_BYTES + 1), '1', LATER);
          },
          /must be a PNG of at most 2097152 bytes/,
        ],
        [
          'a blank kit version',
          () => {
            store.putRender(KEY, png, '  ', LATER);
          },
          /^The drawing can't be stored: its kit version is blank\.$/,
        ],
        [
          'an empty kit version',
          () => {
            store.putRender(KEY, png, '', LATER);
          },
          /its kit version is blank/,
        ],
        [
          'a kit version of 21 characters',
          () => {
            store.putRender(KEY, png, 'a'.repeat(21), LATER);
          },
          /^The drawing can't be stored: its kit version is longer than 20 characters\.$/,
        ],
        [
          'a time that is not a time',
          () => {
            store.putRender(KEY, png, '1', 'tomorrow');
          },
          /The time "tomorrow" isn't valid/,
        ],
      ];
      for (const [what, put, message] of cases) {
        expect(put, what).toThrow(message);
      }
      // Nothing new, and the drawing that was there is untouched.
      expect(rowsOf('renders')).toHaveLength(1);
      expect(store.getRender(KEY)?.createdAt).toBe(NOW);
      expect(Buffer.from(store.getRender(KEY)?.png ?? []).equals(kept)).toBe(true);
    } finally {
      store.close();
    }
  });

  it('answers undefined for a key with no drawing, and for what is not a key', () => {
    const store = BlueprintStore.open(path);
    try {
      store.putRender(KEY, pngBytes(), '1', NOW);
      for (const key of [OTHER_KEY, 'nope', '', KEY.toUpperCase(), "' OR 1=1 --"]) {
        expect(store.getRender(key), key).toBeUndefined();
      }
    } finally {
      store.close();
    }
  });

  it('keeps its drawings when the file is opened again', () => {
    const store = BlueprintStore.open(path);
    store.putRender(KEY, pngBytes(777), '3', NOW);
    store.close();
    const reopened = BlueprintStore.open(path);
    try {
      expect(reopened.getRender(KEY)?.png.length).toBe(777);
      expect(reopened.getRender(KEY)?.kitVersion).toBe('3');
    } finally {
      reopened.close();
    }
  });

  it('names a drawing whose png column holds text when it is read', () => {
    const store = BlueprintStore.open(path);
    try {
      sql(
        'INSERT INTO renders (key, png, kit_version, created_at) VALUES (?, ?, ?, ?)',
        KEY,
        'not bytes',
        '1',
        NOW,
      );
      expect(() => store.getRender(KEY)).toThrow(
        `The renders row ${KEY} is corrupt: the column png doesn't hold bytes.`,
      );
    } finally {
      store.close();
    }
  });
});

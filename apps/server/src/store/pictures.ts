import { createHash } from 'node:crypto';
import type { DatabaseSync, StatementSync } from 'node:sqlite';

import { parseTime, text } from './common.js';
import type { Row } from './common.js';

// Pictures in the store (VISUAL-CONTRACT 4, B90): the images people add and the drawings the app
// makes of scene recipes, in two tables outside the command log.
//
// `pictures` holds an image keyed by the SHA-256 of its bytes, so the same bytes are one row
// whoever adds them, and it is never deleted in M8 because an older version may show it. The JSON
// backup carries it, with its bytes in base64. `renders` holds a drawing keyed by a render key,
// kept so nothing is drawn twice. It is derived, so the backup leaves it out and a restore starts
// with none.
//
// Neither table is cached: they are read on every call, and one statement writes each row. What
// may be stored (the type, the magic bytes, the sizes, the key, the kit version) is checked by
// the HTTP layer, which answers with the right status; the functions here are the same checks, and
// the store throws a plain error rather than keep a row that breaks them.

/** The image types a picture may be. */
export const PICTURE_MIMES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export type PictureMime = (typeof PICTURE_MIMES)[number];

/** The most bytes an image may have (5 MiB), and a drawing (2 MiB). */
export const MAX_PICTURE_BYTES = 5 * 1024 * 1024;
export const MAX_RENDER_BYTES = 2 * 1024 * 1024;

/** The most characters a kit version may have. */
export const MAX_KIT_VERSION_LENGTH = 20;

/** An image someone added. */
export interface StoredPicture {
  /** The SHA-256 of the bytes, as 64 lower-case hex characters. */
  id: string;
  mime: PictureMime;
  bytes: Uint8Array;
  createdAt: string;
}

/** A drawing the app made. */
export interface StoredRender {
  /** A render key: 64 lower-case hex characters. */
  key: string;
  png: Uint8Array;
  /** The picture kit's version that drew it. */
  kitVersion: string;
  createdAt: string;
}

// --- Checks ------------------------------------------------------------------------------------

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];
// A WebP file is a RIFF container: "RIFF", four bytes of size, then "WEBP".
const RIFF_MAGIC = [0x52, 0x49, 0x46, 0x46];
const WEBP_MAGIC = [0x57, 0x45, 0x42, 0x50];

function startsWith(bytes: Uint8Array, magic: readonly number[], offset = 0): boolean {
  return magic.every((byte, index) => bytes[offset + index] === byte);
}

/** Whether `value` is one of the image types a picture may be. */
export function isPictureMime(value: string): value is PictureMime {
  return (PICTURE_MIMES as readonly string[]).includes(value);
}

/** Whether the bytes begin as a PNG file does. */
export function isPng(bytes: Uint8Array): boolean {
  return startsWith(bytes, PNG_MAGIC);
}

/** The image type the bytes' magic numbers say they are, or undefined for anything else. */
export function imageMimeOf(bytes: Uint8Array): PictureMime | undefined {
  if (isPng(bytes)) {
    return 'image/png';
  }
  if (startsWith(bytes, JPEG_MAGIC)) {
    return 'image/jpeg';
  }
  if (startsWith(bytes, RIFF_MAGIC) && startsWith(bytes, WEBP_MAGIC, 8)) {
    return 'image/webp';
  }
  return undefined;
}

/** The SHA-256 of the bytes as 64 lower-case hex characters: a picture's id. */
export function pictureIdOf(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Whether `value` is exactly 64 lower-case hex characters: a picture's id or a render key. */
export function isHash(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value);
}

/** Why a kit version can't be stored, or undefined when it can: not blank, at most 20 characters. */
export function kitVersionProblem(kitVersion: string): string | undefined {
  if (kitVersion.trim() === '') {
    return 'is blank';
  }
  if (kitVersion.length > MAX_KIT_VERSION_LENGTH) {
    return `is longer than ${MAX_KIT_VERSION_LENGTH} characters`;
  }
  return undefined;
}

/** Why these bytes can't be a picture of this type, or undefined when they can. */
function pictureProblem(mime: string, bytes: Uint8Array): string | undefined {
  if (!isPictureMime(mime)) {
    return `the type ${JSON.stringify(mime)} is not ${PICTURE_MIMES.join(', ')}`;
  }
  if (bytes.length > MAX_PICTURE_BYTES) {
    return `it is larger than ${MAX_PICTURE_BYTES} bytes`;
  }
  const actual = imageMimeOf(bytes);
  if (actual !== mime) {
    return `its bytes are ${actual ?? 'not a PNG, JPEG or WebP image'}, not ${mime}`;
  }
  return undefined;
}

// --- Reading rows ------------------------------------------------------------------------------

function blob(row: Row, column: string, where: string): Uint8Array {
  const value = row[column];
  if (!(value instanceof Uint8Array)) {
    throw new Error(`${where} is corrupt: the column ${column} doesn't hold bytes.`);
  }
  return value;
}

function pictureFromRow(row: Row): StoredPicture {
  const id = text(row, 'id', 'A pictures row');
  const where = `The pictures row ${id}`;
  const mime = text(row, 'mime', where);
  if (!isPictureMime(mime)) {
    throw new Error(`${where} is corrupt: the column mime holds ${JSON.stringify(mime)}.`);
  }
  return { id, mime, bytes: blob(row, 'bytes', where), createdAt: text(row, 'created_at', where) };
}

function renderFromRow(row: Row): StoredRender {
  const key = text(row, 'key', 'A renders row');
  const where = `The renders row ${key}`;
  return {
    key,
    png: blob(row, 'png', where),
    kitVersion: text(row, 'kit_version', where),
    createdAt: text(row, 'created_at', where),
  };
}

/** The time as the store keeps it, or a plain error for one that isn't an ISO 8601 datetime. */
function checkedTime(at: string): string {
  const stamp = parseTime(at);
  if (!stamp.ok) {
    throw new Error(stamp.error.message);
  }
  return stamp.value;
}

// --- The tables --------------------------------------------------------------------------------

/** The statements for `pictures` and `renders`, prepared once for one connection. */
export class PictureTables {
  readonly #insertPicture: StatementSync;
  readonly #readPicture: StatementSync;
  readonly #holdsPicture: StatementSync;
  readonly #readPictures: StatementSync;
  readonly #upsertRender: StatementSync;
  readonly #readRender: StatementSync;

  constructor(db: DatabaseSync) {
    this.#insertPicture = db.prepare(
      'INSERT INTO pictures (id, mime, bytes, created_at) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT (id) DO NOTHING',
    );
    this.#readPicture = db.prepare('SELECT * FROM pictures WHERE id = ?');
    this.#holdsPicture = db.prepare('SELECT 1 AS found FROM pictures WHERE id = ?');
    this.#readPictures = db.prepare('SELECT * FROM pictures ORDER BY id');
    this.#upsertRender = db.prepare(
      'INSERT INTO renders (key, png, kit_version, created_at) VALUES (?, ?, ?, ?) ' +
        'ON CONFLICT (key) DO UPDATE SET png = excluded.png, ' +
        'kit_version = excluded.kit_version, created_at = excluded.created_at',
    );
    this.#readRender = db.prepare('SELECT * FROM renders WHERE key = ?');
  }

  /**
   * Stores an image under the SHA-256 of its bytes and returns that id. The same bytes again are
   * the same id and change nothing, the first row staying as it was. Throws a plain error for a
   * type that isn't PNG, JPEG or WebP, bytes that aren't that type or are over 5 MiB, or a time
   * that isn't an ISO 8601 datetime in UTC.
   */
  putPicture(mime: string, bytes: Uint8Array, at: string): string {
    const problem = pictureProblem(mime, bytes);
    if (problem !== undefined) {
      throw new Error(`The picture can't be stored: ${problem}.`);
    }
    const id = pictureIdOf(bytes);
    this.#insertPicture.run(id, mime, bytes, checkedTime(at));
    return id;
  }

  /** The image with this id, or undefined. */
  getPicture(id: string): StoredPicture | undefined {
    const row = this.#readPicture.get(id);
    return row === undefined ? undefined : pictureFromRow(row);
  }

  /** Whether an image with this id is stored, without reading its bytes. */
  hasPicture(id: string): boolean {
    return this.#holdsPicture.get(id) !== undefined;
  }

  /**
   * Stores a drawing under its render key, replacing the one that is there. Throws a plain error
   * for a key that isn't 64 lower-case hex characters, bytes that aren't a PNG or are over 2 MiB,
   * a kit version that is blank or longer than 20 characters, or a time that isn't an ISO 8601
   * datetime in UTC.
   */
  putRender(key: string, png: Uint8Array, kitVersion: string, at: string): void {
    if (!isHash(key)) {
      throw new Error(`The drawing can't be stored: ${JSON.stringify(key)} is not a render key.`);
    }
    if (!isPng(png) || png.length > MAX_RENDER_BYTES) {
      throw new Error(
        `The drawing can't be stored: it must be a PNG of at most ${MAX_RENDER_BYTES} bytes.`,
      );
    }
    const versionProblem = kitVersionProblem(kitVersion);
    if (versionProblem !== undefined) {
      throw new Error(`The drawing can't be stored: its kit version ${versionProblem}.`);
    }
    this.#upsertRender.run(key, png, kitVersion, checkedTime(at));
  }

  /** The drawing with this key, or undefined. */
  getRender(key: string): StoredRender | undefined {
    const row = this.#readRender.get(key);
    return row === undefined ? undefined : renderFromRow(row);
  }

  /**
   * Reads every picture, one row at a time, and throws a plain error naming the first that
   * can't be what the store wrote: an id that isn't the SHA-256 of its bytes, or bytes that
   * aren't the type the row says. A restore calls it before it keeps a database (B78).
   */
  checkPictures(): void {
    for (const row of this.#readPictures.iterate()) {
      const picture = pictureFromRow(row);
      const where = `The pictures row ${picture.id}`;
      if (pictureIdOf(picture.bytes) !== picture.id) {
        throw new Error(`${where} is corrupt: its id is not the SHA-256 of its bytes.`);
      }
      const problem = pictureProblem(picture.mime, picture.bytes);
      if (problem !== undefined) {
        throw new Error(`${where} is corrupt: ${problem}.`);
      }
    }
  }
}
